//! `AgentRunService` — registry of [`AgentBackend`]s, a concurrency cap, a
//! pump task per run that turns a backend's raw [`AgentEvent`]s into the
//! fan-out + a late-attach ring buffer, and (P2) durable persistence: one
//! `agent_sessions` row per run, its message turns in `agent_messages`, and
//! its full raw event log in `agent_events` — see
//! `src-tauri/portal-core/src/migrations/m20261111_000048_create_agent_tables.rs`.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, ConnectionTrait, DbBackend, EntityTrait,
    FromQueryResult, QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::Serialize;
use serde_json::json;
use tokio::sync::{mpsc, Mutex, Semaphore};
use ts_rs::TS;

use crate::database::DatabaseManager;
use crate::domains::coder::types::ChatMessage;
use crate::domains::threads::{AckStatus, CommandAck, Effect, Envelope, ThreadCommand, ThreadEffects, ThreadHub, ThreadSnapshot};
use crate::events::{EventSink, EventSinkExt};

use super::acp::{self, AcpBackend, AcpCheck};
use super::acp_agents::{AcpAgent, AcpAgentStore, ID_PREFIX};
use super::attachments;
use super::backend::{check_model, AgentBackend, BackendModel, ProviderCapabilities, RunControl, StartParams};
use super::claude_code::ClaudeCodeBackend;
use super::cli_status::BackendStatus;
use super::custom_models::{CustomModel, CustomModelStore, CustomModels};
use super::entities::{agent_event, agent_message, agent_session};
use super::events::AgentEvent;
use super::handoff;
use super::transcripts;

/// Late-attach history depth per run — a live view, not the transcript (that
/// lives in the DB now, see `get_session_detail`).
const RING_CAPACITY: usize = 500;
/// How many backend processes may run at once.
const MAX_CONCURRENT_RUNS: usize = 10;
/// How long a finished run's entry (ring buffer included) stays in `runs`
/// after its process exits, so a `get_events` call already in flight still
/// sees the final events before the entry is freed.
const EVENT_REPLAY_GRACE: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct BackendInfo {
    pub id: String,
    pub display_name: String,
    pub available: bool,
    pub models: Vec<BackendModel>,
}

/// Row shape for `agents_list_sessions` — most recent first.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentSessionSummary {
    pub id: String,
    pub backend_id: String,
    pub model: Option<String>,
    pub cwd: String,
    /// `"running" | "exited" | "interrupted"` (the last when the event
    /// channel closed without a normal `Exited`, e.g. an app quit or crash
    /// mid-run — see the pump loop's channel-closed branch in `start_run`).
    pub status: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    /// First line of the launching prompt, truncated — the sidebar's label.
    pub title: Option<String>,
    /// The task that launched this run, if any.
    pub task_id: Option<String>,
    /// The backend CLI's own session id, once known — `resume_session` needs
    /// this to be `Some` to resume-in-place.
    pub backend_session_id: Option<String>,
}

impl From<agent_session::Model> for AgentSessionSummary {
    fn from(m: agent_session::Model) -> Self {
        Self {
            id: m.id,
            backend_id: m.backend_id,
            model: m.model,
            cwd: m.cwd,
            status: m.status,
            started_at: m.started_at,
            ended_at: m.ended_at,
            exit_code: m.exit_code,
            title: m.title,
            task_id: m.task_id,
            backend_session_id: m.backend_session_id,
        }
    }
}

/// A persisted user/assistant turn, for the Conversation tab.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentMessageRow {
    pub id: String,
    // serde_json writes this as a JSON number and JS parses it as `number`;
    // ts-rs would default i64 to `bigint`, a type that never arrives.
    #[ts(type = "number")]
    pub seq: i64,
    pub role: String,
    pub text: String,
    pub parent_tool_use_id: Option<String>,
    pub created_at: String,
}

impl From<agent_message::Model> for AgentMessageRow {
    fn from(m: agent_message::Model) -> Self {
        Self {
            id: m.id,
            seq: m.seq,
            role: m.role,
            text: m.text,
            parent_tool_use_id: m.parent_tool_use_id,
            created_at: m.created_at,
        }
    }
}

/// One row of the raw event log, in order, for the Timeline tab.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentEventRow {
    pub id: String,
    #[ts(type = "number")]
    pub seq: i64,
    pub created_at: String,
    pub event: AgentEvent,
}

/// A live run's event paired with its ring-buffer seq — the `agents://event`
/// payload and `get_events`' snapshot both use this, so a late-attach client
/// can tell which persisted rows (`agent_events.seq`) it already has.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentEventSeq {
    #[ts(type = "number")]
    pub seq: i64,
    pub event: AgentEvent,
}

/// One row of the cross-session activity feed. `agent_events.seq` restarts at
/// 1 per session, so the feed pages on `cursor` (the table's insertion-order
/// rowid) instead.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentFeedEvent {
    #[ts(type = "number")]
    pub cursor: i64,
    pub session_id: String,
    pub created_at: String,
    pub event: AgentEvent,
}

/// One page of the feed. `next_cursor` is the last *raw* row's cursor when the
/// page came back full (rows that fail to parse are dropped from `events` but
/// still count), so paging never stops early on a short parsed page.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentFeedPage {
    pub events: Vec<AgentFeedEvent>,
    #[ts(type = "number | null")]
    pub next_cursor: Option<i64>,
}

#[derive(FromQueryResult)]
struct FeedRow {
    cursor: i64,
    session_id: String,
    created_at: String,
    event_json: String,
}

/// Streaming/diagnostic events that would drown the feed (stored as
/// `{"type":"<tag>",...}` — serde's internal tag is serialized first and
/// `serde_json::to_string` is compact, so `LIKE '{"type":"<tag>"%'` is exact).
const FEED_NOISE: [&str; 6] =
    ["text_delta", "thinking_delta", "raw", "usage", "permission_mode_changed", "slash_commands"];

/// One (UTC day, model) cell of token/cost usage. Tokens exclude cache
/// traffic (`cache_tokens` = cache read + creation) so the chart isn't
/// dominated by re-read context.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentUsageCell {
    pub day: String,
    pub model: String,
    #[ts(type = "number")]
    pub tokens: i64,
    #[ts(type = "number")]
    pub cache_tokens: i64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentToolCount {
    pub name: String,
    #[ts(type = "number")]
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentOutcomeCount {
    pub status: String,
    #[ts(type = "number")]
    pub count: i64,
}

/// Everything the Analytics section charts, for one backend or all.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentAnalytics {
    pub usage: Vec<AgentUsageCell>,
    pub tools: Vec<AgentToolCount>,
    pub outcomes: Vec<AgentOutcomeCount>,
    /// Mean per-process run time (`session_started` -> `exited`); `None` if none.
    pub avg_duration_secs: Option<f64>,
}

#[derive(FromQueryResult)]
struct UsageRow {
    session_id: String,
    kind: String,
    created_at: String,
    day: String,
    cost: Option<f64>,
    model_usage: Option<String>,
}

/// Full detail for one session — `get_session_detail`'s return shape.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AgentSessionDetail {
    pub session: AgentSessionSummary,
    pub messages: Vec<AgentMessageRow>,
    pub events: Vec<AgentEventRow>,
}

struct RunEntry {
    control: Arc<dyn RunControl>,
    ring: VecDeque<AgentEventSeq>,
    /// Monotonic per-run counter shared by `agent_messages.seq` and
    /// `agent_events.seq` — only needs to be strictly increasing within a
    /// run, not contiguous per-table, so one counter for both is enough.
    next_seq: i64,
    /// The process is gone; the entry only lingers for `EVENT_REPLAY_GRACE`.
    exited: bool,
    /// Set for a resume of an imported session, for `settle_transcript`.
    start: Option<RunStart>,
}

/// Where an imported session's thread stood when a run began.
#[derive(Clone, Copy)]
struct RunStart {
    /// Transcript turns the thread already held.
    held: usize,
    /// Thread messages ahead of the run's prompt.
    messages: usize,
    /// The run's first `agent_messages.seq`.
    seq: i64,
}

pub struct AgentRunService {
    backends: Vec<Arc<dyn AgentBackend>>,
    runs: Mutex<HashMap<String, RunEntry>>,
    semaphore: Arc<Semaphore>,
    sink: Mutex<Option<Arc<dyn EventSink>>>,
    db: Arc<DatabaseManager>,
    /// Observes every pumped event; set once at startup via `attach_thread_hub`.
    thread_hub: std::sync::OnceLock<Arc<ThreadHub>>,
    /// Sessions a resume is starting right now (see `StartGuard`).
    starting: std::sync::Mutex<HashSet<String>>,
    /// Where Claude Code keeps transcripts; a field so tests can point it elsewhere.
    claude_projects: Option<PathBuf>,
    /// The ids a user added to a provider (`agent-models.json`), offered beside the CLI's own.
    custom_models: CustomModelStore,
    /// The agents the user registered by command (`acp-agents.json`), read fresh each time.
    acp_agents: AcpAgentStore,
}

/// Marks a session as starting until dropped (after its `runs` entry exists, or on error).
struct StartGuard<'a>(&'a std::sync::Mutex<HashSet<String>>, String);

impl<'a> StartGuard<'a> {
    fn new(set: &'a std::sync::Mutex<HashSet<String>>, id: &str) -> Result<Self, String> {
        if !set.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string()) {
            return Err("session is already starting".to_string());
        }
        Ok(Self(set, id.to_string()))
    }
}

impl Drop for StartGuard<'_> {
    fn drop(&mut self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.1);
    }
}

fn all_backends() -> Vec<Arc<dyn AgentBackend>> {
    vec![
        Arc::new(ClaudeCodeBackend),
        Arc::new(super::antigravity::AntigravityBackend),
        Arc::new(super::codex::CodexBackend),
        Arc::new(super::cursor::CursorBackend),
    ]
}

/// What an agent backend offers; `None` for an id that is not one.
pub fn capabilities_for(backend_id: &str) -> Option<ProviderCapabilities> {
    // A registered ACP agent is not in the built-in list; what it offers is what it last said.
    if backend_id.starts_with(ID_PREFIX) {
        return Some(acp::capabilities_for(backend_id));
    }
    all_backends().iter().find(|b| b.id() == backend_id).map(|b| b.capabilities())
}

/// Empty = the backend's own default. Anything else must be a mode it lists, so a caller
/// (a paired phone included) can't ask for one the UI never offers.
fn check_mode(caps: &ProviderCapabilities, mode: &str) -> Result<(), String> {
    if mode.is_empty() || caps.offers_mode(mode) {
        return Ok(());
    }
    Err(format!("this provider has no '{mode}' permission mode"))
}

/// `None` = the backend's own default. Anything else must be listed, which also keeps it fit
/// for the CLI's command line.
fn check_effort(caps: &ProviderCapabilities, effort: Option<&str>) -> Result<(), String> {
    match effort {
        Some(e) if !caps.offers_effort(e) => Err(format!("this provider has no '{e}' effort")),
        _ => Ok(()),
    }
}

/// The CLI's own models, then the user's ids it does not already list (its own entry wins).
fn with_custom(mut models: Vec<BackendModel>, custom: Option<&Vec<CustomModel>>) -> Vec<BackendModel> {
    for m in custom.into_iter().flatten() {
        if !models.iter().any(|own| own.id == m.id) {
            models.push(BackendModel {
                id: m.id.clone(),
                label: m.label.clone(),
            });
        }
    }
    models
}

