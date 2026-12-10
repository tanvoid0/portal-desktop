//! `AgentBackend` for the real `claude` CLI, spawned as a subprocess SDK host
//! (`-p --input-format stream-json --output-format stream-json
//! --include-partial-messages`), confirmed against the installed CLI (v2.1.317):
//! one JSON object per stdout line, multi-turn over one process via stdin,
//! `control_request`/`interrupt` aborts a turn without ending the session.
//!
//! ## Permissions
//!
//! `--permission-prompt-tool` doesn't exist and `--permission-mode manual`
//! alone just auto-denies anything that would prompt — headless `-p` mode has
//! no terminal to ask. The actual ask-back channel is Claude Code's
//! `PermissionRequest` **hook**, installed as an `http` hook (not a
//! subprocess hook, matching `agent-monitor`'s `permission-relay.js`): Claude
//! Code itself POSTs the tool name/input to a URL and blocks for the JSON
//! decision. So each run gets its own ephemeral axum listener
//! (`spawn_permission_hook`) and a per-run `--settings` file pointing the
//! hook at it — verified end to end against the real CLI (Write + Bash both
//! correctly held for and obeyed an http-hook decision).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use axum::extract::{Path, State};
use axum::Json;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{mpsc::UnboundedSender, oneshot, Mutex};

use crate::process_ext::NoWindowExt;

use super::backend::{
    AgentBackend, BackendModel, EffortOption, PermissionModeOption, ProviderCapabilities, RunControl,
    StartParams,
};
use super::events::{AgentEvent, RateLimitWindow};
use super::cli_status::{self, BackendStatus};
use super::process;

/// How long an unanswered permission prompt stays open before the hook
/// replies with "no decision" (Claude Code then auto-denies — headless has no
/// terminal to fall through to). Mirrors `permission-relay.js`'s `HOLD_MS`.
const PERMISSION_HOLD: Duration = Duration::from_secs(300);

/// How long a `control_request` may go unanswered.
const CONTROL_TIMEOUT: Duration = Duration::from_secs(10);

/// The launch flag calls the ask-first mode `manual`; the CLI reports and takes `default`
/// over stream-json. `manual` everywhere on our side.
const ASK_MODE: &str = "manual";
const ASK_MODE_WIRE: &str = "default";

pub struct ClaudeCodeBackend;

