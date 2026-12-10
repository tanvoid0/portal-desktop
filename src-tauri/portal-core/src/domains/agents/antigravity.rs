//! `AgentBackend` for Google's Antigravity CLI (`agy`), the terminal agent that replaced the
//! Gemini CLI: `agy --input-format stream-json --output-format stream-json
//! [--conversation <id>] [--model m] [--mode accept-edits|plan]`, **one process per turn**.
//! The prompt is one JSON line on stdin (`{"event":"user","message":{"content":"…"}}`), never
//! argv, and closing stdin ends the session after that turn. A follow-up is a new process
//! resumed by conversation id; the run (and its `Exited`) lives until `kill`.
//!
//! Flags and event shapes come from Google's own docs, read 2026-12-10:
//! <https://antigravity.google/docs/cli/headless> (stream-json: `init`, `step_update`, `result`;
//! stdin input events), <https://antigravity.google/docs/cli/reference/> (flags, `--mode`),
//! <https://antigravity.google/docs/cli/conversations/> (`--conversation`) and
//! <https://antigravity.google/docs/cli/permissions/>.
//! **Never run against a live `agy`** — not installed here; the tests replay a transcript
//! hand-built from those docs, the way `cursor.rs` does.
//!
//! Unverified, so parsed defensively:
//! - whether a `tool` step carries `tool_info.parameters` while `ACTIVE` (the call is sent the
//!   first time they appear, or when the step is `DONE`);
//! - whether the `DONE` of an `agent_response` repeats the whole text (a repeat is dropped);
//! - the shape of `error` (a string or `{type, message}`; both are read);
//! - whether `--conversation` combines with the stdin input mode (the docs list both, not
//!   together) and whether an untrusted folder blocks a headless run.
//!
//! Seen on a live `agy` 1.5.28 (signed in, 2026-12-10): a turn with `--conversation` resumes the
//! conversation in stdin mode; a tool step carries `tool_name` and `tool_info.parameters` while
//! `ACTIVE`; a step can end `ERROR` (not only `DONE`) with `tool_info.error`; the closing
//! `agent_response` `DONE` holds a trailing newline, not the whole text; a denied action leaves
//! `result.denied_actions` and may leave `response` empty. Headless tools seen: `read_file` and
//! `write_file` (parameter `Path`), `run_command` (`CommandLine`).
//!
//! No approvals: a headless run cannot ask, so this backend never emits `PermissionRequest`. What
//! the CLI does without asking depends on `--mode`, measured on the live CLI: no flag writes files
//! and runs shell commands freely; `accept-edits` writes files and blocks the shell; `plan`
//! changes nothing and blocks the shell. The mode is chosen per turn, which is why it, and the
//! model, can change mid-thread. The default is `accept-edits`, never the CLI's own free-running
//! mode, which is offered as "Full access" only when picked. `--dangerously-skip-permissions` is
//! never passed.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::mpsc::UnboundedSender;

use crate::process_ext::NoWindowExt;

use super::backend::{
    AgentBackend, BackendModel, PermissionModeOption, ProviderCapabilities, RunControl,
    StartParams,
};
use super::events::AgentEvent;
use super::cli_status::{self, BackendStatus};
use super::process;

const BIN: &str = "agy";

/// What a thread starts in: files are edited, the shell is blocked.
const DEFAULT_MODE: &str = "acceptEdits";

/// The CLI's own mode (no `--mode`): it edits and runs shell commands without asking.
const FULL_ACCESS: &str = "fullAccess";

pub struct AntigravityBackend;

