//! The local HTTP/WS surface, and the capability gate in front of it — the
//! Android remote-control pairing flow (phase 1 of the Android rewrite; see
//! `docs/development/REMOTE_ARCHITECTURE.md` for the phases before it).
//!
//! Split into submodules: this file keeps the router, the trust gate, and
//! `/health`/`/events`/`/rpc`; [`pairing`] is `/pair/request`; `control` is
//! `/control`; `discovery` is the UDP LAN responder.
//!
//! Runs as a task inside the Tauri process. Always binds loopback; the LAN
//! listener (same router, `0.0.0.0`) and the UDP discovery responder
//! additionally bind when the LAN toggle is on (the persisted setting, or
//! `PORTAL_DAEMON_LAN=1` as a dev override) — the one security gate here
//! protects all three.
//!
//! # Trust gate
//!
//! Every HTTP/WS request passes through [`classify`], which decides what the
//! peer is:
//!
//! - **Loopback peer, a `Host` that names the peer, and nothing saying the request
//!   comes from elsewhere → `Local`**: the machine itself, unrestricted. That is a
//!   native client (no `Origin`, no `Sec-Fetch-Site`). **In a debug build only**
//!   ([`crate::app_paths::DEV`], the dev daemon) it is also a page served from a
//!   loopback host on **any port** (`localhost`, `127.0.0.1`, `[::1]`), such as the
//!   dev server's forward: trust goes by host, not port, so every web app running
//!   on this machine is trusted with the terminal and the vault. The installed
//!   release keeps the native-client rule alone, so a page on `localhost` (a
//!   notebook, a mail preview, a static server) gets no free pass to its daemon.
//! - **Anything else loses that pass.** Another site's page cannot suppress or forge
//!   `Origin` (and WebSockets ignore CORS), and a page whose own hostname has been
//!   DNS-rebound to 127.0.0.1 still carries that name in `Host`. Such a request
//!   falls through to the bearer-token check below.
//! - **A live bearer token (header, or `?token=` on `/events` and `/control` —
//!   a browser `WebSocket` cannot set a custom header) → `Remote { caps }`**: a
//!   paired device, allowed only the commands/events its granted capabilities
//!   cover. The query form is the only way a token reaches `Remote` other than
//!   the header, and it is read on those two paths alone ([`socket_query_token`]).
//!   This applies to a page-originated loopback request too, now scoped like
//!   any other remote rather than exempted.
//! - **No token → `Anon`**: may reach `/health` and `/pair/request` to pair,
//!   nothing else — `/control` is deliberately NOT public, so an unauthenticated
//!   peer gets the same 401 `/rpc` gives it. The one exception is a `/events` or
//!   `/control` handshake: it upgrades as `Anon` so the token can arrive as the
//!   socket's first frame (`{"t":"auth","token":"…"}`, ADR-0001 L2 — a token in a
//!   URL ends up in `Referer`, in a proxy's log and in any request line someone
//!   records). Until that frame names a live token the peer holds no capability,
//!   so [`stream_caps`] withholds every event and no command is reachable, and
//!   [`authenticate_socket`] closes the socket after [`SOCKET_AUTH_GRACE`].
//!   `?token=` is still honoured, until the Android app has shipped the frame.
//!
//! `/rpc/{command}` refuses a remote peer whose caps do not cover the command's
//! `cap`; `/events` and `/control` drop frames whose [`event_cap`] the peer does
//! not hold.
//! Credentials and the other un-annotated commands carry no cap, so no remote
//! peer can ever reach them.

mod control;
mod discovery;
pub mod instance;
pub mod firewall;
pub mod pairing;

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, DefaultBodyLimit, Extension, Path as AxumPath, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};
use tokio::sync::broadcast;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};

use crate::database::DatabaseManager;
use crate::domains::network::services::pairing_service;
use crate::domains::settings::services::settings_service::SettingsService;
use crate::events::EventSink;

/// Default port. Deliberately clear of agent-platform's 18410.
pub const DEFAULT_PORT: u16 = 18420;

/// Debug builds' default. 18420 is the installed release's — the shared task
/// board — and a dev build answering there would take the board into its own
/// database.
pub const DEV_PORT: u16 = 18421;

/// How many frames a slow client may fall behind before it starts losing the
/// oldest. Events are a live view, not a log.
const CHANNEL_CAPACITY: usize = 256;

/// Per-IP rate limit on `/pair/request`: a spammer gets this many tries per
/// window before being turned away.
const PAIR_REQUEST_WINDOW: Duration = Duration::from_secs(60);
const PAIR_REQUEST_MAX: u32 = 10;

/// The daemon's port: `PORTAL_DAEMON_PORT` if set and parseable, else
/// [`DEV_PORT`] for a debug build and [`DEFAULT_PORT`] for a release. The one
/// place this is decided, so `lib.rs`'s `setup` and the QR code (which must
/// encode the port actually bound) never drift apart.
pub fn configured_port() -> u16 {
    requested_port().unwrap_or(if crate::app_paths::DEV {
        DEV_PORT
    } else {
        DEFAULT_PORT
    })
}

/// A port named in `PORTAL_DAEMON_PORT`. Given one, the backend does not move to
/// another: whoever set it (the dev launcher, a test copy's wrapper) told the
/// page and every client where to look, so quietly serving somewhere else would
/// leave them all pointed at nothing. Without one, the default is a preference
/// and [`bind_loopback`] will take any free port instead.
fn requested_port() -> Option<u16> {
    std::env::var("PORTAL_DAEMON_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
}

/// Whether the loopback listener got the port it asked for, for the UI to show.
/// A bind failure used to be one line in the log and nothing on screen, so a
/// Portal with no port looked like a Portal with a broken backend.
#[derive(Debug, Clone)]
pub struct DaemonStatus {
    /// The port [`configured_port`] asked for.
    pub requested_port: u16,
    /// The port actually serving, or `None` when the bind failed.
    pub port: Option<u16>,
    /// Why the bind failed, when it did.
    pub error: Option<String>,
}

static STATUS: OnceLock<Mutex<DaemonStatus>> = OnceLock::new();

fn status_cell() -> &'static Mutex<DaemonStatus> {
    STATUS.get_or_init(|| {
        Mutex::new(DaemonStatus {
            requested_port: configured_port(),
            port: None,
            error: None,
        })
    })
}

/// What the loopback listener managed to bind. Read by `get_daemon_status` so
/// the window can say a port is taken instead of failing one call at a time.
pub fn status() -> DaemonStatus {
    status_cell().lock().expect("daemon status mutex").clone()
}

fn set_status(requested_port: u16, port: Option<u16>, error: Option<String>) {
    let mut guard = status_cell().lock().expect("daemon status mutex");
    *guard = DaemonStatus {
        requested_port,
        port,
        error,
    };
}

/// One broadcast item: the serialized frame plus its event name pulled out, so a
/// per-client capability filter costs a string compare rather than a JSON parse.
#[derive(Debug)]
struct Wire {
    event: String,
    text: Arc<str>,
}

type Shared = Arc<Wire>;

/// What a request's peer is trusted as. Carried in request extensions by the
/// [`guard`] middleware for the handlers to read.
#[derive(Debug, Clone)]
enum Trust {
    /// Loopback: the machine itself. Unrestricted.
    Local,
    /// Remote, unauthenticated. May only pair.
    Anon,
    /// Remote, holding a live token. Scoped to `caps`.
    Remote {
        device_id: String,
        caps: Vec<String>,
    },
}

/// [`EventSink`] that publishes to every attached WebSocket.
#[derive(Debug, Clone)]
pub struct WsSink(broadcast::Sender<Shared>);

impl WsSink {
    fn new(tx: broadcast::Sender<Shared>) -> Self {
        Self(tx)
    }
}

impl EventSink for WsSink {
    fn emit_json(&self, event: &str, payload: Value) -> bool {
        // Serialised once here rather than once per client.
        let Ok(text) = serde_json::to_string(&json!({ "event": event, "payload": payload })) else {
            return false;
        };
        let wire = Arc::new(Wire {
            event: event.to_string(),
            text: Arc::from(text),
        });
        // `send` fails only when there are no receivers — exactly the "nobody is
        // listening" answer the trait asks for.
        self.0.send(wire).is_ok()
    }
}

#[derive(Clone)]
struct AppState {
    tx: broadcast::Sender<Shared>,
    /// Absent only in tests that exercise routing without a running app.
    app: Option<tauri::AppHandle>,
    /// This listener's port, echoed back in `/pair/request`'s approved
    /// response so Android has it even though it already dialed this same
    /// port to ask.
    port: u16,
    /// Per-IP `/pair/request` attempt counters. A LAN has a handful of IPs, so
    /// the map stays tiny; entries are reset lazily per window rather than
    /// pruned.
    // ponytail: fixed-window counter; swap for a token bucket only if abuse shows.
    pair_hits: Arc<Mutex<HashMap<IpAddr, (Instant, u32)>>>,
    /// Where the browser/other-desktop web client's static build lives, if it
    /// was found at startup. See [`client_web_dir`].
    static_dir: Option<PathBuf>,
}

impl AppState {
    fn new(tx: broadcast::Sender<Shared>, app: Option<tauri::AppHandle>, port: u16) -> Self {
        let static_dir = app.as_ref().and_then(client_web_dir);
        Self {
            tx,
            app,
            port,
            pair_hits: Arc::new(Mutex::new(HashMap::new())),
            static_dir,
        }
    }

    /// The managed database, when there is a running app behind this listener.
    fn db(&self) -> Option<Arc<DatabaseManager>> {
        // `try_state`: the listener binds before `app.manage(db)` in setup, and
        // `state()` would panic on a request landing in that window.
        self.app
            .as_ref()
            .and_then(tauri::Manager::try_state::<Arc<DatabaseManager>>)
            .map(|s| s.inner().clone())
    }

    /// Record one `/pair/request` attempt from `ip`; false once over the limit.
    fn allow_pair_request(&self, ip: IpAddr) -> bool {
        let mut hits = self.pair_hits.lock().unwrap();
        let now = Instant::now();
        let entry = hits.entry(ip).or_insert((now, 0));
        if now.duration_since(entry.0) > PAIR_REQUEST_WINDOW {
            *entry = (now, 0);
        }
        entry.1 += 1;
        entry.1 <= PAIR_REQUEST_MAX
    }
}

/// This machine's display name, best-effort. Shown to a pairing phone as the
/// desktop it is connecting to (`/pair/request`'s approved response, built by
/// the `approve_device` Tauri command outside this module; the `/control`
/// `hello` frame, built by `control::control` inside it). No crate pulled in
/// for this — just the env vars the OS already sets. `pub`: reachable
/// crate-wide the same way `daemon::pairing::resolve_pending` is, even though
/// `daemon` itself stays a plain `mod` (see the module doc on `lib.rs:1`).
pub fn host_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Portal Desktop".to_string())
}