#[async_trait]
impl AgentBackend for ClaudeCodeBackend {
    fn id(&self) -> &'static str {
        "claude-code"
    }

    fn display_name(&self) -> &'static str {
        "Claude Code"
    }

    async fn detect(&self) -> bool {
        which::which("claude").is_ok()
    }

    /// `claude --version` and `claude auth status` (JSON), neither of which calls the model.
    async fn status(&self) -> BackendStatus {
        let mut status = cli_status::probe(
            self.id(),
            self.display_name(),
            which::which("claude").ok(),
            &["--version"],
            "Not found. Install Claude Code (https://claude.com/claude-code).",
        )
        .await;
        if let Some(path) = status.path.clone() {
            let bin = PathBuf::from(path);
            if let Some(text) = cli_status::run_stdout(&bin, &["auth", "status"]).await {
                (status.signed_in, status.auth_method) = cli_status::parse_claude_auth(&text);
            }
            if status.signed_in == Some(false) {
                status.hint = Some("Signed out. Run `claude auth login` in a terminal.".into());
            }
        }
        status
    }

    async fn list_models(&self) -> Vec<BackendModel> {
        // ponytail: the CLI's aliases, each "the latest of that family"; the picker also
        // takes a typed id. The `initialize` control reply lists every model, at the cost
        // of a CLI start (~2 s).
        [("opus", "Opus"), ("fable", "Fable"), ("sonnet", "Sonnet"), ("haiku", "Haiku")]
            .map(|(id, label)| BackendModel {
                id: id.into(),
                label: label.into(),
            })
            .into()
    }

    /// Checked against CLI 2.1.333. Not listed: `bypassPermissions`, which the CLI refuses
    /// to switch to unless it was launched with permission checks off.
    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            permission_modes: vec![
                PermissionModeOption::new(ASK_MODE, "Ask", "Ask before edits and commands", false),
                PermissionModeOption::new(
                    "acceptEdits",
                    "Accept edits",
                    "Edit files without asking",
                    true,
                ),
                PermissionModeOption::new("plan", "Plan", "Read and plan, change nothing", false),
            ],
            model_switch: true,
            // Measured on the CLI (2.1.333): a user line written to stdin mid-turn is folded
            // into the running turn (one `result`), not run as a second turn.
            steer: true,
            // Measured on the CLI (2.1.333): `@"<path>"` in the prompt is expanded in place
            // (an image reaches the model as an image), a file outside `cwd` included, but a
            // `Read` of one is refused unless its folder is `--add-dir`ed (see `start`).
            attachments: true,
            // Each turn's `result` carries the size of the last model call and the window.
            context_usage: true,
            efforts: [
                ("low", "Low"),
                ("medium", "Medium"),
                ("high", "High"),
                ("xhigh", "Extra high"),
                ("max", "Max"),
            ]
            .map(|(id, label)| EffortOption {
                id: id.into(),
                label: label.into(),
            })
            .into(),
            ..ProviderCapabilities::cli()
        }
    }

    async fn start(
        &self,
        params: StartParams,
        events_tx: UnboundedSender<AgentEvent>,
    ) -> Result<Box<dyn RunControl>, String> {
        which::which("claude")
            .map_err(|_| "`claude` CLI not found on PATH. Install Claude Code.".to_string())?;

        // An agent edits the tree it runs in; refuse mid-move (two-way, like
        // the coder tools) before any hook listener or settings file exists.
        crate::domains::projects::move_lock::ensure_unlocked(std::path::Path::new(&params.cwd))?;

        let run_id = uuid::Uuid::new_v4().to_string();
        let (hook_port, hook_token, pending, shutdown_tx) =
            spawn_permission_hook(events_tx.clone()).await?;
        let settings_path = write_hook_settings(&run_id, hook_port, &hook_token)?;
        // Removed on every exit path below — spawn failure, an early `?`
        // return, or (moved into the stdout pump) a normal run end.
        let settings_guard = TempSettingsFile(settings_path.clone());

        // npm's `claude` shim is a `.cmd`, which `CreateProcess` can't run
        // directly — go through `cmd.exe` on Windows (the `which` call above
        // confirmed `claude` is on PATH either way).
        let mut cmd = if cfg!(target_os = "windows") {
            let mut c = tokio::process::Command::new("cmd");
            c.arg("/C").arg("claude");
            c
        } else {
            tokio::process::Command::new("claude")
        };
        // Empty means the caller wants the backend's own default (every
        // caller so far sets this explicitly — agents' launcher "manual",
        // coder "acceptEdits"/"bypassPermissions" per its own permission
        // mode). The hook relay above is always wired via `--settings`
        // either way; whether the CLI actually calls into it depends on
        // this mode — "bypassPermissions" skips permission checks outright
        // (no hook calls), "acceptEdits" still asks for anything but file
        // edits, "manual" asks for everything the CLI itself considers
        // gate-worthy — the CLI still auto-accepts some Bash subcommands via
        // its own internal "known-safe" fast-path before the hook relay or
        // this mode get a say (QA-125, confirmed not fixable from here).
        let permission_mode = if params.permission_mode.is_empty() {
            ASK_MODE
        } else {
            params.permission_mode.as_str()
        };
        cmd.no_window();
        cmd.current_dir(&params.cwd)
            .arg("-p")
            .arg("--input-format")
            .arg("stream-json")
            .arg("--output-format")
            .arg("stream-json")
            .arg("--verbose")
            .arg("--include-partial-messages")
            .arg("--permission-mode")
            .arg(permission_mode)
            .arg("--settings")
            .arg(&settings_path);
        if params.isolate_settings {
            // `--settings` merges with the user's real settings files rather
            // than replacing them, so a global `PreToolUse` hook would fire
            // alongside the per-run one above (double permission prompt).
            // Loading no sources at all still leaves `--settings` and any
            // admin-managed policy settings in effect. Coder opts out: it
            // needs the user's real `~/.claude/settings.json` and project
            // `CLAUDE.md` loaded, same as a `claude` run by hand.
            cmd.arg("--setting-sources").arg("");
        }
        if let Some(model) = params.model.as_deref().filter(|m| !m.trim().is_empty()) {
            cmd.arg("--model").arg(model);
        }
        if let Some(effort) = &params.effort {
            cmd.arg("--effort").arg(effort);
        }
        for dir in &params.add_dirs {
            cmd.arg("--add-dir").arg(dir);
        }
        if let Some(sid) = &params.resume_session_id {
            cmd.arg("--resume").arg(sid);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to spawn claude: {e}"))?;
        let mut stdin = child.stdin.take().ok_or("claude produced no stdin")?;
        let stdout = child.stdout.take().ok_or("claude produced no stdout")?;
        let mut stderr = child.stderr.take().ok_or("claude produced no stderr")?;

        write_user_line(&mut stdin, &params.prompt).await?;

        let stdin = Arc::new(Mutex::new(stdin));
        let child = Arc::new(Mutex::new(child));
        // Set by `kill()` so the pump task below can tell "we asked for this"
        // apart from "claude died on its own" when deciding whether a silent
        // exit deserves its stderr surfaced.
        let killed = Arc::new(AtomicBool::new(false));
        let controls: ControlMap = Arc::default();

        // Captured in full (rather than drained and discarded) so a run that
        // dies before emitting anything can still tell the caller why —
        // coder's old one-shot path depended on exactly this for its
        // "claude failed: {stderr}" error.
        let (stderr_tx, stderr_rx) = oneshot::channel::<String>();
        tokio::spawn(async move {
            let mut buf = String::new();
            let _ = stderr.read_to_string(&mut buf).await;
            let _ = stderr_tx.send(buf);
        });

        {
            let events_tx = events_tx.clone();
            let child = Arc::clone(&child);
            let killed = Arc::clone(&killed);
            let controls = Arc::clone(&controls);
            tokio::spawn(async move {
                // Dropped at the end of this task — i.e. once the run is
                // over — regardless of which branch below gets there.
                let _settings_guard = settings_guard;
                let mut lines = BufReader::new(stdout).lines();
                let mut subagent_ids: HashSet<String> = HashSet::new();
                let mut any_event = false;
                let mut last_mode = None;
                loop {
                    match lines.next_line().await {
                        Ok(Some(line)) => {
                            let line = line.trim();
                            if line.is_empty() {
                                continue;
                            }
                            let Ok(event) = serde_json::from_str::<Value>(line) else {
                                continue; // non-JSON line on a stream-json stream
                            };
                            if settle_control(&event, &controls) {
                                continue;
                            }
                            for e in parse_stream_json_line(&event, &mut subagent_ids) {
                                // The CLI repeats its mode at the start of every turn.
                                if let AgentEvent::PermissionModeChanged { mode } = &e {
                                    if last_mode.as_ref() == Some(mode) {
                                        continue;
                                    }
                                    last_mode = Some(mode.clone());
                                }
                                any_event = true;
                                if events_tx.send(e).is_err() {
                                    break;
                                }
                            }
                        }
                        Ok(None) => break, // stdout closed — process is gone or going
                        Err(_) => break,
                    }
                }
                // Nobody is left to answer: fail the waiters now, not on their timeout.
                controls.lock().unwrap_or_else(|e| e.into_inner()).clear();
                // A run that produced nothing and wasn't killed by us died on
                // its own (bad flag, auth, model) — surface claude's stderr
                // instead of leaving the caller with a silently empty run.
                if !any_event && !killed.load(Ordering::SeqCst) {
                    let detail = tokio::time::timeout(Duration::from_secs(2), stderr_rx)
                        .await
                        .ok()
                        .and_then(|r| r.ok())
                        .unwrap_or_default();
                    let detail = detail.trim();
                    if !detail.is_empty() {
                        let _ = events_tx.send(AgentEvent::Raw {
                            line: detail.to_string(),
                        });
                    }
                }
                // Tokio's `Child::wait` is safe to call after `kill()` already
                // reaped it (cached exit status), so this is the one place
                // that both reaps a natural exit and settles a killed one.
                let code = child.lock().await.wait().await.ok().and_then(|s| s.code());
                let _ = events_tx.send(AgentEvent::Exited { code });
                let _ = shutdown_tx.send(());
            });
        }

        Ok(Box::new(ClaudeCodeRun {
            stdin,
            child,
            pending,
            controls,
            events_tx,
            killed,
        }))
    }
}