impl AgentRunService {
    pub fn new(db: Arc<DatabaseManager>) -> Self {
        Self {
            backends: all_backends(),
            runs: Mutex::new(HashMap::new()),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_RUNS)),
            sink: Mutex::new(None),
            db,
            thread_hub: std::sync::OnceLock::new(),
            starting: std::sync::Mutex::new(HashSet::new()),
            claude_projects: transcripts::claude_projects_dir(),
            custom_models: CustomModelStore::in_config_dir(),
            acp_agents: AcpAgentStore::in_config_dir(),
        }
    }

    pub fn attach_thread_hub(&self, hub: Arc<ThreadHub>) {
        let _ = self.thread_hub.set(hub);
    }

    /// A command through the thread hub (dedup, first-wins, queue).
    async fn command(&self, run_id: &str, cmd: ThreadCommand, actor: &str, command_id: Option<String>) -> Result<(), String> {
        let hub = self.thread_hub.get().ok_or("threads: hub not attached")?;
        accepted(hub.command(run_id, Envelope { cmd, actor: actor.into(), command_id }).await?)
    }

    async fn is_live(&self, run_id: &str) -> bool {
        self.runs.lock().await.get(run_id).is_some_and(|e| !e.exited)
    }

    pub async fn init_events(&self, sink: Arc<dyn EventSink>) {
        *self.sink.lock().await = Some(sink);
    }

    async fn emit(&self, run_id: &str, provider: &str, seq: i64, event: &AgentEvent) {
        if let Some(sink) = self.sink.lock().await.as_ref() {
            sink.emit(
                "agents://event",
                json!({ "run_id": run_id, "provider": provider, "seq": seq, "event": event }),
            );
        }
    }

    /// Every provider's own models, then the ids the user added to it.
    pub async fn list_backends(&self) -> Vec<BackendInfo> {
        // A damaged file must not take the launcher down; the settings page reports it.
        let custom = self.custom_models.all().unwrap_or_else(|e| {
            crate::log_warn!("Agents", "your own model ids are not offered: {e}");
            CustomModels::new()
        });
        let backends = self.all_backends();
        let mut out = Vec::with_capacity(backends.len());
        for b in &backends {
            out.push(BackendInfo {
                id: b.id().to_string(),
                display_name: b.display_name().to_string(),
                available: b.detect().await,
                models: with_custom(b.list_models().await, custom.get(b.id())),
            });
        }
        out
    }

    /// The ids the user added, per provider id.
    pub fn custom_models(&self) -> Result<CustomModels, String> {
        self.custom_models.all()
    }

    /// Replace one provider's own ids; they show in the pickers from the next list on.
    pub fn set_custom_models(&self, backend_id: &str, models: Vec<CustomModel>) -> Result<Vec<CustomModel>, String> {
        if self.find_backend(backend_id).is_none() {
            return Err(format!("unknown provider '{backend_id}'"));
        }
        self.custom_models.set(backend_id, models)
    }

    /// Every backend's passive status (installed, version, signed in), probed side by side
    /// so the slowest CLI sets the time, not the sum. None of it calls a model.
    pub async fn backend_statuses(&self) -> Vec<BackendStatus> {
        let backends = self.all_backends();
        futures_util::future::join_all(backends.iter().map(|b| b.status())).await
    }

    /// The built-in CLIs, then the agents the user registered. A damaged file must not take the
    /// launcher down; the settings page reports it.
    fn all_backends(&self) -> Vec<Arc<dyn AgentBackend>> {
        let mut all = self.backends.clone();
        match self.acp_agents.all() {
            Ok(agents) => all.extend(agents.into_iter().map(|a| Arc::new(AcpBackend::new(a)) as Arc<dyn AgentBackend>)),
            Err(e) => crate::log_warn!("Agents", "your own agents are not offered: {e}"),
        }
        all
    }

    fn find_backend(&self, id: &str) -> Option<Arc<dyn AgentBackend>> {
        if let Some(b) = self.backends.iter().find(|b| b.id() == id) {
            return Some(b.clone());
        }
        // Only an `acp-` id reads the file, so a built-in lookup never touches it.
        if !id.starts_with(ID_PREFIX) {
            return None;
        }
        let agent = self.acp_agents.all().ok()?.into_iter().find(|a| a.id == id)?;
        Some(Arc::new(AcpBackend::new(agent)))
    }

    /// The agents the user registered. An unreadable file is an error here, not an empty list.
    pub fn acp_agents(&self) -> Result<Vec<AcpAgent>, String> {
        self.acp_agents.all()
    }

    /// Replace the registered agents. They show in the launcher from the next list on.
    pub fn set_acp_agents(&self, agents: Vec<AcpAgent>) -> Result<Vec<AcpAgent>, String> {
        let before = self.acp_agents.all()?;
        let saved = self.acp_agents.set(agents)?;
        let kept = |a: &AcpAgent| saved.iter().any(|s| s.id == a.id && s.command == a.command && s.args == a.args);
        acp::forget(before.iter().filter(|a| !kept(a)).map(|a| a.id.as_str()));
        Ok(saved)
    }

    /// Starts one registered agent in a throwaway folder and reports what it offers (no model
    /// call), so the pickers know its modes, models and efforts before a first run.
    pub async fn check_acp_agent(&self, id: &str) -> Result<AcpCheck, String> {
        let agent = self.acp_agents.all()?.into_iter().find(|a| a.id == id).ok_or_else(|| format!("unknown agent '{id}'"))?;
        AcpBackend::new(agent).check().await
    }

    /// Where attachments are saved, which a backend that takes them is let read without asking.
    /// Made here if it is not there yet: a CLI ignores a folder that does not exist when it starts.
    fn read_dirs(&self, caps: &ProviderCapabilities) -> Vec<String> {
        if !caps.attachments {
            return Vec::new();
        }
        match attachments::ensure_dir(self.db.data_dir()) {
            Ok(dir) => vec![dir.to_string_lossy().into_owned()],
            Err(e) => {
                crate::log_warn!("Attachments", "could not create the attachments folder: {e}");
                Vec::new()
            }
        }
    }

    /// Start a run. Returns immediately once the backend process is up; the
    /// conversation streams via `agents://event` (`{run_id, provider, seq, event}`).
    pub async fn start_run(
        self: &Arc<Self>,
        backend_id: &str,
        mut params: StartParams,
        actor: &str,
        command_id: Option<String>,
    ) -> Result<String, String> {
        // A Codex run with no prompt opens a turn nothing ever closes.
        if params.prompt.trim().is_empty() {
            return Err("prompt is empty".into());
        }
        let backend = self
            .find_backend(backend_id)
            .ok_or_else(|| format!("unknown backend '{backend_id}'"))?;
        params.effort = params.effort.filter(|e| !e.is_empty());
        check_mode(&backend.capabilities(), &params.permission_mode)?;
        check_effort(&backend.capabilities(), params.effort.as_deref())?;
        params.add_dirs = self.read_dirs(&backend.capabilities());
        check_model(params.model.as_deref().unwrap_or_default().trim())?;
        // Held for the run's lifetime via the pump task below, so a run that
        // never gets cancelled still frees its slot once the process exits.
        let permit = Arc::clone(&self.semaphore)
            .acquire_owned()
            .await
            .map_err(|e| e.to_string())?;

        let (tx, rx) = mpsc::unbounded_channel::<AgentEvent>();
        let run_id = uuid::Uuid::new_v4().to_string();
        if let Some(hub) = self.thread_hub.get() {
            hub.stage_checkpoint(&run_id, &params.cwd).await;
        }
        let control = backend.start(params.clone(), tx).await.inspect_err(|_| self.unstage_checkpoint(&run_id))?;

        // The initial prompt is the run's first user turn — persisted at
        // seq 0 so the Conversation tab has it even though the backend
        // never echoes it back as an event.
        let has_prompt = !params.prompt.trim().is_empty();
        self.runs.lock().await.insert(
            run_id.clone(),
            RunEntry {
                control: Arc::from(control),
                ring: VecDeque::new(),
                next_seq: if has_prompt { 1 } else { 0 },
                exited: false,
                start: None,
            },
        );

        self.persist_session_start(&run_id, backend_id, &params)
            .await;
        if has_prompt {
            self.persist_message(&run_id, 0, "user", &params.prompt, None)
                .await;
            // Awaited, after the session row exists: the thread is created before the id is
            // returned. The command_id only tags this frame: a retried start is a new run,
            // so it cannot dedup.
            self.record_user(&run_id, &params.prompt, actor, command_id).await;
        }
        self.unstage_checkpoint(&run_id);
        // The CLI reports its mode, never its effort, so the log is told here.
        if let Some(effort) = params.effort {
            let set = ThreadCommand::SetEffort { effort: Some(effort) };
            if let Err(e) = self.command(&run_id, set, actor, None).await {
                eprintln!("agents: thread log missed the run's effort: {e}");
            }
        }

        self.spawn_pump(run_id.clone(), backend_id.to_string(), rx, permit);
        Ok(run_id)
    }

    /// A staged start checkpoint no turn took must not become a later turn's.
    fn unstage_checkpoint(&self, run_id: &str) {
        if let Some(hub) = self.thread_hub.get() {
            hub.unstage_checkpoint(run_id);
        }
    }

    /// The persisted row of a session that can be resumed, and its backend session id. A thread
    /// just switched to another backend (`handoff`) has none yet: it starts afresh instead.
    async fn resumable(&self, session_id: &str, handoff: bool) -> Result<(agent_session::Model, Option<String>), String> {
        let row = agent_session::Entity::find_by_id(session_id.to_string())
            .one(self.db.get_connection())
            .await
            .map_err(|e| format!("agents: load session for resume failed: {e}"))?
            .ok_or("session not found")?;

        let backend_session_id = row.backend_session_id.clone();
        if backend_session_id.is_none() && !handoff {
            return Err("this session never reached the backend — nothing to resume".into());
        }
        // The live `runs` map is the source of truth, not just the persisted
        // `status` — covers the DB lagging reality during the race right
        // after a run starts or exits (see `spawn_pump`'s own entry removal).
        if row.status == "running" || self.is_live(session_id).await {
            return Err("session is already running".to_string());
        }
        Ok((row, backend_session_id))
    }

    /// Resumes a prior session **in place** — same `agent_sessions` row,
    /// same id reused as the new run's id, same backend conversation (the
    /// backend's own `--resume <backend_session_id>`), never a new row.
    /// Confirmed decision for the IDE-shaped session view (#546): "Resume"
    /// continues the thread rather than forking a new one.
    /// `by` = (actor, command_id) of a client's turn, recorded in the thread log once the
    /// process is up; `None` when the log already has it (the `StartTurn` effect).
    pub async fn resume_session(
        self: &Arc<Self>,
        session_id: &str,
        text: String,
        by: Option<(&str, Option<String>)>,
    ) -> Result<String, String> {
        if text.trim().is_empty() {
            return Err("prompt is empty".into());
        }
        let conn = self.db.get_connection();
        // Two clients resuming at once would start two CLIs on one session.
        let _starting = StartGuard::new(&self.starting, session_id)?;
        // What the thread says it holds: the mode and effort it was last in, and, for one just
        // switched to this backend, the messages the backend does not know of yet.
        let thread = match self.thread_hub.get() {
            Some(hub) => hub.snapshot(session_id).await.ok().flatten(),
            None => None,
        };
        let handoff_from = thread.as_ref().and_then(|t| t.state.handoff_from.clone());
        let (row, backend_session_id) = self.resumable(session_id, handoff_from.is_some()).await?;

        let backend = self
            .find_backend(&row.backend_id)
            .ok_or_else(|| format!("unknown backend '{}'", row.backend_id))?;
        let permit = Arc::clone(&self.semaphore)
            .acquire_owned()
            .await
            .map_err(|e| e.to_string())?;

        // Turns a terminal added since the last sweep land before the new prompt. The sync
        // replaces the row, hence the reload.
        let imported = transcripts::is_imported(&row);
        let (row, backend_session_id) = match self.thread_hub.get() {
            Some(hub) if imported => {
                if let Some(root) = &self.claude_projects {
                    if let Err(e) = transcripts::sync_claude_session(&self.db, root, session_id).await {
                        eprintln!("agents: transcript sync before resume failed: {e}");
                    }
                }
                if let Err(e) = hub.resync_session(session_id).await {
                    eprintln!("agents: thread resync before resume failed: {e}");
                }
                self.resumable(session_id, handoff_from.is_some()).await?
            }
            _ => (row, backend_session_id),
        };

        // The mode and effort the thread was last in, as far as the backend still takes them.
        let (mode, effort) = thread
            .as_ref()
            .map(|t| (t.state.permission_mode.clone(), t.state.effort.clone()))
            .unwrap_or_default();
        let caps = backend.capabilities();
        let permission_mode = mode.map(|m| backend.resume_mode(m)).unwrap_or_default();
        let effort = effort.filter(|e| caps.offers_effort(e));

        // With no session of its own to resume, the backend starts from what the thread says.
        // A turn the log opened (`by` is `None`) already holds its message.
        let prompt = match (&backend_session_id, &thread) {
            (None, Some(t)) => self.cli_prompt(t, &text, by.is_none()),
            _ => text.clone(),
        };

        let params = StartParams {
            cwd: row.cwd.clone(),
            model: row.model.clone(),
            prompt,
            resume_session_id: backend_session_id,
            task_id: row.task_id.clone(),
            permission_mode,
            effort,
            // Same as `agents_start_run` post-#546: a real `claude` session,
            // not an isolated one — resuming should see the same governance
            // the original run did.
            isolate_settings: false,
            add_dirs: self.read_dirs(&caps),
        };
        let (tx, rx) = mpsc::unbounded_channel::<AgentEvent>();
        // Running before the process exists, so a transcript sweep can't replace the row
        // in the gap (#1976); put the old state back if the start fails.
        let prior = (row.status.clone(), row.ended_at.clone());
        let mut am: agent_session::ActiveModel = row.into();
        am.status = Set("running".to_string());
        am.ended_at = Set(None);
        let mut am: agent_session::ActiveModel = am
            .update(conn)
            .await
            .map_err(|e| format!("agents: persist resume start failed: {e}"))?
            .into();
        // With no `by`, the turn is already open and the hub took its checkpoint.
        if let (Some(hub), true) = (self.thread_hub.get(), by.is_some()) {
            hub.stage_checkpoint(session_id, &params.cwd).await;
        }
        let began = chrono::Utc::now();
        let control = match backend.start(params, tx).await {
            Ok(c) => c,
            Err(e) => {
                self.unstage_checkpoint(session_id);
                am.status = Set(prior.0);
                am.ended_at = Set(prior.1);
                if let Err(e) = am.update(conn).await {
                    eprintln!("agents: restore session after failed resume failed: {e}");
                }
                return Err(e);
            }
        };

        let seq = self.next_persisted_seq(session_id).await;
        let mut start = None;
        if imported {
            start = self.thread_position(session_id, began).await.map(|(held, messages)| RunStart {
                held,
                // The `StartTurn` effect's prompt is already in the thread.
                messages: messages.saturating_sub(usize::from(by.is_none())),
                seq,
            });
            // Unknown until the run ends: if the app dies first, a stale mark would append
            // this run's own turns a second time.
            self.mark_transcript(session_id, None).await;
        }

        self.runs.lock().await.insert(
            session_id.to_string(),
            RunEntry {
                control: Arc::from(control),
                ring: VecDeque::new(),
                next_seq: seq + 1,
                exited: false,
                start,
            },
        );

        self.persist_message(session_id, seq, "user", &text, None)
            .await;
        // Also when the thread still reads as mid-turn: the message just appends.
        if let Some((actor, command_id)) = by {
            self.record_user(session_id, &text, actor, command_id).await;
        }
        self.unstage_checkpoint(session_id);

        self.spawn_pump(session_id.to_string(), backend.id().to_string(), rx, permit);
        Ok(session_id.to_string())
    }

    /// One more than the highest seq already persisted for this session,
    /// across both tables (they share one counter — see `RunEntry::next_seq`)
    /// — where a resumed run's own counter picks back up.
    async fn next_persisted_seq(&self, session_id: &str) -> i64 {
        let conn = self.db.get_connection();
        let max_event = agent_event::Entity::find()
            .filter(agent_event::Column::SessionId.eq(session_id))
            .order_by_desc(agent_event::Column::Seq)
            .one(conn)
            .await
            .ok()
            .flatten()
            .map(|r| r.seq);
        let max_message = agent_message::Entity::find()
            .filter(agent_message::Column::SessionId.eq(session_id))
            .order_by_desc(agent_message::Column::Seq)
            .one(conn)
            .await
            .ok()
            .flatten()
            .map(|r| r.seq);
        [max_event, max_message]
            .into_iter()
            .flatten()
            .max()
            .unwrap_or(0)
            + 1
    }

    /// The event-pump task shared by `start_run` and `resume_session`: turns
    /// the backend's raw `AgentEvent`s into the ring buffer + fan-out +
    /// persistence, and frees `permit` once the process exits.
    fn spawn_pump(
        self: &Arc<Self>,
        run_id: String,
        provider: String,
        mut rx: mpsc::UnboundedReceiver<AgentEvent>,
        permit: tokio::sync::OwnedSemaphorePermit,
    ) {
        let svc = Arc::clone(self);
        let rid = run_id;
        tokio::spawn(async move {
            loop {
                let Some(event) = rx.recv().await else {
                    // The channel closed without an `Exited` event ever
                    // coming through (process crash, app quit mid-run) — the
                    // session would otherwise sit at status "running" forever
                    // with no `ended_at`, since nothing else reconciles it.
                    // So a thread left mid-turn does not wait on a process that is gone. First:
                    // the session end appends to the thread, which an open turn refuses.
                    if let Some(hub) = svc.thread_hub.get() {
                        hub.submit(&rid, ThreadCommand::Provider(AgentEvent::Exited { code: None }));
                    }
                    svc.persist_session_end(&rid, None, "interrupted").await;
                    // The UI keeps a crashed run as running until it hears this.
                    let seq = svc.runs.lock().await.get_mut(&rid).map(|e| {
                        e.next_seq += 1;
                        e.next_seq - 1
                    });
                    if let Some(seq) = seq {
                        svc.emit(&rid, &provider, seq, &AgentEvent::Exited { code: None }).await;
                    }
                    break;
                };
                if let AgentEvent::SessionStarted { session_id } = &event {
                    svc.persist_backend_session_id(&rid, session_id).await;
                }
                // `code` here means "this event IS Exited"; its inner
                // `Option<i32>` is the process exit code itself.
                let exit_code: Option<Option<i32>> = match &event {
                    AgentEvent::Exited { code } => Some(*code),
                    _ => None,
                };
                let exited = exit_code.is_some();
                let mut runs = svc.runs.lock().await;
                let seq = runs
                    .get_mut(&rid)
                    .map(|entry| {
                        let seq = entry.next_seq;
                        entry.next_seq += 1;
                        if entry.ring.len() >= RING_CAPACITY {
                            entry.ring.pop_front();
                        }
                        entry.ring.push_back(AgentEventSeq {
                            seq,
                            event: event.clone(),
                        });
                        seq
                    })
                    .unwrap_or(0);
                drop(runs);
                svc.emit(&rid, &provider, seq, &event).await;
                if let Some(hub) = svc.thread_hub.get() {
                    hub.submit(&rid, ThreadCommand::Provider(event.clone()));
                }
                if exited {
                    // Before the persists below: a send in that window gets an error
                    // ("already running", until the session end commits; the UI keeps the
                    // draft) instead of writing to a dead stdin.
                    if let Some(e) = svc.runs.lock().await.get_mut(&rid) {
                        e.exited = true;
                    }
                }

                // `TextDelta`/`ThinkingDelta` are superseded by the `Message`
                // event that follows once the turn finishes — persisting
                // every chunk would be one awaited INSERT per delta on a
                // busy run, for no row the Conversation/Timeline tabs ever
                // need (see `eventTimeline.ts`'s `foldTimelineEvents`).
                let is_delta = matches!(
                    event,
                    AgentEvent::TextDelta { .. } | AgentEvent::ThinkingDelta { .. }
                );
                if !is_delta {
                    svc.persist_event(&rid, seq, &event).await;
                }
                if let AgentEvent::Message {
                    role,
                    text,
                    parent_tool_use_id,
                } = &event
                {
                    svc.persist_message(&rid, seq, role, text, parent_tool_use_id.clone())
                        .await;
                }

                // `rx` otherwise never closes on its own: `runs` still holds
                // this run's `RunControl`, and so a live `events_tx` clone,
                // for as long as the entry stays in the map. Breaking here
                // instead of waiting for channel-close is what releases the
                // concurrency permit below the moment the run actually ends.
                if exited {
                    svc.persist_session_end(&rid, exit_code.flatten(), "exited")
                        .await;
                    break;
                }
            }
            drop(permit);
            if let Some(e) = svc.runs.lock().await.get_mut(&rid) {
                e.exited = true;
            }

            // Grace period for a client mid-poll of `get_events` to still
            // see the final events, then free the entry so `runs` doesn't
            // grow for the life of the process.
            tokio::time::sleep(EVENT_REPLAY_GRACE).await;
            // Not a newer run that resumed this session in the meantime.
            let mut runs = svc.runs.lock().await;
            if runs.get(&rid).is_some_and(|e| e.exited) {
                runs.remove(&rid);
            }
        });
    }

    /// A resume or a provider switch is replacing the session's process right now (it holds
    /// the `StartGuard`): a message to the live one would be lost with it.
    fn ensure_settled(&self, run_id: &str) -> Result<(), String> {
        if self.starting.lock().unwrap_or_else(|e| e.into_inner()).contains(run_id) {
            return Err("session is being started or switched; try again in a moment".into());
        }
        Ok(())
    }

    /// A user turn from a client. A live run takes a hub `Send`: queued behind an open turn,
    /// else the `StartTurn` effect writes it to the process (the log already has it). A
    /// finished run is resumed, so start errors reach the caller; that turn is recorded in
    /// the thread log as the backend's user message. Returns the run id.
    pub async fn send_user(self: &Arc<Self>, run_id: &str, text: String, actor: &str, command_id: Option<String>) -> Result<String, String> {
        if !self.is_live(run_id).await {
            return self.resume_session(run_id, text, Some((actor, command_id))).await;
        }
        self.ensure_settled(run_id)?;
        self.command(run_id, ThreadCommand::Send { text }, actor, command_id).await?;
        Ok(run_id.to_string())
    }

    /// A message into the turn that is running now, for a provider whose capabilities say it
    /// takes one (`steer`); the others refuse, and the caller queues instead. With no turn
    /// running it is a plain `send_user`. Returns the run id.
    pub async fn steer_user(self: &Arc<Self>, run_id: &str, text: String, actor: &str, command_id: Option<String>) -> Result<String, String> {
        if !self.is_live(run_id).await {
            return self.send_user(run_id, text, actor, command_id).await;
        }
        self.ensure_settled(run_id)?;
        let (_, caps) = self.session_row(run_id).await?;
        if !caps.steer {
            return Err("this provider cannot take a message while it works; queue it instead".into());
        }
        self.command(run_id, ThreadCommand::Steer { text }, actor, command_id).await?;
        Ok(run_id.to_string())
    }

    /// Drop a queued (not yet started) message.
    pub async fn remove_queued(&self, run_id: &str, queue_id: String, actor: &str, command_id: Option<String>) -> Result<(), String> {
        self.command(run_id, ThreadCommand::RemoveQueued { queue_id }, actor, command_id).await
    }

    /// The backend never echoes the user's turn, so the log is told here.
    async fn record_user(&self, run_id: &str, text: &str, actor: &str, command_id: Option<String>) {
        let msg = AgentEvent::Message { role: "user".into(), text: text.to_string(), parent_tool_use_id: None };
        if let Err(e) = self.command(run_id, ThreadCommand::Provider(msg), actor, command_id).await {
            eprintln!("agents: thread log missed a user turn: {e}");
        }
    }

    /// The hub records `ApprovalResolved{by: actor}` first and rejects a second answer.
    pub async fn decide_permission(&self, run_id: &str, request_id: String, allow: bool, actor: &str, command_id: Option<String>) -> Result<(), String> {
        let approve = ThreadCommand::Approve { call_id: request_id, allow, remember: false, edited_pattern: None, edited_command: None };
        self.command(run_id, approve, actor, command_id).await
    }

    /// Stop the turn, not the process. Nothing to stop is not an error.
    pub async fn interrupt(&self, run_id: &str, actor: &str, command_id: Option<String>) -> Result<(), String> {
        match self.command(run_id, ThreadCommand::Stop, actor, command_id).await {
            Err(e) if e.contains("not_running") => Ok(()),
            r => r,
        }
    }

    // ponytail: one `Mutex<HashMap<..>>` for every run's control handle —
    // each call below just forwards a quick stdin write/HTTP-decision, so
    // holding it for the await is cheap. Split per-run if a slow backend ever
    // makes that untrue.
    /// What a CLI is handed for the user's `text`. A thread just switched to this backend
    /// (`handoff_from`) whose CLI has not reported a session of its own holds none of the
    /// conversation, so the transcript goes ahead of the message; any other CLI has it already.
    /// The thread keeps `text` as typed. `in_log`: the message is already in the thread (a
    /// `StartTurn` effect), so the transcript ends before it.
    fn cli_prompt(&self, thread: &ThreadSnapshot, text: &str, in_log: bool) -> String {
        let Some(from) = thread.state.handoff_from.as_deref() else {
            return text.to_string();
        };
        let label = self.find_backend(from).map_or_else(|| from.to_string(), |b| b.display_name().to_string());
        let sent = in_log && thread.messages.last().is_some_and(|m| m.role == "user" && m.content.as_deref() == Some(text));
        let earlier = &thread.messages[..thread.messages.len() - usize::from(sent)];
        match handoff::build_handoff(earlier, &label, handoff::HANDOFF_BUDGET_CHARS) {
            h if h.is_empty() => text.to_string(),
            h => format!("{h}\n\n{text}"),
        }
    }

    /// The prompt for a turn the log opened and a live CLI is to take. A switched thread's
    /// first turn can end (an error, a stop) before its CLI reports a session, and the
    /// process stays up: the next message must carry the transcript again, or the CLI starts
    /// a conversation of its own with only that message.
    async fn live_prompt(&self, run_id: &str, text: &str) -> String {
        let thread = match self.thread_hub.get() {
            Some(hub) => hub.snapshot(run_id).await.ok().flatten(),
            None => None,
        };
        match thread {
            Some(t) if t.state.backend_session_id.is_none() => self.cli_prompt(&t, text, true),
            _ => text.to_string(),
        }
    }

    /// The turn is already in the log (the `StartTurn` effect); this only delivers it. The CLI
    /// is given `prompt`, the thread keeps `text`.
    async fn send_live(&self, run_id: &str, text: String, prompt: String) -> Result<(), String> {
        let seq = {
            let mut runs = self.runs.lock().await;
            let entry = runs.get_mut(run_id).ok_or("run not found")?;
            let seq = entry.next_seq;
            entry.next_seq += 1;
            entry.control.send_user(prompt).await?;
            seq
        };
        self.persist_message(run_id, seq, "user", &text, None).await;
        Ok(())
    }

    /// A run's control handle, out of the `runs` lock: a CLI can take seconds to answer.
    async fn live_control(&self, run_id: &str) -> Option<Arc<dyn RunControl>> {
        self.runs.lock().await.get(run_id).filter(|e| !e.exited).map(|e| Arc::clone(&e.control))
    }

    async fn session_row(&self, run_id: &str) -> Result<(agent_session::Model, ProviderCapabilities), String> {
        let row = agent_session::Entity::find_by_id(run_id.to_string())
            .one(self.db.get_connection())
            .await
            .map_err(|e| format!("agents: load session failed: {e}"))?
            .ok_or("session not found")?;
        let backend = self
            .find_backend(&row.backend_id)
            .ok_or_else(|| format!("unknown backend '{}'", row.backend_id))?;
        Ok((row, backend.capabilities()))
    }

    /// A live CLI switches first, so the log never shows a mode it refused. An ended run
    /// only records it: the next resume starts in it.
    pub async fn set_permission_mode(&self, run_id: &str, mode: String, actor: &str, command_id: Option<String>) -> Result<(), String> {
        let (_, caps) = self.session_row(run_id).await?;
        if !caps.offers_mode(&mode) {
            return Err(format!("this provider has no '{mode}' permission mode"));
        }
        if let Some(control) = self.live_control(run_id).await {
            control.set_permission_mode(&mode).await?;
        }
        self.command(run_id, ThreadCommand::SetPermissionMode { mode }, actor, command_id).await
    }

    /// `None` (or blank) = the provider's default. Same order as `set_permission_mode`.
    pub async fn set_effort(&self, run_id: &str, effort: Option<String>, actor: &str, command_id: Option<String>) -> Result<(), String> {
        let effort = effort.filter(|e| !e.is_empty());
        let (_, caps) = self.session_row(run_id).await?;
        check_effort(&caps, effort.as_deref())?;
        if let Some(control) = self.live_control(run_id).await {
            control.set_effort(effort.as_deref()).await?;
        }
        self.command(run_id, ThreadCommand::SetEffort { effort }, actor, command_id).await
    }

    /// `None` (or blank) = the provider's default. Same order as `set_permission_mode`.
    pub async fn set_model(&self, run_id: &str, model: Option<String>, actor: &str, command_id: Option<String>) -> Result<(), String> {
        let model = model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
        let (row, caps) = self.session_row(run_id).await?;
        if !caps.model_switch {
            return Err("this provider's model is fixed once a thread starts".into());
        }
        check_model(model.as_deref().unwrap_or_default())?;
        if let Some(control) = self.live_control(run_id).await {
            control.set_model(model.as_deref()).await?;
        }
        // A resume starts on the row's model.
        let mut am: agent_session::ActiveModel = row.into();
        am.model = Set(model.clone());
        am.update(self.db.get_connection())
            .await
            .map_err(|e| format!("agents: persist model failed: {e}"))?;
        self.command(run_id, ThreadCommand::SetModel { model, llm_provider: None }, actor, command_id).await
    }

    /// Moves an idle thread to another agent backend: same thread, same messages. The new
    /// backend has no session and no memory of the conversation, so whatever starts it next
    /// (`resume_session`) carries a transcript (`handoff`). `None` model = its default.
    /// Order: a live process of the old backend ends and its end is written first, so the
    /// pump's last events reach the log ahead of the switch and no resume meets the old run's
    /// end; then the row (old session id tombstoned); then the log, which undoes the row if it
    /// refuses. The `StartGuard` held throughout keeps resumes and sends off the session.
    pub async fn switch_provider(
        &self,
        run_id: &str,
        backend_id: &str,
        model: Option<String>,
        actor: &str,
        command_id: Option<String>,
    ) -> Result<(), String> {
        let model = model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
        let backend = self.find_backend(backend_id).ok_or_else(|| format!("unknown backend '{backend_id}'"))?;
        check_model(model.as_deref().unwrap_or_default())?;
        let hub = self.thread_hub.get().ok_or("threads: hub not attached")?;
        // No resume starts on this session, nor a second switch, in the meantime.
        let _starting = StartGuard::new(&self.starting, run_id)?;
        let (row, _) = self.session_row(run_id).await?;
        if row.backend_id == backend_id {
            return Err(format!("this thread already runs on {}", backend.display_name()));
        }
        let thread = hub.snapshot(run_id).await?.ok_or("thread not found")?;
        if !thread.state.at_rest() {
            return Err("a turn is running or waiting on an answer; stop it first".into());
        }
        if let Some(control) = self.live_control(run_id).await {
            control.kill().await.map_err(|e| format!("could not end the running session: {e}"))?;
        }
        self.await_end(run_id).await?;

        // The row first: if that fails nothing is logged and a retry works; if the log then
        // refuses (decide has the last word), the row goes back.
        let prior = self.move_row(run_id, backend_id, model.clone()).await?;
        let cmd = ThreadCommand::SwitchProvider { provider: backend_id.to_string(), model };
        if let Err(e) = self.command(run_id, cmd, actor, command_id).await {
            if let Err(undo) = self.restore_row(run_id, prior).await {
                eprintln!("agents: {run_id}: the row stays on {backend_id} after the log refused the switch: {undo}");
            }
            return Err(e);
        }
        Ok(())
    }

    /// The session's row on `backend_id`, with no session of its own and its old session id
    /// tombstoned (else the transcript sweep imports its jsonl as a thread of its own). A
    /// resume starts on the row's backend and model. Returns the row as it was.
    async fn move_row(&self, run_id: &str, backend_id: &str, model: Option<String>) -> Result<agent_session::Model, String> {
        let fail = |e: sea_orm::DbErr| format!("agents: persist provider switch failed: {e}");
        let txn = self.db.get_connection().begin().await.map_err(fail)?;
        // Read here: the old run's end may have moved the session id on since the first look.
        let prior = agent_session::Entity::find_by_id(run_id.to_string()).one(&txn).await.map_err(fail)?.ok_or("session not found")?;
        if let Some(old) = &prior.backend_session_id {
            tombstone(&txn, old).await?;
        }
        let mut am: agent_session::ActiveModel = prior.clone().into();
        am.backend_id = Set(backend_id.to_string());
        am.model = Set(model);
        am.backend_session_id = Set(None);
        am.update(&txn).await.map_err(fail)?;
        txn.commit().await.map_err(fail)?;
        Ok(prior)
    }

    /// `move_row` undone. The old session id is the row's own again, so it is no tombstone.
    async fn restore_row(&self, run_id: &str, prior: agent_session::Model) -> Result<(), String> {
        let fail = |e: sea_orm::DbErr| format!("agents: undo provider switch failed: {e}");
        let txn = self.db.get_connection().begin().await.map_err(fail)?;
        if let Some(old) = &prior.backend_session_id {
            txn.execute(Statement::from_sql_and_values(
                DbBackend::Sqlite,
                "DELETE FROM agent_session_tombstones WHERE session_id = ?",
                [old.as_str().into()],
            ))
            .await
            .map_err(fail)?;
        }
        let am = agent_session::ActiveModel {
            id: Set(run_id.to_string()),
            backend_id: Set(prior.backend_id),
            model: Set(prior.model),
            backend_session_id: Set(prior.backend_session_id),
            ..Default::default()
        };
        am.update(&txn).await.map_err(fail)?;
        txn.commit().await.map_err(fail)
    }

    /// Waits for a run that was just killed to be over: its pump has seen the process exit
    /// and written the session's end. At once when nothing runs.
    async fn await_end(&self, run_id: &str) -> Result<(), String> {
        for _ in 0..100 {
            if !self.is_live(run_id).await {
                let row = agent_session::Entity::find_by_id(run_id.to_string())
                    .one(self.db.get_connection())
                    .await
                    .map_err(|e| format!("agents: load session failed: {e}"))?;
                if row.is_none_or(|r| r.status != "running") {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Err("the old session did not end in time; try again".into())
    }

    pub async fn cancel(&self, run_id: &str) -> Result<(), String> {
        let runs = self.runs.lock().await;
        let entry = runs.get(run_id).ok_or("run not found")?;
        entry.control.kill().await
    }

    /// Snapshot of this run's event ring, for a UI that attaches late.
    pub async fn get_events(&self, run_id: &str) -> Vec<AgentEventSeq> {
        self.runs
            .lock()
            .await
            .get(run_id)
            .map(|e| e.ring.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// Run ids with a live backend process right now, regardless of which
    /// page/tab started them. The agent tab (`/ai/coder/<backend>`) has no persisted run id of its
    /// own (unlike coder's thread list) — a reload calls this on mount to
    /// find a run it should reattach to instead of showing a blank launcher
    /// while the backend sits alive (QA-127). Cheap and non-sensitive (just
    /// ids), so `agents` rather than `agents.history`.
    pub async fn list_running(&self) -> Vec<String> {
        self.runs.lock().await.iter().filter(|(_, e)| !e.exited).map(|(k, _)| k.clone()).collect()
    }

    /// Flips every `agent_sessions` row still `status = "running"` to
    /// `"interrupted"` — called once at startup. `runs` always starts empty
    /// on a fresh process (see `new`), so any row still `"running"` from a
    /// previous process is orphaned: there is no live backend left to ever
    /// resolve it, and nothing else will. Returns how many rows it touched.
    pub async fn reconcile_stale_sessions(&self) -> Result<usize, String> {
        let conn = self.db.get_connection();
        let stale = agent_session::Entity::find()
            .filter(agent_session::Column::Status.eq("running"))
            .all(conn)
            .await
            .map_err(|e| format!("agents: load stale sessions failed: {e}"))?;
        let now = now_iso();
        for row in &stale {
            let mut am: agent_session::ActiveModel = row.clone().into();
            am.status = Set("interrupted".to_string());
            am.ended_at = Set(Some(now.clone()));
            am.update(conn)
                .await
                .map_err(|e| format!("agents: reconcile stale session failed: {e}"))?;
            // The thread log's own startup reconcile (`threads::legacy_import`, S3c) ends any
            // turn left open; submitting here would race its direct commits.
        }
        Ok(stale.len())
    }

    /// Every persisted session, most recent first.
    pub async fn list_sessions(&self) -> Result<Vec<AgentSessionSummary>, String> {
        let rows = agent_session::Entity::find()
            .order_by_desc(agent_session::Column::StartedAt)
            .all(self.db.get_connection())
            .await
            .map_err(|e| format!("agents: list sessions failed: {e}"))?;
        Ok(rows.into_iter().map(AgentSessionSummary::from).collect())
    }

    /// Cross-session activity feed, newest first, without streaming noise.
    /// `after_seq` = only newer than that cursor, `before_seq` = only older
    /// (the next page back); `limit` is clamped to 1..=200; `backend_id`
    /// restricts to that backend's sessions in SQL, before the LIMIT.
    // Cursor = rowid: VACUUM can renumber it, and deleting the newest session's
    // events lets SQLite reuse numbers. Fine for a feed; not a durable key.
    pub async fn list_events(
        &self,
        after_seq: Option<i64>,
        before_seq: Option<i64>,
        limit: Option<u64>,
        backend_id: Option<String>,
    ) -> Result<AgentFeedPage, String> {
        let limit = limit.unwrap_or(50).clamp(1, 200);
        let mut q = agent_event::Entity::find()
            .select_only()
            .column_as(Expr::cust("rowid"), "cursor")
            .columns([
                agent_event::Column::SessionId,
                agent_event::Column::CreatedAt,
                agent_event::Column::EventJson,
            ])
            .order_by_desc(Expr::cust("rowid"))
            .limit(limit);
        if let Some(b) = backend_id {
            q = q.filter(Expr::cust_with_values(
                "session_id IN (SELECT id FROM agent_sessions WHERE backend_id = ?)",
                [b],
            ));
        }
        for tag in FEED_NOISE {
            q = q.filter(Expr::cust(format!(
                "event_json NOT LIKE '{{\"type\":\"{tag}\"%'"
            )));
        }
        if let Some(n) = after_seq {
            q = q.filter(Expr::cust_with_values("rowid > ?", [n]));
        }
        if let Some(n) = before_seq {
            q = q.filter(Expr::cust_with_values("rowid < ?", [n]));
        }
        let rows = q
            .into_model::<FeedRow>()
            .all(self.db.get_connection())
            .await
            .map_err(|e| format!("agents: list events failed: {e}"))?;
        let next_cursor = rows
            .last()
            .filter(|_| rows.len() as u64 == limit)
            .map(|r| r.cursor);
        let events = rows
            .into_iter()
            .filter_map(
                |r| match serde_json::from_str::<AgentEvent>(&r.event_json) {
                    Ok(event) => Some(AgentFeedEvent {
                        cursor: r.cursor,
                        session_id: r.session_id,
                        created_at: r.created_at,
                        event,
                    }),
                    Err(e) => {
                        eprintln!("agents: skipping unparsable event row: {e}");
                        None
                    }
                },
            )
            .collect();
        Ok(AgentFeedPage {
            events,
            next_cursor,
        })
    }

    /// Usage per day/model, tool-call counts and session outcomes, read from
    /// `agent_events.event_json` via `json_extract`; `backend_id` filters in SQL.
    /// `Usage` events carry the run's *cumulative* totals, so each becomes a
    /// per-session delta; a resumed process counts from zero again, so a
    /// `session_started`/`exited` boundary resets the baseline (a counter
    /// drop is the fallback). Run duration is per process too
    /// (`session_started` -> `exited`), so a resume's idle gap isn't counted.
    pub async fn analytics(&self, backend_id: Option<String>) -> Result<AgentAnalytics, String> {
        let conn = self.db.get_connection();
        let err = |e: sea_orm::DbErr| format!("agents: analytics failed: {e}");
        // Every query takes the optional backend twice: `(? IS NULL OR … = ?)`.
        let stmt = |sql: String| {
            let b = || sea_orm::Value::String(backend_id.clone().map(Box::new));
            Statement::from_sql_and_values(DbBackend::Sqlite, sql, [b(), b()])
        };
        const EV: &str =
            "(? IS NULL OR session_id IN (SELECT id FROM agent_sessions WHERE backend_id = ?))";
        const SS: &str = "(? IS NULL OR backend_id = ?)";

        let rows = UsageRow::find_by_statement(stmt(format!(
            "SELECT session_id, json_extract(event_json, '$.type') AS kind, created_at, \
             substr(created_at, 1, 10) AS day, \
             json_extract(event_json, '$.total_cost_usd') AS cost, \
             json_extract(event_json, '$.model_usage') AS model_usage \
             FROM agent_events WHERE (event_json LIKE '{{\"type\":\"usage\"%' \
             OR event_json LIKE '{{\"type\":\"session_started\"%' \
             OR event_json LIKE '{{\"type\":\"exited\"%') AND {EV} \
             ORDER BY rowid"
        )))
        .all(conn)
        .await
        .map_err(err)?;
        // (day, model) -> (tokens, cache, cost); `prev` is per (session, model).
        let mut cells: std::collections::BTreeMap<(String, String), (i64, i64, f64)> =
            Default::default();
        let mut prev: HashMap<(String, String), (i64, i64, f64)> = HashMap::new();
        // Sessions where any usage event carries per-model `costUSD`; only the rest
        // may fall back to the session total (deciding per event flips mid-session).
        let has_model_cost: std::collections::HashSet<&str> = rows
            .iter()
            .filter(|r| {
                r.kind == "usage"
                    && r.model_usage
                        .as_deref()
                        .is_some_and(|j| j.contains("\"costUSD\""))
            })
            .map(|r| r.session_id.as_str())
            .collect();
        let mut started: HashMap<&str, chrono::DateTime<chrono::FixedOffset>> = HashMap::new();
        let mut run_secs: Vec<f64> = Vec::new();
        for r in &rows {
            if r.kind != "usage" {
                prev.retain(|(s, _), _| s != &r.session_id);
                let at = chrono::DateTime::parse_from_rfc3339(&r.created_at).ok();
                if r.kind == "exited" {
                    // A second `exited` (EOF + stop) finds no start and is ignored.
                    if let (Some(a), Some(t)) = (started.remove(r.session_id.as_str()), at) {
                        run_secs.push((t - a).num_milliseconds() as f64 / 1000.0);
                    }
                } else if let Some(t) = at {
                    started.entry(r.session_id.as_str()).or_insert(t);
                }
                continue;
            }
            let usage = r
                .model_usage
                .as_deref()
                .and_then(|j| serde_json::from_str::<serde_json::Value>(j).ok());
            let Some(models) = usage.as_ref().and_then(|u| u.as_object()) else {
                continue;
            };
            let n = |m: &serde_json::Value, k: &str| m.get(k).and_then(|v| v.as_i64()).unwrap_or(0);
            for (model, m) in models {
                let cost = m.get("costUSD").and_then(|v| v.as_f64()).or(
                    if models.len() == 1 && !has_model_cost.contains(r.session_id.as_str()) {
                        r.cost
                    } else {
                        None
                    },
                );
                let cur = (
                    n(m, "inputTokens") + n(m, "outputTokens"),
                    n(m, "cacheReadInputTokens") + n(m, "cacheCreationInputTokens"),
                    cost.unwrap_or(0.0),
                );
                let (pt, pc, pu) = prev
                    .insert((r.session_id.clone(), model.clone()), cur)
                    .unwrap_or_default();
                let c = cells.entry((r.day.clone(), model.clone())).or_default();
                c.0 += if cur.0 >= pt { cur.0 - pt } else { cur.0 };
                c.1 += if cur.1 >= pc { cur.1 - pc } else { cur.1 };
                c.2 += if cur.2 >= pu { cur.2 - pu } else { cur.2 };
            }
        }
        let usage = cells
            .into_iter()
            .map(
                |((day, model), (tokens, cache_tokens, cost_usd))| AgentUsageCell {
                    day,
                    model,
                    tokens,
                    cache_tokens,
                    cost_usd,
                },
            )
            .collect();

        #[derive(FromQueryResult)]
        struct Tool {
            name: String,
            count: i64,
        }
        let tools = Tool::find_by_statement(stmt(format!(
            "SELECT json_extract(event_json, '$.name') AS name, COUNT(*) AS count \
             FROM agent_events WHERE event_json LIKE '{{\"type\":\"tool_call\"%' \
             AND json_extract(event_json, '$.name') IS NOT NULL AND {EV} \
             GROUP BY name ORDER BY count DESC, name LIMIT 15"
        )))
        .all(conn)
        .await
        .map_err(err)?
        .into_iter()
        .map(|t| AgentToolCount {
            name: t.name,
            count: t.count,
        })
        .collect();

        #[derive(FromQueryResult)]
        struct Outcome {
            status: String,
            count: i64,
        }
        // A non-zero exit on a finished session is a failure, whatever its status says.
        let outcomes = Outcome::find_by_statement(stmt(format!(
            "SELECT CASE WHEN status = 'exited' AND COALESCE(exit_code, 0) != 0 THEN 'failed' \
             ELSE status END AS status, COUNT(*) AS count \
             FROM agent_sessions WHERE {SS} GROUP BY 1 ORDER BY count DESC"
        )))
        .all(conn)
        .await
        .map_err(err)?
        .into_iter()
        .map(|o| AgentOutcomeCount {
            status: o.status,
            count: o.count,
        })
        .collect();

        let avg_duration_secs =
            (!run_secs.is_empty()).then(|| run_secs.iter().sum::<f64>() / run_secs.len() as f64);

        Ok(AgentAnalytics {
            usage,
            tools,
            outcomes,
            avg_duration_secs,
        })
    }

    /// Deletes a persisted session and its transcript/event rows (FK cascade
    /// on `agent_sessions.id`, same shape as `coder_file_changes`). Refuses a
    /// session that's live or persisted as `"running"` — same "the only
    /// thing that can end a run is the run itself" rule `resume_session`'s
    /// guard enforces.
    pub async fn delete_session(&self, session_id: &str) -> Result<(), String> {
        if self.runs.lock().await.contains_key(session_id) {
            return Err("cannot delete a session that is currently running".to_string());
        }
        let conn = self.db.get_connection();
        let row = agent_session::Entity::find_by_id(session_id.to_string())
            .one(conn)
            .await
            .map_err(|e| format!("agents: load session for delete failed: {e}"))?
            .ok_or("session not found")?;
        if row.status == "running" {
            return Err("cannot delete a session that is currently running".to_string());
        }
        // Thread first: if this fails the session row survives, so a retry can reach it.
        if let Some(hub) = self.thread_hub.get() {
            hub.delete(session_id).await?;
        }
        // The transcript sweep imports any jsonl it has no row for, so remember the ids
        // (a Portal-launched run's jsonl is named by its backend id, not the row id) or the
        // session returns within 30s (#2019).
        let txn = conn.begin().await.map_err(|e| format!("agents: delete session failed: {e}"))?;
        for sid in std::iter::once(session_id).chain(row.backend_session_id.as_deref()) {
            tombstone(&txn, sid).await?;
        }
        agent_session::Entity::delete_by_id(session_id.to_string())
            .exec(&txn)
            .await
            .map_err(|e| format!("agents: delete session failed: {e}"))?;
        txn.commit().await.map_err(|e| format!("agents: delete session failed: {e}"))
    }

    /// Ends a session's run if one is live, then deletes the session and its thread: what a
    /// discard needs. Unlike `delete_session` it does not wait out `EVENT_REPLAY_GRACE` (nobody
    /// replays a thread that is being thrown away), and a session that is already gone is
    /// success, so a retry after a half-finished discard just finishes it.
    pub async fn discard_session(&self, session_id: &str) -> Result<(), String> {
        if self.is_live(session_id).await {
            // "run not found" is the run ending between the check and the kill.
            let _ = self.cancel(session_id).await;
            let mut waited = Duration::ZERO;
            while self.is_live(session_id).await {
                if waited >= Duration::from_secs(20) {
                    return Err("the run did not stop in time; try again".into());
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
                waited += Duration::from_millis(250);
            }
        }
        {
            let mut runs = self.runs.lock().await;
            if runs.get(session_id).is_some_and(|e| e.exited) {
                runs.remove(session_id);
            }
        }
        // The pump marks the run exited before it writes the row's end, so wait for the row.
        for _ in 0..50 {
            match agent_session::Entity::find_by_id(session_id.to_string()).one(self.db.get_connection()).await {
                Ok(Some(row)) if row.status == "running" => tokio::time::sleep(Duration::from_millis(100)).await,
                _ => break,
            }
        }
        // The thread's own actor may still be folding the run's last events into its log; a
        // round trip through its queue waits for them, so the delete cannot race a commit that
        // would bring the thread back.
        if let Some(hub) = self.thread_hub.get() {
            let _ = hub.snapshot(session_id).await;
        }
        match self.delete_session(session_id).await {
            Err(e) if e == "session not found" => Ok(()),
            other => other,
        }
    }

    /// Whether a start on `backend_id` with `model` would be accepted, short of starting it,
    /// so a caller that starts several can refuse before it has made anything. Returns what
    /// the provider offers.
    pub async fn check_launch(&self, backend_id: &str, model: Option<&str>) -> Result<ProviderCapabilities, String> {
        let backend = self
            .find_backend(backend_id)
            .ok_or_else(|| format!("unknown provider '{backend_id}'"))?;
        if !backend.detect().await {
            return Err(format!("{} is not installed", backend.display_name()));
        }
        check_model(model.unwrap_or_default().trim())?;
        Ok(backend.capabilities())
    }

    /// How many more runs may start before a start would wait for a free slot.
    pub fn free_run_slots(&self) -> usize {
        self.semaphore.available_permits()
    }

    /// Backends other than the real CLIs, for tests of what sits on top of this service.
    #[cfg(test)]
    pub(crate) fn with_backends(db: Arc<DatabaseManager>, backends: Vec<Arc<dyn AgentBackend>>) -> Self {
        // The test never reads the machine's own list of registered agents.
        let acp_agents = AcpAgentStore::at(PathBuf::from("no-such-dir").join("acp-agents.json"));
        Self { backends, acp_agents, ..Self::new(db) }
    }

    /// One session's full persisted transcript + event log, in order.
    /// `Ok(None)` means "no such session"; `Err` is a real DB failure — kept
    /// distinct so the frontend's `PageError` only fires on the latter.
    pub async fn get_session_detail(
        &self,
        session_id: &str,
    ) -> Result<Option<AgentSessionDetail>, String> {
        let conn = self.db.get_connection();
        let session = match agent_session::Entity::find_by_id(session_id.to_string())
            .one(conn)
            .await
            .map_err(|e| format!("agents: get session failed: {e}"))?
        {
            Some(s) => s,
            None => return Ok(None),
        };

        let messages = agent_message::Entity::find()
            .filter(agent_message::Column::SessionId.eq(session_id))
            .order_by_asc(agent_message::Column::Seq)
            .all(conn)
            .await
            .map_err(|e| format!("agents: load messages failed: {e}"))?;

        let events = agent_event::Entity::find()
            .filter(agent_event::Column::SessionId.eq(session_id))
            .order_by_asc(agent_event::Column::Seq)
            .all(conn)
            .await
            .map_err(|e| format!("agents: load events failed: {e}"))?;

        Ok(Some(AgentSessionDetail {
            session: session.into(),
            messages: messages.into_iter().map(AgentMessageRow::from).collect(),
            events: events
                .into_iter()
                .filter_map(
                    |row| match serde_json::from_str::<AgentEvent>(&row.event_json) {
                        Ok(event) => Some(AgentEventRow {
                            id: row.id,
                            seq: row.seq,
                            created_at: row.created_at,
                            event,
                        }),
                        Err(e) => {
                            eprintln!("agents: skipping unparsable event row: {e}");
                            None
                        }
                    },
                )
                .collect(),
        }))
    }

    async fn persist_session_start(&self, run_id: &str, backend_id: &str, params: &StartParams) {
        // Sidebar label; `None` when the prompt itself is empty (the launcher's
        // resume-with-no-text case).
        let title = session_title(&params.prompt);
        let am = agent_session::ActiveModel {
            id: Set(run_id.to_string()),
            backend_id: Set(backend_id.to_string()),
            model: Set(params.model.clone()),
            cwd: Set(params.cwd.clone()),
            status: Set("running".to_string()),
            started_at: Set(now_iso()),
            ended_at: Set(None),
            exit_code: Set(None),
            title: Set(title),
            task_id: Set(params.task_id.clone()),
            backend_session_id: Set(None),
        };
        if let Err(e) = agent_session::Entity::insert(am)
            .exec(self.db.get_connection())
            .await
        {
            eprintln!("agents: persist session start failed: {e}");
        }
    }

    /// Backfills the backend's own session id once the CLI reports it via
    /// `SessionStarted` — `resume_session` requires this to be `Some`.
    async fn persist_backend_session_id(&self, run_id: &str, backend_session_id: &str) {
        let conn = self.db.get_connection();
        let existing = match agent_session::Entity::find_by_id(run_id.to_string())
            .one(conn)
            .await
        {
            Ok(Some(row)) => row,
            Ok(None) => return,
            Err(e) => {
                eprintln!("agents: load session for backend id failed: {e}");
                return;
            }
        };
        // A forking `--resume` moves the id on; the old jsonl stays on disk and must not
        // be imported as a session of its own by the transcript sweep (#1976).
        if let Some(old) = existing.backend_session_id.as_deref().filter(|o| *o != backend_session_id) {
            if let Err(e) = tombstone(conn, old).await {
                eprintln!("agents: {e}");
            }
        }
        let mut am: agent_session::ActiveModel = existing.into();
        am.backend_session_id = Set(Some(backend_session_id.to_string()));
        if let Err(e) = am.update(conn).await {
            eprintln!("agents: persist backend session id failed: {e}");
        }
    }

    /// `status` is `"exited"` for a normal process exit or `"interrupted"`
    /// when the event channel closed without one (crash, app quit mid-run) —
    /// either way the row needs a terminal status + `ended_at`, or it sits at
    /// `"running"` forever with nothing left to reconcile it.
    async fn persist_session_end(&self, run_id: &str, code: Option<i32>, status: &str) {
        let conn = self.db.get_connection();
        let existing = match agent_session::Entity::find_by_id(run_id.to_string())
            .one(conn)
            .await
        {
            Ok(Some(row)) => row,
            Ok(None) => return,
            Err(e) => {
                eprintln!("agents: load session for end failed: {e}");
                return;
            }
        };
        let now = chrono::Utc::now();
        // Before the row leaves `running`, so no resync can run against an old mark.
        if transcripts::is_imported(&existing) {
            self.settle_transcript(run_id, now).await;
        }
        let mut am: agent_session::ActiveModel = existing.into();
        am.status = Set(status.to_string());
        am.ended_at = Set(Some(now.to_rfc3339()));
        am.exit_code = Set(code);
        if let Err(e) = am.update(conn).await {
            eprintln!("agents: persist session end failed: {e}");
        }
    }

    async fn mark_transcript(&self, run_id: &str, turns: Option<i64>) {
        if let Some(hub) = self.thread_hub.get() {
            if let Err(e) = hub.mark_transcript(run_id, turns).await {
                eprintln!("agents: mark transcript failed: {e}");
            }
        }
    }

    /// Transcript turns the thread holds and its message count, read before a run adds any.
    async fn thread_position(&self, session_id: &str, began: chrono::DateTime<chrono::Utc>) -> Option<(usize, usize)> {
        let snap = match self.thread_hub.get()?.snapshot(session_id).await {
            Ok(snap) => snap?,
            Err(e) => {
                eprintln!("agents: {session_id}: terminal turns made during this run will be missed: {e}");
                return None;
            }
        };
        let held = match snap.state.transcript_turns {
            Some(n) => n as usize,
            // No mark: what the transcript held before this run is taken as held.
            None => transcripts::session_turns(self.claude_projects.as_deref()?, session_id, began).await?.len(),
        };
        Some((held, snap.messages.len()))
    }

    /// The run's end mark. A terminal on the same session while the run was open wrote turns
    /// that the sweep skipped and the stream never carried: they join the thread here
    /// (QA-198).
    async fn settle_transcript(&self, run_id: &str, until: chrono::DateTime<chrono::Utc>) {
        let turns = match &self.claude_projects {
            Some(root) => transcripts::session_turns(root, run_id, until).await,
            None => None,
        };
        let Some(turns) = turns else {
            return self.mark_transcript(run_id, None).await;
        };
        let start = self.runs.lock().await.get(run_id).and_then(|e| e.start);
        let added = match start {
            Some(start) => self.append_others(run_id, start, &turns).await,
            None => Err("where the thread stood when the run began is unknown".to_string()),
        };
        if let Err(why) = added {
            eprintln!("agents: {run_id}: terminal turns made during this run were not added: {why}");
            if let Err(e) = self.note_missed(run_id, turns.len()).await {
                eprintln!("agents: {run_id}: could not say so in the thread: {e}");
            }
        }
        // An append sets it in its own commit; this covers every other path.
        self.mark_transcript(run_id, Some(turns.len() as i64)).await;
    }

    /// Shown where the missing turns would have been. An `assistant` message, because the
    /// feed hides `system` ones; the CLI never reads the thread back.
    async fn note_missed(&self, run_id: &str, turns: usize) -> Result<(), String> {
        let note = ChatMessage {
            role: "assistant".into(),
            content: Some(format!(
                "**Portal:** this thread may be missing turns a terminal added while this run was open. \
                 Run `claude --resume {run_id}` in the project folder to see the whole session."
            )),
            tool_calls: None,
            tool_call_id: None,
            timestamp: Some(now_iso()),
        };
        let cmd = ThreadCommand::Transcript { at: Some(0), earlier: Vec::new(), messages: vec![note], turns: turns as i64 };
        self.command(run_id, cmd, "system", None).await
    }

    async fn append_others(&self, run_id: &str, start: RunStart, turns: &[transcripts::ParsedTurn]) -> Result<(), String> {
        let own = agent_message::Entity::find()
            .filter(agent_message::Column::SessionId.eq(run_id))
            .filter(agent_message::Column::Seq.gte(start.seq))
            .all(self.db.get_connection())
            .await
            .map_err(|e| e.to_string())?;
        let (before, after) = transcripts::others(turns.get(start.held..).unwrap_or_default(), &own)
            .map_err(|n| format!("{n} new transcript turns cannot be told from the run's own"))?;
        if before.is_empty() && after.is_empty() {
            return Ok(());
        }
        let message = |t: &transcripts::ParsedTurn| ChatMessage {
            role: t.role.clone(),
            content: Some(t.text.clone()),
            tool_calls: None,
            tool_call_id: None,
            timestamp: t.at.clone(),
        };
        let cmd = ThreadCommand::Transcript {
            at: Some(start.messages),
            earlier: before.into_iter().map(message).collect(),
            messages: after.into_iter().map(message).collect(),
            turns: turns.len() as i64,
        };
        self.command(run_id, cmd, "system", None).await
    }

    async fn persist_message(
        &self,
        run_id: &str,
        seq: i64,
        role: &str,
        text: &str,
        parent_tool_use_id: Option<String>,
    ) {
        let am = agent_message::ActiveModel {
            id: Set(uuid::Uuid::new_v4().to_string()),
            session_id: Set(run_id.to_string()),
            seq: Set(seq),
            role: Set(role.to_string()),
            text: Set(text.to_string()),
            parent_tool_use_id: Set(parent_tool_use_id),
            created_at: Set(now_iso()),
        };
        if let Err(e) = agent_message::Entity::insert(am)
            .exec(self.db.get_connection())
            .await
        {
            eprintln!("agents: persist message failed: {e}");
        }
    }

    async fn persist_event(&self, run_id: &str, seq: i64, event: &AgentEvent) {
        let event_json = serde_json::to_string(event).unwrap_or_else(|_| "{}".into());
        let am = agent_event::ActiveModel {
            id: Set(uuid::Uuid::new_v4().to_string()),
            session_id: Set(run_id.to_string()),
            seq: Set(seq),
            event_json: Set(event_json),
            created_at: Set(now_iso()),
        };
        if let Err(e) = agent_event::Entity::insert(am)
            .exec(self.db.get_connection())
            .await
        {
            eprintln!("agents: persist event failed: {e}");
        }
    }
}

/// A rejected command is an error for the caller; accepted and duplicate both mean "done".
fn accepted(ack: CommandAck) -> Result<(), String> {
    if ack.status != AckStatus::Rejected {
        return Ok(());
    }
    let code = ack.code.unwrap_or_default();
    Err(match ack.resolved_by {
        Some(by) => format!("{code}: already answered by {by}"),
        None => code,
    })
}

/// What a committed thread command asks of a CLI run. Runs outside the actor and
/// never inside a transaction; a failure re-enters the log as an event.
#[async_trait::async_trait]
impl ThreadEffects for Arc<AgentRunService> {
    async fn run(&self, thread_id: &str, effect: Effect) {
        // Both put a message in the log that only the process can answer.
        let delivers = matches!(effect, Effect::StartTurn { .. } | Effect::Steer { .. });
        let result = match effect {
            // The turn is already in the log; deliver it, resuming a finished run.
            Effect::StartTurn { text, .. } if self.is_live(thread_id).await => {
                let prompt = self.live_prompt(thread_id, &text).await;
                self.send_live(thread_id, text, prompt).await
            }
            // The message joins the turn the process is running; a process that is gone has no
            // turn to join, and resuming it here would start a second one the log did not open.
            Effect::Steer { text } if self.is_live(thread_id).await => self.send_live(thread_id, text.clone(), text).await,
            Effect::Steer { .. } => Err("the run ended before it took the message".into()),
            // A Stop landing while this is still starting the process finds no run and is
            // lost; a second Stop works once the entry is inserted.
            Effect::StartTurn { text, .. } => self.resume_session(thread_id, text, None).await.map(|_| ()),
            Effect::ResolveApproval { call_id, allow, .. } => match self.runs.lock().await.get(thread_id) {
                Some(e) => e.control.decide_permission(call_id, allow).await,
                None => Err("run not found".into()),
            },
            // Fire-and-forget and repeatable (a lost one is retried by a second Stop): a
            // run that is gone has nothing left to stop.
            Effect::Cancel => match self.runs.lock().await.get(thread_id).filter(|e| !e.exited) {
                Some(e) => e.control.interrupt().await,
                None => Ok(()),
            },
            // CLI backends make no host requests.
            Effect::DeliverHostResult { .. } => Ok(()),
        };
        if let Err(e) = result {
            eprintln!("agents: effect for {thread_id} failed: {e}");
            // Else the turn the log opened would wait on a process that never started (or
            // never took the message, which a steer's sender could not otherwise tell).
            if let (Some(hub), true) = (self.thread_hub.get(), delivers) {
                hub.submit(thread_id, ThreadCommand::Provider(AgentEvent::TurnDone { final_text: Some(e), is_error: true }));
            }
        }
    }
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Mark a jsonl session id as not-to-import for the transcript sweep.
async fn tombstone(conn: &impl ConnectionTrait, sid: &str) -> Result<(), String> {
    conn.execute(Statement::from_sql_and_values(
        DbBackend::Sqlite,
        "INSERT OR IGNORE INTO agent_session_tombstones (session_id, deleted_at) VALUES (?, ?)",
        [sid.into(), now_iso().into()],
    ))
    .await
    .map(|_| ())
    .map_err(|e| format!("agents: tombstone session failed: {e}"))
}

/// A thread's sidebar label: the first non-empty line of its launching prompt, short enough to sit
/// in a nav row. A prompt of attached files alone starts with their header, which says nothing,
/// so the files' names stand for it.
fn session_title(prompt: &str) -> Option<String> {
    let first = prompt.lines().map(str::trim).find(|l| !l.is_empty())?;
    if first != attachments::HEADER {
        return Some(truncate_title(first, 80));
    }
    let names: Vec<String> = prompt.lines().filter_map(attachments::mentioned_name).collect();
    Some(truncate_title(&if names.is_empty() { "Attachments".into() } else { names.join(", ") }, 80))
}

/// First `max` chars of `s`, `…`-suffixed if it was longer — char-counted,
/// not byte-counted, so it never splits a multi-byte char.
fn truncate_title(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max).collect();
        t.push('…');
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// No-op `RunControl` — these tests exercise `resume_session`'s guards,
    /// never a real backend process.
    struct FakeControl;
    #[async_trait::async_trait]
    impl RunControl for FakeControl {
        async fn send_user(&self, _text: String) -> Result<(), String> {
            Ok(())
        }
        async fn decide_permission(&self, _request_id: String, _allow: bool) -> Result<(), String> {
            Ok(())
        }
        async fn interrupt(&self) -> Result<(), String> {
            Ok(())
        }
        async fn kill(&self) -> Result<(), String> {
            Ok(())
        }
    }

    fn custom(id: &str, label: &str) -> CustomModel {
        CustomModel {
            id: id.into(),
            label: label.into(),
        }
    }

    #[test]
    fn a_users_ids_follow_the_cli_list_and_never_shadow_its_entries() {
        let own = |id: &str, label: &str| BackendModel {
            id: id.into(),
            label: label.into(),
        };
        let mine = vec![custom("opus", "Mine"), custom("claude-x[1m]", "X 1M")];
        let merged = with_custom(vec![own("opus", "Opus"), own("haiku", "Haiku")], Some(&mine));
        let seen: Vec<_> = merged.iter().map(|m| (m.id.as_str(), m.label.as_str())).collect();
        assert_eq!(seen, [("opus", "Opus"), ("haiku", "Haiku"), ("claude-x[1m]", "X 1M")]);
        assert_eq!(with_custom(vec![own("haiku", "Haiku")], None).len(), 1);
    }

    #[tokio::test]
    async fn custom_ids_are_saved_for_a_known_provider_only() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = DatabaseManager::new(dir.path().to_path_buf()).await.expect("db init");
        let mut svc = AgentRunService::new(Arc::new(db));
        svc.custom_models = CustomModelStore::at(dir.path().join("agent-models.json"));

        let saved = svc.set_custom_models("claude-code", vec![custom("claude-x[1m]", "")]).unwrap();
        assert_eq!(saved, vec![custom("claude-x[1m]", "claude-x[1m]")]);
        assert_eq!(svc.custom_models().unwrap()["claude-code"], saved);

        assert!(svc.set_custom_models("no-such-cli", vec![custom("x", "")]).unwrap_err().contains("unknown provider"));
        assert!(svc.set_custom_models("claude-code", vec![custom("x&calc", "")]).is_err());
        assert_eq!(svc.custom_models().unwrap()["claude-code"], saved);
    }

    async fn test_service() -> (Arc<AgentRunService>, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = DatabaseManager::new(dir.path().to_path_buf())
            .await
            .expect("db init");
        (Arc::new(AgentRunService::new(Arc::new(db))), dir)
    }

    /// The risky bit of resume-in-place: the live `runs` map must win over a
    /// persisted `status` that hasn't caught up yet (the race right after a
    /// run starts/exits — see `spawn_pump`'s own delayed entry removal), not
    /// just a row that's still literally `"running"`.
    #[tokio::test]
    async fn resume_refuses_a_session_already_live_even_if_its_row_says_exited() {
        let (svc, _dir) = test_service().await;
        let conn = svc.db.get_connection();
        let am = agent_session::ActiveModel {
            id: Set("sess-1".to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("exited".to_string()),
            started_at: Set(now_iso()),
            ended_at: Set(Some(now_iso())),
            exit_code: Set(Some(0)),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(Some("backend-sess-1".to_string())),
        };
        agent_session::Entity::insert(am)
            .exec(conn)
            .await
            .expect("insert");

        svc.runs.lock().await.insert(
            "sess-1".to_string(),
            RunEntry {
                control: Arc::new(FakeControl),
                ring: VecDeque::new(),
                next_seq: 1,
                exited: false,
                start: None,
            },
        );

        let err = svc
            .resume_session("sess-1", "go".to_string(), None)
            .await
            .unwrap_err();
        assert!(err.contains("already running"), "got: {err}");
    }

    struct FailingBackend;
    #[async_trait::async_trait]
    impl AgentBackend for FailingBackend {
        fn id(&self) -> &'static str {
            "claude-code"
        }
        fn display_name(&self) -> &'static str {
            "fail"
        }
        async fn detect(&self) -> bool {
            false
        }
        async fn list_models(&self) -> Vec<BackendModel> {
            vec![]
        }
        async fn start(&self, _: StartParams, _: mpsc::UnboundedSender<AgentEvent>) -> Result<Box<dyn RunControl>, String> {
            Err("boom".into())
        }
    }

    /// The pre-start `running` write is undone when the CLI fails to start.
    #[tokio::test]
    async fn failed_resume_start_restores_the_row() {
        let dir = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(dir.path().to_path_buf()).await.unwrap();
        let mut svc = AgentRunService::new(Arc::new(db));
        svc.backends = vec![Arc::new(FailingBackend)];
        let svc = Arc::new(svc);
        let conn = svc.db.get_connection();
        agent_session::Entity::insert(agent_session::ActiveModel {
            id: Set("r".to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("exited".to_string()),
            started_at: Set("2026-01-01T00:00:00Z".to_string()),
            ended_at: Set(Some("2026-01-01T01:00:00Z".to_string())),
            exit_code: Set(None),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(Some("b".to_string())),
        })
        .exec(conn)
        .await
        .unwrap();
        assert_eq!(svc.resume_session("r", "go".into(), None).await.unwrap_err(), "boom");
        let row = agent_session::Entity::find_by_id("r").one(conn).await.unwrap().unwrap();
        assert_eq!((row.status.as_str(), row.ended_at.as_deref()), ("exited", Some("2026-01-01T01:00:00Z")));
    }

    /// A forking `--resume` (and a double fork) leaves every earlier backend id tombstoned,
    /// so the transcript sweep never imports their jsonl as sessions of their own (#1976).
    #[tokio::test]
    async fn a_moved_backend_id_is_tombstoned_each_time() {
        let (svc, _dir) = test_service().await;
        let conn = svc.db.get_connection();
        agent_session::Entity::insert(agent_session::ActiveModel {
            id: Set("x".to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("exited".to_string()),
            started_at: Set(now_iso()),
            ended_at: Set(Some(now_iso())),
            exit_code: Set(None),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(Some("s1".to_string())),
        })
        .exec(conn)
        .await
        .expect("insert");
        for next in ["s2", "s2", "s3"] {
            svc.persist_backend_session_id("x", next).await;
        }
        let rows = conn
            .query_all(Statement::from_string(DbBackend::Sqlite, "SELECT session_id FROM agent_session_tombstones ORDER BY 1"))
            .await
            .unwrap();
        let ids: Vec<String> = rows.iter().map(|r| r.try_get_by_index(0).unwrap()).collect();
        assert_eq!(ids, ["s1", "s2"]);
    }

    /// The straightforward case the row alone already covers.
    #[tokio::test]
    async fn resume_refuses_a_session_whose_row_says_running() {
        let (svc, _dir) = test_service().await;
        let conn = svc.db.get_connection();
        let am = agent_session::ActiveModel {
            id: Set("sess-2".to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("running".to_string()),
            started_at: Set(now_iso()),
            ended_at: Set(None),
            exit_code: Set(None),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(Some("backend-sess-2".to_string())),
        };
        agent_session::Entity::insert(am)
            .exec(conn)
            .await
            .expect("insert");

        let err = svc
            .resume_session("sess-2", "go".to_string(), None)
            .await
            .unwrap_err();
        assert!(err.contains("already running"), "got: {err}");
    }

    #[tokio::test]
    async fn resume_refuses_a_session_with_no_backend_session_id() {
        let (svc, _dir) = test_service().await;
        let conn = svc.db.get_connection();
        let am = agent_session::ActiveModel {
            id: Set("sess-3".to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("exited".to_string()),
            started_at: Set(now_iso()),
            ended_at: Set(Some(now_iso())),
            exit_code: Set(Some(0)),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(None),
        };
        agent_session::Entity::insert(am)
            .exec(conn)
            .await
            .expect("insert");

        let err = svc
            .resume_session("sess-3", "go".to_string(), None)
            .await
            .unwrap_err();
        assert!(err.contains("never reached the backend"), "got: {err}");
    }

    // ---- S3b: client commands go through the thread hub ----

    #[derive(Default)]
    struct Calls {
        sent: Vec<String>,
        decided: Vec<(String, bool)>,
        interrupts: usize,
        fail_send: bool,
    }
    struct RecControl(Arc<std::sync::Mutex<Calls>>);
    #[async_trait::async_trait]
    impl RunControl for RecControl {
        async fn send_user(&self, text: String) -> Result<(), String> {
            let mut c = self.0.lock().unwrap();
            if c.fail_send {
                return Err("a Cursor turn is still running".into());
            }
            c.sent.push(text);
            Ok(())
        }
        async fn decide_permission(&self, id: String, allow: bool) -> Result<(), String> {
            self.0.lock().unwrap().decided.push((id, allow));
            Ok(())
        }
        async fn interrupt(&self) -> Result<(), String> {
            self.0.lock().unwrap().interrupts += 1;
            Ok(())
        }
        async fn kill(&self) -> Result<(), String> {
            Ok(())
        }
    }

    #[derive(Debug)]
    struct NullSink;
    impl EventSink for NullSink {
        fn emit_json(&self, _event: &str, _payload: serde_json::Value) -> bool {
            true
        }
    }

    /// A CLI that answers one turn into `0` (its own transcript) and ends only when killed.
    struct ReplyBackend(std::path::PathBuf);
    struct ReplyControl(mpsc::UnboundedSender<AgentEvent>);
    #[async_trait::async_trait]
    impl AgentBackend for ReplyBackend {
        fn id(&self) -> &'static str {
            "claude-code"
        }
        fn display_name(&self) -> &'static str {
            "reply"
        }
        async fn detect(&self) -> bool {
            true
        }
        async fn list_models(&self) -> Vec<BackendModel> {
            vec![]
        }
        async fn start(&self, p: StartParams, tx: mpsc::UnboundedSender<AgentEvent>) -> Result<Box<dyn RunControl>, String> {
            let reply = format!("{} back", p.prompt);
            // Prompts that get no reply, while a terminal on the same session writes.
            let unanswered = match p.prompt.as_str() {
                // Ended before the CLI wrote anything.
                "unwritten" => Some(None),
                // A slash command, kept as tags; and a record nothing here recognises.
                "/compact now" => Some(Some("<command-name>/compact</command-name>\n<command-args>now</command-args>")),
                "/odd" => Some(Some("rewritten")),
                _ => None,
            };
            if let Some(record) = unanswered {
                if let Some(record) = record {
                    line(&self.0, "user", record);
                }
                say(&self.0, "delta", "delta back");
                return Ok(Box::new(ReplyControl(tx)));
            }
            if p.prompt == "epsilon" {
                // QA-198 step 4: a terminal on the same session answers while this CLI starts.
                line(&self.0, "user", "delta");
                line(&self.0, "user", &p.prompt);
                line(&self.0, "assistant", "delta back");
                line(&self.0, "assistant", &reply);
            } else {
                say(&self.0, &p.prompt, &reply);
            }
            let _ = tx.send(AgentEvent::SessionStarted { session_id: p.resume_session_id.unwrap_or_default() });
            let _ = tx.send(AgentEvent::Message { role: "assistant".into(), text: reply, parent_tool_use_id: None });
            let _ = tx.send(AgentEvent::TurnDone { final_text: None, is_error: false });
            Ok(Box::new(ReplyControl(tx)))
        }
    }
    #[async_trait::async_trait]
    impl RunControl for ReplyControl {
        async fn send_user(&self, _: String) -> Result<(), String> {
            Ok(())
        }
        async fn decide_permission(&self, _: String, _: bool) -> Result<(), String> {
            Ok(())
        }
        async fn interrupt(&self) -> Result<(), String> {
            Ok(())
        }
        async fn kill(&self) -> Result<(), String> {
            let _ = self.0.send(AgentEvent::Exited { code: None });
            Ok(())
        }
    }

    /// One turn in a Claude Code transcript, as the CLI writes it.
    fn line(transcript: &std::path::Path, role: &str, text: &str) {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(transcript).unwrap();
        let line = serde_json::json!({
            "type": role, "cwd": "w", "timestamp": now_iso(),
            "message": { "content": [{ "type": "text", "text": text }] },
        });
        writeln!(f, "{line}").unwrap();
    }

    fn say(transcript: &std::path::Path, user: &str, assistant: &str) {
        line(transcript, "user", user);
        line(transcript, "assistant", assistant);
    }

    /// A terminal session (`alpha`) imported as `qa198`, with `ReplyBackend` as its CLI.
    struct Imported {
        svc: Arc<AgentRunService>,
        hub: Arc<ThreadHub>,
        transcript: PathBuf,
        _dirs: [tempfile::TempDir; 2],
    }

    impl Imported {
        async fn new() -> Self {
            let (projects, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let transcript = projects.path().join("p").join("qa198.jsonl");
            std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
            say(&transcript, "alpha", "alpha back");

            let db = Arc::new(DatabaseManager::new(data.path().to_path_buf()).await.unwrap());
            let mut svc = AgentRunService::new(db.clone());
            svc.backends = vec![Arc::new(ReplyBackend(transcript.clone()))];
            svc.claude_projects = Some(projects.path().to_path_buf());
            let svc = Arc::new(svc);
            let hub = ThreadHub::new(db, Arc::new(NullSink));
            svc.attach_thread_hub(hub.clone());
            // A known, older row, so the sweep imports at once (a new file waits to settle).
            seed_session(&svc, "qa198").await;
            svc.db
                .get_connection()
                .execute_unprepared(
                    "UPDATE agent_sessions SET backend_id = 'claude-code', status = 'exited',                      backend_session_id = id, ended_at = '2026-01-01T00:00:00Z' WHERE id = 'qa198'",
                )
                .await
                .unwrap();
            let it = Self { svc, hub, transcript, _dirs: [projects, data] };
            it.sweep().await;
            it
        }

        async fn sweep(&self) {
            let root = self.svc.claude_projects.as_deref().unwrap();
            transcripts::sync_claude_session(&self.svc.db, root, "qa198").await.unwrap();
            self.hub.resync_session("qa198").await.unwrap();
        }

        async fn send(&self, text: &str) {
            self.svc.resume_session("qa198", text.into(), Some(("ui", None))).await.unwrap();
        }

        /// "End run", then wait until the session end is written.
        async fn end_run(&self) {
            self.svc.cancel("qa198").await.unwrap();
            let conn = self.svc.db.get_connection();
            for _ in 0..500 {
                let row = agent_session::Entity::find_by_id("qa198").one(conn).await.unwrap().unwrap();
                if row.status == "exited" {
                    // So the next write is newer than `ended_at`.
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    return;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            panic!("the run did not end");
        }

        async fn said(&self) -> Vec<String> {
            let snap = self.hub.snapshot("qa198").await.unwrap().unwrap();
            snap.messages.into_iter().filter_map(|m| m.content).collect()
        }
    }

    /// QA-198: terminal, then Portal (resume, End run), then terminal again.
    #[tokio::test]
    async fn terminal_turns_reach_a_thread_resumed_in_portal() {
        let s = Imported::new().await;
        // Stands in for a cascade that did not run, as seen in the app. The pool holds one
        // connection, so the pragma sticks.
        s.svc.db.get_connection().execute_unprepared("PRAGMA foreign_keys = OFF").await.unwrap();
        s.send("beta").await;
        s.end_run().await;
        say(&s.transcript, "gamma", "gamma back");
        s.sweep().await;
        assert_eq!(s.said().await, ["alpha", "alpha back", "beta", "beta back", "gamma", "gamma back"]);
    }

    /// QA-198 step 4: terminal turns made while the Portal run is open, before it answers
    /// (above its prompt) and while it sits idle (below).
    #[tokio::test]
    async fn terminal_turns_during_a_portal_run_reach_the_thread() {
        let s = Imported::new().await;
        s.send("epsilon").await;
        say(&s.transcript, "zeta", "zeta back");
        s.end_run().await;
        let mut want = vec!["alpha", "alpha back", "delta", "delta back", "epsilon", "epsilon back", "zeta", "zeta back"];
        assert_eq!(s.said().await, want);

        // The end mark covers them: the next sweep adds only what is new.
        say(&s.transcript, "eta", "eta back");
        s.sweep().await;
        want.extend(["eta", "eta back"]);
        assert_eq!(s.said().await, want);
    }

    /// QA-198: prompts the transcript does not hold as typed must not cost the terminal's turns.
    #[tokio::test]
    async fn terminal_turns_survive_a_prompt_the_cli_did_not_keep_as_typed() {
        for prompt in ["/compact now", "unwritten"] {
            let s = Imported::new().await;
            s.send(prompt).await;
            s.end_run().await;
            assert_eq!(s.said().await, ["alpha", "alpha back", "delta", "delta back", prompt]);
        }
        // Not recognised: nothing is repeated, and the thread says what may be missing.
        let s = Imported::new().await;
        s.send("/odd").await;
        s.end_run().await;
        let said = s.said().await;
        assert_eq!(said.len(), 4, "{said:?}");
        assert_eq!(said[..3], ["alpha", "alpha back", "/odd"]);
        assert!(said[3].starts_with("**Portal:**"), "{said:?}");
    }

    /// A service with a hub, CLI effects registered, and one live run `run-1`.
    async fn hub_service() -> (Arc<AgentRunService>, Arc<ThreadHub>, Arc<std::sync::Mutex<Calls>>, tempfile::TempDir) {
        let (svc, dir) = test_service().await;
        seed_session(&svc, "run-1").await;
        let hub = ThreadHub::new(svc.db.clone(), Arc::new(NullSink));
        svc.attach_thread_hub(hub.clone());
        hub.register_cli_effects(Arc::new(svc.clone()));
        let calls = Arc::new(std::sync::Mutex::new(Calls::default()));
        svc.runs.lock().await.insert(
            "run-1".into(),
            RunEntry { control: Arc::new(RecControl(calls.clone())), ring: VecDeque::new(), next_seq: 1, exited: false, start: None },
        );
        (svc, hub, calls, dir)
    }

    fn feed(hub: &Arc<ThreadHub>, events: Vec<AgentEvent>) {
        for e in events {
            hub.submit("run-1", ThreadCommand::Provider(e));
        }
    }

    /// Effects run in their own tasks; wait for one's side effect.
    async fn until(mut done: impl FnMut() -> bool) {
        for _ in 0..200 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("timed out");
    }

    fn user(text: &str) -> AgentEvent {
        AgentEvent::Message { role: "user".into(), text: text.into(), parent_tool_use_id: None }
    }

    /// A recorded run replayed through the hub, with client commands in the middle: the
    /// approval is recorded once with its answerer, the backend's echo and a second answer
    /// are dropped, a mid-turn message is queued and reaches the backend after the turn.
    #[tokio::test]
    async fn replayed_run_with_client_commands_snapshots_as_expected() {
        use crate::domains::threads::ThreadEvent;
        let (svc, hub, calls, _dir) = hub_service().await;
        feed(
            &hub,
            vec![
                user("go"),
                AgentEvent::SessionStarted { session_id: "sess".into() },
                AgentEvent::PermissionRequest { request_id: "r1".into(), tool_name: "Bash".into(), tool_input: json!({"command": "ls"}), suggestions: vec![] },
            ],
        );
        svc.send_user("run-1", "next".into(), "local", None).await.unwrap();
        assert!(calls.lock().unwrap().sent.is_empty(), "mid-turn sends queue behind the turn");

        svc.decide_permission("run-1", "r1".into(), true, "device:phone", Some("c1".into())).await.unwrap();
        until(|| calls.lock().unwrap().decided == [("r1".to_string(), true)]).await;
        let again = svc.decide_permission("run-1", "r1".into(), false, "local", None).await.unwrap_err();
        assert!(again.contains("already_resolved") && again.contains("device:phone"), "got: {again}");

        feed(
            &hub,
            vec![
                AgentEvent::PermissionResolved { request_id: "r1".into(), allowed: true }, // the backend's echo
                AgentEvent::Message { role: "assistant".into(), text: "ok".into(), parent_tool_use_id: None },
                AgentEvent::TurnDone { final_text: Some("ok".into()), is_error: false },
            ],
        );

        until(|| calls.lock().unwrap().sent == ["next"]).await;
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        let page = hub.events_since("run-1", 0).await.unwrap();
        let resolved: Vec<_> = page.events.iter().filter(|f| matches!(f.event, ThreadEvent::ApprovalResolved { .. })).collect();
        assert_eq!(resolved.len(), 1, "the echo is dropped as already resolved");
        assert_eq!((resolved[0].actor.as_str(), resolved[0].command_id.as_deref()), ("device:phone", Some("c1")));
        assert!(snap.state.queue.is_empty() && snap.state.approvals.is_empty());
        let texts: Vec<_> = snap.messages.iter().map(|m| m.content.clone().unwrap_or_default()).collect();
        assert_eq!(texts, ["go", "ok", "next"]);
        assert_eq!(snap.seq, page.head_seq);
    }

    /// Between turns a live run's Send reaches the process once, with one user message in
    /// the log; during a turn it queues and `RemoveQueued` drops it (unknown ids reject).
    #[tokio::test]
    async fn live_send_goes_once_and_queued_can_be_removed() {
        let (svc, hub, calls, _dir) = hub_service().await;
        svc.send_user("run-1", "a".into(), "local", None).await.unwrap();
        svc.send_user("run-1", "b".into(), "local", None).await.unwrap();
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert_eq!(snap.state.queue.len(), 1);
        let texts: Vec<_> = snap.messages.iter().map(|m| m.content.clone().unwrap_or_default()).collect();
        assert_eq!(texts, ["a"], "one user message, not two");

        svc.remove_queued("run-1", "nope".into(), "local", None).await.unwrap_err();
        svc.remove_queued("run-1", snap.state.queue[0].queue_id.clone(), "local", None).await.unwrap();
        feed(&hub, vec![AgentEvent::TurnDone { final_text: None, is_error: false }]);
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert!(snap.state.queue.is_empty());
        let texts: Vec<_> = snap.messages.iter().map(|m| m.content.clone().unwrap_or_default()).collect();
        assert_eq!(texts, ["a"], "the removed message never started");
        let _ = calls;
    }

    /// During a turn a steer reaches the process at once and is in the log once, with
    /// nothing queued; with no turn open it is a plain send.
    #[tokio::test]
    async fn steer_reaches_a_running_turn_once() {
        let (svc, hub, calls, _dir) = hub_service().await;
        svc.steer_user("run-1", "a".into(), "local", None).await.unwrap();
        feed(&hub, vec![AgentEvent::Message { role: "assistant".into(), text: "on it".into(), parent_tool_use_id: None }]);
        svc.steer_user("run-1", "b".into(), "local", None).await.unwrap();
        until(|| calls.lock().unwrap().sent == ["a", "b"]).await;
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert!(snap.state.queue.is_empty(), "joined the turn, did not wait behind it");
        assert_eq!(snap.state.turns, 1);
        let texts: Vec<_> = snap.messages.iter().map(|m| m.content.clone().unwrap_or_default()).collect();
        assert_eq!(texts, ["a", "on it", "b"], "in the order it was said, once");
    }

    /// A provider that cannot take input mid-turn refuses before anything is logged or written.
    #[tokio::test]
    async fn steer_is_refused_where_the_provider_cannot_take_it() {
        let (svc, hub, calls, _dir) = hub_service().await;
        svc.db
            .get_connection()
            .execute_unprepared("UPDATE agent_sessions SET backend_id = 'cursor' WHERE id = 'run-1'")
            .await
            .unwrap();
        svc.send_user("run-1", "a".into(), "local", None).await.unwrap();
        let err = svc.steer_user("run-1", "b".into(), "local", None).await.unwrap_err();
        assert!(err.contains("cannot take a message"), "got: {err}");
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert!(snap.state.queue.is_empty());
        assert_eq!(snap.messages.len(), 1, "only the first message is in the log");
        assert_eq!(calls.lock().unwrap().sent, ["a"]);
    }

    /// A steer the process does not take ends the turn in the log, so it shows on screen.
    #[tokio::test]
    async fn a_steer_the_process_refuses_closes_the_turn() {
        use crate::domains::threads::ThreadStatus;
        let (svc, hub, calls, _dir) = hub_service().await;
        svc.send_user("run-1", "a".into(), "local", None).await.unwrap();
        until(|| calls.lock().unwrap().sent == ["a"]).await; // the effect runs in its own task
        calls.lock().unwrap().fail_send = true;
        svc.steer_user("run-1", "b".into(), "local", None).await.unwrap();
        for _ in 0..200 {
            if hub.snapshot("run-1").await.unwrap().unwrap().state.status == ThreadStatus::Error {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert_eq!(snap.state.status, ThreadStatus::Error);
        assert_eq!(calls.lock().unwrap().sent, ["a"]);
    }

    /// A mode or model the backend refused, or never offers, must not reach the log.
    #[tokio::test]
    async fn a_refused_mode_or_model_is_not_recorded() {
        let (svc, hub, _calls, _dir) = hub_service().await;
        feed(&hub, vec![AgentEvent::SessionStarted { session_id: "b".into() }]);
        let state = || async { hub.snapshot("run-1").await.unwrap().unwrap().state };
        let before = state().await.meta.model;

        // Never offered: refused before the CLI hears of it.
        let err = svc.set_permission_mode("run-1", "bypassPermissions".into(), "local", None).await.unwrap_err();
        assert!(err.contains("bypassPermissions"), "{err}");
        let err = svc.set_model("run-1", Some("x&calc".into()), "local", None).await.unwrap_err();
        assert!(err.contains("not a model id"), "{err}");
        // Offered, but this live run's control refuses (`RecControl` keeps the trait default).
        assert!(svc.set_permission_mode("run-1", "plan".into(), "local", None).await.is_err());
        assert!(svc.set_model("run-1", Some("opus".into()), "local", None).await.is_err());
        assert_eq!(state().await.permission_mode, None);
        assert_eq!(state().await.meta.model, before);

        // Ended: nothing to ask, so it is kept for the resume.
        svc.runs.lock().await.get_mut("run-1").unwrap().exited = true;
        svc.set_permission_mode("run-1", "plan".into(), "local", None).await.unwrap();
        svc.set_model("run-1", Some("opus".into()), "local", None).await.unwrap();
        assert_eq!(state().await.permission_mode.as_deref(), Some("plan"));
        assert_eq!(state().await.meta.model.as_deref(), Some("opus"));
        let (row, _) = svc.session_row("run-1").await.unwrap();
        assert_eq!(row.model.as_deref(), Some("opus"));
    }

    // ---- switching a thread to another backend ----

    /// A CLI that notes how it was started and answers every message with a reply naming
    /// itself, except the message "hold", which leaves the turn open. Ends when killed.
    struct SwitchBackend {
        id: &'static str,
        seen: Arc<Seen>,
    }
    /// What the CLIs were given, and how they are to behave.
    #[derive(Default)]
    struct Seen {
        /// Every start, with the prompt it got.
        started: std::sync::Mutex<Vec<StartParams>>,
        /// Every message handed to a process that was already up.
        sent: std::sync::Mutex<Vec<String>>,
        /// How many turns still end in an error before the CLI says which session it is.
        failing: std::sync::atomic::AtomicUsize,
        /// They take back a mode they do not list, as an ACP agent does.
        keeps_mode: std::sync::atomic::AtomicBool,
    }
    struct SwitchControl {
        id: &'static str,
        tx: mpsc::UnboundedSender<AgentEvent>,
        seen: Arc<Seen>,
        /// The CLI has reported its session.
        linked: std::sync::atomic::AtomicBool,
    }
    impl SwitchControl {
        fn answer(&self, text: &str) {
            use std::sync::atomic::Ordering::SeqCst;
            if text == "hold" {
                return;
            }
            if self.seen.failing.fetch_update(SeqCst, SeqCst, |n| n.checked_sub(1)).is_ok() {
                let _ = self.tx.send(AgentEvent::TurnDone { final_text: Some("boom".into()), is_error: true });
                return;
            }
            if !self.linked.swap(true, SeqCst) {
                let _ = self.tx.send(AgentEvent::SessionStarted { session_id: format!("{}-sess", self.id) });
            }
            let reply = format!("reply from {}", self.id);
            let _ = self.tx.send(AgentEvent::Message { role: "assistant".into(), text: reply, parent_tool_use_id: None });
            let _ = self.tx.send(AgentEvent::TurnDone { final_text: None, is_error: false });
        }
    }
    #[async_trait::async_trait]
    impl AgentBackend for SwitchBackend {
        fn id(&self) -> &'static str {
            self.id
        }
        fn display_name(&self) -> &'static str {
            if self.id == "claude-code" { "Claude Code" } else { "Antigravity" }
        }
        async fn detect(&self) -> bool {
            true
        }
        async fn list_models(&self) -> Vec<BackendModel> {
            vec![]
        }
        /// The real backend's modes and efforts: a switch resets them to the new one's.
        fn capabilities(&self) -> ProviderCapabilities {
            capabilities_for(self.id).unwrap()
        }
        fn resume_mode(&self, last: String) -> String {
            let keep = self.seen.keeps_mode.load(std::sync::atomic::Ordering::SeqCst);
            if keep || self.capabilities().offers_mode(&last) { last } else { String::new() }
        }
        async fn start(&self, p: StartParams, tx: mpsc::UnboundedSender<AgentEvent>) -> Result<Box<dyn RunControl>, String> {
            self.seen.started.lock().unwrap().push(p.clone());
            // A turn that is to fail ends before any session is named.
            let failing = self.seen.failing.load(std::sync::atomic::Ordering::SeqCst) > 0;
            if !failing {
                let _ = tx.send(AgentEvent::SessionStarted { session_id: format!("{}-sess", self.id) });
            }
            let control = SwitchControl { id: self.id, tx, seen: self.seen.clone(), linked: (!failing).into() };
            control.answer(&p.prompt);
            Ok(Box::new(control))
        }
    }
    #[async_trait::async_trait]
    impl RunControl for SwitchControl {
        async fn send_user(&self, text: String) -> Result<(), String> {
            self.seen.sent.lock().unwrap().push(text.clone());
            self.answer(&text);
            Ok(())
        }
        async fn decide_permission(&self, _: String, _: bool) -> Result<(), String> {
            Ok(())
        }
        async fn interrupt(&self) -> Result<(), String> {
            Ok(())
        }
        async fn kill(&self) -> Result<(), String> {
            let _ = self.tx.send(AgentEvent::Exited { code: None });
            Ok(())
        }
    }

    /// A Claude Code thread on a service whose CLIs are `SwitchBackend`s.
    struct Switching {
        svc: Arc<AgentRunService>,
        hub: Arc<ThreadHub>,
        seen: Arc<Seen>,
        run: String,
        _dirs: [tempfile::TempDir; 2],
    }

    impl Switching {
        /// Started with `prompt`, its process up.
        async fn start(prompt: &str) -> Self {
            // The workspace is not a git repo, so no turn checkpoints into the real one.
            let (data, work) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let db = Arc::new(DatabaseManager::new(data.path().to_path_buf()).await.unwrap());
            let seen = Arc::new(Seen::default());
            let mut svc = AgentRunService::new(db.clone());
            svc.backends = ["claude-code", "antigravity"]
                .map(|id| Arc::new(SwitchBackend { id, seen: seen.clone() }) as Arc<dyn AgentBackend>)
                .to_vec();
            let svc = Arc::new(svc);
            let hub = ThreadHub::new(db, Arc::new(NullSink));
            svc.attach_thread_hub(hub.clone());
            hub.register_cli_effects(Arc::new(svc.clone()));
            let params = StartParams {
                cwd: work.path().to_string_lossy().into_owned(),
                model: Some("opus".into()),
                prompt: prompt.into(),
                permission_mode: "plan".into(),
                effort: Some("high".into()),
                ..Default::default()
            };
            let run = svc.start_run("claude-code", params, "local", None).await.unwrap();
            // The CLI reports its mode, as the real one does.
            hub.submit(&run, ThreadCommand::Provider(AgentEvent::PermissionModeChanged { mode: "plan".into() }));
            Self { svc, hub, seen, run, _dirs: [data, work] }
        }

        /// Two answered exchanges ("build it", "more"), then idle with the process up.
        async fn conversation() -> Self {
            let s = Self::start("build it").await;
            s.idle_with(2).await;
            s.svc.send_user(&s.run, "more".into(), "local", None).await.unwrap();
            s.idle_with(4).await;
            s
        }

        /// Waits until the thread is idle with `n` messages.
        async fn idle_with(&self, n: usize) -> ThreadSnapshot {
            self.settled(crate::domains::threads::ThreadStatus::Idle, n).await
        }

        /// Waits until the thread has `status` and `n` messages.
        async fn settled(&self, status: crate::domains::threads::ThreadStatus, n: usize) -> ThreadSnapshot {
            for _ in 0..300 {
                if let Some(s) = self.hub.snapshot(&self.run).await.unwrap() {
                    if s.state.status == status && s.messages.len() == n {
                        return s;
                    }
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            panic!("the thread never settled at {n} messages");
        }

        async fn row(&self) -> agent_session::Model {
            agent_session::Entity::find_by_id(self.run.clone()).one(self.svc.db.get_connection()).await.unwrap().unwrap()
        }

        async fn tombstones(&self) -> Vec<String> {
            let sql = "SELECT session_id FROM agent_session_tombstones ORDER BY 1";
            let rows = self.svc.db.get_connection().query_all(Statement::from_string(DbBackend::Sqlite, sql)).await.unwrap();
            rows.iter().map(|r| r.try_get_by_index(0).unwrap()).collect()
        }

        fn starts(&self) -> Vec<StartParams> {
            self.seen.started.lock().unwrap().clone()
        }

        /// What the processes already up were handed, in order.
        fn sent(&self) -> Vec<String> {
            self.seen.sent.lock().unwrap().clone()
        }

        /// The process ends and its end is written.
        async fn end_run(&self) {
            self.svc.cancel(&self.run).await.unwrap();
            self.svc.await_end(&self.run).await.unwrap();
        }

        async fn switch(&self, to: &str, model: Option<&str>) -> Result<(), String> {
            self.svc.switch_provider(&self.run, to, model.map(Into::into), "local", None).await
        }
    }

    fn said(messages: &[ChatMessage]) -> Vec<String> {
        messages.iter().map(|m| m.content.clone().unwrap_or_default()).collect()
    }

    /// A mode the backend does not list is not dropped unseen: the backend says what becomes of it
    /// (an ACP agent lists nothing until it was started, and a Plan thread must stay in Plan).
    #[tokio::test]
    async fn a_resume_leaves_a_mode_that_is_not_listed_to_the_backend() {
        for (keeps, resumed_in) in [(false, ""), (true, "own-mode")] {
            let s = Switching::start("build it").await;
            s.idle_with(2).await;
            s.seen.keeps_mode.store(keeps, std::sync::atomic::Ordering::SeqCst);
            let mode = AgentEvent::PermissionModeChanged { mode: "own-mode".into() };
            s.hub.submit(&s.run, ThreadCommand::Provider(mode));
            s.svc.cancel(&s.run).await.unwrap();
            // The pump marks the row ended a moment after the process is.
            let mut resumed = Err(String::new());
            for _ in 0..300 {
                resumed = s.svc.resume_session(&s.run, "more".into(), Some(("local", None))).await;
                if resumed.is_ok() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert_eq!(resumed.as_deref(), Ok(s.run.as_str()));
            let starts = s.starts();
            assert_eq!((starts.len(), starts[1].permission_mode.as_str()), (2, resumed_in));
        }
    }

    /// The whole move: the live process of the old backend ends, the row and the log change
    /// backend, the old session id is tombstoned, nothing is started; the user's next message
    /// then starts the new backend in the same thread, with the conversation in front of it.
    #[tokio::test]
    async fn a_switched_thread_starts_the_new_backend_in_place_with_the_conversation() {
        use crate::domains::threads::{ThreadEvent, ThreadStatus};
        let s = Switching::conversation().await;
        let before = s.hub.snapshot(&s.run).await.unwrap().unwrap();
        assert_eq!(s.svc.list_running().await, vec![s.run.as_str()]);
        assert_eq!(s.row().await.backend_session_id.as_deref(), Some("claude-code-sess"));
        assert_eq!((before.state.permission_mode.as_deref(), before.state.effort.as_deref()), (Some("plan"), Some("high")));

        s.switch("antigravity", Some("gemini-x")).await.unwrap();
        let row = s.row().await;
        assert_eq!(
            (row.backend_id.as_str(), row.model.as_deref(), row.backend_session_id.as_deref(), row.status.as_str()),
            ("antigravity", Some("gemini-x"), None, "exited")
        );
        assert_eq!(s.tombstones().await, ["claude-code-sess"], "else the transcript sweep imports it as a thread of its own");
        assert!(s.svc.list_running().await.is_empty(), "the old process is gone");
        let switched = s.hub.snapshot(&s.run).await.unwrap().unwrap();
        assert_eq!((switched.state.meta.provider.as_str(), switched.state.status), ("antigravity", ThreadStatus::Idle));
        assert_eq!(switched.state.handoff_from.as_deref(), Some("claude-code"));
        assert_eq!((switched.state.permission_mode.as_deref(), switched.state.effort.as_deref()), (None, None));
        assert_eq!(switched.messages, before.messages);
        assert_eq!(s.starts().len(), 1, "switching starts nothing");
        let logged: Vec<_> = s.hub.events_since(&s.run, before.seq).await.unwrap().events.into_iter().map(|f| f.event).collect();
        assert!(
            matches!(
                &logged[..],
                [ThreadEvent::ProcessExited { .. }, ThreadEvent::ProviderSwitched { from, to, model }]
                    if (from.as_str(), to.as_str(), model.as_deref()) == ("claude-code", "antigravity", Some("gemini-x"))
            ),
            "the old process's exit is logged before the switch: {logged:?}"
        );

        let id = s.svc.send_user(&s.run, "carry on".into(), "local", None).await.unwrap();
        assert_eq!(id, s.run, "same thread");
        let after = s.idle_with(6).await;
        let second = s.starts()[1].clone();
        assert_eq!((second.resume_session_id.as_deref(), second.model.as_deref()), (None, Some("gemini-x")));
        assert_eq!((second.permission_mode.as_str(), second.effort.as_deref()), ("", None), "the new backend's defaults");
        let p = &second.prompt;
        assert!(p.starts_with("This thread was held earlier with another assistant (Claude Code)"), "{p}");
        let transcript = ["User: build it", "Assistant: reply from claude-code", "User: more"];
        assert!(transcript.iter().all(|l| p.contains(l)), "{p}");
        assert!(p.ends_with("\n\ncarry on") && !p.contains("User: carry on"), "{p}");
        assert!(p.find("User: build it") < p.find("User: more") && p.find("User: more") < p.find("carry on"));
        // The thread shows what was typed, never the CLI's prompt.
        let texts = said(&after.messages);
        assert_eq!(texts, ["build it", "reply from claude-code", "more", "reply from claude-code", "carry on", "reply from antigravity"]);
        let users: Vec<_> = agent_message::Entity::find()
            .filter(agent_message::Column::SessionId.eq(s.run.as_str()))
            .filter(agent_message::Column::Role.eq("user"))
            .order_by_asc(agent_message::Column::Seq)
            .all(s.svc.db.get_connection())
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.text)
            .collect();
        assert_eq!(users, ["build it", "more", "carry on"]);
        // Linked: the transcript is done with, and the row has the new session to resume.
        assert!(after.state.handoff_from.is_none());
        assert_eq!(after.state.backend_session_id.as_deref(), Some("antigravity-sess"));
        assert_eq!(s.row().await.backend_session_id.as_deref(), Some("antigravity-sess"));
        assert_eq!(s.hub.list().await.unwrap().len(), 1, "one thread throughout");

        // From here on it resumes like any thread: its own session, no transcript.
        s.end_run().await;
        s.svc.send_user(&s.run, "again".into(), "local", None).await.unwrap();
        s.idle_with(8).await;
        let third = s.starts()[2].clone();
        assert_eq!((third.resume_session_id.as_deref(), third.prompt.as_str()), (Some("antigravity-sess"), "again"));
    }

    /// A turn the log opened (Retry, Edit, a drained queue) reaches the new backend through the
    /// `StartTurn` effect, after the log has started it: the transcript stops before that message.
    #[tokio::test]
    async fn a_retry_after_a_switch_starts_the_new_backend_without_repeating_the_message() {
        let s = Switching::conversation().await;
        s.end_run().await; // nothing live to end: the switch has only the row and the log to move
        s.switch("antigravity", None).await.unwrap();
        assert!(s.starts().len() == 1);

        s.svc.command(&s.run, ThreadCommand::Retry, "local", None).await.unwrap();
        let after = s.idle_with(4).await;
        assert_eq!(said(&after.messages), ["build it", "reply from claude-code", "more", "reply from antigravity"]);
        let p = s.starts()[1].prompt.clone();
        assert!(p.contains("User: build it") && p.contains("Assistant: reply from claude-code"), "{p}");
        assert!(!p.contains("User: more"), "the retried message is the prompt, not part of the transcript: {p}");
        assert!(p.ends_with("\n\nmore"), "{p}");
        assert_eq!(s.starts()[1].resume_session_id, None);
        assert!(after.state.handoff_from.is_none());
    }

    /// The first turn on the new backend can end (here an error) before its CLI names a
    /// session, with the process still up: the next message reaches that live process and must
    /// carry the transcript, once, and not again when the session is linked.
    #[tokio::test]
    async fn the_handoff_reaches_a_live_process_until_its_session_is_linked() {
        use crate::domains::threads::ThreadStatus;
        let s = Switching::conversation().await;
        s.seen.failing.store(1, std::sync::atomic::Ordering::SeqCst);
        s.switch("antigravity", None).await.unwrap();
        let earlier = s.sent().len();

        s.svc.send_user(&s.run, "carry on".into(), "local", None).await.unwrap();
        let failed = s.settled(ThreadStatus::Error, 5).await;
        let first = s.starts()[1].prompt.clone();
        assert!(first.contains("User: build it") && first.ends_with("\n\ncarry on"), "{first}");
        assert_eq!(failed.state.handoff_from.as_deref(), Some("claude-code"), "no session, so the handoff is still due");
        assert_eq!(s.row().await.backend_session_id, None);
        assert_eq!(s.svc.list_running().await, vec![s.run.as_str()], "the process is up");

        s.svc.send_user(&s.run, "second try".into(), "local", None).await.unwrap();
        let linked = s.idle_with(7).await;
        let sent = s.sent()[earlier..].to_vec();
        assert_eq!(sent.len(), 1, "one message reached the live process");
        let p = &sent[0];
        assert!(p.starts_with("This thread was held earlier with another assistant (Claude Code)"), "{p}");
        assert!(p.contains("User: build it") && p.contains("User: carry on"), "{p}");
        assert!(p.ends_with("\n\nsecond try") && !p.contains("User: second try"), "{p}");
        assert_eq!(said(&linked.messages).split_off(5), ["second try", "reply from antigravity"], "the thread shows what was typed");
        assert!(linked.state.handoff_from.is_none());
        assert_eq!(linked.state.backend_session_id.as_deref(), Some("antigravity-sess"));

        s.svc.send_user(&s.run, "third".into(), "local", None).await.unwrap();
        s.idle_with(9).await;
        assert_eq!(s.sent()[earlier + 1..].to_vec(), ["third"], "linked: the message alone");
    }

    /// The log has the last word: when it refuses, the row is put back as it was, the old
    /// session id no tombstone.
    #[tokio::test]
    async fn a_switch_the_log_refuses_puts_the_row_back() {
        let s = Switching::conversation().await;
        // The log already says antigravity and the row does not, so the log refuses a repeat.
        let moved = ThreadCommand::SwitchProvider { provider: "antigravity".into(), model: None };
        s.svc.command(&s.run, moved, "local", None).await.unwrap();

        let err = s.switch("antigravity", Some("gemini-x")).await.unwrap_err();
        assert!(err.contains("invalid"), "{err}");
        let row = s.row().await;
        assert_eq!(
            (row.backend_id.as_str(), row.model.as_deref(), row.backend_session_id.as_deref()),
            ("claude-code", Some("opus"), Some("claude-code-sess"))
        );
        assert!(s.tombstones().await.is_empty());
    }

    /// A message cannot reach the process a switch is about to end.
    #[tokio::test]
    async fn a_message_to_a_session_being_switched_is_refused_not_lost() {
        let s = Switching::conversation().await;
        s.svc.starting.lock().unwrap().insert(s.run.clone());
        for err in [
            s.svc.send_user(&s.run, "x".into(), "local", None).await.unwrap_err(),
            s.svc.steer_user(&s.run, "x".into(), "local", None).await.unwrap_err(),
        ] {
            assert!(err.contains("being started or switched"), "{err}");
        }
        s.svc.starting.lock().unwrap().remove(&s.run);
        assert_eq!(said(&s.hub.snapshot(&s.run).await.unwrap().unwrap().messages).len(), 4, "nothing was logged");
        s.svc.send_user(&s.run, "now".into(), "local", None).await.unwrap();
        s.idle_with(6).await;
    }

    /// A thread that is mid-turn is left exactly as it was: its process keeps running.
    #[tokio::test]
    async fn a_switch_is_refused_mid_turn_and_changes_nothing() {
        let s = Switching::start("hold").await;
        for _ in 0..300 {
            if s.hub.snapshot(&s.run).await.unwrap().is_some_and(|t| t.state.backend_session_id.is_some()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let err = s.switch("antigravity", None).await.unwrap_err();
        assert!(err.contains("stop it first"), "{err}");
        let row = s.row().await;
        assert_eq!((row.backend_id.as_str(), row.backend_session_id.as_deref()), ("claude-code", Some("claude-code-sess")));
        assert!(s.tombstones().await.is_empty());
        assert_eq!(s.svc.list_running().await, vec![s.run.as_str()], "the process was not touched");
        let snap = s.hub.snapshot(&s.run).await.unwrap().unwrap();
        assert_eq!(snap.state.meta.provider, "claude-code");
        assert!(snap.state.handoff_from.is_none());
    }

    #[tokio::test]
    async fn a_switch_to_nowhere_or_to_where_it_already_is_changes_nothing() {
        let s = Switching::conversation().await;
        let refused = [
            (s.switch("portal", None).await, "unknown backend"),
            (s.switch("nope", None).await, "unknown backend"),
            (s.switch("claude-code", None).await, "already runs on Claude Code"),
            (s.switch("antigravity", Some("x&calc")).await, "not a model id"),
            (s.svc.switch_provider("no-such-run", "antigravity", None, "local", None).await, "session not found"),
        ];
        for (result, why) in refused {
            let err = result.unwrap_err();
            assert!(err.contains(why), "wanted '{why}', got '{err}'");
        }
        // Another start or switch on the thread is in flight.
        s.svc.starting.lock().unwrap().insert(s.run.clone());
        assert!(s.switch("antigravity", None).await.unwrap_err().contains("already starting"));
        s.svc.starting.lock().unwrap().remove(&s.run);

        assert_eq!(s.row().await.backend_id, "claude-code");
        assert!(s.tombstones().await.is_empty());
        assert_eq!(s.svc.list_running().await, vec![s.run.as_str()]);
    }

    #[test]
    fn a_run_starts_only_in_a_mode_its_backend_lists() {
        let claude = capabilities_for("claude-code").unwrap();
        assert!(check_mode(&claude, "").is_ok() && check_mode(&claude, "plan").is_ok());
        assert!(check_mode(&claude, "bypassPermissions").is_err());
        assert!(check_mode(&capabilities_for("codex").unwrap(), "bypassPermissions").is_err());
        assert!(capabilities_for("portal").is_none());
    }

    /// Every adapter is listed once; Antigravity (the Codex stand-in) and Cursor stay offered.
    #[test]
    fn every_backend_is_registered_once() {
        let backends = all_backends();
        let ids: Vec<_> = backends.iter().map(|b| b.id()).collect();
        assert_eq!(ids, ["claude-code", "antigravity", "codex", "cursor"]);
        let agy = capabilities_for("antigravity").unwrap();
        assert!(check_mode(&agy, "").is_ok() && check_mode(&agy, "acceptEdits").is_ok());
        assert!(check_mode(&agy, "bypassPermissions").is_err());
        assert!(check_effort(&agy, Some("high")).is_err());
    }

    #[test]
    fn a_run_starts_only_at_an_effort_its_backend_lists() {
        let claude = capabilities_for("claude-code").unwrap();
        assert!(check_effort(&claude, None).is_ok() && check_effort(&claude, Some("max")).is_ok());
        assert!(check_effort(&claude, Some("high&calc")).is_err());
        assert!(check_effort(&capabilities_for("codex").unwrap(), Some("high")).is_err());
    }

    /// An empty prompt would open a turn nothing closes (Codex emits no TurnDone for it).
    #[tokio::test]
    async fn empty_prompt_is_refused() {
        let (svc, _hub, _calls, _dir) = hub_service().await;
        let err = svc.resume_session("run-1", "  ".into(), None).await.unwrap_err();
        assert!(err.contains("empty"), "{err}");
        let params = StartParams {
            cwd: ".".into(),
            model: None,
            prompt: "".into(),
            resume_session_id: None,
            task_id: None,
            permission_mode: "manual".into(),
            effort: None,
            isolate_settings: false,
            add_dirs: vec![],
        };
        let err = svc.start_run("claude-code", params, "local", None).await.unwrap_err();
        assert!(err.contains("empty"), "{err}");
    }

    /// A prompt of files alone is titled by their names; any other by its first line.
    #[test]
    fn a_thread_is_titled_by_what_was_typed_else_by_its_files() {
        assert_eq!(session_title("  \n Fix the build\nmore").as_deref(), Some("Fix the build"));
        assert_eq!(session_title("Look\n\nAttached files:\n@\"/a/1/shot.png\"").as_deref(), Some("Look"));
        let files = "Attached files:\n@\"C:\\a\\1\\shot.png\"\n@\"C:\\a\\2\\notes.txt\"";
        assert_eq!(session_title(files).as_deref(), Some("shot.png, notes.txt"));
        assert_eq!(session_title("Attached files:").as_deref(), Some("Attachments"));
        assert_eq!(session_title("  \n "), None);
        let long = format!("Attached files:\n@\"/a/{}.png\"", "x".repeat(100));
        assert_eq!(session_title(&long).unwrap().chars().count(), 81);
    }

    /// Only a backend that takes attachments is let read where they are saved, and the folder
    /// is there for the CLI to be handed before the first file is saved in it.
    #[tokio::test]
    async fn the_attachments_folder_is_readable_only_where_they_are_taken() {
        let (svc, dir) = test_service().await;
        let want = attachments::dir(dir.path());
        assert!(!want.exists());
        let granted = svc.read_dirs(&capabilities_for("claude-code").unwrap());
        assert_eq!(granted, [want.to_string_lossy().into_owned()]);
        assert!(want.is_dir());
        for other in ["codex", "cursor", "antigravity"] {
            assert!(svc.read_dirs(&capabilities_for(other).unwrap()).is_empty(), "{other}");
        }
    }

    /// A run whose channel closes with no `Exited` is announced as exited once, and a run
    /// that already exited is not listed as running.
    #[tokio::test]
    async fn crashed_run_emits_exited_and_leaves_running_list() {
        #[derive(Debug)]
        struct Rec(Arc<std::sync::Mutex<Vec<serde_json::Value>>>);
        impl EventSink for Rec {
            fn emit_json(&self, _e: &str, payload: serde_json::Value) -> bool {
                self.0.lock().unwrap().push(payload);
                true
            }
        }
        let (svc, _hub, _calls, _dir) = hub_service().await;
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        svc.init_events(Arc::new(Rec(seen.clone()))).await;
        assert_eq!(svc.list_running().await, ["run-1"]);
        let (tx, rx) = mpsc::unbounded_channel::<AgentEvent>();
        let permit = Arc::clone(&svc.semaphore).acquire_owned().await.unwrap();
        svc.spawn_pump("run-1".into(), "codex".into(), rx, permit);
        drop(tx);
        until(|| seen.lock().unwrap().len() == 1).await;
        assert_eq!(seen.lock().unwrap()[0]["event"]["type"], "exited");
        assert_eq!(seen.lock().unwrap()[0]["provider"], "codex");
        until(|| svc.runs.try_lock().is_ok_and(|r| r["run-1"].exited)).await;
        assert!(svc.list_running().await.is_empty());
    }

    /// A send the backend refuses surfaces as a failed turn in the log (the effect runs after
    /// the ack), not a stuck one; a second resume of a session already starting is refused.
    #[tokio::test]
    async fn failed_send_closes_its_turn_and_resume_is_single_flight() {
        use crate::domains::threads::ThreadStatus;
        let (svc, hub, calls, _dir) = hub_service().await;
        feed(&hub, vec![user("go"), AgentEvent::TurnDone { final_text: None, is_error: false }]);
        calls.lock().unwrap().fail_send = true;
        svc.send_user("run-1", "x".into(), "local", None).await.unwrap();
        for _ in 0..200 {
            let s = hub.snapshot("run-1").await.unwrap().unwrap();
            if s.state.status == ThreadStatus::Error {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let snap = hub.snapshot("run-1").await.unwrap().unwrap();
        assert_eq!(snap.state.status, ThreadStatus::Error, "the failed turn is closed");
        assert!(calls.lock().unwrap().sent.is_empty());

        svc.starting.lock().unwrap().insert("sess-9".into());
        let err = svc.resume_session("sess-9", "go".into(), None).await.unwrap_err();
        assert!(err.contains("already starting"), "got: {err}");
    }

    /// A Stop while stopping fires the interrupt again; one with nothing to stop is fine.
    #[tokio::test]
    async fn interrupt_is_idempotent() {
        let (svc, hub, calls, _dir) = hub_service().await;
        feed(&hub, vec![user("go")]);
        svc.interrupt("run-1", "local", None).await.unwrap();
        svc.interrupt("run-1", "local", None).await.unwrap();
        until(|| calls.lock().unwrap().interrupts == 2).await;
        feed(&hub, vec![AgentEvent::TurnDone { final_text: None, is_error: false }]);
        svc.interrupt("run-1", "local", None).await.unwrap(); // idle: nothing to stop
        let page = hub.events_since("run-1", 0).await.unwrap();
        let stops = page.events.iter().filter(|f| matches!(f.event, crate::domains::threads::ThreadEvent::StopRequested)).count();
        assert_eq!(stops, 1);
        assert_eq!(calls.lock().unwrap().interrupts, 2);
    }

    /// Cross-session feed: newest first, noise dropped, `after_seq`/`before_seq`
    /// page on insertion order even though per-session `seq` collides.
    #[tokio::test]
    async fn list_events_pages_across_sessions_and_skips_noise() {
        let (svc, _dir) = test_service().await;
        for id in ["a", "b"] {
            let am = agent_session::ActiveModel {
                id: Set(id.to_string()),
                backend_id: Set(if id == "a" { "claude-code" } else { "other" }.to_string()),
                model: Set(None),
                cwd: Set(".".to_string()),
                status: Set("exited".to_string()),
                started_at: Set(now_iso()),
                ended_at: Set(None),
                exit_code: Set(None),
                title: Set(None),
                task_id: Set(None),
                backend_session_id: Set(None),
            };
            agent_session::Entity::insert(am)
                .exec(svc.db.get_connection())
                .await
                .expect("insert session");
        }
        let exit = AgentEvent::Exited { code: Some(0) };
        let noise = AgentEvent::TextDelta {
            text: "x".into(),
            parent_tool_use_id: None,
        };
        // Both sessions reuse seq 1/2; the delta must not show up.
        svc.persist_event("a", 1, &exit).await;
        svc.persist_event("a", 2, &noise).await;
        svc.persist_event("b", 1, &exit).await;
        svc.persist_event("b", 2, &exit).await;

        let all = svc
            .list_events(None, None, None, None)
            .await
            .unwrap()
            .events;
        assert_eq!(all.len(), 3);
        assert!(all[0].cursor > all[1].cursor && all[1].cursor > all[2].cursor);
        assert_eq!(all[2].session_id, "a");

        let newer = svc
            .list_events(Some(all[2].cursor), None, None, None)
            .await
            .unwrap()
            .events;
        assert_eq!(newer.len(), 2);
        let older = svc
            .list_events(None, Some(all[0].cursor), Some(1), None)
            .await
            .unwrap();
        assert_eq!(older.events.len(), 1);
        assert_eq!(older.events[0].cursor, all[1].cursor);
        // Full page -> raw cursor to continue from; short page -> none.
        assert_eq!(older.next_cursor, Some(all[1].cursor));
        assert_eq!(
            svc.list_events(None, None, None, None)
                .await
                .unwrap()
                .next_cursor,
            None
        );

        // Backend filter applies before LIMIT: only "b" (backend "other") rows.
        let only_b = svc
            .list_events(None, None, Some(2), Some("other".into()))
            .await
            .unwrap();
        assert_eq!(only_b.events.len(), 2);
        assert!(only_b.events.iter().all(|e| e.session_id == "b"));
    }

    /// Usage deltas, tool counts and outcomes, seeded across two backends.
    #[tokio::test]
    async fn analytics_aggregates_per_backend() {
        let (svc, _dir) = test_service().await;
        for (id, backend, code) in [("a", "claude-code", 0), ("b", "other", 1)] {
            let am = agent_session::ActiveModel {
                id: Set(id.to_string()),
                backend_id: Set(backend.to_string()),
                model: Set(None),
                cwd: Set(".".to_string()),
                status: Set("exited".to_string()),
                started_at: Set("2026-11-01T10:00:00+00:00".to_string()),
                ended_at: Set(Some("2026-11-01T10:01:00+00:00".to_string())),
                exit_code: Set(Some(code)),
                title: Set(None),
                task_id: Set(None),
                backend_session_id: Set(None),
            };
            agent_session::Entity::insert(am)
                .exec(svc.db.get_connection())
                .await
                .expect("insert session");
        }
        let usage = |out: i64, cost: f64| AgentEvent::Usage {
            total_cost_usd: Some(cost),
            model_usage: Some(
                json!({"opus": {"inputTokens": 10, "outputTokens": out, "costUSD": cost}}),
            ),
        };
        let tool = |n: &str| AgentEvent::ToolCall {
            id: "t".into(),
            name: n.into(),
            input: json!({}),
            parent_tool_use_id: None,
        };
        // Session a reports cumulative totals: 30 then 60 tokens -> 60 summed, not 90.
        svc.persist_event("a", 1, &usage(20, 1.0)).await;
        svc.persist_event("a", 2, &usage(50, 2.5)).await;
        svc.persist_event("a", 3, &tool("Bash")).await;
        svc.persist_event("a", 4, &tool("Bash")).await;
        svc.persist_event("b", 1, &usage(5, 0.5)).await;
        svc.persist_event("b", 2, &tool("Read")).await;

        let all = svc.analytics(None).await.unwrap();
        assert_eq!(all.usage.len(), 1);
        assert_eq!(all.usage[0].tokens, 75); // a: 60, b: 15
        assert!((all.usage[0].cost_usd - 3.0).abs() < 1e-9);
        assert_eq!(
            (all.tools[0].name.as_str(), all.tools[0].count),
            ("Bash", 2)
        );
        assert!(all
            .outcomes
            .iter()
            .any(|o| o.status == "failed" && o.count == 1));

        let only_b = svc.analytics(Some("other".into())).await.unwrap();
        assert_eq!(only_b.usage[0].tokens, 15);
        assert_eq!(only_b.tools.len(), 1);
        assert_eq!(only_b.outcomes.len(), 1);
    }

    async fn seed_session(svc: &AgentRunService, id: &str) {
        let am = agent_session::ActiveModel {
            id: Set(id.to_string()),
            backend_id: Set("claude-code".to_string()),
            model: Set(None),
            cwd: Set(".".to_string()),
            status: Set("exited".to_string()),
            started_at: Set("2026-11-01T10:00:00+00:00".to_string()),
            ended_at: Set(None),
            exit_code: Set(Some(0)),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(None),
        };
        agent_session::Entity::insert(am)
            .exec(svc.db.get_connection())
            .await
            .expect("insert session");
    }

    /// A resume reuses the session row and restarts the counters at 0, so its first
    /// total can exceed the old one; the boundary must stop that reading as a delta.
    /// Duration is per process: the idle gap between the runs is not counted.
    #[tokio::test]
    async fn analytics_resumed_session_counts_each_process_from_zero() {
        let (svc, _dir) = test_service().await;
        seed_session(&svc, "r").await;
        let usage = |out: i64, cost: f64| AgentEvent::Usage {
            total_cost_usd: Some(cost),
            model_usage: Some(json!({"opus": {"outputTokens": out, "costUSD": cost}})),
        };
        let started = AgentEvent::SessionStarted {
            session_id: "x".into(),
        };
        let exited = AgentEvent::Exited { code: Some(0) };
        // (event, created_at): run 1 lasts 60s, run 2 starts an hour later and lasts 120s.
        let evs = [
            (&started, "2026-11-01T10:00:00+00:00"),
            (&usage(1000, 0.10), "2026-11-01T10:00:30+00:00"),
            (&exited, "2026-11-01T10:01:00+00:00"),
            (&started, "2026-11-01T11:01:00+00:00"),
            (&usage(1200, 0.30), "2026-11-01T11:02:00+00:00"),
            (&exited, "2026-11-01T11:03:00+00:00"),
        ];
        for (i, (e, at)) in evs.into_iter().enumerate() {
            let am = agent_event::ActiveModel {
                id: Set(format!("e{i}")),
                session_id: Set("r".to_string()),
                seq: Set(i as i64),
                event_json: Set(serde_json::to_string(e).unwrap()),
                created_at: Set(at.to_string()),
            };
            agent_event::Entity::insert(am)
                .exec(svc.db.get_connection())
                .await
                .expect("insert event");
        }
        let a = svc.analytics(None).await.unwrap();
        assert_eq!(a.usage[0].tokens, 2200);
        assert!((a.usage[0].cost_usd - 0.40).abs() < 1e-9);
        assert!((a.avg_duration_secs.unwrap() - 90.0).abs() < 1e-6);
    }

    /// A lone model without `costUSD` may use the session total, but only when no
    /// usage event of the session has per-model cost (else it flips mid-session).
    #[tokio::test]
    async fn analytics_cost_fallback_is_per_session_not_per_event() {
        let (svc, _dir) = test_service().await;
        seed_session(&svc, "f").await;
        let ev = |m: serde_json::Value, cost: f64| AgentEvent::Usage {
            total_cost_usd: Some(cost),
            model_usage: Some(json!({ "opus": m })),
        };
        svc.persist_event("f", 1, &ev(json!({"outputTokens": 10}), 0.5))
            .await;
        svc.persist_event(
            "f",
            2,
            &ev(json!({"outputTokens": 20, "costUSD": 1.0}), 1.0),
        )
        .await;
        let a = svc.analytics(None).await.unwrap();
        // Event 1 has no per-model cost and the session does elsewhere: 0 then 1.0.
        assert!((a.usage[0].cost_usd - 1.0).abs() < 1e-9);
    }
}