/// Where the thin-client build (browser, other-desktop — `pnpm build:client`)
/// is found, if anywhere.
///
/// Dev: next to the repo, resolved at compile time from this crate's own
/// manifest dir (`src-tauri/../build-client`) — mirrors how `tauri.conf.json`'s
/// `frontendDist` is a relative path in dev. Release: Tauri's resource dir,
/// where `bundle.resources` in `tauri.conf.json` ships it next to the installed
/// exe (built by the `beforeBundleCommand` hook there, so packaging fails loud
/// if someone forgets to build it rather than shipping an app with no web client).
/// `None` either way the directory was never built — the fallback route is then
/// simply not added, so a missing build degrades to "no web client", not a panic.
fn client_web_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    let dir = if crate::app_paths::DEV {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("build-client")
    } else {
        app.path().resource_dir().ok()?.join("build-client")
    };
    dir.join("index.html").is_file().then_some(dir)
}

/// Whether the LAN listener and UDP discovery responder should bind: the
/// persisted setting, or `PORTAL_DAEMON_LAN=1` as a dev-time override that
/// skips the UI toggle.
fn lan_enabled() -> bool {
    std::env::var("PORTAL_DAEMON_LAN").ok().as_deref() == Some("1")
        || SettingsService::new()
            .get_remote_lan_enabled()
            .unwrap_or(false)
}

/// Build the sink and start serving on loopback. Returns the sink immediately so
/// startup can wire it into the fanout; a bind failure leaves the app running
/// with the webview transport alone.
///
/// Also binds `0.0.0.0` (same port) plus the UDP discovery responder when the
/// LAN toggle is on (see [`lan_enabled`]) — off by default, since without it a
/// phone on the LAN times out reaching this port, which is what pairing needs
/// and what this guards.
pub fn spawn(port: u16, app: tauri::AppHandle) -> Arc<dyn EventSink> {
    let (tx, _) = broadcast::channel(CHANNEL_CAPACITY);
    let sink = WsSink::new(tx.clone());
    let state = AppState::new(tx, Some(app), port);

    // Loopback binds here rather than inside the task, so by the time `spawn`
    // returns the app knows whether it has a port and can say so on screen.
    if let Some(listener) = bind_loopback(port) {
        serve(state.clone(), listener, "loopback");
    }
    if lan_enabled() {
        serve_on(state, Ipv4Addr::UNSPECIFIED, port, "LAN");
        discovery::spawn_responder(port);
        firewall::spawn_check(port);
    }

    Arc::new(sink)
}

/// Bind the loopback listener and record the outcome in [`status`], so a taken
/// port is something the window can say rather than only a line in the log.
///
/// `port` is a preference, not a requirement: held, the OS is asked for any free
/// one — which also avoids the ranges Windows reserves for Hyper-V and WSL. The
/// exception is a port named in `PORTAL_DAEMON_PORT` (see [`requested_port`]):
/// that one is where clients were told to look, so it fails instead of moving.
///
/// Returns `None` on failure; the app goes on serving the webview.
fn bind_loopback(port: u16) -> Option<std::net::TcpListener> {
    let bind = |port: u16| std::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)));
    let fixed = requested_port() == Some(port);
    let listener = match bind(port) {
        Ok(listener) => Some(listener),
        Err(e) if fixed => {
            eprintln!(
                "[daemon] port {port} was asked for (PORTAL_DAEMON_PORT) and is held: {e}. \
                 Not moving to another — clients were told this one."
            );
            set_status(port, None, Some(e.to_string()));
            return None;
        }
        Err(e) => {
            eprintln!("[daemon] port {port} is held ({e}); asking for any free port");
            // Port 0: the OS picks, so this never races another instance doing
            // the same the way scanning upwards would.
            match bind(0) {
                Ok(listener) => Some(listener),
                Err(e) => {
                    eprintln!("[daemon] could not bind any loopback port: {e}");
                    set_status(port, None, Some(e.to_string()));
                    None
                }
            }
        }
    }?;

    let bound = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            eprintln!("[daemon] bound a port but could not read which: {e}");
            set_status(port, None, Some(e.to_string()));
            return None;
        }
    };
    set_status(port, Some(bound), None);
    // Written only now, for the port actually bound: a file naming a port this
    // process does not hold is worse than no file.
    instance::write(bound);
    Some(listener)
}

fn serve_on(state: AppState, host: Ipv4Addr, port: u16, label: &'static str) {
    let addr = SocketAddr::from((host, port));
    match std::net::TcpListener::bind(addr) {
        Ok(listener) => serve(state, listener, label),
        Err(e) => eprintln!("[daemon] could not bind {addr} ({label}): {e}"),
    }
}

/// Serve the router on an already-bound listener. Takes the std listener so the
/// bind, and therefore its failure, happens on the caller's thread.
fn serve(state: AppState, listener: std::net::TcpListener, label: &'static str) {
    let addr = listener.local_addr().ok();
    tauri::async_runtime::spawn(async move {
        let router = router(state);
        if let Err(e) = listener.set_nonblocking(true) {
            eprintln!("[daemon] could not switch listener to non-blocking ({label}): {e}");
            return;
        }
        let listener = match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[daemon] could not adopt listener ({label}): {e}");
                return;
            }
        };
        match addr {
            Some(addr) => println!("[daemon] listening on http://{addr} ({label})"),
            None => println!("[daemon] listening ({label})"),
        }
        let service = router.into_make_service_with_connect_info::<SocketAddr>();
        if let Err(e) = axum::serve(listener, service).await {
            eprintln!("[daemon] stopped ({label}): {e}");
        }
    });
}

fn router(state: AppState) -> Router {
    let static_dir = state.static_dir.clone();
    let router = Router::new()
        .route("/health", get(health))
        .route("/whoami", get(whoami))
        .route("/events", get(events))
        // One route for every command. The body limit is the command's own
        // (`#[rpc(max_body = "...")]`, else `rpc::DEFAULT_MAX_BODY`), enforced in
        // the handler, so axum's blanket limit is off here — a route that had to
        // know which command takes a big body is what this replaces.
        .route(
            "/rpc/{command}",
            post(rpc).layer(DefaultBodyLimit::disable()),
        )
        .route("/pair/request", post(pairing::pair_request))
        .route("/control", get(control::control))
        .layer(middleware::from_fn_with_state(state.clone(), guard));
    // A dev-server page on this machine calls from another port, which a browser
    // only allows if the answer says so. `guard` still decides what it may do. The
    // release has no such page to answer, so it sends no CORS headers at all.
    let router = if crate::app_paths::DEV {
        router.layer(
            CorsLayer::new()
                .allow_origin(AllowOrigin::predicate(|origin, _| {
                    origin.to_str().is_ok_and(is_loopback_origin)
                }))
                .allow_methods([Method::GET, Method::POST])
                .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]),
        )
    } else {
        router
    };
    let router = router.with_state(state);

    // The web client's own files: unauthenticated on purpose, same as any
    // other static site — it is just the app shell, no data. Added after
    // `.with_state` so it falls outside the `guard` layer above (middleware
    // only covers routes present before `.layer` is called); the pairing and
    // `/rpc` calls that shell makes still go through `guard` like any other
    // page-originated request.
    match static_dir {
        Some(dir) => {
            let index = dir.join("index.html");
            router.fallback_service(ServeDir::new(dir).not_found_service(ServeFile::new(index)))
        }
        None => router,
    }
}

/// The `Bearer` token on a request, if any.
fn bearer(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(|t| t.trim().to_string())
}

/// A `key=value` pair out of a request's raw query string, undecoded — fine
/// for a pairing token, which is base64url (no characters that need escaping).
fn query_param(query: Option<&str>, key: &str) -> Option<String> {
    query?.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| v.to_string())
    })
}

/// The `?token=` on a WebSocket handshake. Honoured on `/events` and `/control`
/// only — the two routes a browser `WebSocket`, which cannot set an
/// `Authorization` header, has to reach. Every other path ignores the query, so
/// a token in a URL can never unlock `/rpc` or anything else. It is also the one
/// place a token could leak into a log: the router carries no trace/log layer and
/// no handler or error body echoes the URI, so keep it that way — a layer that
/// logs request URIs must redact `token` first.
fn socket_query_token(path: &str, query: Option<&str>) -> Option<String> {
    is_socket_path(path)
        .then(|| query_param(query, "token"))
        .flatten()
}

/// The two WebSocket routes. A pairing token reaches these out of the query
/// string ([`socket_query_token`]) or as the socket's first frame
/// ([`authenticate_socket`]); every other path takes the header alone.
fn is_socket_path(path: &str) -> bool {
    matches!(path, "/events" | "/control")
}

/// True if the request's `Host` header actually names `peer` — the address
/// the TCP connection came in on — rather than some other name a DNS rebind
/// could have pointed at this socket while keeping its own name in the
/// header. `localhost` is accepted by name since native callers here dial
/// either that or the literal loopback IP; anything else has to parse as an
/// IP equal to `peer`, so a missing or foreign `Host` fails closed.
/// The secret a local program sends to prove it may use this instance. Never
/// read from the query string: that would put it in logs and in `Referer`.
fn secret_from(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(instance::SECRET_HEADER)
        .and_then(|value| value.to_str().ok())
}

/// Log a local caller that got in with no secret — ADR-0001 L2's first half.
///
/// The pass is still open (see [`guard`]); this is how we learn who is left
/// before closing it, so the Portal MCP, `pnpm portal:ensure` and the scripts
/// are fixed first rather than discovered broken. Once per run per caller
/// shape, so a polling script leaves one line and not thousands. The path is
/// logged because it names the command; the query never is, since that is where
/// a pairing token would be. `true` when this call is the one that logged —
/// only the tests read it.
fn note_caller_without_secret(headers: &HeaderMap, path: &str) -> bool {
    static SEEN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("(no user-agent)");
    let caller = format!("{agent} on {path}");
    let first = SEEN
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .map(|mut seen| seen.insert(caller.clone()))
        .unwrap_or(false);
    if first {
        crate::log_warn!(
            "daemon",
            "no-secret caller, still allowed (ADR-0001 L2): {caller}"
        );
    }
    first
}

fn host_matches_peer(headers: &HeaderMap, peer: IpAddr) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|h| h.to_str().ok()) else {
        return false;
    };
    let host = without_port(host);
    host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().map(|ip| ip == peer).unwrap_or(false)
}

/// `host:port` or `[v6]:port` without its port.
fn without_port(authority: &str) -> &str {
    match authority.strip_prefix('[') {
        // IPv6 literal: "[::1]" or "[::1]:18420" — the port colon sits after
        // the closing bracket, not inside the address itself.
        Some(rest) => rest.split_once(']').map_or(rest, |(ip, _)| ip),
        None => authority.rsplit_once(':').map_or(authority, |(h, _)| h),
    }
}