#[async_trait]
impl AgentBackend for AntigravityBackend {
    fn id(&self) -> &'static str {
        "antigravity"
    }

    fn display_name(&self) -> &'static str {
        "Gemini Antigravity"
    }

    async fn detect(&self) -> bool {
        find_bin().is_some()
    }

    /// `agy --version` only. `agy` has no sign-in check that stays off the network (a signed-out
    /// `agy models` waits 60 s for a browser), so `signed_in` stays unknown and the hint says how.
    async fn status(&self) -> BackendStatus {
        let mut status = cli_status::probe(
            self.id(),
            self.display_name(),
            find_bin(),
            &["--version"],
            "Not found. Install the Antigravity CLI (`agy`).",
        )
        .await;
        if status.detected {
            status.hint = Some("If models do not list, run `agy login` in a terminal.".into());
        }
        status
    }

    async fn list_models(&self) -> Vec<BackendModel> {
        // `agy models` asks Google over the network and took 8 s on 2026-12-10, while the launcher
        // waits for every backend's list in turn. So this answers at once with what it knows and,
        // when that is old, asks again in the background: the first launcher open after a start
        // has no list (the CLI's default and a typed slug), the next one has it.
        let (known, fresh) = {
            let cache = MODELS.lock().unwrap_or_else(|e| e.into_inner());
            match cache.as_ref() {
                Some((at, models)) => {
                    let keep = if models.is_empty() { MODELS_RETRY } else { MODELS_TTL };
                    (models.clone(), at.elapsed() < keep)
                }
                None => (Vec::new(), false),
            }
        };
        let claimed = !fresh
            && REFRESHING
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok();
        if claimed {
            match find_bin() {
                Some(bin) => {
                    tokio::spawn(async move {
                        let fetched = fetch_models(&bin).await;
                        let mut cache = MODELS.lock().unwrap_or_else(|e| e.into_inner());
                        // A failed ask keeps the list from the last good one.
                        let old = cache.take().map(|(_, models)| models).unwrap_or_default();
                        let models = if fetched.is_empty() { old } else { fetched };
                        *cache = Some((Instant::now(), models));
                        REFRESHING.store(false, Ordering::SeqCst);
                    });
                }
                None => REFRESHING.store(false, Ordering::SeqCst),
            }
        }
        known
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            permission_modes: vec![
                PermissionModeOption::new(
                    DEFAULT_MODE,
                    "Accept edits",
                    "Edit files without asking; shell commands are blocked",
                    true,
                ),
                PermissionModeOption::new(
                    "plan",
                    "Plan",
                    "Read and plan, change nothing; shell commands are blocked",
                    false,
                ),
                PermissionModeOption::new(
                    FULL_ACCESS,
                    "Full access",
                    "Edit files and run shell commands without asking",
                    true,
                ),
            ],
            model_switch: true,
            // The CLI reports tokens, not a price.
            cost: false,
            ..ProviderCapabilities::cli()
        }
    }

    async fn start(
        &self,
        params: StartParams,
        events_tx: UnboundedSender<AgentEvent>,
    ) -> Result<Box<dyn RunControl>, String> {
        let bin = find_bin().ok_or_else(|| {
            "`agy` CLI not found. Install the Antigravity CLI (https://antigravity.google/cli) \
             and sign in once by running `agy`."
                .to_string()
        })?;
        crate::domains::projects::move_lock::ensure_unlocked(std::path::Path::new(&params.cwd))?;

        let mode = if params.permission_mode.is_empty() {
            DEFAULT_MODE.to_string()
        } else {
            params.permission_mode
        };
        let run = Arc::new(AgyRun {
            bin,
            cwd: params.cwd,
            settings: Mutex::new(Settings {
                mode: mode.clone(),
                model: params.model.filter(|m| !m.trim().is_empty()),
            }),
            conversation: Mutex::new(params.resume_session_id),
            turns: AtomicU32::new(0),
            child: Mutex::new(None),
            busy: AtomicBool::new(false),
            interrupted: AtomicBool::new(false),
            killed: AtomicBool::new(false),
            events_tx,
        });
        if let Some(id) = run.conversation.lock().unwrap().clone() {
            let _ = run
                .events_tx
                .send(AgentEvent::SessionStarted { session_id: id });
        }
        let _ = run
            .events_tx
            .send(AgentEvent::PermissionModeChanged { mode });
        if !params.prompt.trim().is_empty() {
            run.spawn_turn(params.prompt)?;
        }
        Ok(Box::new(run))
    }
}

/// How long a list of models is kept, and how long an empty answer (not signed in, offline) is.
const MODELS_TTL: Duration = Duration::from_secs(600);
const MODELS_RETRY: Duration = Duration::from_secs(120);
/// `agy models` waits for a sign-in when there is none; give up on it after this long.
const MODELS_TIMEOUT: Duration = Duration::from_secs(30);

static MODELS: Mutex<Option<(Instant, Vec<BackendModel>)>> = Mutex::new(None);
/// One `agy models` at a time, however often the launcher asks.
static REFRESHING: AtomicBool = AtomicBool::new(false);

/// Runs `agy models`. Any failure is logged and answers an empty list: the launcher then offers
/// the CLI's default model and a typed slug, which is all it had before the list existed.
async fn fetch_models(bin: &std::path::Path) -> Vec<BackendModel> {
    let mut cmd = tokio::process::Command::new(bin);
    cmd.no_window().arg("models").stdin(Stdio::null()).kill_on_drop(true);
    match tokio::time::timeout(MODELS_TIMEOUT, cmd.output()).await {
        Ok(Ok(out)) if out.status.success() => {
            let models = parse_models(&String::from_utf8_lossy(&out.stdout));
            if models.is_empty() {
                crate::log_warn!("Agents", "`agy models` printed no model lines");
            }
            models
        }
        Ok(Ok(out)) => {
            let err = String::from_utf8_lossy(&out.stderr);
            crate::log_warn!("Agents", "`agy models` failed ({}): {}", out.status, err.trim());
            Vec::new()
        }
        Ok(Err(e)) => {
            crate::log_warn!("Agents", "could not run `agy models`: {e}");
            Vec::new()
        }
        Err(_) => {
            crate::log_warn!(
                "Agents",
                "`agy models` gave no answer in {}s (signed out?)",
                MODELS_TIMEOUT.as_secs()
            );
            Vec::new()
        }
    }
}

/// `agy models` prints one model per line: the slug a run takes, a tab, the name to show (checked
/// on agy 1.5.28). A line without a tab, or with spaces in its slug, is not a model.
fn parse_models(stdout: &str) -> Vec<BackendModel> {
    stdout
        .lines()
        .filter_map(|line| {
            let (id, label) = line.split_once('\t')?;
            let (id, label) = (id.trim(), label.trim());
            if id.is_empty() || id.contains(char::is_whitespace) {
                return None;
            }
            let label = if label.is_empty() { id } else { label };
            Some(BackendModel { id: id.into(), label: label.into() })
        })
        .collect()
}

