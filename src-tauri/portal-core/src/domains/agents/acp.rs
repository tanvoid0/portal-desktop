//! `AgentBackend` for any agent that speaks the Agent Client Protocol (ACP,
//! agentclientprotocol.com): JSON-RPC 2.0 over stdio, one JSON object per line. One adapter
//! runs every agent the user registered by command (`acp_agents`), so Gemini CLI, OpenCode,
//! Goose and Antigravity (`agy acp`) need no module of their own. It follows the protocol and
//! nothing an agent does outside it: a tool is shown from the spec's own fields (`kind`,
//! `title`, `rawInput`, `locations`, `content`), never from one agent's tool names.
//!
//! Wire shapes were recorded from a live `agy acp` 1.5.28 (the two replayed runs in
//! `fixtures/`): `initialize` -> `session/new` (answers the modes, models and config options)
//! -> `session/prompt` (answers when the turn is over, with a `stopReason`), while the agent
//! streams `session/update` notifications and may ask `session/request_permission`. The agent
//! can send a request id that is a string (`"1"`), so ids stay JSON values.
//!
//! The client declares no `fs` and no `terminal` capability: the agent reads, writes and
//! runs commands with its own tools, as it does in its own CLI. Any other request from the
//! agent is answered "method not found".
//!
//! What the pickers offer (permission modes, models, efforts) is what the agent last said in a
//! `session/new` answer, kept by agent id in `acp-offers.json` in the config folder: it is there
//! after the agent's first run or after "Check" in settings, and over a restart of Portal.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use std::time::Duration;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{mpsc::UnboundedSender, oneshot, Mutex};
use ts_rs::TS;

use crate::process_ext::NoWindowExt;

use super::acp_agents::{write_whole, AcpAgent};
use super::backend::{
    AgentBackend, BackendModel, EffortOption, PermissionModeOption, ProviderCapabilities, RunControl,
    StartParams,
};
use super::cli_status::BackendStatus;
use super::events::AgentEvent;
use super::process;

/// The only protocol version this client speaks.
const PROTOCOL_VERSION: u64 = 1;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// `session/load` replays the whole conversation before it answers.
const LOAD_TIMEOUT: Duration = Duration::from_secs(120);
/// JSON-RPC's "method not found", and the code ACP gives "authentication required".
const METHOD_NOT_FOUND: i64 = -32601;
const AUTH_REQUIRED: i64 = -32000;

// ---- what an agent said it offers ------------------------------------------

/// How a setting is changed on a live session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Setter {
    /// `session/set_mode` / `session/set_model`.
    Legacy,
    /// `session/set_config_option` with this option's id.
    Config(String),
}

/// What an agent offered in its last `session/new` answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Learned {
    modes: Vec<PermissionModeOption>,
    mode_via: Option<Setter>,
    models: Vec<BackendModel>,
    model_via: Option<Setter>,
    efforts: Vec<EffortOption>,
    effort_via: Option<String>,
    /// The agent sent a `usage_update` (context size), so the UI can draw the ring.
    usage: bool,
}

/// What a session starts with, from the same answer.
#[derive(Debug, Clone, Default)]
struct Current {
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
}

/// Agent id -> what it offers.
type Offers = HashMap<String, Learned>;

const OFFERS_FILE: &str = "acp-offers.json";

static LEARNED: LazyLock<StdMutex<Offers>> =
    LazyLock::new(|| StdMutex::new(offers_path().map(|p| load_offers(&p)).unwrap_or_default()));

/// `None` in this crate's tests, which must not touch the user's file.
fn offers_path() -> Option<PathBuf> {
    (!cfg!(test)).then(|| crate::app_paths::config_dir().join(OFFERS_FILE))
}

/// The file only saves asking the agents again: one that is missing or damaged is no offers,
/// and the next run or Check writes it anew.
fn load_offers(path: &Path) -> Offers {
    let read = match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Offers::new(),
        Err(e) => Err(e.to_string()),
    };
    read.unwrap_or_else(|e| {
        crate::log_warn!("Agents", "could not read {}: {e}", path.display());
        Offers::new()
    })
}

fn save_offers(path: &Path, all: &Offers) -> Result<(), String> {
    write_whole(path, &serde_json::to_string_pretty(all).map_err(|e| e.to_string())?)
}

/// Changes what is known of the agents and keeps it on disk, if that changed anything.
fn update_offers(change: impl FnOnce(&mut Offers)) {
    let mut all = LEARNED.lock().unwrap_or_else(|e| e.into_inner());
    let before = all.clone();
    change(&mut all);
    if *all == before {
        return;
    }
    if let Some(Err(e)) = offers_path().map(|p| save_offers(&p, &all)) {
        crate::log_warn!("Agents", "what an ACP agent offers will not survive a restart: {e}");
    }
}

fn learned_of(id: &str) -> Learned {
    LEARNED.lock().unwrap_or_else(|e| e.into_inner()).get(id).cloned().unwrap_or_default()
}

fn remember(id: &str, learned: Learned) {
    update_offers(|all| {
        all.insert(id.to_string(), learned);
    });
}

/// Drops what these agents offered: they are gone, or their id now starts another command.
pub fn forget<'a>(ids: impl IntoIterator<Item = &'a str>) {
    update_offers(|all| {
        for id in ids {
            all.remove(id);
        }
    });
}

/// What an agent offers, for the UI and for what a caller may ask. Agents are alike but for
/// what they listed.
pub fn capabilities_for(agent_id: &str) -> ProviderCapabilities {
    let l = learned_of(agent_id);
    ProviderCapabilities {
        permission_modes: l.modes,
        model_switch: l.model_via.is_some(),
        efforts: l.efforts,
        context_usage: l.usage,
        // ACP reports tokens, not a price.
        cost: false,
        ..ProviderCapabilities::cli()
    }
}

/// One `select` option of the agent's `configOptions`, flattened out of its groups.
struct ConfigOption {
    id: String,
    category: String,
    current: String,
    /// `(value, name, description)`
    values: Vec<(String, String, String)>,
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn config_options(res: &Value) -> Vec<ConfigOption> {
    let mut out = Vec::new();
    for o in res.get("configOptions").and_then(Value::as_array).into_iter().flatten() {
        if str_of(o, "type") != "select" {
            continue;
        }
        let mut values = Vec::new();
        for item in o.get("options").and_then(Value::as_array).into_iter().flatten() {
            // A group holds its own `options`.
            let inner = item.get("options").and_then(Value::as_array);
            for v in inner.map(|a| a.as_slice()).unwrap_or(std::slice::from_ref(item)) {
                let value = str_of(v, "value");
                if !value.is_empty() {
                    let name = str_of(v, "name");
                    let name = if name.is_empty() { value } else { name };
                    values.push((value.to_string(), name.to_string(), str_of(v, "description").to_string()));
                }
            }
        }
        out.push(ConfigOption {
            id: str_of(o, "id").to_string(),
            category: str_of(o, "category").to_string(),
            current: str_of(o, "currentValue").to_string(),
            values,
        });
    }
    out
}

/// A mode that acts without asking says so in the picker. The protocol does not mark it, so
/// this is a guess from the words an agent uses, and only for that marker.
fn acts_without_asking(id: &str, name: &str) -> bool {
    let text = format!("{id} {name}").to_lowercase();
    ["auto", "accept", "bypass", "yolo", "full access", "dont-ask"].iter().any(|w| text.contains(w))
}

/// Reads an `initialize` + `session/new` answer: what the agent offers and what is set now.
fn learn(session: &Value) -> (Learned, Current) {
    let options = config_options(session);
    let by = |category: &str| options.iter().find(|o| o.category == category);
    let mut learned = Learned::default();
    let mut current = Current::default();

    // Modes: the agent's `modes` (set with `session/set_mode`), else a `mode` config option.
    let legacy = session.pointer("/modes/availableModes").and_then(Value::as_array).filter(|a| !a.is_empty());
    if let Some(list) = legacy {
        let now = str_of(&session["modes"], "currentModeId");
        for m in list {
            let (id, name) = (str_of(m, "id"), str_of(m, "name"));
            if id.is_empty() {
                continue;
            }
            let name = if name.is_empty() { id } else { name };
            learned.modes.push(PermissionModeOption::new(id, name, str_of(m, "description"), acts_without_asking(id, name)));
        }
        learned.mode_via = Some(Setter::Legacy);
        current.mode = Some(now.to_string()).filter(|s| !s.is_empty());
    } else if let Some(o) = by("mode") {
        for (id, name, hint) in &o.values {
            learned.modes.push(PermissionModeOption::new(id, name, hint, acts_without_asking(id, name)));
        }
        learned.mode_via = Some(Setter::Config(o.id.clone()));
        current.mode = Some(o.current.clone()).filter(|s| !s.is_empty());
    }
    // The picker's first mode is the one a thread starts in.
    if let Some(now) = &current.mode {
        if let Some(at) = learned.modes.iter().position(|m| &m.id == now) {
            learned.modes[..=at].rotate_right(1);
        }
    }
    if learned.modes.is_empty() {
        learned.mode_via = None;
    }

    // Models: a `model` config option, else the agent's `models` (`session/set_model`).
    if let Some(o) = by("model").filter(|o| !o.values.is_empty()) {
        learned.models = o.values.iter().map(|(id, name, _)| BackendModel { id: id.clone(), label: name.clone() }).collect();
        learned.model_via = Some(Setter::Config(o.id.clone()));
        current.model = Some(o.current.clone()).filter(|s| !s.is_empty());
    } else if let Some(list) = session.pointer("/models/availableModels").and_then(Value::as_array).filter(|a| !a.is_empty()) {
        for m in list {
            let id = str_of(m, "modelId");
            if !id.is_empty() {
                let name = str_of(m, "name");
                let label = if name.is_empty() { id } else { name };
                learned.models.push(BackendModel { id: id.to_string(), label: label.to_string() });
            }
        }
        learned.model_via = Some(Setter::Legacy);
        current.model = Some(str_of(&session["models"], "currentModelId").to_string()).filter(|s| !s.is_empty());
    }

    // Efforts: the `thought_level` config option, in the order the agent lists them.
    if let Some(o) = by("thought_level").filter(|o| !o.values.is_empty()) {
        learned.efforts = o.values.iter().map(|(id, name, _)| EffortOption { id: id.clone(), label: name.clone() }).collect();
        learned.effort_via = Some(o.id.clone());
        current.effort = Some(o.current.clone()).filter(|s| !s.is_empty());
    }
    (learned, current)
}

// ---- the backend -------------------------------------------------------------

/// What "Check" in settings found, as plain names.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AcpCheck {
    /// The agent's own name for itself (`Antigravity ACP Server`).
    pub agent_name: String,
    pub version: Option<String>,
    pub models: Vec<String>,
    pub modes: Vec<String>,
    pub efforts: Vec<String>,
    /// Ways the agent says it can sign in (it signs in by its own command, not here).
    pub sign_in_methods: Vec<String>,
    pub can_resume: bool,
}