/// `control_request`s awaiting their `control_response`, by request id.
type ControlMap =
    Arc<std::sync::Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>;

struct ClaudeCodeRun {
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    pending: PendingMap,
    controls: ControlMap,
    events_tx: UnboundedSender<AgentEvent>,
    killed: Arc<AtomicBool>,
}

impl ClaudeCodeRun {
    /// Sends a `control_request` and waits for the CLI's answer.
    async fn control(&self, request: Value) -> Result<Value, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        let controls = || self.controls.lock().unwrap_or_else(|e| e.into_inner());
        controls().insert(id.clone(), tx);
        let line = json!({ "type": "control_request", "request_id": id, "request": request });
        let written = write_line(&mut *self.stdin.lock().await, &line).await;
        let result = match written {
            Err(e) => Err(e),
            Ok(()) => match tokio::time::timeout(CONTROL_TIMEOUT, rx).await {
                Ok(Ok(verdict)) => verdict,
                Ok(Err(_)) => Err("claude exited".into()),
                Err(_) => Err("claude did not answer".into()),
            },
        };
        controls().remove(&id);
        result
    }

    /// The effort the CLI runs at now; `None` on a model that has no such setting.
    async fn effort(&self) -> Result<Option<String>, String> {
        let settings = self.control(json!({ "subtype": "get_settings" })).await?;
        Ok(settings["applied"]["effort"].as_str().map(str::to_string))
    }

    async fn apply_effort(&self, effort: Option<&str>) -> Result<(), String> {
        let settings = json!({ "effortLevel": effort });
        self.control(json!({ "subtype": "apply_flag_settings", "settings": settings }))
            .await
            .map(drop)
    }
}

#[async_trait]
impl RunControl for ClaudeCodeRun {
    async fn send_user(&self, text: String) -> Result<(), String> {
        let mut stdin = self.stdin.lock().await;
        write_user_line(&mut stdin, &text).await
    }

    async fn decide_permission(&self, request_id: String, allow: bool) -> Result<(), String> {
        let tx = self
            .pending
            .lock()
            .await
            .remove(&request_id)
            .ok_or_else(|| "no such pending permission request".to_string())?;
        let _ = tx.send(permission_decision(allow));
        let _ = self.events_tx.send(AgentEvent::PermissionResolved {
            request_id,
            allowed: allow,
        });
        Ok(())
    }

    async fn interrupt(&self) -> Result<(), String> {
        let mut stdin = self.stdin.lock().await;
        let line = json!({
            "type": "control_request",
            "request_id": uuid::Uuid::new_v4().to_string(),
            "request": { "subtype": "interrupt" },
        });
        write_line(&mut stdin, &line).await
    }

    async fn kill(&self) -> Result<(), String> {
        self.killed.store(true, Ordering::SeqCst);
        {
            let mut child = self.child.lock().await;
            process::start_kill(&mut child);
        }
        // Emit the terminal event ourselves rather than wait on the
        // stdout-pump task's own EOF-triggered `Exited` (claude_code.rs's
        // pump loop above) — that's a race against the OS actually tearing
        // the process down and, on a kill we requested ourselves, there's no
        // reason to make the caller (and every other run sharing
        // `AgentRunService::runs`) wait on it. The pump task still sends its
        // own `Exited` once it reaps the real exit code; the service-level
        // loop breaks on the first one and ignores the second.
        let _ = self.events_tx.send(AgentEvent::Exited { code: None });
        Ok(())
    }

    async fn set_permission_mode(&self, mode: &str) -> Result<(), String> {
        let mode = if mode == ASK_MODE { ASK_MODE_WIRE } else { mode };
        self.control(json!({ "subtype": "set_permission_mode", "mode": mode }))
            .await
            .map(drop)
    }

    async fn set_model(&self, model: Option<&str>) -> Result<(), String> {
        self.control(json!({ "subtype": "set_model", "model": model.unwrap_or("default") }))
            .await
            .map(drop)
    }

    /// The CLI answers "success" to a level the model lacks and runs at another one (or none),
    /// so read back what it applied and undo a level that did not take.
    async fn set_effort(&self, effort: Option<&str>) -> Result<(), String> {
        let before = self.effort().await?;
        self.apply_effort(effort).await?;
        let Some(wanted) = effort else { return Ok(()) };
        let now = self.effort().await?;
        if now.as_deref() == Some(wanted) {
            return Ok(());
        }
        self.apply_effort(before.as_deref()).await?;
        Err(match now {
            Some(_) => format!("this model has no '{wanted}' effort"),
            None => "this model has no effort setting".into(),
        })
    }
}

async fn write_user_line(stdin: &mut ChildStdin, text: &str) -> Result<(), String> {
    let line = json!({
        "type": "user",
        "message": { "role": "user", "content": [{ "type": "text", "text": text }] },
    });
    write_line(stdin, &line).await
}