/// `agy` on PATH, else where the installer puts it (it may not have updated PATH yet).
fn find_bin() -> Option<PathBuf> {
    which::which(BIN).ok().or_else(|| {
        let dir = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
        let exe = dir.join("agy").join("bin").join("agy.exe");
        exe.is_file().then_some(exe)
    })
}

/// What can change between turns.
struct Settings {
    mode: String,
    model: Option<String>,
}

struct AgyRun {
    bin: PathBuf,
    cwd: String,
    settings: Mutex<Settings>,
    /// The CLI's conversation id: learned from the first event, passed as `--conversation`.
    conversation: Mutex<Option<String>>,
    /// Turns started so far; keeps a tool step's id apart from the same step number last turn.
    turns: AtomicU32,
    /// The current turn's process; `None` between turns.
    child: Mutex<Option<Child>>,
    busy: AtomicBool,
    interrupted: AtomicBool,
    killed: AtomicBool,
    events_tx: UnboundedSender<AgentEvent>,
}

fn build_args(mode: &str, model: Option<&str>, conversation: Option<&str>) -> Vec<String> {
    let mut a: Vec<String> = [
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
    ]
    .map(String::from)
    .into();
    // An id this does not know gets the stricter flag, never the free-running one.
    match mode {
        FULL_ACCESS => {}
        "plan" => a.extend(["--mode".into(), "plan".into()]),
        _ => a.extend(["--mode".into(), "accept-edits".into()]),
    }
    if let Some(m) = model {
        a.extend(["--model".into(), m.into()]);
    }
    if let Some(id) = conversation {
        a.extend(["--conversation".into(), id.into()]);
    }
    a
}

/// The one stdin line that carries a prompt.
fn user_line(prompt: &str) -> String {
    format!(
        "{}\n",
        json!({ "event": "user", "message": { "content": prompt } })
    )
}

impl AgyRun {
    /// Starts one turn's process. Never blocks: spawn is immediate and a task owns the output
    /// (callers hold the service's `runs` lock).
    fn spawn_turn(self: &Arc<Self>, prompt: String) -> Result<(), String> {
        if self.killed.load(Ordering::SeqCst) {
            return Err("run ended".into());
        }
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("an Antigravity turn is still running; wait for it or interrupt".into());
        }
        self.spawn_inner(prompt)
            .inspect_err(|_| self.busy.store(false, Ordering::SeqCst))
    }

    fn spawn_inner(self: &Arc<Self>, prompt: String) -> Result<(), String> {
        self.interrupted.store(false, Ordering::SeqCst);
        let args = {
            let s = self.settings.lock().unwrap();
            build_args(
                &s.mode,
                s.model.as_deref(),
                self.conversation.lock().unwrap().as_deref(),
            )
        };
        let mut cmd = tokio::process::Command::new(&self.bin);
        cmd.no_window()
            .args(args)
            .current_dir(&self.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to spawn agy: {e}"))?;
        let stdout = child.stdout.take().ok_or("agy produced no stdout")?;
        let stderr = child.stderr.take().ok_or("agy produced no stderr")?;
        let mut stdin = child.stdin.take().ok_or("agy has no stdin")?;
        *self.child.lock().unwrap() = Some(child);

        let line = user_line(&prompt);
        tokio::spawn(async move {
            let _ = stdin.write_all(line.as_bytes()).await;
            // dropped: EOF ends the session once this turn is done
        });
        let mut stderr = stderr;
        let stderr_task = tokio::spawn(async move {
            // Drain everything (a closed pipe can EPIPE-kill the CLI), cap after.
            let mut buf = String::new();
            let _ = stderr.read_to_string(&mut buf).await;
            buf.truncate(buf.floor_char_boundary(64 * 1024));
            buf
        });
        let turn = self.turns.fetch_add(1, Ordering::SeqCst);
        let this = Arc::clone(self);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            let mut state = TurnState::new(turn);
            let mut done = None;
            let mut last_msg = None;
            while let Ok(Some(line)) = lines.next_line().await {
                let events = match serde_json::from_str::<Value>(line.trim()) {
                    Ok(v) => parse_line(&v, &mut state, &mut this.conversation.lock().unwrap()),
                    Err(_) if line.trim().is_empty() => vec![],
                    Err(_) => vec![AgentEvent::Raw { line }],
                };
                for e in events {
                    // Held back: TurnDone must follow `busy = false` so the follow-up send the UI
                    // fires on it is not refused.
                    match e {
                        AgentEvent::TurnDone {
                            final_text,
                            is_error,
                        } => {
                            let final_text = if is_error {
                                final_text
                            } else {
                                final_text.or_else(|| last_msg.take())
                            };
                            done = Some(AgentEvent::TurnDone {
                                final_text,
                                is_error,
                            });
                        }
                        e => {
                            if let AgentEvent::Message { text, .. } = &e {
                                last_msg = Some(text.clone());
                            }
                            let _ = this.events_tx.send(e);
                        }
                    }
                }
                // `result` ends the turn: a grandchild (dev server, MCP) can hold the stdout pipe
                // open, so EOF may never come.
                if done.is_some() {
                    break;
                }
            }
            let child = this.child.lock().unwrap().take();
            if let Some(mut c) = child {
                let grace = Duration::from_secs(2);
                if tokio::time::timeout(grace, c.wait()).await.is_err() {
                    process::start_kill(&mut c);
                    let _ = tokio::time::timeout(grace, c.wait()).await;
                }
            }
            let err = tokio::time::timeout(Duration::from_secs(2), stderr_task)
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            let interrupted = this.interrupted.load(Ordering::SeqCst);
            this.busy.store(false, Ordering::SeqCst);
            if this.killed.load(Ordering::SeqCst) {
                return; // `kill` already sent Exited
            }
            let err = err.trim().to_string();
            let ev = done.unwrap_or_else(|| {
                // No terminal `result` line: interrupted, or the CLI failed (not signed in,
                // unknown model, untrusted folder...) — stderr says.
                AgentEvent::TurnDone {
                    final_text: (!interrupted && !err.is_empty()).then(|| err.clone()),
                    is_error: !interrupted,
                }
            });
            if !err.is_empty() && matches!(ev, AgentEvent::TurnDone { is_error: true, .. }) {
                let _ = this.events_tx.send(AgentEvent::Raw { line: err });
            }
            let _ = this.events_tx.send(ev);
        });
        Ok(())
    }

    fn kill_child(&self) {
        if let Some(c) = self.child.lock().unwrap().as_mut() {
            process::start_kill(c);
        }
    }
}