pub struct AcpBackend {
    agent: AcpAgent,
}

impl AcpBackend {
    pub fn new(agent: AcpAgent) -> Self {
        Self { agent }
    }

    fn bin(&self) -> Result<PathBuf, String> {
        which::which(&self.agent.command).map_err(|_| {
            format!("`{}` was not found on PATH. Install {} or fix its command in Settings > AI > Agent CLIs.", self.agent.command, self.agent.name)
        })
    }

    /// Asks the agent what it is and offers, in a throwaway folder: starts it, `initialize`,
    /// `session/new`, then ends it. No model call. Fills what the pickers offer.
    pub async fn check(&self) -> Result<AcpCheck, String> {
        // A folder of its own: an agent that indexes its working folder must not crawl the whole temp dir.
        let dir = std::env::temp_dir().join("portal-acp-check");
        std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        let params = StartParams { cwd: dir.to_string_lossy().into_owned(), ..StartParams::default() };
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        let rpc = Rpc::spawn(&self.bin()?, &self.agent, Some(&params.cwd), tx)?;
        let opened = tokio::time::timeout(Duration::from_secs(20), open(&rpc, &self.agent, &params)).await;
        rpc.kill().await;
        let opened = opened.map_err(|_| format!("{} did not answer in 20 seconds.", self.agent.name))??;
        let init = opened.init;
        Ok(AcpCheck {
            agent_name: str_of(&init["agentInfo"], "name").to_string(),
            version: Some(str_of(&init["agentInfo"], "version").to_string()).filter(|v| !v.is_empty()),
            models: opened.learned.models.iter().map(|m| m.label.clone()).collect(),
            modes: opened.learned.modes.iter().map(|m| m.label.clone()).collect(),
            efforts: opened.learned.efforts.iter().map(|e| e.label.clone()).collect(),
            sign_in_methods: init
                .get("authMethods")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|m| str_of(m, "name").to_string())
                .filter(|n| !n.is_empty())
                .collect(),
            can_resume: can_resume(&init),
        })
    }
}

#[async_trait]
impl AgentBackend for AcpBackend {
    fn id(&self) -> &str {
        &self.agent.id
    }

    fn display_name(&self) -> &str {
        &self.agent.name
    }

    async fn detect(&self) -> bool {
        self.bin().is_ok()
    }

    /// Asks the agent who it is (`initialize`, no session, no model call), so the settings page
    /// has its version. A sign-in cannot be told without a session, so `signed_in` stays unknown.
    async fn status(&self) -> BackendStatus {
        let mut status = BackendStatus::new(self.id(), self.display_name());
        let Ok(bin) = self.bin() else {
            status.hint = Some(format!("`{}` was not found on PATH.", self.agent.command));
            return status;
        };
        status.detected = true;
        status.path = Some(bin.to_string_lossy().into_owned());
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        let init = match Rpc::spawn(&bin, &self.agent, None, tx) {
            Ok(rpc) => {
                let init = tokio::time::timeout(Duration::from_secs(5), rpc.request("initialize", init_params(), REQUEST_TIMEOUT)).await;
                rpc.kill().await;
                init.map_err(|_| "did not answer `initialize` in 5 seconds".to_string()).and_then(|r| r)
            }
            Err(e) => Err(e),
        };
        match init {
            Ok(init) => status.version = Some(str_of(&init["agentInfo"], "version").to_string()).filter(|v| !v.is_empty()),
            // Found on PATH is not the same as an ACP agent: say what went wrong.
            Err(e) => status.hint = Some(format!("{e}. Is `{} {}` an ACP agent?", self.agent.command, self.agent.args.join(" "))),
        }
        status
    }

    async fn list_models(&self) -> Vec<BackendModel> {
        learned_of(&self.agent.id).models
    }

    fn capabilities(&self) -> ProviderCapabilities {
        capabilities_for(&self.agent.id)
    }

    /// Always the mode the thread was in. What the agent offers may not be known before it is
    /// started, and a Plan thread that came back in the agent's default could write files:
    /// `apply_requested` sets the mode or the run does not start.
    fn resume_mode(&self, last: String) -> String {
        last
    }

    async fn start(
        &self,
        params: StartParams,
        events_tx: UnboundedSender<AgentEvent>,
    ) -> Result<Box<dyn RunControl>, String> {
        let bin = self.bin()?;
        crate::domains::projects::move_lock::ensure_unlocked(Path::new(&params.cwd))?;
        let rpc = Rpc::spawn(&bin, &self.agent, Some(&params.cwd), events_tx.clone())?;
        let opened = match open(&rpc, &self.agent, &params).await {
            Ok(o) => o,
            Err(e) => {
                rpc.kill().await;
                return Err(e);
            }
        };
        let session_id = opened.session_id.clone();
        rpc.state.lock().unwrap().session_id = session_id.clone();
        if let Err(e) = apply_requested(&rpc, &self.agent.name, &opened, &params).await {
            rpc.kill().await;
            return Err(e);
        }
        let _ = events_tx.send(AgentEvent::SessionStarted { session_id: session_id.clone() });
        // An agent does not report the mode it was started in, and the thread resumes in the one
        // its log says.
        if let Some(mode) = started_mode(&params, &opened.current) {
            let _ = events_tx.send(AgentEvent::PermissionModeChanged { mode });
        }
        let run = AcpRun(Arc::new(RunInner { rpc, session_id, learned: opened.learned, busy: AtomicBool::new(false) }));
        if !params.prompt.trim().is_empty() {
            if let Err(e) = run.send_user(params.prompt).await {
                run.0.rpc.kill().await;
                return Err(e);
            }
        }
        Ok(Box::new(run))
    }
}

/// What opening a session found.
struct Opened {
    init: Value,
    session_id: String,
    learned: Learned,
    current: Current,
}

fn can_resume(init: &Value) -> bool {
    init.pointer("/agentCapabilities/loadSession").and_then(Value::as_bool).unwrap_or(false)
        || init.pointer("/agentCapabilities/sessionCapabilities/resume").is_some_and(|v| !v.is_null())
}

fn init_params() -> Value {
    json!({
        "protocolVersion": PROTOCOL_VERSION,
        "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
        "clientInfo": { "name": "portal_desktop", "title": "Portal Desktop", "version": env!("CARGO_PKG_VERSION") },
    })
}