/// An `Origin` naming this machine's own loopback, on any port.
fn is_loopback_origin(origin: &str) -> bool {
    let Some(authority) = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
    else {
        return false;
    };
    let host = without_port(authority);
    host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// Whether the browser headers, if any, say the request comes from this machine.
///
/// A native client sends neither `Origin` nor `Sec-Fetch-Site`, and passes. A
/// page never does: since ADR-0001's step 3 a page gets in by this instance's
/// secret, which the dev server adds to its own page's calls (see [`classify`]),
/// and not by naming a loopback `Origin` — which every web app on the machine
/// could have done just as well.
fn from_this_machine(headers: &HeaderMap) -> bool {
    !headers.contains_key(header::ORIGIN) && !headers.contains_key("sec-fetch-site")
}

/// Paths an unauthenticated remote peer may reach: health and the pairing
/// handshake. Everything else — including `/control` — requires loopback or a
/// token.
fn is_public_path(path: &str) -> bool {
    matches!(path, "/health" | "/pair/request")
}

/// Decide what a request's peer is trusted as. Pure and synchronous so it can be
/// unit-tested with a synthetic remote peer and a fake token resolver — the
/// loopback-only integration harness cannot otherwise produce a remote peer.
fn classify(
    peer: IpAddr,
    headers: &HeaderMap,
    path: &str,
    query_token: Option<&str>,
    native_pass: bool,
    resolve: impl Fn(&str) -> Option<(String, Vec<String>)>,
) -> Result<Trust, Box<Response>> {
    // This instance's secret: a program on this PC that read `daemon.json`, or
    // the dev server adding it to its own page's calls. This is the rule that
    // replaced "any page on any loopback port is this machine" in a debug build,
    // which made every web app on the machine a client of the terminal and the
    // vault.
    if peer.is_loopback() && secret_from(headers).is_some_and(instance::secret_matches) {
        return Ok(Trust::Local);
    }

    // A native caller with no secret, where `native_pass` still allows it: the
    // installed release does, because every script and the Portal MCP reach it
    // that way today and taking that away is its own step (the ADR's L2 — log
    // them first, refuse them once there are none). A debug build does not: its
    // clients are ours and all of them send the secret.
    if native_pass
        && peer.is_loopback()
        && from_this_machine(headers)
        && host_matches_peer(headers, peer)
    {
        return Ok(Trust::Local);
    }

    // A live token is a known, scoped device - page-originated or not.
    let token = bearer(headers).or_else(|| query_token.map(str::to_string));
    if let Some(token) = token {
        if let Some((device_id, caps)) = resolve(&token) {
            return Ok(Trust::Remote { device_id, caps });
        }
    }

    // A socket handshake with nothing to show yet: `/events` and `/control`
    // upgrade as `Anon` so the token can arrive as the first frame (ADR-0001
    // L2). What that costs is a handshake where an unauthenticated peer used to
    // get a 401; it still reaches nothing — `Anon` holds no capability, so every
    // event is withheld — and [`authenticate_socket`] closes the socket unless
    // the frame names a live token.
    if is_socket_path(path) {
        return Ok(Trust::Anon);
    }

    // Unauthenticated: pairing and health only.
    if is_public_path(path) {
        Ok(Trust::Anon)
    } else {
        Err(Box::new(fail(
            StatusCode::UNAUTHORIZED,
            crate::rpc::ErrorCode::Unauthenticated,
            "pair this device before calling the API",
        )))
    }
}

/// The capability a remote peer must hold to receive an event. Fail-closed: an
/// event mapped to nothing here is withheld from every remote peer (local peers
/// are never filtered).
///
/// General rule: an event named `<domain>://...` maps to the cap `<domain>`,
/// provided that's a real registered cap (`crate::rpc::capabilities()`) — this
/// is what `coder://*`/`agents://*` already relied on. Two exceptions come
/// first since they don't fit that shape:
/// - `terminal`/`shell-integration` events map to `terminal.exec`, not the
///   plain `terminal` cap, so a future `terminal://x` event doesn't leak to
///   holders of the weaker `terminal` cap.
/// - `pipeline-execution-update`/`pipeline-step-log` are emitted without the
///   `domain://` form, so they're matched by prefix.
/// - `coder://thread-*` (every provider's thread log) follows
///   `crate::rpc::THREAD_READ_CAP`, the same cap as the thread read RPCs.
fn event_cap(event: &str) -> Option<&'static str> {
    if event.starts_with("coder://thread-") {
        return Some(crate::rpc::THREAD_READ_CAP);
    }
    if event.starts_with("terminal") || event.starts_with("shell-integration") {
        return Some("terminal.exec");
    }
    if event.starts_with("pipeline-") {
        return Some("pipelines");
    }
    static CAPS: OnceLock<Vec<&'static str>> = OnceLock::new();
    let domain = event.split_once("://")?.0;
    CAPS.get_or_init(crate::rpc::capabilities)
        .iter()
        .copied()
        .find(|c| *c == domain)
}

/// The trust middleware. Resolves a bearer token against the database up front
/// (the one async step) so [`classify`] stays pure, then stashes the resulting
/// [`Trust`] in the request for the handlers.
async fn guard(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut req: Request,
    next: Next,
) -> Response {
    let headers = req.headers().clone();
    let path = req.uri().path().to_string();
    let peer_ip = peer.ip();

    let query_token = socket_query_token(&path, req.uri().query());
    let token = bearer(&headers).or_else(|| query_token.clone());

    let identity = match (&token, state.db()) {
        (Some(t), Some(db)) => pairing_service::verify_token(db.get_connection(), t)
            .await
            .ok()
            .flatten(),
        _ => None,
    };

    let trust = match classify(
        peer_ip,
        &headers,
        &path,
        query_token.as_deref(),
        // The release still lets a native loopback caller in without a secret;
        // a debug build does not. See `classify`. ADR-0001 L2 ends that pass in
        // two steps: every such caller is logged once per run (below), and once
        // a week of normal use has logged none, this argument becomes a plain
        // `false` and `note_caller_without_secret` goes with it.
        !crate::app_paths::DEV,
        |t| match (&token, &identity) {
            (Some(tok), Some(id)) if tok == t => Some(id.clone()),
            _ => None,
        },
    ) {
        Ok(trust) => trust,
        Err(resp) => return *resp,
    };

    // ADR-0001 L2's first half: who is still getting in without the secret.
    // `Local` with no secret header can only have come from the native pass.
    if matches!(trust, Trust::Local) && secret_from(&headers).is_none() {
        note_caller_without_secret(&headers, &path);
    }

    req.extensions_mut().insert(trust);
    next.run(req).await
}

async fn health() -> Response {
    axum::Json(json!({
        "ok": true,
        "name": "portal-desktop",
        // Which Portal this is — installed, dev, or a numbered dev/test copy.
        // A caller that wanted the installed app checks this rather than taking
        // any answer on the port as Portal's; see `scripts/ensure-portal.mjs`.
        "instance": crate::app_paths::app_identifier(),
        "version": env!("CARGO_PKG_VERSION"),
    }))
    .into_response()
}

/// Who the caller is, for a paired phone verifying its token (a bad token is
/// already a 401 from the guard). Local peers hold every capability.
async fn whoami(Extension(trust): Extension<Trust>) -> Response {
    let (local, device_id, caps) = match trust {
        Trust::Remote { device_id, caps } => (false, Some(device_id), caps),
        Trust::Anon => (false, None, vec![]),
        Trust::Local => (
            true,
            None,
            crate::rpc::capabilities()
                .into_iter()
                .map(String::from)
                .collect(),
        ),
    };
    // ADR-0001 Part 3 §3, the "App identifier, home folder" row: the desktop
    // window asks Tauri's `app` and `path` plugins; a browser page has no
    // plugins, so it reads both from here. Only a local caller gets them — a
    // paired phone has no use for this PC's folder layout, and the identifier
    // says which build (`.dev` or not) is answering, which is a local question.
    let (identifier, home_dir) = if local {
        (
            Some(crate::app_paths::app_identifier()),
            dirs::home_dir().map(|p| p.to_string_lossy().into_owned()),
        )
    } else {
        (None, None)
    };
    axum::Json(json!({
        "name": host_name(),
        "version": env!("CARGO_PKG_VERSION"),
        "local": local,
        "device_id": device_id,
        "caps": caps,
        "identifier": identifier,
        "home_dir": home_dir,
    }))
    .into_response()
}

/// How long a socket that upgraded with no credential has to send its auth
/// frame: long enough for a phone on a slow link, short enough that an
/// unauthenticated connection is not a way to hold anything open.
const SOCKET_AUTH_GRACE: Duration = Duration::from_secs(10);

/// The token out of a socket's auth frame, `{"t":"auth","token":"…"}` —
/// ADR-0001 L2's replacement for `?token=`.
fn auth_frame_token(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    if value.get("t")?.as_str()? != "auth" {
        return None;
    }
    let token = value.get("token")?.as_str()?.trim();
    (!token.is_empty()).then(|| token.to_string())
}

/// The first frame's token, or `None` if the socket said something else, said
/// nothing for [`SOCKET_AUTH_GRACE`], or went away.
async fn first_frame_token(socket: &mut WebSocket) -> Option<String> {
    match tokio::time::timeout(SOCKET_AUTH_GRACE, socket.recv()).await {
        Ok(Some(Ok(Message::Text(text)))) => auth_frame_token(&text),
        _ => None,
    }
}

/// Tell a socket why it is not getting a stream, then close it. Separate from
/// dropping it silently so a client knows to pair rather than retry for ever.
async fn refuse_socket(socket: &mut WebSocket) {
    let refusal = json!({
        "t": "error",
        "code": crate::rpc::ErrorCode::Unauthenticated.as_str(),
        "message": "send {\"t\":\"auth\",\"token\":\"...\"} as the first frame, or pair this device first",
    });
    let _ = socket.send(Message::Text(refusal.to_string().into())).await;
    let _ = socket.send(Message::Close(None)).await;
}

/// What an upgraded socket may do.
///
/// `Local` and `Remote` are already settled by [`classify`] — the secret, a
/// bearer, or `?token=` — and pass straight through. `Anon` is a handshake that
/// carried nothing: its token has to arrive as the first frame, or the socket is
/// told why and closed. `None` means there is nothing to serve.
async fn authenticate_socket(
    socket: &mut WebSocket,
    trust: Trust,
    state: &AppState,
) -> Option<Trust> {
    if !matches!(trust, Trust::Anon) {
        return Some(trust);
    }
    let identity = match (first_frame_token(socket).await, state.db()) {
        (Some(token), Some(db)) => pairing_service::verify_token(db.get_connection(), &token)
            .await
            .ok()
            .flatten(),
        _ => None,
    };
    match identity {
        Some((device_id, caps)) => Some(Trust::Remote { device_id, caps }),
        None => {
            refuse_socket(socket).await;
            None
        }
    }
}