#[async_trait]
impl RunControl for Arc<AgyRun> {
    async fn send_user(&self, text: String) -> Result<(), String> {
        self.spawn_turn(text)
    }

    async fn decide_permission(&self, _request_id: String, _allow: bool) -> Result<(), String> {
        Err("Antigravity headless runs have no approvals".to_string())
    }

    async fn interrupt(&self) -> Result<(), String> {
        self.interrupted.store(true, Ordering::SeqCst);
        self.kill_child();
        Ok(())
    }

    async fn kill(&self) -> Result<(), String> {
        self.killed.store(true, Ordering::SeqCst);
        self.kill_child();
        let _ = self.events_tx.send(AgentEvent::Exited { code: None });
        Ok(())
    }

    /// Applies from the next turn, which is a new process anyway.
    async fn set_permission_mode(&self, mode: &str) -> Result<(), String> {
        self.settings.lock().unwrap().mode = mode.to_string();
        let _ = self.events_tx.send(AgentEvent::PermissionModeChanged {
            mode: mode.to_string(),
        });
        Ok(())
    }

    async fn set_model(&self, model: Option<&str>) -> Result<(), String> {
        self.settings.lock().unwrap().model = model.map(str::to_string).filter(|m| !m.is_empty());
        Ok(())
    }
}

// ---- wire parsing ----------------------------------------------------------

fn str_of(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}

/// What one turn's lines need to remember between them.
struct TurnState {
    turn: u32,
    /// An `agent_response` step's text so far, by step.
    text: HashMap<u64, String>,
    /// Tool steps whose `ToolCall` has been sent.
    called: HashSet<u64>,
}

impl TurnState {
    fn new(turn: u32) -> Self {
        Self {
            turn,
            text: HashMap::new(),
            called: HashSet::new(),
        }
    }

    /// Unique in the thread: step numbers may start over with each process.
    fn call_id(&self, step: u64) -> String {
        format!("t{}-s{step}", self.turn)
    }
}

/// Normalizes one stream-json line. `conversation` is set from the first event that names one
/// (`SessionStarted`, once per id). Unknown events are dropped. Pure — unit-tested without the CLI.
fn parse_line(
    v: &Value,
    st: &mut TurnState,
    conversation: &mut Option<String>,
) -> Vec<AgentEvent> {
    let kind = v.get("event").and_then(Value::as_str).unwrap_or("");
    // `init`, `step_update` and `result` each keep their payload under their own name.
    let payload = v.get(kind).unwrap_or(&Value::Null);
    let mut out = Vec::new();

    let named = v
        .get("conversation_id")
        .or_else(|| payload.get("conversation_id"))
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty());
    if let Some(id) = named.filter(|id| conversation.as_deref() != Some(*id)) {
        *conversation = Some(id.to_string());
        out.push(AgentEvent::SessionStarted {
            session_id: id.to_string(),
        });
    }

    match kind {
        "step_update" => step_events(payload, st, &mut out),
        "result" => out.push(turn_done(payload)),
        _ => {}
    }
    out
}

fn step_events(p: &Value, st: &mut TurnState, out: &mut Vec<AgentEvent>) {
    let Some(step) = p.get("step_index").and_then(Value::as_u64) else {
        return;
    };
    // `ACTIVE` while it runs; `DONE`, or `ERROR` for a tool that failed or was denied, once over.
    let state = p.get("state").and_then(Value::as_str).unwrap_or("");
    let done = !state.is_empty() && state != "ACTIVE";
    match p.get("step_type").and_then(Value::as_str) {
        Some("agent_response") => {
            let delta = str_of(p, "text_delta");
            let acc = st.text.entry(step).or_default();
            // A `DONE` that repeats the whole text is not new text.
            let repeats_all = done && *acc == delta;
            if !delta.is_empty() && !repeats_all {
                acc.push_str(&delta);
                out.push(AgentEvent::TextDelta {
                    text: delta,
                    parent_tool_use_id: None,
                });
            }
            if done {
                // The closing chunk is a trailing newline.
                let text = st.text.remove(&step).unwrap_or_default();
                let text = text.trim_end();
                if !text.is_empty() {
                    out.push(AgentEvent::Message {
                        role: "assistant".into(),
                        text: text.to_string(),
                        parent_tool_use_id: None,
                    });
                }
            }
        }
        Some("tool") => {
            let info = p.get("tool_info").unwrap_or(&Value::Null);
            let id = st.call_id(step);
            let parameters = info.get("parameters");
            if !st.called.contains(&step) && (parameters.is_some() || done) {
                st.called.insert(step);
                let name = [str_of(p, "tool_name"), str_of(info, "name")]
                    .into_iter()
                    .find(|n| !n.is_empty())
                    .unwrap_or_else(|| "tool".into());
                out.push(AgentEvent::ToolCall {
                    id: id.clone(),
                    name,
                    input: parameters.cloned().unwrap_or_else(|| json!({})),
                    parent_tool_use_id: None,
                });
            }
            if done {
                let (content, is_error) = tool_output(info);
                out.push(AgentEvent::ToolResult {
                    tool_use_id: id,
                    content,
                    is_error,
                });
            }
        }
        // `user_input` echoes the prompt, `checkpoint` is the CLI's own bookkeeping.
        _ => {}
    }
}

