//! `#[rpc]` — one attribute that makes a function reachable from both transports.
//!
//! Tauri offers no way to invoke a command by name from Rust, so exposing the
//! command surface over HTTP means generating a second entry point per command.
//! Doing that by hand would be 345 shims and a standing invitation to drift: the
//! remote surface would quietly become whatever subset somebody remembered to
//! wire up. This macro makes the two entry points a single edit instead.
//!
//! Replace `#[tauri::command]` with `#[rpc]`. The command keeps working over IPC
//! exactly as before, and additionally registers a dispatch entry the daemon can
//! call by name.
//!
//! ```ignore
//! #[rpc]
//! pub async fn coder_list_threads(
//!     service: State<'_, Arc<CoderService>>,
//! ) -> Result<Vec<CoderThread>, String> { .. }
//! ```
//!
//! Parameters are classified by type:
//!
//! - `State<'_, T>` — resolved from Tauri managed state, same instance the IPC
//!   path would get
//! - `AppHandle` — the running handle
//! - `Caller` (`crate::rpc::Caller`) — who's calling and what they may do; a
//!   plain IPC invocation gets an unrestricted one by construction (see its
//!   `CommandArg` impl in `rpc.rs`), the daemon passes through whatever
//!   `/rpc`'s trust gate decided
//! - anything else — deserialised from the JSON argument object, by parameter
//!   name, accepting the camelCase spelling the frontend sends as well as the
//!   snake_case one
//!
//! A command taking `Window`/`WebviewWindow` cannot be served without a window,
//! so it must say so with `#[rpc(local_only)]` rather than be silently dropped
//! from the remote surface.

use proc_macro::TokenStream;
use quote::{format_ident, quote};
use syn::parse::Parser;
use syn::punctuated::Punctuated;
use syn::{
    parse_macro_input, Expr, ExprLit, FnArg, ItemFn, Lit, Meta, Pat, PathArguments, ReturnType,
    Token, Type,
};