async fn write_line(stdin: &mut ChildStdin, value: &Value) -> Result<(), String> {
    let mut s = value.to_string();
    s.push('\n');
    stdin
        .write_all(s.as_bytes())
        .await
        .map_err(|e| format!("claude stdin write failed: {e}"))
}

fn permission_decision(allow: bool) -> Value {
    // A deny with a reason lets the model carry on (try another approach or
    // report back) instead of stalling on a silent refusal (#283).
    let decision = if allow {
        json!({ "behavior": "allow" })
    } else {
        json!({
            "behavior": "deny",
            "message": "The user rejected this tool call. Do not retry it; continue without it or ask what they want instead.",
        })
    };
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PermissionRequest",
            "decision": decision,
        },
    })
}

// ---- permission-hook relay ------------------------------------------------

type PendingMap = Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>;

#[derive(Clone)]
struct HookState {
    events_tx: UnboundedSender<AgentEvent>,
    pending: PendingMap,
    /// Per-run secret baked into the route path (`/hook/<token>`) so nothing
    /// else reaching this loopback port during the run's lifetime can inject
    /// a fake permission decision for it.
    token: String,
}

/// Binds an ephemeral localhost listener for this run's `PermissionRequest`
/// hook and returns its port, a per-run token the hook URL embeds, the
/// pending-request map `decide_permission` resolves into, and a shutdown
/// handle torn down when the run's stdout pump sees the process exit.
async fn spawn_permission_hook(
    events_tx: UnboundedSender<AgentEvent>,
) -> Result<(u16, String, PendingMap, oneshot::Sender<()>), String> {
    let token = uuid::Uuid::new_v4().to_string();
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let state = HookState {
        events_tx,
        pending: pending.clone(),
        token: token.clone(),
    };
    let app = axum::Router::new()
        .route(
            "/hook/{token}",
            axum::routing::post(permission_hook_handler),
        )
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("failed to bind permission-hook listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    Ok((port, token, pending, shutdown_tx))
}

/// Claude Code's `PermissionRequest` http-hook POST: holds the connection
/// open until `decide_permission` answers or `PERMISSION_HOLD` elapses, then
/// replies with the hook's expected JSON (see `permission_decision`, or `{}`
/// for "no decision" on timeout). Requests to any path/token but this run's
/// own are refused (loopback-only, but cheap to close off).
async fn permission_hook_handler(
    State(state): State<HookState>,
    Path(token): Path<String>,
    Json(body): Json<Value>,
) -> Json<Value> {
    if token != state.token {
        return Json(json!({}));
    }
    let tool_name = body
        .get("tool_name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let tool_input = body.get("tool_input").cloned().unwrap_or_else(|| json!({}));
    let suggestions = body
        .get("permission_suggestions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let request_id = uuid::Uuid::new_v4().to_string();

    let (tx, rx) = oneshot::channel::<Value>();
    state.pending.lock().await.insert(request_id.clone(), tx);

    let _ = state.events_tx.send(AgentEvent::PermissionRequest {
        request_id: request_id.clone(),
        tool_name,
        tool_input,
        suggestions,
    });

    let decision = tokio::time::timeout(PERMISSION_HOLD, rx).await;
    // Still pending = nobody answered (timeout, or the run dropped the sender):
    // close the approval so a late answer is rejected. `decide_permission`
    // already removed it and emitted on the normal path.
    if state.pending.lock().await.remove(&request_id).is_some() {
        let _ = state.events_tx.send(AgentEvent::PermissionResolved {
            request_id,
            allowed: false,
        });
    }
    match decision {
        Ok(Ok(value)) => Json(value),
        _ => Json(json!({})),
    }
}

fn write_hook_settings(run_id: &str, port: u16, token: &str) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("portal-agents");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("failed to create hook settings dir: {e}"))?;
    let path = dir.join(format!("hook-{run_id}.json"));
    let settings = json!({
        "hooks": {
            "PermissionRequest": [{
                "matcher": "*",
                "hooks": [{
                    "type": "http",
                    "url": format!("http://127.0.0.1:{port}/hook/{token}"),
                    // Comfortably above PERMISSION_HOLD so claude doesn't
                    // cancel the hook before our own timeout fires.
                    "timeout": 310,
                }],
            }],
        },
    });
    let body = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("failed to write hook settings: {e}"))?;
    Ok(path)
}

/// Deletes the per-run `--settings` temp file on drop, whichever way `start`
/// exits — spawn failure, an early `?` return, or (moved into the stdout
/// pump) a normal run end.
struct TempSettingsFile(PathBuf);

impl Drop for TempSettingsFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

// ---- wire parsing ----------------------------------------------------------

/// Claude tool_result `content` is either a string or an array of
/// `{type:"text", text}` blocks — same shape coder's `tool_result_text`
/// handles; duplicated here rather than imported so `agents` has no
/// dependency on `coder` (coder depends on `agents`, not the reverse).
fn tool_result_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

/// Hands a `control_response` to the request waiting for it; true for any such line, waited
/// for or not (an `interrupt` is fire-and-forget). It must never reach the event log: a late
/// `get_settings` answer holds the user's whole settings file.
fn settle_control(event: &Value, controls: &ControlMap) -> bool {
    if event.get("type").and_then(Value::as_str) != Some("control_response") {
        return false;
    }
    let response = &event["response"];
    let id = response["request_id"].as_str().unwrap_or("");
    let verdict = match response["subtype"].as_str() {
        Some("success") => Ok(response["response"].clone()),
        _ => Err(response["error"].as_str().unwrap_or("claude refused").to_string()),
    };
    let waiter = controls.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    match (waiter, verdict) {
        (Some(tx), verdict) => drop(tx.send(verdict)),
        (None, Err(e)) => eprintln!("agents: claude refused a request nobody waits for: {e}"),
        (None, Ok(_)) => {}
    }
    true
}