/// A tool step's result: its error if it has one, else its output (text as is, anything else as JSON).
fn tool_output(info: &Value) -> (String, bool) {
    if let Some(e) = info.get("error").filter(|e| !e.is_null()) {
        return (error_text(e), true);
    }
    let content = match info.get("output") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(o) => o.to_string(),
    };
    (content, false)
}

/// An `error` is a string or `{type, message}`.
fn error_text(e: &Value) -> String {
    e.as_str()
        .or_else(|| e.get("message").and_then(Value::as_str))
        .or_else(|| e.get("type").and_then(Value::as_str))
        .map_or_else(|| e.to_string(), str::to_string)
}

/// The `result` event: the turn is over. `CANCELED` and `INTERRUPTED` are the user stopping it,
/// not a failure.
fn turn_done(p: &Value) -> AgentEvent {
    let status = str_of(p, "status");
    let error = p
        .get("error")
        .filter(|e| !e.is_null())
        .map(error_text)
        .unwrap_or_default();
    let failed =
        matches!(status.as_str(), "ERROR" | "INVALID") || (status.is_empty() && !error.is_empty());
    let mut text = if failed && !error.is_empty() {
        error
    } else {
        str_of(p, "response").trim_end().to_string()
    };
    // A mode that blocks what the model tried can leave it nothing to say.
    let denied: Vec<&str> = p
        .get("denied_actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|d| d.get("action").and_then(Value::as_str))
        .collect();
    if !failed && text.is_empty() && !denied.is_empty() {
        text = format!(
            "Stopped: this permission mode does not allow {}. Switch the mode to allow it.",
            denied.join(", ")
        );
    }
    // Signed out, the CLI waits 60 s for a browser sign-in nobody is there to do, then says so.
    if failed && text.to_lowercase().contains("authentication") {
        text.push_str(". Sign in once by running `agy login` in a terminal, then try again.");
    }
    AgentEvent::TurnDone {
        final_text: (!text.is_empty()).then_some(text),
        is_error: failed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_are_the_slug_and_name_on_each_line() {
        // What `agy models` 1.5.28 printed (stdout), and lines that are not models.
        let out = "gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\r\n\
                   gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n\
                   Available models:\n\
                   two words\tnot a slug\n\
                   bare-slug\t\n\
                   \n";
        let got: Vec<_> = parse_models(out).into_iter().map(|m| (m.id, m.label)).collect();
        let want = [
            ("gemini-4-hydrogen-high", "Gemini 4 Hydrogen (High)"),
            ("gemini-4-hydrogen-low", "Gemini 4 Hydrogen (Low)"),
            ("bare-slug", "bare-slug"),
        ];
        assert_eq!(got, want.map(|(i, l)| (i.to_string(), l.to_string())));
        assert!(parse_models("").is_empty());
    }

    #[test]
    fn capabilities_are_the_modes_the_flag_has() {
        let caps = AntigravityBackend.capabilities();
        let modes: Vec<_> = caps.permission_modes.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(modes, ["acceptEdits", "plan", "fullAccess"], "the safe default comes first");
        assert_eq!(modes[0], DEFAULT_MODE);
        assert!(!caps.offers_mode("bypassPermissions"));
        // Both modes that write without asking say so; plan does not.
        let acts: Vec<_> = caps.permission_modes.iter().map(|m| m.auto).collect();
        assert_eq!(acts, [true, false, true]);
        assert!(caps.model_switch && caps.queue && caps.end_run);
        assert!(caps.efforts.is_empty() && !caps.cost);
    }

    fn replay(lines: &[Value]) -> (Vec<AgentEvent>, Option<String>) {
        let mut conversation = None;
        let mut st = TurnState::new(0);
        let ev = lines
            .iter()
            .flat_map(|l| parse_line(l, &mut st, &mut conversation))
            .collect();
        (ev, conversation)
    }

    fn step(index: u64, state: &str, step_type: &str, extra: Value) -> Value {
        let mut s = json!({
            "conversation_id": "c1", "step_index": index, "state": state, "step_type": step_type
        });
        s.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        json!({ "event": "step_update", "conversation_id": "c1", "step_update": s })
    }

    #[test]
    fn full_turn_transcript() {
        let (ev, conversation) = replay(&[
            json!({"event":"init","conversation_id":"c1","init":{"cwd":"/w","tools":["run_command"],"permission_mode":"request-review"}}),
            step(0, "DONE", "user_input", json!({})),
            step(1, "ACTIVE", "agent_response", json!({"text_delta":"Let me "})),
            step(1, "ACTIVE", "agent_response", json!({"text_delta":"look."})),
            step(1, "DONE", "agent_response", json!({})),
            step(2, "ACTIVE", "tool", json!({"tool_name":"run_command"})),
            step(2, "DONE", "tool", json!({"tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"echo hi"},"output":"hi\n"}})),
            step(3, "DONE", "checkpoint", json!({})),
            step(4, "ACTIVE", "agent_response", json!({"text_delta":"Done."})),
            step(4, "DONE", "agent_response", json!({})),
            json!({"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"Done.","num_turns":1}}),
        ]);
        assert_eq!(conversation.as_deref(), Some("c1"));
        assert!(matches!(&ev[0], AgentEvent::SessionStarted { session_id } if session_id == "c1"));
        assert!(matches!(&ev[1], AgentEvent::TextDelta { text, .. } if text == "Let me "));
        assert!(matches!(&ev[2], AgentEvent::TextDelta { text, .. } if text == "look."));
        assert!(matches!(&ev[3], AgentEvent::Message { text, .. } if text == "Let me look."));
        assert!(
            matches!(&ev[4], AgentEvent::ToolCall { id, name, input, .. }
            if id == "t0-s2" && name == "run_command" && input["CommandLine"] == "echo hi")
        );
        assert!(
            matches!(&ev[5], AgentEvent::ToolResult { tool_use_id, content, is_error }
            if tool_use_id == "t0-s2" && content == "hi\n" && !is_error)
        );
        assert!(matches!(&ev[6], AgentEvent::TextDelta { text, .. } if text == "Done."));
        assert!(matches!(&ev[7], AgentEvent::Message { text, .. } if text == "Done."));
        assert!(
            matches!(&ev[8], AgentEvent::TurnDone { final_text, is_error }
            if final_text.as_deref() == Some("Done.") && !is_error)
        );
        assert_eq!(ev.len(), 9, "the prompt echo and the checkpoint are dropped");
    }

    #[test]
    fn a_session_is_announced_once_per_conversation() {
        let mut st = TurnState::new(0);
        let mut conversation = Some("c1".to_string());
        let init = json!({"event":"init","conversation_id":"c1","init":{}});
        assert!(parse_line(&init, &mut st, &mut conversation).is_empty());
        let moved = json!({"event":"init","init":{"conversation_id":"c2"}});
        let ev = parse_line(&moved, &mut st, &mut conversation);
        assert!(matches!(&ev[..], [AgentEvent::SessionStarted { session_id }] if session_id == "c2"));
    }

    #[test]
    fn a_done_that_repeats_the_text_adds_nothing() {
        let (ev, _) = replay(&[
            step(1, "ACTIVE", "agent_response", json!({"text_delta":"Hi"})),
            step(1, "DONE", "agent_response", json!({"text_delta":"Hi"})),
        ]);
        let deltas = ev.iter().filter(|e| matches!(e, AgentEvent::TextDelta { .. })).count();
        assert_eq!(deltas, 1);
        assert!(matches!(ev.last(), Some(AgentEvent::Message { text, .. }) if text == "Hi"));
    }

    #[test]
    fn a_tool_is_called_once_and_a_failure_is_an_error() {
        let (ev, _) = replay(&[
            step(2, "ACTIVE", "tool", json!({"tool_name":"run_command","tool_info":{"parameters":{"CommandLine":"x"}}})),
            step(2, "ACTIVE", "tool", json!({"tool_name":"run_command","tool_info":{"parameters":{"CommandLine":"x"}}})),
            step(2, "DONE", "tool", json!({"tool_name":"run_command","tool_info":{"parameters":{"CommandLine":"x"},"error":{"type":"DENIED","message":"needs approval"}}})),
        ]);
        let calls = ev.iter().filter(|e| matches!(e, AgentEvent::ToolCall { .. })).count();
        assert_eq!(calls, 1, "{ev:?}");
        assert!(
            matches!(ev.last(), Some(AgentEvent::ToolResult { content, is_error: true, .. }) if content == "needs approval")
        );
    }

    #[test]
    fn a_tool_that_finishes_without_parameters_is_still_called() {
        let (ev, _) = replay(&[step(5, "DONE", "tool", json!({"tool_name":"view_file"}))]);
        // ev[0] announces the conversation.
        assert!(matches!(&ev[1], AgentEvent::ToolCall { name, input, .. } if name == "view_file" && input == &json!({})));
        assert!(matches!(&ev[2], AgentEvent::ToolResult { content, is_error: false, .. } if content.is_empty()));
    }

    #[test]
    fn structured_output_is_kept_as_json() {
        let (content, is_error) = tool_output(&json!({"output": {"exit_code": 0}}));
        assert_eq!((content.as_str(), is_error), (r#"{"exit_code":0}"#, false));
    }

    #[test]
    fn result_statuses() {
        let done = |p: Value| parse_line(&json!({"event":"result","result":p}), &mut TurnState::new(0), &mut None);
        assert!(matches!(
            &done(json!({"status":"ERROR","error":"unknown model"}))[..],
            [AgentEvent::TurnDone { final_text, is_error: true }] if final_text.as_deref() == Some("unknown model")
        ));
        assert!(matches!(
            &done(json!({"status":"ERROR","error":{"type":"X","message":"boom"},"response":""}))[..],
            [AgentEvent::TurnDone { final_text, is_error: true }] if final_text.as_deref() == Some("boom")
        ));
        assert!(matches!(
            &done(json!({"status":"CANCELED","response":""}))[..],
            [AgentEvent::TurnDone { final_text: None, is_error: false }]
        ));
        // An unknown event or a line with no payload says nothing.
        let mut st = TurnState::new(0);
        assert!(parse_line(&json!({"event":"future_thing"}), &mut st, &mut None).is_empty());
        assert!(parse_line(&json!({"hello":1}), &mut st, &mut None).is_empty());
    }

    /// Lines captured from a real `agy` 1.5.28 turn (ids kept, the `init` tool list cut).
    #[test]
    fn a_real_plain_turn() {
        let (ev, conversation) = replay(&[
            json!({"event":"init","conversation_id":"addce99a","init":{"cwd":"C:\\w","tools":["run_command"],"permission_mode":"request-review"}}),
            serde_json::from_str(r#"{"event":"step_update","step_update":{"conversation_id":"addce99a","step_index":0,"state":"DONE","step_type":"user_input"}}"#).unwrap(),
            serde_json::from_str(r#"{"event":"step_update","step_update":{"conversation_id":"addce99a","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"pong"}}"#).unwrap(),
            serde_json::from_str(r#"{"event":"step_update","step_update":{"conversation_id":"addce99a","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"\n","duration_seconds":3.66,"usage":{"input_tokens":10970,"output_tokens":26,"thinking_tokens":24,"cache_read_tokens":0,"total_tokens":10996}}}"#).unwrap(),
            serde_json::from_str(r#"{"event":"result","result":{"conversation_id":"addce99a","status":"SUCCESS","response":"pong\n","duration_seconds":3.75,"num_turns":1}}"#).unwrap(),
        ]);
        assert_eq!(conversation.as_deref(), Some("addce99a"));
        assert!(matches!(&ev[0], AgentEvent::SessionStarted { session_id } if session_id == "addce99a"));
        assert!(matches!(&ev[1], AgentEvent::TextDelta { text, .. } if text == "pong"));
        assert!(matches!(&ev[2], AgentEvent::TextDelta { text, .. } if text == "\n"));
        assert!(matches!(&ev[3], AgentEvent::Message { text, .. } if text == "pong"), "no trailing newline");
        assert!(matches!(&ev[4], AgentEvent::TurnDone { final_text, is_error: false } if final_text.as_deref() == Some("pong")));
        assert_eq!(ev.len(), 5);
    }

    /// Captured from a real turn in `--mode plan`: the shell was denied, the step ended `ERROR`
    /// (not `DONE`), and the model had nothing to say.
    #[test]
    fn a_real_denied_turn() {
        let (ev, _) = replay(&[
            serde_json::from_str(r#"{"event":"step_update","step_update":{"conversation_id":"c3","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"Get-ChildItem -Force"}}}}"#).unwrap(),
            serde_json::from_str(r#"{"event":"step_update","step_update":{"conversation_id":"c3","step_index":2,"state":"ERROR","step_type":"tool","tool_name":"run_command","duration_seconds":0.55,"tool_info":{"name":"run_command","parameters":{"CommandLine":"Get-ChildItem -Force"},"error":{"type":"TOOL_ERROR","message":"permission check failed: user denied permission to run command"}}}}"#).unwrap(),
            serde_json::from_str(r#"{"event":"result","result":{"conversation_id":"c3","status":"SUCCESS","response":"","num_turns":1,"denied_actions":[{"action":"command","display_name":"Bash"}]}}"#).unwrap(),
        ]);
        assert!(matches!(&ev[0], AgentEvent::SessionStarted { .. }));
        assert!(matches!(&ev[1], AgentEvent::ToolCall { id, input, .. } if id == "t0-s2" && input["CommandLine"] == "Get-ChildItem -Force"));
        assert!(
            matches!(&ev[2], AgentEvent::ToolResult { tool_use_id, content, is_error: true }
            if tool_use_id == "t0-s2" && content.contains("denied permission"))
        );
        assert!(
            matches!(&ev[3], AgentEvent::TurnDone { final_text: Some(t), is_error: false }
            if t.contains("does not allow command"))
        );
    }

    /// A line captured from a real `agy` 1.5.28 run while signed out (stdout, exit 1).
    #[test]
    fn a_signed_out_run_says_how_to_sign_in() {
        let line = r#"{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}"#;
        let ev = parse_line(
            &serde_json::from_str(line).unwrap(),
            &mut TurnState::new(0),
            &mut None,
        );
        // An empty conversation id announces nothing.
        assert!(matches!(
            &ev[..],
            [AgentEvent::TurnDone { final_text: Some(t), is_error: true }]
                if t.starts_with("authentication failed or timed out") && t.contains("agy login")
        ));
    }

    #[test]
    fn tool_ids_do_not_repeat_across_turns() {
        assert_ne!(TurnState::new(0).call_id(2), TurnState::new(1).call_id(2));
    }

    #[test]
    fn args_follow_the_mode_the_model_and_the_conversation() {
        let a = build_args(DEFAULT_MODE, None, None);
        assert_eq!(
            a,
            ["--input-format", "stream-json", "--output-format", "stream-json", "--mode", "accept-edits"]
        );
        assert!(!a.contains(&"-p".to_string()), "-p is not for stdin input");
        // Only an explicit "Full access" drops the flag; an id nobody knows gets the strict one.
        assert!(!build_args(FULL_ACCESS, None, None).contains(&"--mode".to_string()));
        assert!(build_args("whatever", None, None).windows(2).any(|w| w == ["--mode", "accept-edits"]));
        let b = build_args("acceptEdits", Some("m"), Some("c1"));
        assert!(b.windows(2).any(|w| w == ["--mode", "accept-edits"]));
        assert!(b.windows(2).any(|w| w == ["--model", "m"]));
        assert!(b.windows(2).any(|w| w == ["--conversation", "c1"]));
        assert!(build_args("plan", None, None).windows(2).any(|w| w == ["--mode", "plan"]));
        // Nothing here ever asks the CLI to skip its permission checks.
        for mode in [DEFAULT_MODE, FULL_ACCESS, "plan", "bypassPermissions"] {
            let args = build_args(mode, None, None);
            assert!(!args.iter().any(|a| a.contains("dangerously")), "{mode}");
        }
    }

    #[test]
    fn a_prompt_is_one_json_line() {
        let line = user_line("fix it\nthen \"test\"");
        assert!(line.ends_with('\n') && line.matches('\n').count() == 1);
        let v: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(v["event"], "user");
        assert_eq!(v["message"]["content"], "fix it\nthen \"test\"");
    }

    fn run(killed: bool) -> Arc<AgyRun> {
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        Arc::new(AgyRun {
            bin: PathBuf::from("agy"),
            cwd: ".".into(),
            settings: Mutex::new(Settings {
                mode: DEFAULT_MODE.into(),
                model: None,
            }),
            conversation: Mutex::new(None),
            turns: AtomicU32::new(0),
            child: Mutex::new(None),
            busy: AtomicBool::new(false),
            interrupted: AtomicBool::new(false),
            killed: AtomicBool::new(killed),
            events_tx: tx,
        })
    }

    /// Events up to and including the turn's `TurnDone`.
    async fn collect_turn(
        rx: &mut tokio::sync::mpsc::UnboundedReceiver<AgentEvent>,
        label: &str,
    ) -> Vec<AgentEvent> {
        let mut got = Vec::new();
        loop {
            let e = tokio::time::timeout(Duration::from_secs(180), rx.recv())
                .await
                .unwrap_or_else(|_| panic!("{label}: no event for 180 s: {got:?}"))
                .expect("the run's channel closed");
            println!("{label}: {e:?}");
            let done = matches!(e, AgentEvent::TurnDone { .. });
            got.push(e);
            if done {
                return got;
            }
        }
    }

    fn said_pong(events: &[AgentEvent]) -> bool {
        matches!(
            events.last(),
            Some(AgentEvent::TurnDone { final_text: Some(t), is_error: false })
                if t.to_lowercase().contains("pong")
        )
    }

    /// Drives the real backend against a signed-in `agy` (two model calls):
    /// `cargo test --lib antigravity::tests::live -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "needs a signed-in agy and calls the model"]
    async fn live_turn_then_resume() {
        let dir = std::env::temp_dir().join("portal-agy-live");
        std::fs::create_dir_all(&dir).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let params = StartParams {
            cwd: dir.to_string_lossy().into_owned(),
            prompt: "Reply with the single word: pong".into(),
            ..StartParams::default()
        };
        let run = AntigravityBackend.start(params, tx).await.unwrap();

        let first = collect_turn(&mut rx, "turn 1").await;
        assert!(first.iter().any(|e| matches!(e, AgentEvent::SessionStarted { .. })));
        assert!(first.iter().any(|e| matches!(e, AgentEvent::TextDelta { .. })));
        assert!(said_pong(&first), "{first:?}");

        // The turn is over, so the next send is accepted and resumes the same conversation.
        run.send_user("What single word did I ask you to reply with in my first message?".into())
            .await
            .unwrap();
        let second = collect_turn(&mut rx, "turn 2").await;
        assert!(
            !second.iter().any(|e| matches!(e, AgentEvent::SessionStarted { .. })),
            "the second turn is the same conversation"
        );
        assert!(said_pong(&second), "{second:?}");
        run.kill().await.unwrap();
    }

    #[test]
    fn spawn_turn_after_kill_is_refused() {
        assert_eq!(run(true).spawn_turn("hi".into()).unwrap_err(), "run ended");
    }

    #[tokio::test]
    async fn mode_and_model_change_for_the_next_turn() {
        let r = run(false);
        r.set_permission_mode("plan").await.unwrap();
        r.set_model(Some("gemini-x")).await.unwrap();
        {
            let s = r.settings.lock().unwrap();
            assert_eq!((s.mode.as_str(), s.model.as_deref()), ("plan", Some("gemini-x")));
        }
        r.set_model(None).await.unwrap();
        assert_eq!(r.settings.lock().unwrap().model, None);
        assert!(r.decide_permission("x".into(), true).await.is_err());
    }
}