/// `initialize`, then `session/new` or the agent's way to take an old session back.
async fn open(rpc: &Rpc, agent: &AcpAgent, params: &StartParams) -> Result<Opened, String> {
    let init = rpc.request("initialize", init_params(), REQUEST_TIMEOUT).await.map_err(|e| {
        format!("{} did not answer `initialize`: {e}. Is `{} {}` an ACP agent?", agent.name, agent.command, agent.args.join(" "))
    })?;
    let version = init.get("protocolVersion").and_then(Value::as_u64);
    if version != Some(PROTOCOL_VERSION) {
        return Err(format!("{} speaks ACP version {}, Portal speaks {PROTOCOL_VERSION}.", agent.name, version.map_or("?".into(), |v| v.to_string())));
    }
    let session_params = |extra: Value| {
        let mut p = json!({ "cwd": params.cwd, "mcpServers": [] });
        if let (Some(p), Some(extra)) = (p.as_object_mut(), extra.as_object()) {
            p.extend(extra.clone());
        }
        p
    };
    let auth = |e: RpcErr| {
        if e.code == AUTH_REQUIRED {
            format!("{} is not signed in. Sign in with its own command, then start again. ({})", agent.name, e.message)
        } else {
            format!("{} could not open a session: {}", agent.name, e.message)
        }
    };
    let (session_id, answer) = match params.resume_session_id.as_deref() {
        None => {
            let res = rpc.request_raw("session/new", session_params(json!({})), REQUEST_TIMEOUT).await.map_err(auth)?;
            let id = str_of(&res, "sessionId").to_string();
            if id.is_empty() {
                return Err(format!("{} answered `session/new` without a session id.", agent.name));
            }
            (id, res)
        }
        Some(sid) => {
            let resume = init.pointer("/agentCapabilities/sessionCapabilities/resume").is_some_and(|v| !v.is_null());
            let load = init.pointer("/agentCapabilities/loadSession").and_then(Value::as_bool).unwrap_or(false);
            let p = session_params(json!({ "sessionId": sid }));
            let res = if resume {
                rpc.request_raw("session/resume", p, REQUEST_TIMEOUT).await.map_err(auth)?
            } else if load {
                // The agent replays the whole conversation first; those updates are already in the thread.
                rpc.state.lock().unwrap().replaying = true;
                let res = rpc.request_raw("session/load", p, LOAD_TIMEOUT).await;
                rpc.state.lock().unwrap().replaying = false;
                res.map_err(auth)?
            } else {
                return Err(format!("{} cannot take an earlier session back.", agent.name));
            };
            (sid.to_string(), res)
        }
    };
    let (learned, current) = learn(&answer);
    let (learned, store) = settle(learned, learned_of(&agent.id), params.resume_session_id.is_none());
    if store {
        remember(&agent.id, learned.clone());
    }
    Ok(Opened { init, session_id, learned, current })
}

fn offers_anything(l: &Learned) -> bool {
    !(l.modes.is_empty() && l.models.is_empty() && l.efforts.is_empty())
}

/// What a session's answer means for what the pickers offer: `(what this run uses, whether to
/// remember it)`. An agent that offers nothing on a resume still offers what it offered before; a
/// resumed session answers with its own current mode, so only a fresh one (or the first answer
/// ever) sets the pickers' default; a context ring seen once stays on.
fn settle(answer: Learned, known: Learned, fresh: bool) -> (Learned, bool) {
    let known_offers = offers_anything(&known);
    let mut learned = if offers_anything(&answer) { answer } else { known.clone() };
    learned.usage |= known.usage;
    (learned, fresh || !known_offers)
}

/// The mode to put the session in, and how; `None` if it is already in it or none was asked for.
/// One the agent does not offer is an error: running in another could do what it was to prevent.
fn mode_to_set<'a>(agent: &str, learned: &'a Learned, current: &Current, p: &'a StartParams) -> Result<Option<(&'a Setter, &'a str)>, String> {
    let mode = p.permission_mode.trim();
    if mode.is_empty() || current.mode.as_deref() == Some(mode) {
        return Ok(None);
    }
    match &learned.mode_via {
        Some(via) if learned.modes.iter().any(|m| m.id == mode) => Ok(Some((via, mode))),
        _ => Err(format!("{agent} does not offer the permission mode '{mode}' this thread is in, so it was not started. Pick another mode and send again.")),
    }
}

/// The mode a session that just started is in, where that is known.
fn started_mode(p: &StartParams, current: &Current) -> Option<String> {
    Some(p.permission_mode.trim()).filter(|m| !m.is_empty()).map(str::to_string).or_else(|| current.mode.clone())
}

/// Applies what the launcher asked for beyond the agent's own defaults.
async fn apply_requested(rpc: &Rpc, agent: &str, o: &Opened, p: &StartParams) -> Result<(), String> {
    let sid = &o.session_id;
    if let Some((via, mode)) = mode_to_set(agent, &o.learned, &o.current, p)? {
        rpc.set_mode(sid, via, mode).await?;
    }
    if let Some(model) = p.model.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        if o.current.model.as_deref() != Some(model) {
            let via = o.learned.model_via.as_ref().ok_or("this agent cannot change its model")?;
            rpc.set_model(sid, via, model).await?;
        }
    }
    if let Some(effort) = p.effort.as_deref().filter(|e| !e.is_empty()) {
        if o.current.effort.as_deref() != Some(effort) {
            let id = o.learned.effort_via.as_ref().ok_or("this agent has no effort levels")?;
            rpc.set_config(sid, id, effort).await?;
        }
    }
    Ok(())
}

// ---- the run -----------------------------------------------------------------

struct RunInner {
    rpc: Arc<Rpc>,
    session_id: String,
    learned: Learned,
    /// A `session/prompt` is out: one at a time.
    busy: AtomicBool,
}

struct AcpRun(Arc<RunInner>);

#[async_trait]
impl RunControl for AcpRun {
    async fn send_user(&self, text: String) -> Result<(), String> {
        let run = &self.0;
        if run.rpc.killed.load(Ordering::SeqCst) {
            return Err("run ended".into());
        }
        if run.busy.swap(true, Ordering::SeqCst) {
            return Err("the agent is still working on the last message; wait for it or interrupt".into());
        }
        run.rpc.state.lock().unwrap().begin_turn();
        let prompt = json!({ "sessionId": run.session_id, "prompt": [{ "type": "text", "text": text }] });
        let (_, rx) = match run.rpc.send("session/prompt", prompt).await {
            Ok(sent) => sent,
            Err(e) => {
                run.busy.store(false, Ordering::SeqCst);
                return Err(e);
            }
        };
        // Detached: the answer comes when the turn ends, and callers hold the service's `runs` lock.
        let run = Arc::clone(&self.0);
        tokio::spawn(async move {
            let Ok(answer) = rx.await else {
                // The agent exited; the `Exited` event says so.
                run.busy.store(false, Ordering::SeqCst);
                return;
            };
            let (events, done) = end_turn(&mut run.rpc.state.lock().unwrap(), answer);
            for e in events {
                let _ = run.rpc.events_tx.send(e);
            }
            // Cleared first, so the follow-up the UI sends on `TurnDone` is not refused.
            run.busy.store(false, Ordering::SeqCst);
            let _ = run.rpc.events_tx.send(done);
        });
        Ok(())
    }

    async fn decide_permission(&self, request_id: String, allow: bool) -> Result<(), String> {
        let rpc = &self.0.rpc;
        let pending = rpc
            .approvals
            .lock()
            .unwrap()
            .remove(&request_id)
            .ok_or_else(|| "no such pending permission request".to_string())?;
        let picked = pick_option(&pending.options, allow);
        let outcome = match &picked {
            Some(option_id) => json!({ "outcome": "selected", "optionId": option_id }),
            // The agent offered nothing that says yes or no: ending the question is all that is left.
            None => json!({ "outcome": "cancelled" }),
        };
        rpc.reply(&pending.id, json!({ "outcome": outcome })).await?;
        // A cancelled question allowed nothing, whichever button was pressed.
        let _ = rpc.events_tx.send(AgentEvent::PermissionResolved { request_id, allowed: allow && picked.is_some() });
        Ok(())
    }

    async fn interrupt(&self) -> Result<(), String> {
        let run = &self.0;
        if !run.busy.load(Ordering::SeqCst) {
            return Ok(());
        }
        // The protocol wants every open question answered "cancelled" before the turn is.
        let open: Vec<(String, Value)> = run.rpc.approvals.lock().unwrap().drain().map(|(k, p)| (k, p.id)).collect();
        for (request_id, id) in open {
            let _ = run.rpc.reply(&id, json!({ "outcome": { "outcome": "cancelled" } })).await;
            let _ = run.rpc.events_tx.send(AgentEvent::PermissionResolved { request_id, allowed: false });
        }
        run.rpc.notify("session/cancel", json!({ "sessionId": run.session_id })).await
    }

    async fn kill(&self) -> Result<(), String> {
        self.0.rpc.kill().await;
        // The terminal event is ours to send rather than wait for the reader's EOF; the service takes the first.
        let _ = self.0.rpc.events_tx.send(AgentEvent::Exited { code: None });
        Ok(())
    }

    async fn set_permission_mode(&self, mode: &str) -> Result<(), String> {
        let run = &self.0;
        let via = run.learned.mode_via.as_ref().ok_or("this agent has no permission modes")?;
        run.rpc.set_mode(&run.session_id, via, mode).await?;
        let _ = run.rpc.events_tx.send(AgentEvent::PermissionModeChanged { mode: mode.to_string() });
        Ok(())
    }