/// The mode a `system` line reports, in our vocabulary.
fn permission_mode_event(event: &Value) -> Option<AgentEvent> {
    let mode = event.get("permissionMode")?.as_str()?;
    let mode = if mode == ASK_MODE_WIRE { ASK_MODE } else { mode };
    Some(AgentEvent::PermissionModeChanged { mode: mode.into() })
}

/// Most command names an init line may hand us; the CLI lists about a hundred.
const MAX_SLASH_COMMANDS: usize = 500;

/// The commands an `init` line says a message can name: built-ins, skills, a folder's commands
/// and a plugin's, in the CLI's order. Left out: those that only work in a terminal
/// (`terminal_slash_commands`, e.g. `doctor`), the CLI's internal ones (named `__...`), and
/// anything that could not be typed as one word.
fn slash_commands_event(event: &Value) -> Option<AgentEvent> {
    let list = |key: &str| -> Vec<String> {
        event
            .get(key)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(|n| n.trim_start_matches('/').to_string())
                    .collect()
            })
            .unwrap_or_default()
    };
    let terminal_only = list("terminal_slash_commands");
    let mut names: Vec<String> = Vec::new();
    for name in list("slash_commands") {
        let typable = !name.is_empty()
            && name.len() <= 100
            && !name.starts_with("__")
            && !name.chars().any(char::is_whitespace);
        if typable && !terminal_only.contains(&name) && !names.contains(&name) {
            names.push(name);
        }
        if names.len() == MAX_SLASH_COMMANDS {
            break;
        }
    }
    (!names.is_empty()).then_some(AgentEvent::SlashCommands { names })
}

/// Most plan-limit windows kept from one `rate_limit_event` (the CLI names two).
const MAX_RATE_WINDOWS: usize = 8;