#[proc_macro_attribute]
pub fn rpc(attr: TokenStream, item: TokenStream) -> TokenStream {
    let opts = match parse_options(attr) {
        Ok(opts) => opts,
        Err(err) => return err,
    };

    let func = parse_macro_input!(item as ItemFn);

    if opts.local_only {
        // IPC only, on purpose — but still in the registry, with no way to call
        // it, so a client is told "this one needs the desktop window" instead of
        // "no such command". No glue: the thing that makes it local-only is
        // usually a parameter no transport but IPC can produce.
        let glue = register_only(&func, opts.max_body.as_ref());
        return quote!(#[tauri::command] #func #glue).into();
    }

    match expand(&func, opts.cap.as_deref(), opts.max_body.as_ref()) {
        Ok(glue) => quote!(#[tauri::command] #func #glue).into(),
        Err(err) => err.into(),
    }
}

/// Parsed `#[rpc(...)]` arguments — the three-tier remote surface.
///
/// - nothing: remotable, no capability. Reachable over IPC and the loopback
///   `/rpc`, but a remote (LAN) peer is refused because it holds no capability
///   that could match.
/// - `cap = "coder"`: remotable, and reachable by a remote peer that was granted
///   the named capability.
/// - `local_only`: IPC only. Not registered in the `/rpc` surface at all.
///
/// `local_only` and `cap` together are a contradiction, and a compile error: a
/// local-only command is never remotable, so a capability on it is never checked.
struct Options {
    local_only: bool,
    cap: Option<String>,
    max_body: Option<proc_macro2::TokenStream>,
}

fn parse_options(attr: TokenStream) -> Result<Options, TokenStream> {
    use syn::spanned::Spanned;

    let mut opts = Options {
        local_only: false,
        cap: None,
        max_body: None,
    };
    if attr.is_empty() {
        return Ok(opts);
    }

    let metas = Punctuated::<Meta, Token![,]>::parse_terminated
        .parse(attr)
        .map_err(|e| TokenStream::from(e.to_compile_error()))?;

    for meta in metas {
        match meta {
            Meta::Path(path) if path.is_ident("local_only") => opts.local_only = true,
            Meta::NameValue(nv) if nv.path.is_ident("cap") => match nv.value {
                Expr::Lit(ExprLit {
                    lit: Lit::Str(s), ..
                }) => opts.cap = Some(s.value()),
                other => {
                    return Err(compile_error(
                        other.span(),
                        "cap must be a string literal, e.g. `cap = \"coder\"`",
                    ))
                }
            },
            // Either a size written out (`max_body = "20MiB"`) or an expression
            // in the command's own scope (`max_body = MAX_REQUEST_BYTES`), for a
            // limit that is already computed from something else.
            Meta::NameValue(nv) if nv.path.is_ident("max_body") => match nv.value {
                Expr::Lit(ExprLit {
                    lit: Lit::Str(s), ..
                }) => match parse_size(&s.value()) {
                    Some(bytes) => opts.max_body = Some(quote!(#bytes)),
                    None => {
                        return Err(compile_error(
                            s.span(),
                            "max_body must be a size, e.g. `max_body = \"20MiB\"`",
                        ))
                    }
                },
                Expr::Lit(ExprLit {
                    lit: Lit::Int(n), ..
                }) => opts.max_body = Some(quote!(#n)),
                other => opts.max_body = Some(quote!(#other)),
            },
            other => {
                return Err(compile_error(
                    other.span(),
                    "unsupported #[rpc] argument; use `local_only`, `cap = \"...\"` or                      `max_body = \"...\"`",
                ))
            }
        }
    }

    if opts.local_only && opts.cap.is_some() {
        return Err(compile_error(
            proc_macro2::Span::call_site(),
            "`local_only` and `cap` are mutually exclusive: a local-only command is \
             never remotable, so a capability on it would never be checked",
        ));
    }

    Ok(opts)
}

/// How one parameter is produced when the call arrives over HTTP.
enum Source {
    /// `State<'_, T>` — pulled from managed state.
    State(Box<Type>),
    /// The `AppHandle` itself.
    Handle,
    /// `crate::rpc::Caller` — who's calling, passed through from `dispatch`.
    Caller,
    /// A JSON field, by parameter name.
    Arg { snake: String, camel: String },
}

fn expand(
    func: &ItemFn,
    cap: Option<&str>,
    max_body: Option<&proc_macro2::TokenStream>,
) -> Result<proc_macro2::TokenStream, TokenStream> {
    let name = &func.sig.ident;
    let name_str = name.to_string();
    let is_async = func.sig.asyncness.is_some();

    let mut bindings = Vec::new();
    let mut call_args = Vec::new();

    for (index, input) in func.sig.inputs.iter().enumerate() {
        let FnArg::Typed(typed) = input else {
            return Err(compile_error(
                span_of(input),
                "#[rpc] does not support methods taking self",
            ));
        };

        let binding = format_ident!("arg{}", index);
        let source =
            classify(&typed.ty, &typed.pat).map_err(|msg| compile_error(span_of(input), &msg))?;

        bindings.push(match source {
            Source::State(inner) => quote! {
                let #binding: ::tauri::State<'_, #inner> = ::tauri::Manager::state::<#inner>(app);
            },
            Source::Handle => quote! {
                let #binding = ::core::clone::Clone::clone(app);
            },
            Source::Caller => quote! {
                let #binding: crate::rpc::Caller = ::core::clone::Clone::clone(caller);
            },
            Source::Arg { snake, camel } => quote! {
                // Absent reads as `null`, which deserialises for `Option<T>` and
                // is rejected with a useful message for anything else.
                let #binding = ::serde_json::from_value(
                    args.get(#snake).or_else(|| args.get(#camel)).cloned()
                        .unwrap_or(::serde_json::Value::Null),
                )
                .map_err(|e| crate::rpc::CallError::BadArguments(
                    format!("{}: bad argument `{}`: {}", #name_str, #snake, e)
                ))?;
            },
        });
        call_args.push(quote!(#binding));
    }

    let invoke = if is_async {
        quote!(#name(#(#call_args),*).await)
    } else {
        quote!(#name(#(#call_args),*))
    };

    // `Result<T, E>` is the overwhelming shape; a plain return is accepted too so
    // infallible commands do not have to be dressed up as fallible ones.
    let produce = if returns_result(&func.sig.output) {
        quote! {
            let value = #invoke.map_err(|e| crate::rpc::CallError::Failed(
                ::std::string::ToString::to_string(&e)
            ))?;
        }
    } else {
        quote! { let value = #invoke; }
    };

    let register = format_ident!("__rpc_register_{}", name);

    let cap_tokens = match cap {
        Some(c) => quote!(::core::option::Option::Some(#c)),
        None => quote!(::core::option::Option::None),
    };
    let max_body_tokens = size_tokens(max_body);

    Ok(quote! {
        #[doc(hidden)]
        #[allow(non_snake_case)]
        mod #register {
            use super::*;

            fn call<'a>(
                app: &'a ::tauri::AppHandle,
                caller: &'a crate::rpc::Caller,
                args: ::serde_json::Value,
            ) -> ::std::pin::Pin<
                ::std::boxed::Box<
                    dyn ::std::future::Future<
                        Output = ::std::result::Result<::serde_json::Value, crate::rpc::CallError>,
                    > + ::std::marker::Send + 'a,
                >,
            > {
                ::std::boxed::Box::pin(async move {
                    #(#bindings)*
                    #produce
                    ::serde_json::to_value(value).map_err(|e| crate::rpc::CallError::Failed(
                        format!("{}: result did not serialize: {}", #name_str, e)
                    ))
                })
            }

            ::inventory::submit! {
                crate::rpc::Entry {
                    name: #name_str,
                    call: ::core::option::Option::Some(call as _),
                    cap: #cap_tokens,
                    max_body: #max_body_tokens,
                }
            }
        }
    })
}

fn classify(ty: &Type, pat: &Pat) -> Result<Source, String> {
    if let Some(last) = last_segment(ty) {
        match last.0.as_str() {
            "State" => {
                // `State<'_, T>` — the lifetime is first, the type second.
                let PathArguments::AngleBracketed(generics) = &last.1 else {
                    return Err("State must be written `State<'_, T>`".into());
                };
                let inner = generics.args.iter().find_map(|a| match a {
                    syn::GenericArgument::Type(t) => Some(t.clone()),
                    _ => None,
                });
                return inner
                    .map(|t| Source::State(Box::new(t)))
                    .ok_or_else(|| "State must be written `State<'_, T>`".into());
            }
            "AppHandle" => return Ok(Source::Handle),
            "Caller" => return Ok(Source::Caller),
            "Window" | "WebviewWindow" => {
                return Err(
                    "this command needs a window, so it cannot be served over /rpc — mark it \
                     `#[rpc(local_only)]` to keep it IPC-only"
                        .into(),
                )
            }
            _ => {}
        }
    }

    // Caught here so the author gets this sentence instead of serde's
    // "implementation of `Deserialize` is not general enough", which does not
    // point at the parameter or say what to do about it.
    if matches!(ty, Type::Reference(_)) {
        return Err(
            "a borrowed parameter cannot be deserialised from a request — take an owned \
             `String` (or mark the command `#[rpc(local_only)]`)"
                .into(),
        );
    }

    let Pat::Ident(ident) = pat else {
        return Err("#[rpc] needs a plain parameter name to read the argument from".into());
    };
    let snake = ident.ident.to_string();
    let camel = to_camel_case(&snake);
    Ok(Source::Arg { snake, camel })
}

/// Peel references and return the final path segment's name and generics.
fn last_segment(ty: &Type) -> Option<(String, PathArguments)> {
    match ty {
        Type::Reference(r) => last_segment(&r.elem),
        Type::Path(p) => p
            .path
            .segments
            .last()
            .map(|s| (s.ident.to_string(), s.arguments.clone())),
        _ => None,
    }
}

fn returns_result(output: &ReturnType) -> bool {
    let ReturnType::Type(_, ty) = output else {
        return false;
    };
    matches!(last_segment(ty), Some((name, _)) if name == "Result")
}

/// `thread_id` -> `threadId`. Tauri maps camelCase from JS onto snake_case
/// params, so the daemon accepts the same spelling a frontend already sends.
fn to_camel_case(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut upper_next = false;
    for ch in snake.chars() {
        if ch == '_' {
            upper_next = true;
        } else if upper_next {
            out.extend(ch.to_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn span_of(arg: &FnArg) -> proc_macro2::Span {
    use syn::spanned::Spanned;
    arg.span()
}

/// `"2MiB"`, `"20MB"`, `"4096"` — bytes. Written at the command so the size
/// lives with the thing that needs it, instead of in a route that has to know
/// the command's name. KiB/MiB are 1024-based, KB/MB 1000-based, as spelled.
fn parse_size(text: &str) -> Option<usize> {
    let text = text.trim();
    let (digits, factor) = if let Some(n) = text.strip_suffix("MiB") {
        (n, 1024 * 1024)
    } else if let Some(n) = text.strip_suffix("KiB") {
        (n, 1024)
    } else if let Some(n) = text.strip_suffix("MB") {
        (n, 1_000_000)
    } else if let Some(n) = text.strip_suffix("KB") {
        (n, 1000)
    } else if let Some(n) = text.strip_suffix("B") {
        (n, 1)
    } else {
        (text, 1)
    };
    let value: usize = digits.trim().parse().ok()?;
    value.checked_mul(factor).filter(|bytes| *bytes > 0)
}

fn size_tokens(bytes: Option<&proc_macro2::TokenStream>) -> proc_macro2::TokenStream {
    match bytes {
        // Typed, so an expression that is not a byte count fails here rather
        // than somewhere inside the registry.
        Some(expr) => quote!(::core::option::Option::Some({ const N: usize = #expr; N })),
        None => quote!(::core::option::Option::None),
    }
}

/// The registry entry for a `local_only` command: it is listed, with no way to
/// call it over any transport but IPC.
fn register_only(func: &ItemFn, max_body: Option<&proc_macro2::TokenStream>) -> proc_macro2::TokenStream {
    let name = &func.sig.ident;
    let name_str = name.to_string();
    let register = format_ident!("__rpc_register_{}", name);
    let max_body_tokens = size_tokens(max_body);
    quote! {
        #[doc(hidden)]
        #[allow(non_snake_case)]
        mod #register {
            ::inventory::submit! {
                crate::rpc::Entry {
                    name: #name_str,
                    call: ::core::option::Option::None,
                    cap: ::core::option::Option::None,
                    max_body: #max_body_tokens,
                }
            }
        }
    }
}

fn compile_error(span: proc_macro2::Span, message: &str) -> TokenStream {
    syn::Error::new(span, message).to_compile_error().into()
}

#[cfg(test)]
mod tests {
    use super::to_camel_case;

    #[test]
    fn camel_case_matches_what_the_frontend_sends() {
        assert_eq!(to_camel_case("thread_id"), "threadId");
        assert_eq!(to_camel_case("workspace_root"), "workspaceRoot");
        assert_eq!(to_camel_case("model"), "model");
        assert_eq!(to_camel_case("a_b_c"), "aBC");
    }
}