    async fn set_model(&self, model: Option<&str>) -> Result<(), String> {
        let run = &self.0;
        let via = run.learned.model_via.as_ref().ok_or("this agent cannot change its model")?;
        // `None` is "the agent's default": the first one it listed.
        let model = model.map(str::to_string).or_else(|| run.learned.models.first().map(|m| m.id.clone()));
        let Some(model) = model else { return Ok(()) };
        run.rpc.set_model(&run.session_id, via, &model).await
    }

    async fn set_effort(&self, effort: Option<&str>) -> Result<(), String> {
        let run = &self.0;
        let id = run.learned.effort_via.as_ref().ok_or("this agent has no effort levels")?;
        let effort = effort.map(str::to_string).or_else(|| run.learned.efforts.first().map(|e| e.id.clone()));
        let Some(effort) = effort else { return Ok(()) };
        run.rpc.set_config(&run.session_id, id, &effort).await
    }
}

/// The option that says yes (or no), by the protocol's kinds: a one-time choice first.
fn pick_option(options: &[(String, String)], allow: bool) -> Option<String> {
    let kinds: [&str; 2] = if allow { ["allow_once", "allow_always"] } else { ["reject_once", "reject_always"] };
    kinds.iter().find_map(|k| options.iter().find(|(_, kind)| kind == k)).map(|(id, _)| id.clone())
}

// ---- JSON-RPC plumbing -------------------------------------------------------

/// A JSON-RPC error: the code says what kind (`-32000` is "sign in first").
#[derive(Debug)]
struct RpcErr {
    code: i64,
    message: String,
}

impl std::fmt::Display for RpcErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

struct PendingApproval {
    /// The agent's JSON-RPC id (a number or a string), echoed in the answer.
    id: Value,
    /// `(optionId, kind)` as offered.
    options: Vec<(String, String)>,
}

struct Rpc {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    next_id: AtomicI64,
    pending: StdMutex<HashMap<i64, oneshot::Sender<Result<Value, RpcErr>>>>,
    /// `PermissionRequest.request_id` -> the agent's question.
    approvals: StdMutex<HashMap<String, PendingApproval>>,
    state: StdMutex<RunState>,
    killed: AtomicBool,
    /// Reader hit EOF; set under the `pending` lock so no request slips in after.
    closed: AtomicBool,
    events_tx: UnboundedSender<AgentEvent>,
    agent_id: String,
}

/// A run's state across updates; pure helpers below read and write it, so a recorded run
/// replays without a process.
#[derive(Default)]
struct RunState {
    session_id: String,
    /// `session/load` is replaying the old conversation; none of it is new.
    replaying: bool,
    seen_tools: HashSet<String>,
    done_tools: HashSet<String>,
    /// The agent message being streamed, and its id when the agent gives one.
    msg_id: Option<String>,
    msg_text: String,
    /// The last whole message of the turn, reported as `TurnDone.final_text`.
    last_text: Option<String>,
    /// The latest `usage_update`.
    used: Option<u64>,
    size: Option<u64>,
    /// A `usage_update` came in; the caller notes it in what the agent offers.
    saw_usage: bool,
}

impl RunState {
    fn begin_turn(&mut self) {
        self.msg_id = None;
        self.msg_text.clear();
        self.last_text = None;
    }
}

impl Rpc {
    fn spawn(
        bin: &Path,
        agent: &AcpAgent,
        cwd: Option<&str>,
        events_tx: UnboundedSender<AgentEvent>,
    ) -> Result<Arc<Self>, String> {
        // An npm install is a `.cmd` shim, which Windows cannot start directly.
        let shim = bin
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
        let mut cmd = if shim {
            let mut c = tokio::process::Command::new("cmd");
            c.arg("/C").arg(bin);
            c
        } else {
            tokio::process::Command::new(bin)
        };
        cmd.args(&agent.args).no_window();
        if let Some(cwd) = cwd {
            cmd.current_dir(cwd);
        }
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| format!("failed to start {}: {e}", agent.name))?;
        let stdin = child.stdin.take().ok_or("the agent has no stdin")?;
        let stdout = child.stdout.take().ok_or("the agent has no stdout")?;
        let mut stderr = child.stderr.take().ok_or("the agent has no stderr")?;

        let rpc = Arc::new(Rpc {
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            next_id: AtomicI64::new(1),
            pending: StdMutex::new(HashMap::new()),
            approvals: StdMutex::new(HashMap::new()),
            state: StdMutex::new(RunState::default()),
            killed: AtomicBool::new(false),
            closed: AtomicBool::new(false),
            events_tx,
            agent_id: agent.id.clone(),
        });

        let (stderr_tx, stderr_rx) = oneshot::channel::<String>();
        tokio::spawn(async move {
            // Drained to the end (a closed pipe can kill the agent), capped after.
            let mut buf = String::new();
            let _ = stderr.read_to_string(&mut buf).await;
            buf.truncate(buf.floor_char_boundary(16 * 1024));
            let _ = stderr_tx.send(buf);
        });

        let pump = Arc::clone(&rpc);
        tokio::spawn(async move {
            // Bytes, not `lines()`: one line that is not UTF-8 (a Windows tool's logging) must not
            // look like the agent closing its output.
            let mut reader = BufReader::new(stdout);
            let mut raw = Vec::new();
            loop {
                raw.clear();
                if !matches!(reader.read_until(b'\n', &mut raw).await, Ok(n) if n > 0) {
                    break;
                }
                // A line that is not JSON is the agent's own logging.
                if let Ok(msg) = serde_json::from_str::<Value>(String::from_utf8_lossy(&raw).trim()) {
                    pump.dispatch(msg).await;
                }
            }
            // Fail what is in flight instead of letting it time out.
            {
                let mut pending = pump.pending.lock().unwrap();
                pump.closed.store(true, Ordering::SeqCst);
                pending.clear();
            }
            if !pump.killed.load(Ordering::SeqCst) {
                let detail = tokio::time::timeout(Duration::from_secs(2), stderr_rx)
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .unwrap_or_default();
                if !detail.trim().is_empty() {
                    let _ = pump.events_tx.send(AgentEvent::Raw { line: detail.trim().to_string() });
                }
            }
            let code = pump.child.lock().await.wait().await.ok().and_then(|s| s.code());
            let _ = pump.events_tx.send(AgentEvent::Exited { code });
        });
        Ok(rpc)
    }

    async fn write(&self, value: &Value) -> Result<(), String> {
        let mut s = value.to_string();
        s.push('\n');
        self.stdin
            .lock()
            .await
            .write_all(s.as_bytes())
            .await
            .map_err(|e| format!("the agent's stdin write failed: {e}"))
    }

    /// Registers and writes a request; returns its id and the answer's channel.
    async fn send(&self, method: &str, params: Value) -> Result<(i64, oneshot::Receiver<Result<Value, RpcErr>>), String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.pending.lock().unwrap();
            if self.closed.load(Ordering::SeqCst) {
                return Err("the agent exited".to_string());
            }
            pending.insert(id, tx);
        }
        if let Err(e) = self.write(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).await {
            self.pending.lock().unwrap().remove(&id);
            return Err(e);
        }
        Ok((id, rx))
    }

    async fn request_raw(&self, method: &str, params: Value, wait: Duration) -> Result<Value, RpcErr> {
        let fail = |message: String| RpcErr { code: 0, message };
        let (id, rx) = self.send(method, params).await.map_err(fail)?;
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err(fail("the agent exited".into())),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(fail(format!("`{method}` timed out")))
            }
        }
    }

    async fn request(&self, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
        self.request_raw(method, params, wait).await.map_err(|e| e.message)
    }

    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.write(&json!({ "jsonrpc": "2.0", "method": method, "params": params })).await
    }

    async fn reply(&self, id: &Value, result: Value) -> Result<(), String> {
        self.write(&json!({ "jsonrpc": "2.0", "id": id, "result": result })).await
    }

    async fn set_mode(&self, sid: &str, via: &Setter, mode: &str) -> Result<(), String> {
        let res = match via {
            Setter::Legacy => self.request("session/set_mode", json!({ "sessionId": sid, "modeId": mode }), REQUEST_TIMEOUT).await,
            Setter::Config(id) => self.config_request(sid, id, mode).await,
        };
        res.map(|_| ())
    }

    async fn set_model(&self, sid: &str, via: &Setter, model: &str) -> Result<(), String> {
        let res = match via {
            Setter::Legacy => self.request("session/set_model", json!({ "sessionId": sid, "modelId": model }), REQUEST_TIMEOUT).await,
            Setter::Config(id) => self.config_request(sid, id, model).await,
        };
        res.map(|_| ())
    }

    async fn set_config(&self, sid: &str, config_id: &str, value: &str) -> Result<(), String> {
        self.config_request(sid, config_id, value).await.map(|_| ())
    }

    async fn config_request(&self, sid: &str, config_id: &str, value: &str) -> Result<Value, String> {
        self.request(
            "session/set_config_option",
            json!({ "sessionId": sid, "configId": config_id, "value": value }),
            REQUEST_TIMEOUT,
        )
        .await
    }

    async fn kill(&self) {
        self.killed.store(true, Ordering::SeqCst);
        process::start_kill(&mut *self.child.lock().await);
    }

    async fn dispatch(&self, msg: Value) {
        match classify(&msg) {
            Incoming::Response { id, result } => {
                if let Some(tx) = self.pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(result);
                }
            }
            Incoming::Request { id, method, params } => {
                if method == "session/request_permission" {
                    let key = id_key(&id);
                    let (event, options) = permission_request(&params, key.clone());
                    self.approvals.lock().unwrap().insert(key, PendingApproval { id, options });
                    let _ = self.events_tx.send(event);
                } else {
                    let error = json!({ "code": METHOD_NOT_FOUND, "message": format!("unsupported request {method}") });
                    let _ = self.write(&json!({ "jsonrpc": "2.0", "id": id, "error": error })).await;
                }
            }
            Incoming::Notification { method, params } => {
                if method != "session/update" {
                    return;
                }
                let (events, usage) = {
                    let mut st = self.state.lock().unwrap();
                    let events = on_update(&params["update"], &mut st);
                    (events, std::mem::take(&mut st.saw_usage))
                };
                if usage {
                    update_offers(|all| all.entry(self.agent_id.clone()).or_default().usage = true);
                }
                for e in events {
                    let _ = self.events_tx.send(e);
                }
            }
        }
    }
}