/// The size of the turn a `result` line closes (measured on CLI 2.1.333). `usage` covers
/// this turn alone, where `modelUsage` and the cost are totals over the session. The context
/// is the input of the turn's last model call: the line's own token counts add up every call
/// of a turn, so they overstate it.
fn turn_stats_event(result: &Value) -> Option<AgentEvent> {
    let usage = result.get("usage")?;
    let count = |v: &Value, key: &str| v.get(key).and_then(Value::as_u64).unwrap_or(0);
    let last_call = usage
        .get("iterations")
        .and_then(Value::as_array)
        .and_then(|calls| calls.last())
        .unwrap_or(usage);
    let context_tokens: u64 = [
        "input_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    ]
    .iter()
    .map(|key| count(last_call, key))
    .sum();
    let thinking_tokens = usage
        .get("output_tokens_details")
        .map_or(0, |d| count(d, "thinking_tokens"));
    // The model that did the most work names the window, not a helper model beside it.
    let cost = |m: &Value| m.get("costUSD").and_then(Value::as_f64).unwrap_or(0.0);
    let context_window = result
        .get("modelUsage")
        .and_then(Value::as_object)
        .and_then(|models| models.values().max_by(|a, b| cost(a).total_cmp(&cost(b))))
        .and_then(|m| m.get("contextWindow"))
        .and_then(Value::as_u64)
        .filter(|w| *w > 0);
    if context_tokens == 0 && thinking_tokens == 0 && context_window.is_none() {
        return None;
    }
    Some(AgentEvent::TurnStats {
        thinking_tokens,
        context_tokens,
        context_window,
    })
}

/// The account's plan limits from a `rate_limit_event`, ordered by name so the same limits
/// always read the same. `None` when the line names no window.
fn rate_limits_event(event: &Value) -> Option<AgentEvent> {
    let named = event
        .get("rate_limit_info")?
        .get("unifiedWindows")?
        .as_object()?;
    let mut windows: Vec<RateLimitWindow> = named
        .iter()
        .filter_map(|(name, w)| {
            Some(RateLimitWindow {
                name: name.clone(),
                utilization: w.get("utilization")?.as_f64()?.max(0.0),
                resets_at: w.get("resetsAt").and_then(Value::as_i64),
                status: w
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            })
        })
        .collect();
    windows.sort_by(|a, b| a.name.cmp(&b.name));
    windows.truncate(MAX_RATE_WINDOWS);
    (!windows.is_empty()).then_some(AgentEvent::RateLimits { windows })
}

/// Normalizes one stream-json line into zero or more [`AgentEvent`]s.
/// `subagent_ids` tracks `Agent`-tool dispatches so their matching
/// `tool_result` becomes `SubagentFinished` instead of a plain `ToolResult`.
/// Pure — unit-tested without spawning the CLI.
fn parse_stream_json_line(event: &Value, subagent_ids: &mut HashSet<String>) -> Vec<AgentEvent> {
    let mut out = Vec::new();
    match event.get("type").and_then(Value::as_str) {
        Some("system") if event.get("subtype").and_then(Value::as_str) == Some("init") => {
            if let Some(sid) = event.get("session_id").and_then(Value::as_str) {
                out.push(AgentEvent::SessionStarted {
                    session_id: sid.to_string(),
                });
            }
            out.extend(permission_mode_event(event));
            out.extend(slash_commands_event(event));
        }
        Some("system")
            if event.get("subtype").and_then(Value::as_str) == Some("status")
                && event.get("permissionMode").is_some() =>
        {
            out.extend(permission_mode_event(event));
        }
        Some("stream_event") => {
            let parent = event
                .get("parent_tool_use_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            let delta = event.get("event").and_then(|e| e.get("delta"));
            match delta.and_then(|d| d.get("type")).and_then(Value::as_str) {
                Some("text_delta") => {
                    if let Some(text) = delta.and_then(|d| d.get("text")).and_then(Value::as_str) {
                        if !text.is_empty() {
                            out.push(AgentEvent::TextDelta {
                                text: text.to_string(),
                                parent_tool_use_id: parent,
                            });
                        }
                    }
                }
                Some("thinking_delta") => {
                    if let Some(text) = delta
                        .and_then(|d| d.get("thinking"))
                        .and_then(Value::as_str)
                    {
                        if !text.is_empty() {
                            out.push(AgentEvent::ThinkingDelta {
                                text: text.to_string(),
                                parent_tool_use_id: parent,
                            });
                        }
                    }
                }
                _ => {}
            }
        }
        Some("assistant") => {
            let parent = event
                .get("parent_tool_use_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            let blocks = event
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for block in blocks {
                match block.get("type").and_then(Value::as_str) {
                    Some("text") => {
                        let text = block.get("text").and_then(Value::as_str).unwrap_or("");
                        if !text.trim().is_empty() {
                            out.push(AgentEvent::Message {
                                role: "assistant".into(),
                                text: text.to_string(),
                                parent_tool_use_id: parent.clone(),
                            });
                        }
                    }
                    Some("tool_use") => {
                        let id = block
                            .get("id")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let name = block
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let input = block.get("input").cloned().unwrap_or_else(|| json!({}));
                        if name == "Agent" {
                            subagent_ids.insert(id.clone());
                            let label = input
                                .get("description")
                                .and_then(Value::as_str)
                                .or_else(|| input.get("subagent_type").and_then(Value::as_str))
                                .map(str::to_string);
                            out.push(AgentEvent::SubagentStarted {
                                tool_use_id: id.clone(),
                                name: label,
                            });
                        }
                        if name == "TodoWrite" {
                            if let Some(items) = input.get("todos") {
                                out.push(AgentEvent::Todos {
                                    items: items.clone(),
                                });
                            }
                        }
                        out.push(AgentEvent::ToolCall {
                            id,
                            name,
                            input,
                            parent_tool_use_id: parent.clone(),
                        });
                    }
                    _ => {}
                }
            }
        }
        Some("user") => {
            let blocks = event
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for block in blocks {
                if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                    let tool_use_id = block
                        .get("tool_use_id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let is_error = block
                        .get("is_error")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    out.push(AgentEvent::ToolResult {
                        tool_use_id: tool_use_id.clone(),
                        content: tool_result_text(block.get("content")),
                        is_error,
                    });
                    if subagent_ids.remove(&tool_use_id) {
                        out.push(AgentEvent::SubagentFinished { tool_use_id });
                    }
                }
            }
        }
        Some("result") => {
            let final_text = event
                .get("result")
                .and_then(Value::as_str)
                .map(str::to_string);
            let is_error = event
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            out.push(AgentEvent::TurnDone {
                final_text,
                is_error,
            });
            let total_cost_usd = event.get("total_cost_usd").and_then(Value::as_f64);
            let model_usage = event.get("modelUsage").cloned();
            if total_cost_usd.is_some() || model_usage.is_some() {
                out.push(AgentEvent::Usage {
                    total_cost_usd,
                    model_usage,
                });
            }
            out.extend(turn_stats_event(event));
        }
        Some("rate_limit_event") => match rate_limits_event(event) {
            Some(e) => out.push(e),
            None => out.push(AgentEvent::Raw {
                line: event.to_string(),
            }),
        },
        _ => {
            out.push(AgentEvent::Raw {
                line: event.to_string(),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capabilities_list_only_what_the_cli_switches_to() {
        let caps = ClaudeCodeBackend.capabilities();
        let modes: Vec<_> = caps.permission_modes.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(modes, ["manual", "acceptEdits", "plan"], "the default comes first");
        assert!(!caps.offers_mode("bypassPermissions"));
        assert!(caps.model_switch && caps.queue && caps.end_run && caps.steer && caps.attachments);
        assert!(caps.context_usage);
        assert!(!caps.agent_modes && !caps.agent_changes && !caps.edit_rerun);
        let efforts: Vec<_> = caps.efforts.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(efforts, ["low", "medium", "high", "xhigh", "max"]);
    }

    #[test]
    fn the_cli_reports_its_permission_mode_in_our_words() {
        let mut ids = HashSet::new();
        let mode_of = |events: Vec<AgentEvent>| {
            events.into_iter().find_map(|e| match e {
                AgentEvent::PermissionModeChanged { mode } => Some(mode),
                _ => None,
            })
        };
        let init = json!({"type":"system","subtype":"init","session_id":"s","permissionMode":"default"});
        assert_eq!(mode_of(parse_stream_json_line(&init, &mut ids)).as_deref(), Some("manual"));
        let status = json!({"type":"system","subtype":"status","status":null,"permissionMode":"plan"});
        assert_eq!(mode_of(parse_stream_json_line(&status, &mut ids)).as_deref(), Some("plan"));
        let other = json!({"type":"system","subtype":"status","status":"compacting"});
        assert!(matches!(parse_stream_json_line(&other, &mut ids)[..], [AgentEvent::Raw { .. }]));
    }

    #[test]
    fn the_init_line_lists_the_commands_a_message_can_name() {
        let mut ids = HashSet::new();
        let names_of = |line: &Value, ids: &mut HashSet<String>| {
            parse_stream_json_line(line, ids).into_iter().find_map(|e| match e {
                AgentEvent::SlashCommands { names } => Some(names),
                _ => None,
            })
        };
        let init = json!({
            "type": "system", "subtype": "init", "session_id": "s",
            "slash_commands": ["compact", "/context", "doctor", "__remote-workflow", "team:review", "compact", "a b", "", 7],
            "terminal_slash_commands": ["doctor"],
        });
        // Terminal-only, internal, repeated, untypable and non-string entries are dropped.
        assert_eq!(
            names_of(&init, &mut ids),
            Some(vec!["compact".to_string(), "context".into(), "team:review".into()])
        );
        // No list, or a list with nothing usable: no event, so the thread keeps what it had.
        let bare = json!({"type": "system", "subtype": "init", "session_id": "s"});
        assert_eq!(names_of(&bare, &mut ids), None);
        let empty = json!({"type": "system", "subtype": "init", "slash_commands": ["doctor"], "terminal_slash_commands": ["doctor"]});
        assert_eq!(names_of(&empty, &mut ids), None);
        // A runaway list is cut off.
        let many: Vec<String> = (0..MAX_SLASH_COMMANDS + 50).map(|i| format!("c{i}")).collect();
        let huge = json!({"type": "system", "subtype": "init", "slash_commands": many});
        assert_eq!(names_of(&huge, &mut ids).map(|n| n.len()), Some(MAX_SLASH_COMMANDS));
    }

    #[test]
    fn a_control_response_settles_only_its_own_request() {
        let controls: ControlMap = Arc::default();
        let (tx, mut rx) = oneshot::channel();
        controls.lock().unwrap().insert("r1".into(), tx);
        let reply = |id: &str| {
            json!({"type":"control_response","response":{"subtype":"error","request_id":id,"error":"Model 'x' not found"}})
        };
        assert!(settle_control(&reply("other"), &controls), "swallowed, so it is never logged");
        assert!(rx.try_recv().is_err());
        assert!(!settle_control(&json!({"type":"result"}), &controls));
        assert!(settle_control(&reply("r1"), &controls));
        assert_eq!(rx.try_recv().unwrap(), Err("Model 'x' not found".to_string()));

        let (tx, mut rx) = oneshot::channel();
        controls.lock().unwrap().insert("r2".into(), tx);
        let ok = json!({"type":"control_response","response":{"subtype":"success","request_id":"r2","response":{"applied":{"effort":"low"}}}});
        assert!(settle_control(&ok, &controls));
        assert_eq!(rx.try_recv().unwrap().unwrap()["applied"]["effort"], "low");
    }

    #[test]
    fn tool_use_agent_marks_subagent_started_and_its_result_finishes_it() {
        let mut ids = HashSet::new();
        let dispatch = json!({"type":"assistant","message":{"content":[
            {"type":"tool_use","id":"tu_1","name":"Agent","input":{"description":"Explore the repo"}}
        ]}});
        let events = parse_stream_json_line(&dispatch, &mut ids);
        assert!(
            matches!(&events[0], AgentEvent::SubagentStarted { tool_use_id, name }
            if tool_use_id == "tu_1" && name.as_deref() == Some("Explore the repo"))
        );
        assert!(matches!(&events[1], AgentEvent::ToolCall { id, name, .. }
            if id == "tu_1" && name == "Agent"));
        assert!(ids.contains("tu_1"));

        let result = json!({"type":"user","message":{"content":[
            {"type":"tool_result","tool_use_id":"tu_1","content":"done"}
        ]}});
        let events = parse_stream_json_line(&result, &mut ids);
        assert!(
            matches!(&events[0], AgentEvent::ToolResult { tool_use_id, .. } if tool_use_id == "tu_1")
        );
        assert!(
            matches!(&events[1], AgentEvent::SubagentFinished { tool_use_id } if tool_use_id == "tu_1")
        );
        assert!(!ids.contains("tu_1"));
    }

    #[test]
    fn result_line_emits_turn_done_and_usage() {
        let mut ids = HashSet::new();
        let line = json!({"type":"result","result":"all done","total_cost_usd":0.5,"modelUsage":{"sonnet":{"tokens":10}}});
        let events = parse_stream_json_line(&line, &mut ids);
        assert!(
            matches!(&events[0], AgentEvent::TurnDone { final_text, .. } if final_text.as_deref() == Some("all done"))
        );
        assert!(
            matches!(&events[1], AgentEvent::Usage { total_cost_usd: Some(c), .. } if (*c - 0.5).abs() < f64::EPSILON)
        );
    }

    /// The `result` line as the CLI 2.1.333 wrote it (Sonnet 5.5, one turn), trimmed.
    fn measured_result() -> Value {
        json!({
            "type": "result", "subtype": "success", "is_error": false, "result": "ok",
            "total_cost_usd": 0.186286,
            "usage": {
                "input_tokens": 2, "cache_creation_input_tokens": 45903, "cache_read_input_tokens": 0,
                "output_tokens": 267, "output_tokens_details": {"thinking_tokens": 85},
                "iterations": [{
                    "input_tokens": 2, "output_tokens": 267, "cache_read_input_tokens": 0,
                    "cache_creation_input_tokens": 45903, "type": "message"
                }]
            },
            "modelUsage": {"claude-sonnet-5-5": {
                "inputTokens": 2, "outputTokens": 267, "cacheReadInputTokens": 0,
                "cacheCreationInputTokens": 45903, "costUSD": 0.186286,
                "contextWindow": 1000000, "thinkingTokens": 85
            }}
        })
    }

    fn stats_of(line: &Value) -> Option<(u64, u64, Option<u64>)> {
        parse_stream_json_line(line, &mut HashSet::new())
            .into_iter()
            .find_map(|e| match e {
                AgentEvent::TurnStats { thinking_tokens, context_tokens, context_window } => {
                    Some((thinking_tokens, context_tokens, context_window))
                }
                _ => None,
            })
    }

    #[test]
    fn result_line_reports_the_size_of_its_turn_after_the_usage() {
        let line = measured_result();
        let events = parse_stream_json_line(&line, &mut HashSet::new());
        assert!(matches!(
            &events[..],
            [AgentEvent::TurnDone { .. }, AgentEvent::Usage { .. }, AgentEvent::TurnStats { .. }]
        ));
        assert_eq!(stats_of(&line), Some((85, 45905, Some(1_000_000))));
    }

    #[test]
    fn the_context_is_the_last_model_call_not_the_turns_total() {
        let mut line = measured_result();
        // A turn with a tool call is two calls: the totals add them, the context is the last.
        line["usage"]["input_tokens"] = json!(4);
        line["usage"]["cache_read_input_tokens"] = json!(46000 + 47000);
        line["usage"]["iterations"] = json!([
            {"input_tokens": 2, "cache_creation_input_tokens": 45903, "cache_read_input_tokens": 0},
            {"input_tokens": 2, "cache_creation_input_tokens": 100, "cache_read_input_tokens": 46000},
        ]);
        assert_eq!(stats_of(&line), Some((85, 46102, Some(1_000_000))));
        // No `iterations`: the line's own counts are the one call.
        line["usage"].as_object_mut().unwrap().remove("iterations");
        assert_eq!(stats_of(&line), Some((85, 4 + 45903 + 93000, Some(1_000_000))));
    }

    #[test]
    fn the_window_comes_from_the_model_that_cost_the_most() {
        let mut line = measured_result();
        line["modelUsage"]["claude-haiku-5-5"] = json!({"costUSD": 0.001, "contextWindow": 200000});
        assert_eq!(stats_of(&line).unwrap().2, Some(1_000_000));
        line["modelUsage"]["claude-haiku-5-5"]["costUSD"] = json!(5.0);
        assert_eq!(stats_of(&line).unwrap().2, Some(200_000));
    }

    #[test]
    fn a_result_with_no_usage_or_no_thinking_says_so_plainly() {
        let mut line = measured_result();
        line["usage"].as_object_mut().unwrap().remove("output_tokens_details");
        assert_eq!(stats_of(&line).unwrap().0, 0, "no thinking is zero, not a missing turn");
        let bare = json!({"type": "result", "result": "x", "total_cost_usd": 0.5});
        assert_eq!(stats_of(&bare), None);
        let empty = json!({"type": "result", "usage": {}, "modelUsage": {}});
        assert_eq!(stats_of(&empty), None);
    }

    #[test]
    fn a_rate_limit_event_lists_the_plan_windows_by_name() {
        // As the CLI 2.1.333 wrote it.
        let line = json!({
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "allowed", "resetsAt": 1796937600, "rateLimitType": "five_hour",
                "overageStatus": "rejected", "isUsingOverage": false,
                "unifiedWindows": {
                    "seven_day": {"utilization": 0.69, "resetsAt": 1797188400, "status": "allowed"},
                    "five_hour": {"utilization": 0.11, "resetsAt": 1796937600, "status": "allowed"},
                    "broken": {"resetsAt": 1}
                }
            }
        });
        let events = parse_stream_json_line(&line, &mut HashSet::new());
        let [AgentEvent::RateLimits { windows }] = &events[..] else {
            panic!("expected one RateLimits, got {events:?}");
        };
        let names: Vec<_> = windows.iter().map(|w| w.name.as_str()).collect();
        assert_eq!(names, ["five_hour", "seven_day"], "ordered, and one with no utilization is dropped");
        assert_eq!(windows[0].resets_at, Some(1_796_937_600));
        assert_eq!(windows[1].status, "allowed");
        assert!((windows[1].utilization - 0.69).abs() < f64::EPSILON);

        // No windows named: kept as a diagnostic line, as before.
        let bare = json!({"type": "rate_limit_event", "rate_limit_info": {"status": "allowed"}});
        assert!(matches!(
            &parse_stream_json_line(&bare, &mut HashSet::new())[..],
            [AgentEvent::Raw { .. }]
        ));
    }

    #[test]
    fn text_delta_carries_parent_tool_use_id_for_subagent_attribution() {
        let mut ids = HashSet::new();
        let line = json!({
            "type":"stream_event","parent_tool_use_id":"tu_1",
            "event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}
        });
        let events = parse_stream_json_line(&line, &mut ids);
        assert!(
            matches!(&events[0], AgentEvent::TextDelta { text, parent_tool_use_id }
            if text == "hi" && parent_tool_use_id.as_deref() == Some("tu_1"))
        );
    }

    /// Drives the real backend against a signed-in `claude` (one haiku turn):
    /// `cargo test --lib claude_code::tests::live -- --ignored --nocapture`. A file outside
    /// `cwd` is read with no permission request once its folder is in `add_dirs` (without it
    /// the CLI asks, measured on 2.1.333). The user's own settings are left out, since an allow
    /// rule there would hide the question.
    #[tokio::test]
    #[ignore = "needs a signed-in claude and calls the model"]
    async fn live_read_in_an_added_dir_needs_no_approval() {
        let cwd = tempfile::tempdir().unwrap();
        let shared = tempfile::tempdir().unwrap();
        let file = shared.path().join("notes.txt");
        std::fs::write(&file, "The secret word is PINEAPPLE-42.\n").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let params = StartParams {
            cwd: cwd.path().to_string_lossy().into_owned(),
            model: Some("haiku".into()),
            prompt: format!("Use the Read tool on {} and reply with the secret word only.", file.display()),
            isolate_settings: true,
            add_dirs: vec![shared.path().to_string_lossy().into_owned()],
            ..StartParams::default()
        };
        let run = ClaudeCodeBackend.start(params, tx).await.unwrap();
        let mut events = Vec::new();
        loop {
            let e = tokio::time::timeout(Duration::from_secs(180), rx.recv())
                .await
                .unwrap_or_else(|_| panic!("no event for 180 s: {events:?}"))
                .expect("the run's channel closed");
            println!("{e:?}");
            let done = matches!(e, AgentEvent::TurnDone { .. });
            events.push(e);
            if done {
                break;
            }
        }
        run.kill().await.unwrap();
        assert!(!events.iter().any(|e| matches!(e, AgentEvent::PermissionRequest { .. })), "{events:?}");
        assert!(
            matches!(events.last(), Some(AgentEvent::TurnDone { final_text: Some(t), is_error: false }) if t.contains("PINEAPPLE-42")),
            "{events:?}"
        );
    }
}