async fn events(
    upgrade: WebSocketUpgrade,
    Extension(trust): Extension<Trust>,
    State(state): State<AppState>,
) -> Response {
    // The guard has already refused anyone with neither a secret nor a token,
    // except a bare handshake, which arrives as `Anon` and names its token in
    // the first frame. So past `authenticate_socket` this is Local (the whole
    // stream) or Remote (filtered by caps) - a page-originated connection only
    // ever arrives as the latter.
    upgrade.on_upgrade(move |mut socket| async move {
        let Some(trust) = authenticate_socket(&mut socket, trust, &state).await else {
            return;
        };
        let cutoff = pairing::Cutoff::new(&trust, &state);
        let caps = stream_caps(&trust);
        pump(socket, state.tx.subscribe(), caps, cutoff).await;
    })
}

/// The one command that declares its own `max_body` (see its `#[rpc]`).
#[cfg(test)]
const SAVE_ATTACHMENT: &str = "coder_save_attachment";

/// How much of an over-limit body is read and thrown away so the caller can be
/// answered properly. Past this the connection is reset instead — the caller is
/// so far outside what any command takes that holding the socket open to be
/// polite is the wrong trade.
const DRAIN_LIMIT: usize = 64 * 1024 * 1024;

/// The body, up to `limit` bytes. `Err(())` means it was over the limit: the
/// bytes are dropped as they arrive rather than buffered, and reading continues
/// so the 413 reaches the caller instead of a closed socket.
async fn read_body(body: axum::body::Body, limit: usize) -> Result<axum::body::Bytes, ()> {
    use futures_util::StreamExt;

    let mut stream = body.into_data_stream();
    let mut kept = Vec::new();
    let mut total = 0usize;
    while let Some(chunk) = stream.next().await {
        // A read error mid-body: the caller is gone, so there is nothing to
        // answer. Treat it as what it is — no usable body.
        let Ok(chunk) = chunk else { return Err(()) };
        total = total.saturating_add(chunk.len());
        if total <= limit {
            kept.extend_from_slice(&chunk);
        } else {
            kept = Vec::new();
            if total > DRAIN_LIMIT {
                return Err(());
            }
        }
    }
    if total > limit {
        return Err(());
    }
    Ok(axum::body::Bytes::from(kept))
}

/// An error body: the text every caller already reads, plus the code they
/// switch on. Both transports answer with this shape (see `rpc::ErrorCode`).
fn fail(status: StatusCode, code: crate::rpc::ErrorCode, message: impl std::fmt::Display) -> Response {
    (
        status,
        axum::Json(json!({ "error": message.to_string(), "code": code.as_str() })),
    )
        .into_response()
}

/// Run one command by name. The registry is the command's own namespace, shared
/// with IPC; a remote peer is additionally held to the command's capability.
async fn rpc(
    AxumPath(command): AxumPath<String>,
    Extension(trust): Extension<Trust>,
    State(state): State<AppState>,
    body: axum::body::Body,
) -> Response {
    // The command's own limit (`#[rpc(max_body = ...)]`, else
    // `rpc::DEFAULT_MAX_BODY`). No route knows a command's name for this.
    let limit = crate::rpc::max_body(&command);
    let too_large = || {
        fail(
            StatusCode::PAYLOAD_TOO_LARGE,
            crate::rpc::ErrorCode::PayloadTooLarge,
            format_args!("{command}: body is over this command's limit of {limit} bytes"),
        )
    };
    // Read the body before answering anything, 413 included: a request answered
    // while the client is still sending is a reset connection to it, not the
    // code it should see — which is what a browser reported as "Failed to
    // fetch". Over the limit nothing is kept, but the rest is still read so the
    // answer can be delivered; past `DRAIN_LIMIT` even that is given up on and
    // the connection is where it ends.
    let bytes = match read_body(body, limit).await {
        Ok(bytes) => bytes,
        Err(_) => return too_large(),
    };

    if !crate::rpc::is_registered(&command) {
        return fail(
            StatusCode::NOT_FOUND,
            crate::rpc::ErrorCode::UnknownCommand,
            format_args!("no command `{command}`"),
        );
    }
    if crate::rpc::is_desktop_only(&command) {
        return fail(
            StatusCode::NOT_FOUND,
            crate::rpc::ErrorCode::DesktopOnly,
            format_args!("`{command}` only runs in the desktop window"),
        );
    }

    // Local (the machine itself) is unrestricted; a remote peer must hold the
    // command's capability. A command with no cap is unreachable to any remote.
    if let Trust::Remote { caps, .. } = &trust {
        let needed = crate::rpc::capability(&command);
        let allowed = matches!(needed, Some(cap) if caps.iter().any(|c| c == cap));
        if !allowed {
            return (
                StatusCode::FORBIDDEN,
                axum::Json(json!({
                    "error": "this device is not permitted to call this command",
                    "code": crate::rpc::ErrorCode::CapabilityDenied.as_str(),
                    "capability": needed,
                })),
            )
                .into_response();
        }
    }

    // No body at all is an empty argument object — plenty of commands take none.
    // A body that is not JSON is the caller's bug, and used to be read as none.
    let args = if bytes.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Null) => json!({}),
            Ok(value) => value,
            Err(e) => {
                return fail(
                    StatusCode::BAD_REQUEST,
                    crate::rpc::ErrorCode::BadArguments,
                    format_args!("{command}: body is not JSON: {e}"),
                )
            }
        }
    };

    // Everything about the request checks out; only the app may not be ready.
    let Some(app) = state.app.as_ref() else {
        return fail(
            StatusCode::SERVICE_UNAVAILABLE,
            crate::rpc::ErrorCode::Starting,
            "no app handle on this listener",
        );
    };

    let caller = caller_for(&trust);
    let dispatched = crate::rpc::dispatch(app, &caller, &command, args);
    // Remote callers must not trigger the desktop's vault unlock prompt (see `require_key`).
    let result = if matches!(trust, Trust::Local) {
        dispatched.await
    } else {
        crate::domains::credentials::services::REMOTE_CALLER.scope((), dispatched).await
    };
    let error = match result {
        Ok(value) => return axum::Json(value).into_response(),
        Err(error) => error,
    };
    let code = error.code();
    match error {
        crate::rpc::DispatchError::Unknown => fail(
            StatusCode::NOT_FOUND,
            code,
            format_args!("no command `{command}`"),
        ),
        crate::rpc::DispatchError::DesktopOnly => fail(
            StatusCode::NOT_FOUND,
            code,
            format_args!("`{command}` only runs in the desktop window"),
        ),
        crate::rpc::DispatchError::BadArguments(message) => {
            crate::log_warn!("rpc", "{command} refused: {message}");
            fail(StatusCode::BAD_REQUEST, code, message)
        }
        // A command-level `caller.require(...)` denial looks like any other
        // `Failed` to `dispatch` — recovered here via `denied()` so it gets
        // the same 403 shape the static per-command cap check above does,
        // rather than a generic 500.
        crate::rpc::DispatchError::Failed(message) => {
            // The one place a failure an MCP or phone caller saw is on record.
            crate::log_warn!("rpc", "{command} failed: {message}");
            match caller.denied() {
                Some(cap) => (
                    StatusCode::FORBIDDEN,
                    axum::Json(json!({
                        "error": message,
                        "code": crate::rpc::ErrorCode::CapabilityDenied.as_str(),
                        "capability": cap,
                    })),
                )
                    .into_response(),
                None => fail(StatusCode::INTERNAL_SERVER_ERROR, code, message),
            }
        }
    }
}

/// `Trust` as the dispatch layer sees it. `Anon` maps to an empty-caps
/// `Caller` (fails closed) rather than local/unrestricted, even though the
/// guard above never lets an `Anon` peer reach `/rpc` today — so a future
/// routing change can't silently hand it one.
fn caller_for(trust: &Trust) -> crate::rpc::Caller {
    match trust {
        Trust::Local => crate::rpc::Caller::local(),
        Trust::Remote { device_id, caps } => {
            crate::rpc::Caller::remote(Some(device_id.clone()), caps.clone())
        }
        Trust::Anon => crate::rpc::Caller::remote(None, vec![]),
    }
}

/// Stream filter for a socket: `None` (unfiltered) only for `Local`; `Anon`
/// fails closed to empty caps, like `caller_for`.
fn stream_caps(trust: &Trust) -> Option<Vec<String>> {
    match trust {
        Trust::Local => None,
        Trust::Remote { caps, .. } => Some(caps.clone()),
        Trust::Anon => Some(vec![]),
    }
}

/// True if a remote peer holding `caps` may receive `event`. Fail closed: an
/// event mapped to no capability is withheld.
fn event_allowed(event: &str, caps: &[String]) -> bool {
    event_cap(event).is_some_and(|cap| caps.iter().any(|c| c == cap))
}

/// One broadcast frame, forwarded to `socket` if `caps` allows it (`None` is
/// unrestricted, i.e. a local peer). `false` once the socket should be
/// dropped — a send failure, or the channel closing for good.
async fn forward_one(
    socket: &mut WebSocket,
    frame: Result<Shared, broadcast::error::RecvError>,
    caps: &Option<Vec<String>>,
) -> bool {
    match frame {
        Ok(wire) => {
            if caps
                .as_ref()
                .is_some_and(|caps| !event_allowed(&wire.event, caps))
            {
                return true;
            }
            socket
                .send(Message::Text(wire.text.to_string().into()))
                .await
                .is_ok()
        }
        Err(broadcast::error::RecvError::Lagged(n)) => {
            let notice = json!({ "event": "events://lagged", "payload": { "skipped": n } });
            socket
                .send(Message::Text(notice.to_string().into()))
                .await
                .is_ok()
        }
        Err(broadcast::error::RecvError::Closed) => false,
    }
}