// ---- wire parsing ------------------------------------------------------------

enum Incoming {
    Response { id: i64, result: Result<Value, RpcErr> },
    Request { id: Value, method: String, params: Value },
    Notification { method: String, params: Value },
}

/// Splits one line into an answer, a request from the agent, or a notification.
fn classify(msg: &Value) -> Incoming {
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    match (msg.get("method").and_then(Value::as_str), msg.get("id").filter(|id| !id.is_null())) {
        (Some(m), Some(id)) => Incoming::Request { id: id.clone(), method: m.to_string(), params },
        (Some(m), None) => Incoming::Notification { method: m.to_string(), params },
        _ => {
            // Our own ids are numbers; an agent may echo one back as a string.
            let id = match msg.get("id") {
                Some(Value::Number(n)) => n.as_i64(),
                Some(Value::String(s)) => s.parse().ok(),
                _ => None,
            }
            .unwrap_or(-1);
            let result = match msg.get("error") {
                Some(e) => Err(RpcErr {
                    code: e.get("code").and_then(Value::as_i64).unwrap_or(0),
                    message: e.get("message").and_then(Value::as_str).unwrap_or("the agent's request failed").to_string(),
                }),
                None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
            };
            Incoming::Response { id, result }
        }
    }
}

/// A JSON-RPC id as the key the UI sends back.
fn id_key(id: &Value) -> String {
    id.as_str().map_or_else(|| id.to_string(), str::to_string)
}

/// The text of a content block; other kinds (image, audio, resource) have none to show.
fn block_text(block: &Value) -> &str {
    if str_of(block, "type") == "text" { str_of(block, "text") } else { "" }
}

/// The tool a `ToolCall` (or the call inside a permission request) names, and what to show of
/// its input. The protocol's `kind` picks a name the feed already draws well; the agent's own
/// `rawInput` is kept, with the standard `locations` and `title` added where it has no key.
fn tool_parts(call: &Value) -> (String, Value) {
    let kind = str_of(call, "kind");
    let title = str_of(call, "title");
    let name = match kind {
        "execute" => "shell",
        "fetch" => "webfetch",
        "read" | "edit" | "search" | "delete" | "move" | "think" => kind,
        _ if !title.is_empty() => title,
        _ => "tool",
    };
    let mut input = call.get("rawInput").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    if let Some(o) = input.as_object_mut() {
        let path = call.pointer("/locations/0/path").and_then(Value::as_str);
        if let Some(path) = path {
            o.entry("path").or_insert_with(|| json!(path));
        }
        if !title.is_empty() {
            o.entry("title").or_insert_with(|| json!(title));
            // A command's title is the command line when the agent gives no other.
            if kind == "execute" && !["command", "cmd", "CommandLine"].iter().any(|k| o.contains_key(*k)) {
                o.insert("command".into(), json!(title));
            }
        }
    }
    (name.to_string(), input)
}

fn permission_request(p: &Value, request_id: String) -> (AgentEvent, Vec<(String, String)>) {
    let (tool_name, tool_input) = tool_parts(&p["toolCall"]);
    let options = p
        .get("options")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|o| (str_of(o, "optionId").to_string(), str_of(o, "kind").to_string()))
        .collect();
    (AgentEvent::PermissionRequest { request_id, tool_name, tool_input, suggestions: Vec::new() }, options)
}

/// What a finished tool call returned, as text: the agent's `content` blocks, else its
/// `rawOutput`.
fn tool_output(update: &Value) -> String {
    let mut parts = Vec::new();
    for c in update.get("content").and_then(Value::as_array).into_iter().flatten() {
        match str_of(c, "type") {
            "content" => parts.push(block_text(&c["content"]).to_string()),
            "diff" => parts.push(format!("Edited {}", str_of(c, "path"))),
            "terminal" => parts.push("(ran in the agent's terminal)".to_string()),
            _ => {}
        }
    }
    let text = parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n");
    if !text.is_empty() {
        return text;
    }
    match update.get("rawOutput") {
        Some(Value::String(s)) => s.clone(),
        Some(v) if v.as_object().is_some_and(|o| !o.is_empty()) => v.to_string(),
        _ => String::new(),
    }
}

/// The agent message in flight, ended as a whole `Message`.
fn flush_message(st: &mut RunState, out: &mut Vec<AgentEvent>) {
    st.msg_id = None;
    let text = std::mem::take(&mut st.msg_text);
    if !text.trim().is_empty() {
        st.last_text = Some(text.clone());
        out.push(AgentEvent::Message { role: "assistant".into(), text, parent_tool_use_id: None });
    }
}

/// One `session/update` into events. Pure: a recorded run replays through it with no process.
fn on_update(update: &Value, st: &mut RunState) -> Vec<AgentEvent> {
    if st.replaying {
        return Vec::new();
    }
    let mut out = Vec::new();
    match str_of(update, "sessionUpdate") {
        "agent_message_chunk" => {
            let text = block_text(&update["content"]);
            if text.is_empty() {
                return out;
            }
            // A new message id ends the one before it.
            let id = update.get("messageId").and_then(Value::as_str).map(str::to_string);
            if id.is_some() && st.msg_id.is_some() && id != st.msg_id {
                flush_message(st, &mut out);
            }
            if id.is_some() {
                st.msg_id = id;
            }
            st.msg_text.push_str(text);
            out.push(AgentEvent::TextDelta { text: text.to_string(), parent_tool_use_id: None });
        }
        "agent_thought_chunk" => {
            let text = block_text(&update["content"]);
            if !text.is_empty() {
                out.push(AgentEvent::ThinkingDelta { text: text.to_string(), parent_tool_use_id: None });
            }
        }
        "tool_call" => {
            flush_message(st, &mut out);
            tool_started(update, st, &mut out);
            tool_finished(update, st, &mut out);
        }
        "tool_call_update" => {
            // An update for a call never announced still gets its call first.
            tool_started(update, st, &mut out);
            tool_finished(update, st, &mut out);
        }
        "plan" => {
            let items: Vec<Value> = update
                .get("entries")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|e| json!({ "content": str_of(e, "content"), "status": str_of(e, "status"), "activeForm": str_of(e, "content") }))
                .collect();
            out.push(AgentEvent::Todos { items: Value::Array(items) });
        }
        "available_commands_update" => {
            let names = update
                .get("availableCommands")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|c| str_of(c, "name").trim_start_matches('/').to_string())
                .filter(|n| !n.is_empty())
                .collect();
            out.push(AgentEvent::SlashCommands { names });
        }
        "current_mode_update" => {
            let mode = str_of(update, "currentModeId");
            if !mode.is_empty() {
                out.push(AgentEvent::PermissionModeChanged { mode: mode.to_string() });
            }
        }
        "usage_update" => {
            st.used = update.get("used").and_then(Value::as_u64);
            st.size = update.get("size").and_then(Value::as_u64);
            st.saw_usage = true;
        }
        // `user_message_chunk`, `session_info_update`, `config_option_update`, and what a
        // later version of the protocol adds: nothing here to show.
        _ => {}
    }
    out
}

/// A tool call the feed has not seen yet becomes a `ToolCall`.
fn tool_started(update: &Value, st: &mut RunState, out: &mut Vec<AgentEvent>) {
    let id = str_of(update, "toolCallId");
    if id.is_empty() || !st.seen_tools.insert(id.to_string()) {
        return;
    }
    let (name, input) = tool_parts(update);
    out.push(AgentEvent::ToolCall { id: id.to_string(), name, input, parent_tool_use_id: None });
}

/// A tool call that ended (`completed` or `failed`) becomes one `ToolResult`.
fn tool_finished(update: &Value, st: &mut RunState, out: &mut Vec<AgentEvent>) {
    let status = str_of(update, "status");
    let id = str_of(update, "toolCallId");
    if (status != "completed" && status != "failed") || id.is_empty() || !st.done_tools.insert(id.to_string()) {
        return;
    }
    out.push(AgentEvent::ToolResult { tool_use_id: id.to_string(), content: tool_output(update), is_error: status == "failed" });
}

/// The `session/prompt` answer ends the turn: what to send before `TurnDone`, and `TurnDone`
/// itself, which the caller sends once the run can take another message.
fn end_turn(st: &mut RunState, answer: Result<Value, RpcErr>) -> (Vec<AgentEvent>, AgentEvent) {
    let mut out = Vec::new();
    flush_message(st, &mut out);
    let final_text = st.last_text.take();
    let done = match answer {
        Err(e) => {
            out.push(AgentEvent::Raw { line: format!("the agent failed the turn: {}", e.message) });
            AgentEvent::TurnDone { final_text: Some(e.message), is_error: true }
        }
        Ok(res) => {
            let thinking = res.pointer("/usage/thoughtTokens").and_then(Value::as_u64);
            if thinking.is_some() || st.used.is_some() {
                out.push(AgentEvent::TurnStats {
                    thinking_tokens: thinking.unwrap_or(0),
                    context_tokens: st.used.unwrap_or(0),
                    context_window: st.size,
                });
            }
            // `cancelled` is the user's own interrupt; the others are the agent giving up.
            let stopped = match str_of(&res, "stopReason") {
                "max_tokens" => Some("The agent stopped: it ran out of tokens for this reply."),
                "max_turn_requests" => Some("The agent stopped: it hit its limit of model calls in one turn."),
                "refusal" => Some("The agent refused to continue."),
                _ => None,
            };
            match stopped {
                Some(why) => AgentEvent::TurnDone { final_text: Some(why.to_string()), is_error: true },
                None => AgentEvent::TurnDone { final_text, is_error: false },
            }
        }
    };
    (out, done)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A real `agy acp` 1.5.28 handshake: the `initialize` and `session/new` answers.
    const HANDSHAKE: &str = include_str!("fixtures/acp-agy-handshake.jsonl");
    /// A real one-word turn.
    const PING: &str = include_str!("fixtures/acp-agy-ping.jsonl");
    /// A real turn that wrote a file and, after asking, ran a command.
    const TOOLS: &str = include_str!("fixtures/acp-agy-tools.jsonl");

    fn lines(text: &str) -> Vec<Value> {
        text.lines().filter(|l| !l.trim().is_empty()).map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    /// Feeds agent -> client lines through the same classify / update / permission path
    /// `Rpc::dispatch` uses; the prompt answer ends the turn. Returns every event in order.
    fn replay(text: &str) -> Vec<AgentEvent> {
        let mut st = RunState::default();
        let mut out = Vec::new();
        for l in lines(text) {
            match classify(&l) {
                Incoming::Notification { method, params } if method == "session/update" => {
                    out.extend(on_update(&params["update"], &mut st));
                }
                Incoming::Request { id, method, params } if method == "session/request_permission" => {
                    out.push(permission_request(&params, id_key(&id)).0);
                }
                Incoming::Response { result, .. } => {
                    let (before, done) = end_turn(&mut st, result);
                    out.extend(before);
                    out.push(done);
                }
                _ => {}
            }
        }
        out
    }

    fn handshake() -> (Value, Value) {
        let l = lines(HANDSHAKE);
        let result = |v: &Value| v["result"].clone();
        (result(&l[0]), result(&l[1]))
    }

    #[test]
    fn the_handshake_says_what_the_agent_offers() {
        let (init, session) = handshake();
        assert_eq!(init["protocolVersion"], 1);
        assert!(can_resume(&init), "agy loads and resumes sessions");
        let (learned, current) = learn(&session);

        let modes: Vec<_> = learned.modes.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(modes, ["default", "accept-edits", "auto", "plan"], "the agent's current mode first");
        let acts: Vec<_> = learned.modes.iter().map(|m| m.auto).collect();
        assert_eq!(acts, [false, true, true, false]);
        assert_eq!(learned.mode_via, Some(Setter::Legacy));
        assert_eq!(current.mode.as_deref(), Some("default"));

        // The config option wins over the older `models` list, whose ids fold the effort in.
        let models: Vec<_> = learned.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(models, ["gemini-4-hydrogen"]);
        assert_eq!(learned.model_via, Some(Setter::Config("model".into())));
        assert_eq!(current.model.as_deref(), Some("gemini-4-hydrogen"));

        let efforts: Vec<_> = learned.efforts.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(efforts, ["low", "medium", "high", "xhigh"], "lowest first, as the agent lists them");
        assert_eq!(learned.effort_via.as_deref(), Some("thought_level"));
        assert_eq!(current.effort.as_deref(), Some("high"));
    }

    #[test]
    fn what_an_agent_offered_is_what_its_capabilities_say() {
        let (_, session) = handshake();
        assert!(capabilities_for("acp-test-unknown").permission_modes.is_empty(), "nothing before it has been asked");
        remember("acp-test-caps", learn(&session).0);
        let caps = capabilities_for("acp-test-caps");
        assert!(caps.offers_mode("accept-edits") && !caps.offers_mode("bypassPermissions"));
        assert!(caps.offers_effort("xhigh") && caps.model_switch);
        assert!(!caps.cost && caps.queue && caps.end_run && !caps.steer && !caps.context_usage);
        // A `usage_update` seen later turns the context ring on.
        LEARNED.lock().unwrap().get_mut("acp-test-caps").unwrap().usage = true;
        assert!(capabilities_for("acp-test-caps").context_usage);
        // An agent that is removed takes its offers with it.
        forget(["acp-test-caps"]);
        assert!(capabilities_for("acp-test-caps").permission_modes.is_empty());
    }

    #[test]
    fn what_an_agent_offered_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config").join(OFFERS_FILE);
        assert!(load_offers(&path).is_empty(), "no file yet");

        let mut learned = learn(&handshake().1).0;
        learned.usage = true;
        let all = Offers::from([("acp-agy".to_string(), learned)]);
        save_offers(&path, &all).unwrap();
        assert_eq!(load_offers(&path), all);

        // It is only a cache: a damaged file is no offers, and the next save replaces it.
        std::fs::write(&path, "{ not json").unwrap();
        assert!(load_offers(&path).is_empty());
        save_offers(&path, &all).unwrap();
        assert_eq!(load_offers(&path), all);
    }

    #[test]
    fn a_thread_never_resumes_in_another_mode_than_its_own() {
        let agent = AcpAgent { id: "acp-test-resume".into(), name: "Agy".into(), command: "agy".into(), args: vec!["acp".into()] };
        let backend = AcpBackend::new(agent);
        assert!(!backend.capabilities().offers_mode("plan"), "not asked yet, as after a restart");
        assert_eq!(backend.resume_mode("plan".into()), "plan");

        let (learned, current) = learn(&handshake().1);
        let asked = |mode: &str| StartParams { permission_mode: mode.into(), ..Default::default() };
        let set = |learned: &Learned, mode: &str| {
            mode_to_set("Agy", learned, &current, &asked(mode)).map(|m| m.map(|(_, mode)| mode.to_string()))
        };
        assert_eq!(set(&learned, "plan"), Ok(Some("plan".into())));
        assert_eq!(set(&learned, "default"), Ok(None), "it is already in it");
        assert_eq!(set(&learned, ""), Ok(None));
        // A mode it does not offer, or an agent that offers none, does not start at all.
        assert!(set(&learned, "gone").unwrap_err().contains("'gone'"));
        assert!(set(&Learned::default(), "plan").is_err());

        // The thread's log is told the mode, asked for or the agent's own.
        assert_eq!(started_mode(&asked("plan"), &current).as_deref(), Some("plan"));
        assert_eq!(started_mode(&asked(""), &current).as_deref(), Some("default"));
        assert_eq!(started_mode(&asked(""), &Current::default()), None);
    }

    #[test]
    fn an_agent_with_only_the_older_lists_is_still_understood() {
        let session = json!({
            "sessionId": "s",
            "modes": { "currentModeId": "ask", "availableModes": [
                { "id": "code", "name": "Code" }, { "id": "ask", "name": "Ask" }] },
            "models": { "currentModelId": "m1", "availableModels": [
                { "modelId": "m1", "name": "M one" }, { "modelId": "m2" }] },
        });
        let (learned, current) = learn(&session);
        assert_eq!(learned.modes.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["ask", "code"]);
        assert_eq!(learned.models.iter().map(|m| (m.id.as_str(), m.label.as_str())).collect::<Vec<_>>(), [("m1", "M one"), ("m2", "m2")]);
        assert_eq!(learned.model_via, Some(Setter::Legacy));
        assert!(learned.efforts.is_empty() && learned.effort_via.is_none());
        assert_eq!((current.mode.as_deref(), current.model.as_deref()), (Some("ask"), Some("m1")));
        // Nothing offered, nothing to switch.
        let (none, _) = learn(&json!({ "sessionId": "s" }));
        assert!(none.modes.is_empty() && none.mode_via.is_none() && none.model_via.is_none());
    }

    #[test]
    fn a_resume_that_offers_nothing_keeps_what_was_known() {
        let (_, session) = handshake();
        let (known, _) = learn(&session);
        let with_usage = Learned { usage: true, ..known.clone() };
        // The agent says nothing on resume: the run uses what was known, and nothing is overwritten.
        let (used, store) = settle(Learned::default(), with_usage.clone(), false);
        assert_eq!(used.modes.len(), 4);
        assert!(used.mode_via.is_some() && used.usage, "its modes can still be set");
        assert!(!store);
        // It names a mode of its own: used for this run, but not the pickers' new default.
        let (answer, _) = learn(&json!({ "modes": { "currentModeId": "plan", "availableModes": [
            { "id": "default", "name": "Default" }, { "id": "plan", "name": "Plan" }] } }));
        let (used, store) = settle(answer, with_usage.clone(), false);
        assert_eq!(used.modes[0].id, "plan");
        assert!(!store, "a resumed session does not reorder the pickers");
        assert!(used.usage, "the context ring stays on");
        // A fresh session sets them; so does the first answer ever.
        assert!(settle(Learned::default(), with_usage.clone(), true).1);
        let (answer, _) = learn(&session);
        assert!(settle(answer, Learned::default(), false).1);
    }

    #[test]
    fn grouped_config_options_are_flattened() {
        let session = json!({ "configOptions": [{
            "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": "b",
            "options": [
                { "group": "g", "name": "G", "options": [{ "value": "a", "name": "A" }, { "value": "b", "name": "B" }] },
                { "value": "c", "name": "C" }],
        }, { "id": "x", "category": "other", "type": "boolean", "currentValue": true }] });
        let (learned, current) = learn(&session);
        assert_eq!(learned.modes.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["b", "a", "c"]);
        assert_eq!(learned.mode_via, Some(Setter::Config("mode".into())));
        assert_eq!(current.mode.as_deref(), Some("b"));
    }

    #[test]
    fn a_one_word_turn() {
        let ev = replay(PING);
        let kinds: Vec<&str> = ev
            .iter()
            .map(|e| match e {
                AgentEvent::SlashCommands { .. } => "commands",
                AgentEvent::TextDelta { .. } => "delta",
                AgentEvent::Message { .. } => "message",
                AgentEvent::TurnStats { .. } => "stats",
                AgentEvent::TurnDone { .. } => "done",
                _ => "other",
            })
            .collect();
        assert_eq!(kinds, ["commands", "delta", "message", "stats", "done"]);
        assert!(matches!(&ev[0], AgentEvent::SlashCommands { names } if names.iter().any(|n| n == "compact") && names.iter().all(|n| !n.starts_with('/'))));
        assert!(matches!(&ev[1], AgentEvent::TextDelta { text, .. } if text == "pong"));
        assert!(matches!(&ev[2], AgentEvent::Message { role, text, .. } if role == "assistant" && text == "pong"));
        assert!(matches!(&ev[3], AgentEvent::TurnStats { thinking_tokens: 36, context_tokens: 10023, context_window: Some(1048576) }));
        assert!(matches!(&ev[4], AgentEvent::TurnDone { final_text, is_error: false } if final_text.as_deref() == Some("pong")));
    }

    #[test]
    fn a_turn_with_a_file_written_and_a_command_asked_about() {
        let ev = replay(TOOLS);
        let calls: Vec<_> = ev
            .iter()
            .filter_map(|e| match e {
                AgentEvent::ToolCall { id, name, input, .. } => Some((id.as_str(), name.as_str(), input)),
                _ => None,
            })
            .collect();
        assert_eq!(calls.len(), 2, "each tool call once, however many updates it had");
        // The write is an `edit` by kind; its path comes from the call's location.
        assert_eq!(calls[0].1, "edit");
        assert!(calls[0].2["path"].as_str().unwrap().ends_with("hello.txt"));
        assert_eq!(calls[0].2["Content"], "hi", "the agent's own input is kept");
        // The command is `shell`, and the feed reads its command line from the agent's key.
        assert_eq!(calls[1].1, "shell");
        assert_eq!(calls[1].2["CommandLine"], "echo done");
        assert_eq!(calls[1].2["title"], "echo done");

        let results: Vec<_> = ev
            .iter()
            .filter_map(|e| match e {
                AgentEvent::ToolResult { tool_use_id, content, is_error } => Some((tool_use_id.as_str(), content.as_str(), *is_error)),
                _ => None,
            })
            .collect();
        assert_eq!(results.len(), 2, "each result once");
        assert!(results[0].1.starts_with("Edited ") && !results[0].2, "a diff shows as the file it changed");
        assert!(results[1].1.contains("done") && !results[1].2);

        // The question names the same tool the feed shows, with the agent's own ids as the key.
        let asked = ev.iter().find_map(|e| match e {
            AgentEvent::PermissionRequest { request_id, tool_name, tool_input, .. } => Some((request_id, tool_name, tool_input)),
            _ => None,
        });
        let (request_id, tool_name, tool_input) = asked.expect("the command asked first");
        assert_eq!((request_id.as_str(), tool_name.as_str()), ("1", "shell"));
        assert_eq!(tool_input["CommandLine"], "echo done");

        // A tool call ends the message before it; a new message id ends the last one.
        let messages: Vec<_> = ev
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Message { text, .. } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(messages.len(), 2, "two messages, not eight chunks: {messages:?}");
        assert!(messages[0].starts_with("I have created") && messages[1].contains("which output `done`."));
        assert!(matches!(ev.last(), Some(AgentEvent::TurnDone { is_error: false, final_text }) if final_text.as_deref() == Some(messages[1])));
    }

    #[test]
    fn the_order_of_a_tool_call_is_call_question_result() {
        let ev = replay(TOOLS);
        let at = |f: &dyn Fn(&AgentEvent) -> bool| ev.iter().position(f).unwrap();
        let call = at(&|e| matches!(e, AgentEvent::ToolCall { name, .. } if name == "shell"));
        let ask = at(&|e| matches!(e, AgentEvent::PermissionRequest { .. }));
        let result = at(&|e| matches!(e, AgentEvent::ToolResult { content, .. } if content.contains("done")));
        assert!(call < ask && ask < result);
    }

    #[test]
    fn an_update_for_a_call_never_announced_gets_its_call_first() {
        let mut st = RunState::default();
        let ev = on_update(
            &json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "failed", "kind": "read",
                "title": "Read a.txt", "locations": [{ "path": "/w/a.txt" }], "content": [
                    { "type": "content", "content": { "type": "text", "text": "no such file" } }] }),
            &mut st,
        );
        assert!(matches!(&ev[0], AgentEvent::ToolCall { name, input, .. } if name == "read" && input["path"] == "/w/a.txt"));
        assert!(matches!(&ev[1], AgentEvent::ToolResult { content, is_error: true, .. } if content == "no such file"));
        // Say it again and nothing repeats.
        let again = on_update(&json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "failed" }), &mut st);
        assert!(again.is_empty());
    }

    #[test]
    fn tools_are_named_by_the_protocols_kinds() {
        let name = |kind: &str, title: &str| tool_parts(&json!({ "kind": kind, "title": title })).0;
        assert_eq!(name("execute", "ls"), "shell");
        assert_eq!(name("fetch", "x"), "webfetch");
        assert_eq!(name("search", "x"), "search");
        assert_eq!(name("other", "Do a thing"), "Do a thing");
        assert_eq!(name("", ""), "tool");
        // No command key from the agent: the title is the command line.
        let (_, input) = tool_parts(&json!({ "kind": "execute", "title": "git status", "rawInput": { "timeout": 5 } }));
        assert_eq!(input["command"], "git status");
        // The agent's own key is not overwritten.
        let (_, input) = tool_parts(&json!({ "kind": "execute", "title": "t", "rawInput": { "command": "real" } }));
        assert_eq!(input["command"], "real");
        // A raw input that is not an object still gives an object.
        assert!(tool_parts(&json!({ "kind": "read", "rawInput": "a.txt" })).1.is_object());
    }

    #[test]
    fn thinking_plans_modes_and_the_rest_of_the_updates() {
        let mut st = RunState::default();
        let mut up = |v: Value| on_update(&v, &mut st);
        assert!(matches!(&up(json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "hm" } }))[0],
            AgentEvent::ThinkingDelta { text, .. } if text == "hm"));
        let plan = up(json!({ "sessionUpdate": "plan", "entries": [
            { "content": "Read it", "priority": "high", "status": "completed" },
            { "content": "Fix it", "priority": "high", "status": "in_progress" }] }));
        assert!(matches!(&plan[0], AgentEvent::Todos { items } if items[1]["content"] == "Fix it" && items[1]["status"] == "in_progress" && items[0]["activeForm"] == "Read it"));
        assert!(matches!(&up(json!({ "sessionUpdate": "current_mode_update", "currentModeId": "plan" }))[0],
            AgentEvent::PermissionModeChanged { mode } if mode == "plan"));
        // Nothing to show, and nothing dropped by mistake.
        for quiet in [
            json!({ "sessionUpdate": "session_info_update", "title": "T" }),
            json!({ "sessionUpdate": "config_option_update", "configOptions": [] }),
            json!({ "sessionUpdate": "user_message_chunk", "content": { "type": "text", "text": "hi" } }),
            json!({ "sessionUpdate": "something_new" }),
            json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "image", "data": "x" } }),
        ] {
            assert!(up(quiet).is_empty());
        }
        let _ = up(json!({ "sessionUpdate": "usage_update", "used": 5, "size": 10 }));
        assert!(st.saw_usage && st.used == Some(5) && st.size == Some(10));
    }

    #[test]
    fn nothing_is_new_while_an_old_session_is_replayed() {
        let mut st = RunState { replaying: true, ..RunState::default() };
        let ev = on_update(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "old" } }), &mut st);
        assert!(ev.is_empty() && st.msg_text.is_empty());
        st.replaying = false;
        assert_eq!(on_update(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "new" } }), &mut st).len(), 1);
    }

    #[test]
    fn how_a_turn_ends() {
        let ended = |answer: Result<Value, RpcErr>| {
            let mut st = RunState::default();
            on_update(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "partial" } }), &mut st);
            end_turn(&mut st, answer)
        };
        // Cancelled by the user: ends cleanly, and what was said is not lost.
        let (before, done) = ended(Ok(json!({ "stopReason": "cancelled" })));
        assert!(matches!(&before[0], AgentEvent::Message { text, .. } if text == "partial"));
        assert!(matches!(done, AgentEvent::TurnDone { is_error: false, final_text } if final_text.as_deref() == Some("partial")));
        for reason in ["max_tokens", "max_turn_requests", "refusal"] {
            let (_, done) = ended(Ok(json!({ "stopReason": reason })));
            assert!(matches!(done, AgentEvent::TurnDone { is_error: true, final_text: Some(_) }), "{reason}");
        }
        // An error answer reads as the message, and is logged too.
        let (before, done) = ended(Err(RpcErr { code: -32603, message: "model overloaded".into() }));
        assert!(before.iter().any(|e| matches!(e, AgentEvent::Raw { line } if line.contains("model overloaded"))));
        assert!(matches!(done, AgentEvent::TurnDone { is_error: true, final_text } if final_text.as_deref() == Some("model overloaded")));
        // No usage reported: no stats.
        let (before, _) = ended(Ok(json!({ "stopReason": "end_turn" })));
        assert!(!before.iter().any(|e| matches!(e, AgentEvent::TurnStats { .. })));
    }

    #[test]
    fn the_answer_to_a_question_follows_the_options_the_agent_gave() {
        let o = |pairs: &[(&str, &str)]| pairs.iter().map(|(i, k)| (i.to_string(), k.to_string())).collect::<Vec<_>>();
        let both = o(&[("a", "allow_always"), ("y", "allow_once"), ("n", "reject_once"), ("x", "reject_always")]);
        assert_eq!(pick_option(&both, true).as_deref(), Some("y"), "once, not always");
        assert_eq!(pick_option(&both, false).as_deref(), Some("n"));
        let only_always = o(&[("a", "allow_always"), ("x", "reject_always")]);
        assert_eq!(pick_option(&only_always, true).as_deref(), Some("a"));
        assert_eq!(pick_option(&only_always, false).as_deref(), Some("x"));
        assert_eq!(pick_option(&o(&[("a", "allow_once")]), false), None, "no way to say no: the question is cancelled");
        assert_eq!(pick_option(&[], true), None);
    }

    #[test]
    fn lines_are_told_apart_and_ids_may_be_strings() {
        assert!(matches!(classify(&json!({ "jsonrpc": "2.0", "id": 4, "result": { "a": 1 } })), Incoming::Response { id: 4, result: Ok(_) }));
        assert!(matches!(classify(&json!({ "id": "7", "result": {} })), Incoming::Response { id: 7, .. }));
        let Incoming::Response { result: Err(e), .. } = classify(&json!({ "id": 2, "error": { "code": -32000, "message": "sign in" } })) else {
            panic!()
        };
        assert_eq!((e.code, e.message.as_str()), (AUTH_REQUIRED, "sign in"));
        let Incoming::Request { id, .. } = classify(&json!({ "id": "1", "method": "session/request_permission", "params": {} })) else {
            panic!()
        };
        assert_eq!(id_key(&id), "1");
        assert_eq!(id_key(&json!(12)), "12");
        assert!(matches!(classify(&json!({ "method": "session/update", "params": {} })), Incoming::Notification { .. }));
        // A null id is a notification, not a request to answer.
        assert!(matches!(classify(&json!({ "id": null, "method": "x" })), Incoming::Notification { .. }));
    }

    #[test]
    fn the_client_asks_for_no_files_and_no_terminal() {
        let p = init_params();
        assert_eq!(p["protocolVersion"], 1);
        assert_eq!(p["clientCapabilities"]["fs"]["readTextFile"], false);
        assert_eq!(p["clientCapabilities"]["fs"]["writeTextFile"], false);
        assert_eq!(p["clientCapabilities"]["terminal"], false);
        assert_eq!(p["clientInfo"]["name"], "portal_desktop");
    }

    #[test]
    fn words_that_mark_a_mode_as_acting_without_asking() {
        for (id, name) in [("auto", "Auto"), ("accept-edits", "x"), ("bypassPermissions", "x"), ("yolo", "x"), ("x", "Full access")] {
            assert!(acts_without_asking(id, name), "{id} {name}");
        }
        for (id, name) in [("default", "Default"), ("plan", "Plan"), ("ask", "Ask"), ("code", "Code")] {
            assert!(!acts_without_asking(id, name), "{id} {name}");
        }
    }

    /// Against the real `agy acp` (signed in, makes a model call): `cargo test --lib -- --ignored live_acp`.
    #[tokio::test]
    #[ignore]
    async fn live_acp_turn_then_resume() {
        let agent = AcpAgent { id: "acp-live".into(), name: "Antigravity (ACP)".into(), command: "agy".into(), args: vec!["acp".into()] };
        let backend = AcpBackend::new(agent);
        assert!(backend.detect().await, "agy is not on PATH");
        let dir = std::env::temp_dir().join("portal-acp-live");
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().into_owned();

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let params = StartParams { cwd: cwd.clone(), prompt: "Reply with exactly the word pong. Use no tools.".into(), ..StartParams::default() };
        let run = backend.start(params, tx).await.expect("start");
        let mut session_id = String::new();
        let mut text = String::new();
        while let Some(ev) = tokio::time::timeout(Duration::from_secs(90), rx.recv()).await.expect("event") {
            match ev {
                AgentEvent::SessionStarted { session_id: s } => session_id = s,
                AgentEvent::Message { text: t, .. } => text = t,
                AgentEvent::TurnDone { is_error, .. } => {
                    assert!(!is_error);
                    break;
                }
                _ => {}
            }
        }
        assert!(text.to_lowercase().contains("pong"), "{text}");
        assert!(!session_id.is_empty());
        assert!(!backend.capabilities().permission_modes.is_empty(), "the first run taught the pickers");
        run.kill().await.unwrap();

        // The same session, taken back and asked what it said.
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let params = StartParams {
            cwd,
            resume_session_id: Some(session_id.clone()),
            prompt: "What single word did you reply with before? Answer with that word only.".into(),
            ..StartParams::default()
        };
        let run = backend.start(params, tx).await.expect("resume");
        let mut again = String::new();
        let mut replayed = 0;
        while let Some(ev) = tokio::time::timeout(Duration::from_secs(90), rx.recv()).await.expect("event") {
            match ev {
                AgentEvent::Message { text, .. } => again = text,
                AgentEvent::TextDelta { .. } => replayed += 1,
                AgentEvent::TurnDone { .. } => break,
                _ => {}
            }
        }
        assert!(again.to_lowercase().contains("pong"), "{again}");
        assert!(replayed < 10, "the old conversation was not replayed as new text ({replayed} deltas)");
        run.kill().await.unwrap();
    }
}