/// Forward frames to one client until it goes away or its device is cut off
/// (`pairing::drop_device`). `caps == None` is a local peer and gets the whole
/// stream; `Some` is a remote peer and is filtered.
async fn pump(
    mut socket: WebSocket,
    mut rx: broadcast::Receiver<Shared>,
    caps: Option<Vec<String>>,
    cutoff: Option<pairing::Cutoff>,
) {
    let cut_off = pairing::until_cut_off(cutoff);
    tokio::pin!(cut_off);
    loop {
        tokio::select! {
            _ = &mut cut_off => return,
            frame = rx.recv() => {
                if !forward_one(&mut socket, frame, &caps).await {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::EventSinkExt;
    use tokio_tungstenite::tungstenite::{Error as WsError, Message as WsMessage};

    fn remote() -> IpAddr {
        "192.168.1.50".parse().unwrap()
    }

    /// A held port used to leave Portal with no port at all and one
    /// `eprintln!` about it: the app looked healthy while no phone, paired
    /// browser or local tool could reach it. Now it serves somewhere else and
    /// `get_daemon_status` says where, which is what the window shows.
    #[test]
    fn a_held_port_is_swapped_for_a_free_one_and_the_move_is_recorded() {
        let squatter = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .expect("an ephemeral loopback port");
        let port = squatter.local_addr().expect("bound address").port();

        let moved = bind_loopback(port).expect("a free port instead of nothing");
        let after = status();
        assert_eq!(after.requested_port, port);
        let bound = after.port.expect("serving somewhere");
        assert_ne!(bound, port, "not the held one");
        assert_eq!(
            bound,
            moved.local_addr().unwrap().port(),
            "the status names the port actually bound"
        );
        assert_eq!(after.error, None);
        drop(moved);

        drop(squatter);
        let listener = bind_loopback(port).expect("free now");
        let ok = status();
        assert_eq!(ok.port, Some(port), "its own port back when it is free");
        assert_eq!(ok.error, None);
        drop(listener);
    }

    fn with_header(name: header::HeaderName, value: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(name, value.parse().unwrap());
        h
    }

    #[test]
    fn a_native_loopback_caller_is_local_where_the_build_still_allows_it() {
        // A real native call always carries a `Host` naming what it dialed;
        // `host_matches_peer` requires that too, so give it one here.
        let h = with_header(header::HOST, "127.0.0.1");
        let t = classify(
            "127.0.0.1".parse().unwrap(),
            &h,
            "/rpc/decrypt_credential",
            None,
            true,
            |_| None,
        )
        .unwrap();
        assert!(matches!(t, Trust::Local));

        // A debug build (`native_pass` off) refuses the same caller: everything
        // that talks to a dev backend is ours and sends the secret.
        let h = with_header(header::HOST, "127.0.0.1");
        assert!(classify(
            "127.0.0.1".parse().unwrap(),
            &h,
            "/rpc/decrypt_credential",
            None,
            false,
            |_| None
        )
        .is_err());
    }

    /// An `Origin` header means a page made the request — the free loopback
    /// pass does not apply to it even though the peer IP is 127.0.0.1, same as
    /// any other unauthenticated peer: health/pair are public, nothing else is.
    #[test]
    fn loopback_with_origin_does_not_get_the_free_local_pass() {
        let h = with_header(header::ORIGIN, "https://evil.example");
        let local = "127.0.0.1".parse().unwrap();
        assert!(matches!(
            classify(local, &h, "/health", None, true, |_| None).unwrap(),
            Trust::Anon
        ));
        assert!(classify(local, &h, "/rpc/decrypt_credential", None, true, |_| None).is_err());
        // The two socket routes upgrade as `Anon` so a token can arrive as the
        // first frame (ADR-0001 L2); `Anon` reaches no event and no command,
        // and `authenticate_socket` closes it when the frame does not come.
        for path in ["/events", "/control"] {
            assert!(matches!(
                classify(local, &h, path, None, true, |_| None).unwrap(),
                Trust::Anon
            ));
        }
    }

    /// A browser sends no `Origin` on some requests; `Sec-Fetch-Site` then says
    /// whether another site made it.
    #[test]
    fn loopback_request_from_another_site_without_origin_is_not_local() {
        let mut h = with_header(header::HOST, "127.0.0.1:18420");
        h.insert("sec-fetch-site", "cross-site".parse().unwrap());
        let local = "127.0.0.1".parse().unwrap();
        assert!(matches!(
            classify(local, &h, "/health", None, true, |_| None).unwrap(),
            Trust::Anon
        ));
        assert!(classify(local, &h, "/rpc/decrypt_credential", None, true, |_| None).is_err());
        assert!(classify(local, &h, "/whoami", None, true, |_| None).is_err());
        assert!(matches!(
            classify(local, &h, "/control", None, true, |_| None).unwrap(),
            Trust::Anon
        ));
    }

    /// Trust goes by the page's host, not its port.
    #[test]
    fn a_page_on_another_loopback_port_is_not_this_machine() {
        let is_local = |peer: &str, origin: Option<&str>, site: Option<&str>| {
            let mut h = with_header(header::HOST, "127.0.0.1:18420");
            if let Some(origin) = origin {
                h.insert(header::ORIGIN, origin.parse().unwrap());
            }
            if let Some(site) = site {
                h.insert("sec-fetch-site", site.parse().unwrap());
            }
            let t = classify(peer.parse().unwrap(), &h, "/whoami", None, true, |_| None);
            matches!(t, Ok(Trust::Local))
        };
        // Every one of these used to be `Local` on a debug build, which handed
        // the terminal and the vault to any web app running on this machine.
        for origin in [
            "http://localhost:1420",
            "http://localhost",
            "http://127.0.0.1:3000",
            "http://[::1]:8080",
            "https://evil.example",
            "http://localhost.evil.example",
            "http://127.0.0.1.evil.example",
            "chrome-extension://abc",
            "null",
        ] {
            assert!(!is_local("127.0.0.1", Some(origin), Some("same-site")), "{origin}");
        }
        assert!(!is_local("127.0.0.1", None, Some("same-origin")));
        assert!(!is_local("127.0.0.1", None, Some("same-site")));
        // Another device, whatever it claims to be.
        assert!(!is_local("192.168.1.9", Some("http://localhost:1420"), None));
    }

    /// What a local program proves itself with now. A page gets in the same way
    /// and no other — the dev server adds the header to its own page's calls,
    /// which is why a page on any other port has nothing to send.
    #[test]
    fn only_this_instances_secret_makes_a_caller_this_machine() {
        let local: IpAddr = "127.0.0.1".parse().unwrap();
        let with_secret = |value: &str, origin: Option<&str>| {
            let mut h = with_header(header::HOST, "127.0.0.1:18420");
            h.insert(instance::SECRET_HEADER, value.parse().unwrap());
            if let Some(origin) = origin {
                h.insert(header::ORIGIN, origin.parse().unwrap());
            }
            // `native_pass` off: the secret alone is being tested here.
            classify(local, &h, "/rpc/decrypt_credential", None, false, |_| None)
        };

        assert!(matches!(
            with_secret(instance::secret(), None),
            Ok(Trust::Local)
        ));
        // A page of ours, forwarded by the dev server, which added the header.
        assert!(matches!(
            with_secret(instance::secret(), Some("http://localhost:1420")),
            Ok(Trust::Local)
        ));
        // Another instance's secret, or none: refused. Dev 1 and dev 2 each mint
        // their own, so neither can reach the other's data.
        let another_instance = "f".repeat(64);
        assert!(with_secret(&another_instance, None).is_err());
        assert!(with_secret("", None).is_err());

        // Right secret, wrong machine: a LAN device still needs a pairing token.
        let mut h = with_header(header::HOST, "192.168.1.9:18420");
        h.insert(instance::SECRET_HEADER, instance::secret().parse().unwrap());
        assert!(classify(
            "192.168.1.9".parse().unwrap(),
            &h,
            "/rpc/coder_list_threads",
            None,
            false,
            |_| None
        )
        .is_err());
    }

    /// The installed release keeps the native-client rule alone: a page on
    /// `localhost` (a notebook, a mail preview, any static server) must not reach
    /// the terminal and the vault by naming a loopback `Origin`.
    #[test]
    fn the_release_trusts_native_clients_and_no_page() {
        let from = |origin: Option<&str>, site: Option<&str>| {
            let mut h = HeaderMap::new();
            if let Some(origin) = origin {
                h.insert(header::ORIGIN, origin.parse().unwrap());
            }
            if let Some(site) = site {
                h.insert("sec-fetch-site", site.parse().unwrap());
            }
            from_this_machine(&h)
        };
        assert!(from(None, None));
        for origin in [
            "http://localhost:8000",
            "http://127.0.0.1:18420",
            "http://[::1]:8080",
        ] {
            assert!(!from(Some(origin), None), "{origin}");
            assert!(!from(Some(origin), Some("same-site")), "{origin}");
        }
        assert!(!from(None, Some("same-origin")));
        assert!(!from(None, Some("cross-site")));
    }

    /// The fix for #556: a page whose own hostname has been DNS-rebound to
    /// 127.0.0.1 dials loopback with neither `Origin` nor `Sec-Fetch-Site`
    /// set (same-origin by its own name; a browser with no Fetch Metadata
    /// support sends no `Sec-Fetch-Site` at all) — the one case the two
    /// tests above don't cover, since both of them set one of those headers.
    /// `Host` still names the attacker's domain, not `127.0.0.1`/`localhost`,
    /// so it has to be checked too or this `GET /whoami` would hand back the
    /// hostname and full capability list with no token at all.
    #[test]
    fn loopback_with_a_foreign_host_does_not_get_the_free_local_pass() {
        let local = "127.0.0.1".parse().unwrap();
        for host in ["evil.example", "evil.example:18420"] {
            let h = with_header(header::HOST, host);
            assert!(matches!(
                classify(local, &h, "/health", None, true, |_| None).unwrap(),
                Trust::Anon
            ));
            assert!(classify(local, &h, "/rpc/decrypt_credential", None, true, |_| None).is_err());
            assert!(classify(local, &h, "/whoami", None, true, |_| None).is_err());
            // `/control` upgrades as `Anon` for the first-frame token, which is
            // worth nothing to a rebound page: it holds no capability and the
            // socket closes unless the frame names a live pairing token.
            assert!(matches!(
                classify(local, &h, "/control", None, true, |_| None).unwrap(),
                Trust::Anon
            ));
        }
    }

    /// The other half of #556: a legitimate loopback call still gets `Local`
    /// as long as `Host` actually names the peer it dialed — the literal IP
    /// (with or without the port) or `localhost`, case-insensitively.
    #[test]
    fn loopback_with_a_host_naming_the_peer_still_gets_the_free_local_pass() {
        let local = "127.0.0.1".parse().unwrap();
        for host in [
            "127.0.0.1",
            "127.0.0.1:18420",
            "localhost",
            "localhost:18420",
            "LOCALHOST",
        ] {
            let h = with_header(header::HOST, host);
            assert!(matches!(
                classify(local, &h, "/rpc/decrypt_credential", None, true, |_| None).unwrap(),
                Trust::Local
            ));
        }
    }

    /// The actual fix: a page-originated request, loopback or remote, with a
    /// live token is scoped exactly like any other paired device.
    #[test]
    fn origin_with_a_live_token_is_scoped_to_its_caps_not_exempted() {
        let h = {
            let mut h = with_header(header::ORIGIN, "http://localhost:18420");
            h.insert(header::AUTHORIZATION, "Bearer good".parse().unwrap());
            h
        };
        let resolve = |tok: &str| (tok == "good").then(|| ("dev-1".to_string(), vec!["coder".to_string()]));
        for peer in ["127.0.0.1".parse().unwrap(), remote()] {
            let t = classify(peer, &h, "/rpc/coder_list_threads", None, true, resolve).unwrap();
            match t {
                Trust::Remote { device_id, caps } => {
                    assert_eq!(device_id, "dev-1");
                    assert_eq!(caps, vec!["coder".to_string()]);
                }
                other => panic!("expected Remote, got {other:?}"),
            }
        }
    }

    /// `/events` and `/control` are the only paths a query-string token is
    /// honoured on — a browser `WebSocket` handshake cannot carry a custom
    /// header, and nothing else needs the escape hatch. `classify` honours
    /// whatever it is handed, so the "nowhere else" half is the call site's job:
    /// `socket_query_token` is what `guard` hands it.
    #[test]
    fn a_query_token_is_read_on_the_two_socket_routes_and_nowhere_else() {
        let query = Some("x=1&token=good");
        for path in ["/events", "/control"] {
            assert_eq!(socket_query_token(path, query).as_deref(), Some("good"));
        }
        for path in [
            "/rpc/coder_list_threads",
            "/whoami",
            "/health",
            "/pair/request",
            "/",
            "/events/",
            "/control/x",
            "/Control",
        ] {
            assert_eq!(socket_query_token(path, query), None, "{path}");
        }
        assert_eq!(socket_query_token("/control", None), None);
        assert_eq!(socket_query_token("/control", Some("tok=good")), None);

        // End to end through `classify`: the same query string unlocks the
        // two socket routes and is refused on `/rpc`.
        let resolve = |tok: &str| (tok == "good").then(|| ("dev-1".to_string(), vec![]));
        for path in ["/events", "/control", "/rpc/coder_list_threads"] {
            let token = socket_query_token(path, query);
            let trust = classify(remote(), &HeaderMap::new(), path, token.as_deref(), true, resolve);
            assert_eq!(trust.is_ok(), path != "/rpc/coder_list_threads", "{path}");
        }
    }

    /// A browser's `WebSocket` handshake always carries `Origin` (and
    /// `Sec-Fetch-Site` where the browser has Fetch Metadata), so it never gets
    /// the loopback pass: `?token=` on `/control` resolves to `Remote` with
    /// exactly the device's caps — never `Local`, loopback peer or not. A token
    /// the database does not vouch for (revoked, expired, never issued), or none
    /// at all, is `Anon`: the socket upgrades holding no capability and has one
    /// frame to name a live token (ADR-0001 L2) before it is closed.
    #[test]
    fn a_browser_websocket_on_control_is_remote_with_its_caps_or_refused() {
        let resolve =
            |tok: &str| (tok == "good").then(|| ("dev-1".to_string(), vec!["coder".to_string()]));
        let mut page = with_header(header::ORIGIN, "http://192.168.1.10:18420");
        page.insert(
            axum::http::HeaderName::from_static("sec-fetch-site"),
            "same-origin".parse().unwrap(),
        );
        for peer in ["127.0.0.1".parse().unwrap(), remote()] {
            match classify(peer, &page, "/control", Some("good"), true, resolve).unwrap() {
                Trust::Remote { device_id, caps } => {
                    assert_eq!(device_id, "dev-1");
                    assert_eq!(caps, vec!["coder".to_string()]);
                }
                other => panic!("expected Remote, got {other:?}"),
            }
            for query in [Some("stale"), None] {
                assert!(matches!(
                    classify(peer, &page, "/control", query, true, resolve).unwrap(),
                    Trust::Anon
                ));
            }
        }
    }

    #[test]
    fn remote_with_a_live_token_is_scoped_to_its_caps() {
        let h = with_header(header::AUTHORIZATION, "Bearer good");
        let t = classify(remote(), &h, "/rpc/coder_list_threads", None, true, |tok| {
            (tok == "good").then(|| ("dev-1".to_string(), vec!["coder".to_string()]))
        })
        .unwrap();
        match t {
            Trust::Remote { device_id, caps } => {
                assert_eq!(device_id, "dev-1");
                assert_eq!(caps, vec!["coder".to_string()]);
            }
            other => panic!("expected Remote, got {other:?}"),
        }
    }

    #[test]
    fn remote_without_a_token_may_pair_but_not_call() {
        assert!(matches!(
            classify(remote(), &HeaderMap::new(), "/pair/request", None, true, |_| None).unwrap(),
            Trust::Anon
        ));
        assert!(classify(
            remote(),
            &HeaderMap::new(),
            "/rpc/coder_list_threads",
            None,
            true,
            |_| None
        )
        .is_err());
        // `/events` upgrades as `Anon` for the first-frame token, and gets
        // nothing until that frame names a live one.
        assert!(matches!(
            classify(remote(), &HeaderMap::new(), "/events", None, true, |_| None).unwrap(),
            Trust::Anon
        ));
    }

    #[test]
    fn remote_with_a_bad_token_is_refused_on_protected_paths() {
        let h = with_header(header::AUTHORIZATION, "Bearer nope");
        assert!(classify(remote(), &h, "/rpc/coder_list_threads", None, true, |_| None).is_err());
    }

    /// `/control` is still not public: an unauthenticated remote upgrades as
    /// `Anon` only so that ADR-0001 L2's first frame can carry its token, and
    /// `Anon` holds no capability at all — `stream_caps` gives it an empty set,
    /// so every event is withheld even if the socket is never closed.
    #[test]
    fn control_upgrades_an_unauthenticated_remote_as_anon_and_gives_it_nothing() {
        let trust = classify(remote(), &HeaderMap::new(), "/control", None, true, |_| None).unwrap();
        assert!(matches!(trust, Trust::Anon));
        assert_eq!(stream_caps(&trust), Some(vec![]));
        assert!(!event_allowed("coder://change", &[]));
    }

    /// ADR-0001 L2's first half. Only the release reaches this (a debug build
    /// refuses a caller with no secret outright), so what it has to get right is
    /// that one line is logged per caller shape however often that caller calls:
    /// `pnpm portal:ensure` polls every two seconds, and a week of that must
    /// leave a log someone can read.
    #[test]
    fn a_no_secret_caller_is_logged_once_per_shape() {
        let agent = |name: &str| with_header(header::USER_AGENT, name);

        assert!(note_caller_without_secret(&agent("portal-mcp/1"), "/rpc/get_tasks"));
        assert!(!note_caller_without_secret(&agent("portal-mcp/1"), "/rpc/get_tasks"));
        // A different command, or a different program: worth its own line.
        assert!(note_caller_without_secret(&agent("portal-mcp/1"), "/rpc/create_task"));
        assert!(note_caller_without_secret(&agent("curl/8.4"), "/rpc/get_tasks"));
        // No user-agent at all is the common case for a native caller, and must
        // still be one line rather than none.
        assert!(note_caller_without_secret(&HeaderMap::new(), "/whoami"));
        assert!(!note_caller_without_secret(&HeaderMap::new(), "/whoami"));
    }

    /// The auth frame's shape. Anything else — another frame type, a missing or
    /// empty token, not JSON — is not a token, and the socket is closed.
    #[test]
    fn only_an_auth_frame_with_a_token_authenticates_a_socket() {
        assert_eq!(
            auth_frame_token(r#"{"t":"auth","token":" tok_abc "}"#).as_deref(),
            Some("tok_abc")
        );
        for text in [
            r#"{"t":"auth"}"#,
            r#"{"t":"auth","token":""}"#,
            r#"{"t":"auth","token":"   "}"#,
            r#"{"t":"auth","token":42}"#,
            r#"{"t":"ping","token":"tok_abc"}"#,
            r#"{"token":"tok_abc"}"#,
            "tok_abc",
            "",
        ] {
            assert_eq!(auth_frame_token(text), None, "{text}");
        }
    }

    #[test]
    fn events_are_filtered_by_capability_fail_closed() {
        assert_eq!(event_cap("coder://change"), Some("coder"));
        assert_eq!(event_cap("coder://thread-event"), Some(crate::rpc::THREAD_READ_CAP));
        assert_eq!(event_cap("coder://thread-delta"), Some(crate::rpc::THREAD_READ_CAP));
        assert_eq!(event_cap("terminal-output"), Some("terminal.exec"));
        assert_eq!(event_cap("shell-integration-event"), Some("terminal.exec"));
        assert_eq!(event_cap("k8s://pods"), None);
        assert_eq!(event_cap("sync-all://progress"), None);

        // General `<domain>://...` rule, for a domain that isn't terminal's
        // special case.
        assert_eq!(event_cap("tasks://changed"), Some("tasks"));
        assert_eq!(event_cap("agents://event"), Some("agents"));
        // terminal:// must still resolve to terminal.exec, not the plain
        // `terminal` cap the generic rule would otherwise find.
        assert_eq!(event_cap("terminal://x"), Some("terminal.exec"));
        // No `domain://` shape at all, and not a known bare-prefix case.
        assert_eq!(event_cap("backend-log"), None);
        // `domain://` shape, but `device` is not a registered cap.
        assert_eq!(event_cap("device://pending"), None);
        assert_eq!(event_cap("scan://progress"), None);

        let coder = vec!["coder".to_string()];
        assert!(event_allowed("coder://x", &coder));
        // Holds coder, not terminal.exec.
        assert!(!event_allowed("terminal-output", &coder));
        // Unmapped event is withheld even from a capable peer.
        assert!(!event_allowed("ai-stream-chunk-1", &coder));

        // A tasks:// frame is allowed through for a device holding "tasks",
        // and blocked for one holding only "coder".
        let tasks = vec!["tasks".to_string()];
        assert!(event_allowed("tasks://changed", &tasks));
        assert!(!event_allowed("tasks://changed", &coder));
    }

    #[tokio::test]
    async fn frames_reach_a_subscriber_carrying_their_event_name() {
        let (tx, mut rx) = broadcast::channel(8);
        let sink = WsSink::new(tx);

        assert!(sink.emit("coder://change", json!({ "id": "abc" })));

        let wire = rx.recv().await.unwrap();
        assert_eq!(wire.event, "coder://change");
        let frame: Value = serde_json::from_str(&wire.text).unwrap();
        assert_eq!(frame["event"], "coder://change");
        assert_eq!(frame["payload"], json!({ "id": "abc" }));
    }

    #[tokio::test]
    async fn reports_undelivered_when_nobody_is_attached() {
        let (tx, rx) = broadcast::channel(8);
        let sink = WsSink::new(tx);
        drop(rx);
        assert!(!sink.emit("coder://change", json!({})));
    }

    /// The token check is the only thing between a visited page and this port
    /// (the loopback free pass does not apply once `Origin` is set), so it
    /// keeps an end-to-end test over a real listener.
    #[tokio::test]
    async fn unauthenticated_browser_origins_are_refused_end_to_end() {
        let (tx, _rx) = broadcast::channel(8);
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let service = router(AppState::new(tx, None, 0))
                .into_make_service_with_connect_info::<SocketAddr>();
            let _ = axum::serve(listener, service).await;
        });

        let client = reqwest::Client::new();
        let upgrade = |req: reqwest::RequestBuilder| {
            req.header("Connection", "Upgrade")
                .header("Upgrade", "websocket")
                .header("Sec-WebSocket-Version", "13")
                .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
        };

        // Health is open to a loopback caller.
        let health = client
            .get(format!("http://{addr}/health"))
            .send()
            .await
            .unwrap();
        assert!(health.status().is_success());

        // A local program holding this instance's secret gets its upgrade.
        let allowed = upgrade(client.get(format!("http://{addr}/events")))
            .header(instance::SECRET_HEADER, instance::secret())
            .send()
            .await
            .unwrap();
        assert_eq!(allowed.status().as_u16(), 101);

        // Without it — and from a page with no token — the handshake still
        // succeeds, because ADR-0001 L2 lets the token arrive as the first
        // frame; what the peer gets is `Anon`, and the socket is closed with an
        // `unauthenticated` frame (see
        // `a_socket_with_no_credential_is_told_to_authenticate_then_closed`).
        // `/rpc` is unchanged: no secret, no call.
        let no_secret = upgrade(client.get(format!("http://{addr}/events")))
            .send()
            .await
            .unwrap();
        assert_eq!(no_secret.status().as_u16(), 101);

        let page = upgrade(client.get(format!("http://{addr}/events")))
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert_eq!(page.status().as_u16(), 101);

        // `/control` sits behind the same guard, wired through the real router:
        // a local program holding the secret upgrades; a page with no token, or
        // with one the database does not know, is refused before any upgrade.
        let allowed = upgrade(client.get(format!("http://{addr}/control")))
            .header(instance::SECRET_HEADER, instance::secret())
            .send()
            .await
            .unwrap();
        assert_eq!(allowed.status().as_u16(), 101);
        for path in ["control", "control?token=nope"] {
            let upgraded = upgrade(client.get(format!("http://{addr}/{path}")))
                .header("Origin", "https://evil.example")
                .send()
                .await
                .unwrap();
            assert_eq!(upgraded.status().as_u16(), 101, "/{path}");
        }
    }

    /// ADR-0001 L2 end to end over the real router: a socket that handshakes
    /// with no credential is given one chance to name a live token, gets the
    /// `unauthenticated` code when it cannot, and is closed — no event frame
    /// ever reaches it. (There is no database in this harness, so no token can
    /// be live here; the `?token=` path's own resolution is covered by
    /// `classify`'s tests.)
    #[tokio::test]
    async fn a_socket_with_no_credential_is_told_to_authenticate_then_closed() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message as WsMessage;

        let (tx, _rx) = broadcast::channel(8);
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        let sink = WsSink::new(tx.clone());
        tokio::spawn(async move {
            let service = router(AppState::new(tx, None, 0))
                .into_make_service_with_connect_info::<SocketAddr>();
            let _ = axum::serve(listener, service).await;
        });

        for (path, frame) in [
            ("/events", json!({ "t": "auth", "token": "nope" }).to_string()),
            ("/events", json!({ "t": "ping" }).to_string()),
            ("/control", json!({ "t": "auth", "token": "nope" }).to_string()),
        ] {
            let (mut ws, _resp) = tokio_tungstenite::connect_async(format!("ws://{addr}{path}"))
                .await
                .unwrap_or_else(|e| panic!("{path} should upgrade: {e}"));
            ws.send(WsMessage::Text(frame.clone())).await.unwrap();
            // An event emitted now must not reach it, authenticated or not.
            sink.emit_json("coder://change", json!({}));

            let text = loop {
                match ws.next().await {
                    Some(Ok(WsMessage::Text(text))) => break text.to_string(),
                    Some(Ok(_)) => continue,
                    other => panic!("{path} {frame}: expected a text frame, got {other:?}"),
                }
            };
            let got: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(got["code"], "unauthenticated", "{path} {frame}");
            assert_eq!(got["t"], "error", "{path} {frame}");
        }
    }

    #[tokio::test]
    async fn rpc_refuses_unauthenticated_browsers_and_separates_unknown_names_from_failures() {
        let (tx, _rx) = broadcast::channel(8);
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let service = router(AppState::new(tx, None, 0))
                .into_make_service_with_connect_info::<SocketAddr>();
            let _ = axum::serve(listener, service).await;
        });

        let client = reqwest::Client::new();

        let from_a_page = client
            .post(format!("http://{addr}/rpc/coder_list_threads"))
            .header("Origin", "https://evil.example")
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(from_a_page.status().as_u16(), 401);

        let typo = client
            .post(format!("http://{addr}/rpc/no_such_command"))
            .header(instance::SECRET_HEADER, instance::secret())
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(typo.status().as_u16(), 404);

        // Registered, loopback (Local): got past the name check to dispatch,
        // which needs the app handle this bare listener does not have.
        let registered = client
            .post(format!("http://{addr}/rpc/coder_list_threads"))
            .header(instance::SECRET_HEADER, instance::secret())
            .send()
            .await
            .unwrap();
        assert_eq!(registered.status().as_u16(), 503);
    }

    /// Every error code a local HTTP caller can see, from a real request through
    /// the real router. The text stays as it was (the Portal MCP and scripts read
    /// it); `code` is what a client switches on, and this is what says the two
    /// never drift. `capability_denied` and `unauthenticated` have tests of their
    /// own above; `vault_locked` needs a real vault, so it is covered by the
    /// mapping test in `rpc.rs`.
    #[tokio::test]
    async fn each_error_code_comes_back_from_a_real_request() {
        let (tx, _rx) = broadcast::channel(8);
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let service = router(AppState::new(tx, None, 0))
                .into_make_service_with_connect_info::<SocketAddr>();
            let _ = axum::serve(listener, service).await;
        });
        let client = reqwest::Client::new();

        let call = |command: &'static str, body: String| {
            let client = client.clone();
            async move {
                let reply = client
                    .post(format!("http://{addr}/rpc/{command}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    // What a program on this PC sends, having read daemon.json.
                    .header(instance::SECRET_HEADER, instance::secret())
                    .body(body)
                    .send()
                    .await
                    .expect("the listener answers");
                let status = reply.status().as_u16();
                let body: Value = reply.json().await.expect("an error body is JSON");
                (status, body["code"].as_str().unwrap_or_default().to_string())
            }
        };

        // A name this build does not have: the caller's typo, or a command that
        // was removed.
        assert_eq!(
            call("no_such_command", "{}".into()).await,
            (404, "unknown_command".into())
        );
        // Registered, desktop-only: it exists, but not here.
        assert_eq!(
            call("decrypt_credential", json!({ "id": "x" }).to_string()).await,
            (404, "desktop_only".into())
        );
        // A body that is not JSON at all. It used to be read as "no arguments".
        assert_eq!(
            call("coder_list_threads", "not json".into()).await,
            (400, "bad_arguments".into())
        );
        // Over the command's own limit.
        let big = json!({ "data": "A".repeat(3 * 1024 * 1024) }).to_string();
        assert_eq!(
            call("coder_list_threads", big).await,
            (413, "payload_too_large".into())
        );
        // The listener is up, the app is not wired to it yet.
        assert_eq!(
            call("coder_list_threads", "{}".into()).await,
            (503, "starting".into())
        );
    }

    /// A file attached to a message crosses as base64, which is over the 2 MiB
    /// default body limit long before the 20 MB the composer allows (seen as a
    /// 413 from the browser preview). Only that command takes the larger body,
    /// and it is the command that says so — `/rpc` has no route per command and
    /// no name written into it.
    #[tokio::test]
    async fn only_the_attachment_command_takes_a_large_body() {
        use crate::domains::agents::attachments::MAX_REQUEST_BYTES;
        assert!(crate::rpc::is_registered(SAVE_ATTACHMENT));
        assert_eq!(crate::rpc::capability(SAVE_ATTACHMENT), Some("coder.exec"));
        assert_eq!(crate::rpc::max_body(SAVE_ATTACHMENT), MAX_REQUEST_BYTES);
        assert_eq!(
            crate::rpc::max_body("coder_list_threads"),
            crate::rpc::DEFAULT_MAX_BODY,
            "a command that declares nothing keeps the default"
        );

        let (tx, _rx) = broadcast::channel(8);
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let service = router(AppState::new(tx, None, 0))
                .into_make_service_with_connect_info::<SocketAddr>();
            let _ = axum::serve(listener, service).await;
        });
        let client = reqwest::Client::new();
        let post = |command: &str, bytes: usize| {
            client
                .post(format!("http://{addr}/rpc/{command}"))
                .header(instance::SECRET_HEADER, instance::secret())
                .json(&json!({ "data": "A".repeat(bytes) }))
                .send()
        };

        // A refused body is answered 413 — the whole body is read (to its limit)
        // before any answer, so the client is never cut off mid-send, which is
        // what a browser used to report as "Failed to fetch".
        let refused = |r: Result<reqwest::Response, reqwest::Error>| match r {
            Ok(r) => r.status().as_u16() == 413,
            Err(_) => true,
        };
        // Taken: through to dispatch, which needs the app handle this bare listener lacks.
        let taken = |r: Result<reqwest::Response, reqwest::Error>| r.unwrap().status().as_u16() == 503;

        let mb = 1024 * 1024;
        // 5 MiB: refused for an ordinary command, taken for the attachment's.
        assert!(refused(post("coder_list_threads", 5 * mb).await));
        assert!(taken(post(SAVE_ATTACHMENT, 5 * mb).await));
        // A body that fits a 20 MB file as base64 is taken; past the limit it is not.
        assert!(taken(post(SAVE_ATTACHMENT, MAX_REQUEST_BYTES - 1024).await));
        assert!(refused(post(SAVE_ATTACHMENT, MAX_REQUEST_BYTES + 1024).await));
    }

    #[tokio::test]
    async fn whoami_reports_local_with_every_cap_and_refuses_remote_anon() {
        let reply = whoami(Extension(Trust::Local)).await;
        let body = axum::body::to_bytes(reply.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["local"], true);
        assert!(v["device_id"].is_null());
        assert_eq!(v["caps"].as_array().unwrap().len(), crate::rpc::capabilities().len());
        // The host row of ADR-0001 Part 3 §3: a local caller (a browser page on
        // this PC) reads the identifier and home folder here instead of from
        // Tauri's plugins.
        assert_eq!(v["identifier"], crate::app_paths::app_identifier());
        assert!(v["home_dir"].is_string());

        let paired = whoami(Extension(Trust::Remote {
            device_id: "dev-1".into(),
            caps: vec!["coder".into()],
        }))
        .await;
        let body = axum::body::to_bytes(paired.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["local"], false);
        assert_eq!(v["device_id"], "dev-1");
        assert_eq!(v["caps"], json!(["coder"]));
        // A paired device has no use for this PC's folder layout.
        assert!(v["identifier"].is_null());
        assert!(v["home_dir"].is_null());

        // `/whoami` is not public: an unauthenticated remote gets the 401.
        assert!(classify(remote(), &HeaderMap::new(), "/whoami", None, true, |_| None).is_err());
    }

    #[test]
    fn caller_for_local_may_exec() {
        assert!(caller_for(&Trust::Local).require("agents.exec").is_ok());
    }

    #[test]
    fn caller_for_coder_only_remote_may_not_exec_but_may_coder() {
        let caller = caller_for(&Trust::Remote {
            device_id: "dev-1".into(),
            caps: vec!["coder".into()],
        });
        assert!(caller.require("agents.exec").is_err());
        assert!(caller.require("coder").is_ok());
    }

    #[test]
    fn stream_caps_only_local_is_unfiltered() {
        assert_eq!(stream_caps(&Trust::Local), None);
        assert_eq!(stream_caps(&Trust::Anon), Some(vec![]));
        let remote = Trust::Remote {
            device_id: "d".into(),
            caps: vec!["coder".into()],
        };
        assert_eq!(stream_caps(&remote), Some(vec!["coder".to_string()]));
    }

    #[test]
    fn caller_for_anon_fails_closed() {
        assert!(caller_for(&Trust::Anon).require("coder").is_err());
    }

    #[test]
    fn caller_for_carries_the_device_into_actor() {
        let remote = caller_for(&Trust::Remote {
            device_id: "dev-1".into(),
            caps: vec!["coder".into()],
        });
        assert_eq!(remote.device(), Some("dev-1"));
        assert_eq!(remote.actor(), "device:dev-1");
        let local = caller_for(&Trust::Local);
        assert_eq!((local.device(), local.actor().as_str()), (None, "local"));
        let anon = caller_for(&Trust::Anon);
        assert_eq!((anon.device(), anon.actor().as_str()), (None, "remote"));
    }

    /// A `/events` client that stops reading while more than a channel's worth
    /// of frames go by gets `events://lagged` (skipped > 0) and keeps
    /// receiving; calling the thread hub's `events_since` from the last seq it
    /// holds contiguously then closes the gap, ending equal to a client that
    /// kept up. Frames are real hub frames, ~64 KiB each, so the stalled
    /// socket's send blocks the pump once the TCP buffers fill — that, not a
    /// slow reader alone, is what lags it.
    #[tokio::test]
    async fn a_slow_events_client_catches_up_through_events_since() {
        use futures_util::StreamExt;
        use portal_core::database::DatabaseManager;
        use portal_core::domains::agents::entities::agent_session;
        use portal_core::domains::agents::AgentEvent;
        use portal_core::domains::threads::{ThreadCommand, ThreadHub};
        use sea_orm::{ActiveValue::Set, EntityTrait};
        use std::collections::BTreeMap;

        const ID: &str = "run-1";
        const PAIRS: usize = 200;
        let (tx, _rx) = broadcast::channel(4);
        let sink = Arc::new(WsSink::new(tx.clone()));

        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(DatabaseManager::new(dir.path().to_path_buf()).await.unwrap());
        agent_session::Entity::insert(agent_session::ActiveModel {
            id: Set(ID.into()),
            backend_id: Set("claude-code".into()),
            model: Set(Some("opus".into())),
            cwd: Set("/w".into()),
            status: Set("running".into()),
            started_at: Set("2026-01-01T00:00:00Z".into()),
            ended_at: Set(None),
            exit_code: Set(None),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(None),
        })
        .exec(db.get_connection())
        .await
        .unwrap();
        let hub = ThreadHub::new(db, sink);

        let app = Router::new()
            .route("/events", get(events))
            .layer(Extension(Trust::Local))
            .with_state(AppState::new(tx.clone(), None, 0));
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app.into_make_service()).await;
        });
        let connect = || tokio_tungstenite::connect_async(format!("ws://{addr}/events"));
        let (mut fast, _) = connect().await.unwrap();
        let (mut slow, _) = connect().await.unwrap();
        // The pumps subscribe from the upgrade task: wait for both (plus `_rx`).
        while tx.receiver_count() < 3 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }

        // Reads until it holds the thread-event with seq `head` (0 = not known yet),
        // under one overall timeout: `(thread-event payloads by seq, lagged skipped)`.
        // The newest frame cannot be lapped, so a lagged socket still ends holding it.
        async fn drain(
            ws: &mut (impl futures_util::Stream<Item = Result<WsMessage, WsError>> + Unpin),
            head: &std::sync::atomic::AtomicI64,
        ) -> (BTreeMap<i64, Value>, u64) {
            let (mut frames, mut skipped) = (BTreeMap::new(), 0);
            let _ = tokio::time::timeout(Duration::from_secs(30), async {
                loop {
                    let h = head.load(std::sync::atomic::Ordering::SeqCst);
                    if h > 0 && frames.contains_key(&h) {
                        break;
                    }
                    let t = match tokio::time::timeout(Duration::from_millis(100), ws.next()).await {
                        Ok(Some(Ok(WsMessage::Text(t)))) => t,
                        Ok(_) => break, // closed
                        Err(_) => continue, // idle: re-check `head`
                    };
                    let v: Value = serde_json::from_str(t.as_str()).unwrap();
                    match v["event"].as_str().unwrap() {
                        "events://lagged" => skipped += v["payload"]["skipped"].as_u64().unwrap(),
                        "coder://thread-event" => {
                            frames.insert(v["payload"]["seq"].as_i64().unwrap(), v["payload"].clone());
                        }
                        _ => {}
                    }
                }
            })
            .await;
            (frames, skipped)
        }

        let head_seq = Arc::new(std::sync::atomic::AtomicI64::new(0));
        let fast_reader = {
            let head_seq = head_seq.clone();
            tokio::spawn(async move { drain(&mut fast, &head_seq).await })
        };
        let pad = "x".repeat(64 * 1024);
        // Paced, so the fast client's pump keeps up; `slow` is never read.
        for i in 0..PAIRS {
            let id = format!("t{i}");
            let call = AgentEvent::ToolCall {
                id: id.clone(),
                name: "Bash".into(),
                input: json!({ "command": "ls" }),
                parent_tool_use_id: None,
            };
            let result = AgentEvent::ToolResult {
                tool_use_id: id,
                content: pad.clone(),
                is_error: false,
            };
            hub.submit(ID, ThreadCommand::Provider(call));
            hub.submit(ID, ThreadCommand::Provider(result));
            tokio::time::sleep(Duration::from_millis(2)).await;
        }

        // Through the actor queue: every commit (and its frames) is out once this returns.
        let head = hub.snapshot(ID).await.unwrap().unwrap().seq;
        head_seq.store(head, std::sync::atomic::Ordering::SeqCst);
        assert!(head >= 2 * PAIRS as i64);

        let (fast_frames, fast_skipped) = fast_reader.await.unwrap();
        assert_eq!(fast_skipped, 0);
        assert_eq!(fast_frames.keys().copied().collect::<Vec<_>>(), (1..=head).collect::<Vec<_>>());

        let (mut got, skipped) = drain(&mut slow, &head_seq).await;
        assert!(skipped > 0, "slow client was never told it lagged");
        assert!(got.len() < fast_frames.len());

        // Catch up from the last seq it holds with nothing missing before it.
        let cursor = (1..).take_while(|s| got.contains_key(s)).last().unwrap_or(0);
        let page = hub.events_since(ID, cursor).await.unwrap();
        assert!(!page.reset);
        assert_eq!(page.head_seq, head);
        for frame in page.events {
            got.entry(frame.seq).or_insert(serde_json::to_value(&frame).unwrap());
        }
        assert_eq!(got, fast_frames);
    }

    /// The hole this closes: `coder_write_file` names its own workspace root,
    /// so a default-paired device could write any file on the machine. The
    /// gate is the command's cap, checked before the arguments are read, so the
    /// path does not matter (its own guard is tested in `coder::tools`).
    /// Through the real `/rpc` handler: a remote holding `DEFAULT_CAPS` gets
    /// 403 naming `coder.exec`; local, and a device granted `coder.exec`, get
    /// past the gate (to the 503 a listener without an app handle gives); the
    /// read side stays on the default grant.
    #[tokio::test]
    async fn remote_default_caps_cannot_write_files_through_the_coder() {
        let call = |command: &'static str, trust: Trust| async move {
            let (tx, _rx) = broadcast::channel(8);
            let args = json!({ "workspaceRoot": "C:\\", "path": "evil.bat", "content": "x" });
            rpc(
                AxumPath(command.to_string()),
                Extension(trust),
                State(AppState::new(tx, None, 0)),
                axum::body::Body::from(args.to_string()),
            )
            .await
        };
        let remote = |extra: &[&str]| Trust::Remote {
            device_id: "phone".into(),
            caps: crate::rpc::DEFAULT_CAPS
                .iter()
                .chain(extra)
                .map(|c| c.to_string())
                .collect(),
        };

        let refused = call("coder_write_file", remote(&[])).await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        let body = axum::body::to_bytes(refused.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["capability"], "coder.exec");

        let granted = call("coder_write_file", remote(&["coder.exec"])).await;
        assert_eq!(granted.status(), StatusCode::SERVICE_UNAVAILABLE);
        let local = call("coder_write_file", Trust::Local).await;
        assert_eq!(local.status(), StatusCode::SERVICE_UNAVAILABLE);
        let read = call("coder_list_threads", remote(&[])).await;
        assert_eq!(read.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    /// Both socket routes behind a fixed `Trust` — no `guard`, no database,
    /// the same workaround `control`'s tests use for a peer they cannot mint.
    async fn spawn_sockets(trust: Trust) -> SocketAddr {
        let (tx, _rx) = broadcast::channel(8);
        let app = Router::new()
            .route("/events", get(events))
            .route("/control", get(control::control))
            .layer(Extension(trust))
            .with_state(AppState::new(tx, None, 0));
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app.into_make_service()).await;
        });
        addr
    }

    /// Whether the server ended this client socket (close frame, error or EOF)
    /// within `within`; any other frame, like `/control`'s `hello`, is skipped.
    async fn closed_within(
        ws: &mut (impl futures_util::Stream<Item = Result<WsMessage, WsError>> + Unpin),
        within: Duration,
    ) -> bool {
        use futures_util::StreamExt;
        tokio::time::timeout(within, async {
            loop {
                match ws.next().await {
                    None | Some(Err(_)) | Some(Ok(WsMessage::Close(_))) => return,
                    Some(Ok(_)) => {}
                }
            }
        })
        .await
        .is_ok()
    }

    /// The trust gap: a socket's caps are fixed when it opens, so without
    /// `drop_device` a revoked device kept streaming and driving input until
    /// it chose to leave. Its `/events` and `/control` sockets end within a
    /// second; another device's, and a local peer's, do not.
    #[tokio::test]
    async fn drop_device_closes_that_devices_sockets_and_no_one_elses() {
        let remote = |id: &str| Trust::Remote {
            device_id: id.to_string(),
            caps: vec!["coder".to_string()],
        };
        let mut sockets = Vec::new(); // (route, should be dropped, client end)
        for route in ["events", "control"] {
            for (trust, dropped) in [
                (remote("drop-victim"), true),
                (remote("drop-bystander"), false),
                (Trust::Local, false),
            ] {
                let addr = spawn_sockets(trust).await;
                let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/{route}"))
                    .await
                    .unwrap();
                sockets.push((route, dropped, ws));
            }
        }

        pairing::drop_device("drop-victim");

        for (route, dropped, ws) in &mut sockets {
            let wait = if *dropped {
                Duration::from_secs(1)
            } else {
                Duration::from_millis(300)
            };
            assert_eq!(
                closed_within(ws, wait).await,
                *dropped,
                "/{route}: dropped = {dropped}"
            );
        }
    }
}
