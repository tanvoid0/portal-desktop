use std::sync::{Arc, Mutex};
use std::time::Duration;

use sea_orm::{ActiveValue::Set, EntityTrait};
use serde_json::{json, Value};

use super::apply::apply;
use super::*;
use crate::database::DatabaseManager;
use crate::domains::agents::entities::agent_session;
use crate::domains::agents::events::RateLimitWindow;
use crate::domains::agents::AgentEvent as A;
use crate::events::EventSink;

#[derive(Debug, Default)]
struct Capture(Mutex<Vec<(String, Value)>>);
impl EventSink for Capture {
    fn emit_json(&self, event: &str, payload: Value) -> bool {
        self.0.lock().unwrap().push((event.to_string(), payload));
        true
    }
}

const ID: &str = "run-1";

async fn setup() -> (Arc<ThreadHub>, Arc<DatabaseManager>, Arc<Capture>, tempfile::TempDir) {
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
    let sink = Arc::new(Capture::default());
    (ThreadHub::new(db.clone(), sink.clone()), db, sink, dir)
}

fn feed(hub: &Arc<ThreadHub>, events: Vec<A>) {
    for e in events {
        hub.submit(ID, ThreadCommand::Provider(e));
    }
}

fn td(text: &str) -> A {
    A::TextDelta { text: text.into(), parent_tool_use_id: None }
}

fn limits(five_hour: f64) -> Vec<RateLimitWindow> {
    let window = |name: &str, utilization, resets_at| RateLimitWindow {
        name: name.into(),
        utilization,
        resets_at: Some(resets_at),
        status: "allowed".into(),
    };
    vec![window("five_hour", five_hour, 1_796_937_600), window("seven_day", 0.69, 1_797_188_400)]
}

fn script() -> Vec<A> {
    vec![
        A::Message { role: "user".into(), text: "go".into(), parent_tool_use_id: None },
        A::SessionStarted { session_id: "sess".into() },
        A::SlashCommands { names: vec!["compact".into(), "review".into()] },
        A::SlashCommands { names: vec!["compact".into(), "review".into()] }, // listed again: no event
        A::SlashCommands { names: vec![] },                                  // nothing listed: no event
        td("he"),
        td("llo"),
        A::Message { role: "assistant".into(), text: "hello".into(), parent_tool_use_id: None },
        A::ThinkingDelta { text: "hmm".into(), parent_tool_use_id: None },
        A::ToolCall { id: "t1".into(), name: "Bash".into(), input: json!({"command": "ls"}), parent_tool_use_id: None },
        A::PermissionRequest { request_id: "r1".into(), tool_name: "Bash".into(), tool_input: json!({"command": "ls"}), suggestions: vec![] },
        A::PermissionResolved { request_id: "r1".into(), allowed: true },
        A::PermissionResolved { request_id: "r1".into(), allowed: true }, // already resolved: no event
        A::ToolResult { tool_use_id: "t1".into(), content: "boom".into(), is_error: true },
        A::Usage { total_cost_usd: Some(0.5), model_usage: None },
        A::Todos { items: json!([{"a": 1}]) },
        A::Todos { items: Value::Null },                         // null: no event, replay-safe
        A::Usage { total_cost_usd: None, model_usage: Some(Value::Null) },
        A::RateLimits { windows: limits(0.11) },
        A::RateLimits { windows: limits(0.11) }, // same again: no event
        A::RateLimits { windows: vec![] },       // nothing reported: no event
        A::SubagentStarted { tool_use_id: "s".into(), name: None },
        A::SubagentFinished { tool_use_id: "s".into() },
        A::Message { role: "assistant".into(), text: "done".into(), parent_tool_use_id: None },
        A::TurnDone { final_text: Some("done".into()), is_error: false },
        A::TurnStats { thinking_tokens: 85, context_tokens: 46_000, context_window: Some(1_000_000) },
        A::TurnStats { thinking_tokens: 85, context_tokens: 46_000, context_window: None }, // same again: no event
        A::Exited { code: Some(0) },
    ]
}

#[tokio::test]
async fn replay_matches_projection() {
    let (hub, _db, sink, _dir) = setup().await;
    feed(&hub, script());
    let snap = hub.snapshot(ID).await.unwrap().unwrap();

    let page = hub.events_since(ID, 0).await.unwrap();
    assert!(!page.reset);
    let mut state = ThreadState::default();
    for (i, f) in page.events.iter().enumerate() {
        assert_eq!(f.seq, i as i64 + 1, "seqs are contiguous");
        apply(&mut state, &f.event, &f.actor);
        state.last_seq = f.seq;
    }
    let mut snap_state = snap.state.clone();
    snap_state.messages = snap.messages.clone();
    assert_eq!(state, snap_state);
    assert_eq!(state.messages, snap.messages);
    assert_eq!(snap.seq, page.head_seq);

    // Spot-check the fold itself, not just replay-vs-projection.
    assert_eq!(state.status, ThreadStatus::Idle);
    assert!(state.approvals.is_empty());
    assert_eq!(state.backend_session_id.as_deref(), Some("sess"));
    assert_eq!(state.usage.total_cost_usd, Some(0.5));
    assert_eq!(
        (state.usage.thinking_tokens, state.usage.context_tokens, state.usage.context_window),
        (85, 46_000, Some(1_000_000)),
        "the repeat that names no window keeps the one the thread knows"
    );
    assert_eq!(state.usage.rate_limits, limits(0.11));
    let count = |f: fn(&ThreadEvent) -> bool| page.events.iter().filter(|e| f(&e.event)).count();
    assert_eq!(count(|e| matches!(e, ThreadEvent::TurnStatsUpdated { .. })), 1, "a repeat adds nothing");
    assert_eq!(count(|e| matches!(e, ThreadEvent::RateLimitsUpdated { .. })), 1, "a repeat or an empty list adds nothing");
    assert_eq!(state.slash_commands, ["compact", "review"]);
    let listed = page.events.iter().filter(|f| matches!(f.event, ThreadEvent::SlashCommandsSet { .. }));
    assert_eq!(listed.count(), 1, "the same list twice, and an empty one, add nothing to the log");
    // user, hello, tool call (carries the thinking), tool result, done
    assert_eq!(state.messages.len(), 5);
    assert_eq!(state.messages[0].role, "user");
    assert_eq!(state.messages[2].content.as_deref(), Some("hmm"));
    assert_eq!(state.messages[3].content.as_deref(), Some("Error: boom"));
    // Deltas are live-only: coalesced frames went out, none were persisted.
    let frames = sink.0.lock().unwrap();
    assert!(frames.iter().any(|(n, _)| n == "coder://thread-delta"));
    let events = frames.iter().filter(|(n, _)| n == "coder://thread-event").count();
    assert_eq!(events, page.events.len());
}

// ---- S2a: client commands, dedup, first-wins, queue, effects ----

#[derive(Default)]
struct Rec(Mutex<Vec<(String, Effect)>>);
#[async_trait::async_trait]
impl ThreadEffects for Rec {
    async fn run(&self, thread_id: &str, effect: Effect) {
        self.0.lock().unwrap().push((thread_id.to_string(), effect));
    }
}

fn record(hub: &Arc<ThreadHub>) -> Arc<Rec> {
    let rec = Arc::new(Rec::default());
    hub.register_portal_effects(rec.clone());
    hub.register_cli_effects(rec.clone());
    rec
}

/// Effects run in spawned tasks; give them a turn.
async fn effects(rec: &Rec) -> Vec<Effect> {
    tokio::time::sleep(Duration::from_millis(50)).await;
    rec.0.lock().unwrap().iter().map(|(_, e)| e.clone()).collect()
}

async fn cmd(hub: &Arc<ThreadHub>, id: &str, c: ThreadCommand, actor: &str, cid: Option<&str>) -> CommandAck {
    let env = Envelope { cmd: c, actor: actor.into(), command_id: cid.map(Into::into) };
    hub.command(id, env).await.unwrap()
}

fn send(text: &str) -> ThreadCommand {
    ThreadCommand::Send { text: text.into() }
}

fn approve(call_id: &str, allow: bool) -> ThreadCommand {
    ThreadCommand::Approve { call_id: call_id.into(), allow, remember: false, edited_pattern: None, edited_command: None }
}

fn perm(id: &str) -> A {
    A::PermissionRequest { request_id: id.into(), tool_name: "Bash".into(), tool_input: json!({"command": "ls"}), suggestions: vec![] }
}

fn say(role: &str, text: &str) -> crate::domains::coder::types::ChatMessage {
    crate::domains::coder::types::ChatMessage { role: role.into(), content: Some(text.into()), tool_calls: None, tool_call_id: None, timestamp: None }
}

async fn create_portal(hub: &Arc<ThreadHub>, id: &str) {
    let meta = ThreadMeta { provider: "portal".into(), workspace_root: "/w".into(), kind: "chat".into(), title: "New".into(), ..Default::default() };
    assert_eq!(cmd(hub, id, ThreadCommand::Create(meta), "local", None).await.status, AckStatus::Accepted);
}

async fn kinds(hub: &Arc<ThreadHub>, id: &str) -> Vec<String> {
    let page = hub.events_since(id, 0).await.unwrap();
    page.events.iter().map(|f| serde_json::to_value(&f.event).unwrap()["type"].as_str().unwrap().to_string()).collect()
}

#[tokio::test]
async fn double_approve_applies_once() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![perm("r1")]);
    let first = cmd(&hub, ID, approve("r1", true), "local", Some("c1")).await;
    assert_eq!(first.status, AckStatus::Accepted);
    let second = cmd(&hub, ID, approve("r1", false), "device:phone", Some("c2")).await;
    assert_eq!(second.status, AckStatus::Rejected);
    assert_eq!(second.code.as_deref(), Some("already_resolved"));
    assert_eq!(second.resolved_by.as_deref(), Some("local"));
    assert_eq!(second.allow, Some(true));
    // The provider's own late answer is dropped too.
    feed(&hub, vec![A::PermissionResolved { request_id: "r1".into(), allowed: true }]);
    assert_eq!(kinds(&hub, ID).await.iter().filter(|k| *k == "approval_resolved").count(), 1);
    let fx = effects(&rec).await;
    assert_eq!(fx.len(), 1);
    assert!(matches!(&fx[0], Effect::ResolveApproval { call_id, allow: true, .. } if call_id == "r1"));
}

#[tokio::test]
async fn duplicate_command_id_is_noop() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    let a = cmd(&hub, ID, send("hi"), "local", Some("same")).await;
    let b = cmd(&hub, ID, send("hi"), "local", Some("same")).await;
    assert_eq!((a.status, b.status), (AckStatus::Accepted, AckStatus::Duplicate));
    assert_eq!(a.seq, b.seq);
    assert_eq!(hub.snapshot(ID).await.unwrap().unwrap().messages.len(), 1);
    assert_eq!(effects(&rec).await.len(), 1);
}

#[tokio::test]
async fn send_while_running_enqueues() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(&hub, vec![td("busy")]);
    let ack = cmd(&hub, ID, send("later"), "local", None).await;
    assert_eq!(ack.status, AckStatus::Accepted);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.state.queue.len(), 1);
    assert_eq!(snap.state.queue[0].text, "later");
    assert!(snap.messages.is_empty());
    // Removing it is a command too; an unknown id is rejected.
    let qid = snap.state.queue[0].queue_id.clone();
    assert_eq!(cmd(&hub, ID, ThreadCommand::RemoveQueued { queue_id: "nope".into() }, "local", None).await.status, AckStatus::Rejected);
    assert_eq!(cmd(&hub, ID, ThreadCommand::RemoveQueued { queue_id: qid }, "local", None).await.status, AckStatus::Accepted);
    assert!(hub.snapshot(ID).await.unwrap().unwrap().state.queue.is_empty());
}

#[tokio::test]
async fn queue_survives_restart() {
    let (hub, db, sink, _dir) = setup().await;
    feed(&hub, vec![td("busy")]);
    cmd(&hub, ID, send("later"), "local", None).await;

    let reborn = ThreadHub::new(db, sink);
    let rec = record(&reborn);
    assert_eq!(reborn.snapshot(ID).await.unwrap().unwrap().state.queue.len(), 1);
    reborn.submit(ID, ThreadCommand::Provider(A::TurnDone { final_text: None, is_error: false }));
    reborn.snapshot(ID).await.unwrap(); // the drain lands behind this one
    let snap = reborn.snapshot(ID).await.unwrap().unwrap();
    assert!(snap.state.queue.is_empty());
    assert_eq!(snap.messages.last().unwrap().content.as_deref(), Some("later"));
    assert_eq!(snap.state.status, ThreadStatus::Running);
    assert_eq!(effects(&rec).await, [Effect::StartTurn { trigger: TurnTrigger::Queue, text: "later".into(), actor: "local".into() }]);
}

/// A drained message runs for its own sender, not for whoever sent the last command.
#[tokio::test]
async fn drained_message_keeps_its_sender() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![td("busy")]);
    cmd(&hub, ID, send("later"), "device:phone", None).await;
    cmd(&hub, ID, ThreadCommand::SetModel { model: Some("m".into()), llm_provider: None }, "local", None).await;
    hub.submit(ID, ThreadCommand::Provider(A::TurnDone { final_text: None, is_error: false }));
    hub.snapshot(ID).await.unwrap(); // the drain lands behind this one
    hub.snapshot(ID).await.unwrap();
    assert_eq!(
        effects(&rec).await,
        [Effect::StartTurn { trigger: TurnTrigger::Queue, text: "later".into(), actor: "device:phone".into() }]
    );
}

fn steer(text: &str) -> ThreadCommand {
    ThreadCommand::Steer { text: text.into() }
}

/// A steer into a running turn is in the log at once, behind nothing, and the process is
/// told to take it; no turn starts and nothing queues.
#[tokio::test]
async fn steer_while_running_joins_the_turn() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![td("busy")]);
    assert_eq!(cmd(&hub, ID, steer("now"), "local", None).await.status, AckStatus::Accepted);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert!(snap.state.queue.is_empty());
    assert_eq!(snap.state.status, ThreadStatus::Running);
    assert_eq!(snap.state.turns, 1, "no second turn");
    let last = snap.messages.last().unwrap();
    assert_eq!((last.role.as_str(), last.content.as_deref()), ("user", Some("now")));
    assert_eq!(effects(&rec).await, [Effect::Steer { text: "now".into() }]);
}

/// With nothing running there is nothing to join: it starts a turn like any send.
#[tokio::test]
async fn steer_with_no_turn_is_a_send() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    assert_eq!(cmd(&hub, ID, steer("hi"), "local", None).await.status, AckStatus::Accepted);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.state.status, ThreadStatus::Running);
    assert_eq!(snap.messages.last().unwrap().content.as_deref(), Some("hi"));
    assert_eq!(effects(&rec).await, [Effect::StartTurn { trigger: TurnTrigger::Send, text: "hi".into(), actor: "local".into() }]);
}

/// A turn that is being stopped takes no more input: the message waits behind it.
#[tokio::test]
async fn steer_while_stopping_queues() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![td("busy")]);
    assert_eq!(cmd(&hub, ID, ThreadCommand::Stop, "local", None).await.status, AckStatus::Accepted);
    assert_eq!(cmd(&hub, ID, steer("later"), "local", None).await.status, AckStatus::Accepted);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.state.queue.len(), 1);
    assert_eq!(snap.state.queue[0].text, "later");
    assert_eq!(effects(&rec).await, [Effect::Cancel], "nothing is written to the stopping process");
}

#[tokio::test]
async fn steer_with_no_text_is_rejected() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(&hub, vec![td("busy")]);
    assert_eq!(cmd(&hub, ID, steer("  "), "local", None).await.status, AckStatus::Rejected);
}

#[tokio::test]
async fn reconcile_tail_only() {
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    create_portal(&hub, "p1").await;
    cmd(&hub, "p1", send("hi"), "local", None).await;
    let portal = |messages, title: Option<&str>| {
        ThreadCommand::Portal(PortalInput::Reconcile { messages, title: title.map(Into::into) })
    };
    let msgs = vec![say("user", "hi"), say("assistant", "yo")];
    cmd(&hub, "p1", portal(msgs.clone(), Some("Greeting")), "system", None).await;
    let page = hub.events_since("p1", 0).await.unwrap();
    let rewrites: Vec<_> = page.events.iter().filter(|f| matches!(f.event, ThreadEvent::MessagesRewritten { .. })).collect();
    assert_eq!(rewrites.len(), 1);
    assert!(matches!(&rewrites[0].event, ThreadEvent::MessagesRewritten { keep: 1, tail } if tail.len() == 1));
    assert!(page.events.iter().all(|f| f.provider == "portal"));
    // Same list and title again: nothing to write.
    let head = page.head_seq;
    cmd(&hub, "p1", portal(msgs, Some("Greeting")), "system", None).await;
    assert_eq!(hub.events_since("p1", 0).await.unwrap().head_seq, head);
    let snap = hub.snapshot("p1").await.unwrap().unwrap();
    assert_eq!(snap.thread.title, "Greeting");
    assert_eq!(snap.messages.len(), 2);
    // A shorter list truncates (the projection rows follow).
    cmd(&hub, "p1", portal(vec![say("user", "hi")], None), "system", None).await;
    assert_eq!(hub.snapshot("p1").await.unwrap().unwrap().thread.message_count, 1);
}

#[tokio::test]
async fn stop_while_idle_rejected() {
    let (hub, _db, _sink, _dir) = setup().await;
    let ack = cmd(&hub, ID, ThreadCommand::Stop, "local", None).await;
    assert_eq!(ack.status, AckStatus::Rejected);
    assert_eq!(ack.code.as_deref(), Some("not_running"));
    assert_eq!(kinds(&hub, ID).await, ["created"], "a rejected command writes nothing");
}

#[tokio::test]
async fn stop_and_heartbeat() {
    let (hub, _db, sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![td("x")]);
    assert_eq!(cmd(&hub, ID, ThreadCommand::Stop, "local", None).await.status, AckStatus::Accepted);
    assert!(hub.snapshot(ID).await.unwrap().unwrap().state.stopping);
    feed(&hub, vec![A::Exited { code: None }]);
    assert!(!hub.snapshot(ID).await.unwrap().unwrap().state.stopping);
    assert_eq!(effects(&rec).await, [Effect::Cancel]);
    cmd(&hub, ID, ThreadCommand::Portal(PortalInput::Heartbeat { waited_seconds: 7 }), "system", None).await;
    assert_eq!(hub.snapshot(ID).await.unwrap().unwrap().waited_seconds, 7);
    assert!(sink.0.lock().unwrap().iter().any(|(n, p)| n == "coder://thread-heartbeat" && p["waited_seconds"] == 7));
}

/// The Portal-engine script shared by the replay test and the vitest fixtures.
async fn drive_portal_turn(hub: &Arc<ThreadHub>, id: &str) {
    create_portal(hub, id).await;
    cmd(hub, id, send("hi"), "local", Some("c1")).await;
    cmd(hub, id, send("next"), "device:phone", Some("c2")).await; // running: queued
    let reconcile = |messages| ThreadCommand::Portal(PortalInput::Reconcile { messages, title: Some("T".into()) });
    cmd(hub, id, reconcile(vec![say("user", "hi"), say("assistant", "yo")]), "system", None).await;
    let pending = crate::domains::coder::types::PendingApproval {
        call_id: "a1".into(), tool: "run".into(), arguments: json!({}), suggested_rule: String::new(), summary: "ls".into(),
    };
    cmd(hub, id, ThreadCommand::Portal(PortalInput::Pending(pending)), "system", None).await;
    assert_eq!(cmd(hub, id, approve("a1", true), "local", Some("c3")).await.status, AckStatus::Accepted);
    assert_eq!(cmd(hub, id, approve("a1", false), "device:phone", Some("c4")).await.status, AckStatus::Rejected);
    let host = ThreadCommand::Portal(PortalInput::HostRequest { call_id: "h1".into(), kind: "ask_user".into(), payload: json!({"q": 1}) });
    cmd(hub, id, host, "system", None).await;
    let ack = cmd(hub, id, ThreadCommand::ResolveHost { call_id: "h1".into(), result: json!("ok") }, "device:phone", Some("c5")).await;
    assert_eq!(ack.status, AckStatus::Accepted);
    let ack = cmd(hub, id, ThreadCommand::ResolveHost { call_id: "h1".into(), result: json!("late") }, "local", Some("c6")).await;
    assert_eq!(ack.resolved_by.as_deref(), Some("device:phone"));
    cmd(hub, id, ThreadCommand::SetModel { model: Some("m".into()), llm_provider: Some("p".into()) }, "local", None).await;
    let effort = || ThreadCommand::SetEffort { effort: Some("high".into()) };
    let seq = cmd(hub, id, effort(), "local", None).await.seq;
    assert_eq!(cmd(hub, id, effort(), "local", None).await.seq, seq, "the same level again logs nothing");
    let sub_agent = serde_json::from_value(json!({
        "id": "sa1", "coordinatorThreadId": id, "childThreadId": "c1", "title": "t", "workspaceRoot": "/w",
        "branch": "b", "status": "running", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z",
    }))
    .unwrap();
    cmd(hub, id, ThreadCommand::SubAgentUpdated { sub_agent }, "system", None).await;
    cmd(hub, id, ThreadCommand::Stop, "local", None).await;
    cmd(hub, id, ThreadCommand::ChangeRecorded { change_id: "ch".into(), path: "a.rs".into(), status: "pending".into() }, "system", None).await;
    let finish = ThreadCommand::Portal(PortalInput::Finished { outcome: TurnOutcome::Completed, final_text: None });
    cmd(hub, id, finish.clone(), "system", None).await;
    hub.snapshot(id).await.unwrap(); // the queue drain lands behind this one
    cmd(hub, id, ThreadCommand::Portal(PortalInput::Heartbeat { waited_seconds: 3 }), "system", None).await;
    cmd(hub, id, finish, "system", None).await;
    cmd(hub, id, ThreadCommand::Retry, "local", None).await;
    cmd(hub, id, ThreadCommand::Portal(PortalInput::Failed { error: "boom".into() }), "system", None).await;

}

#[tokio::test]
async fn replay_matches_portal_turn() {
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    let id = "p-replay";
    drive_portal_turn(&hub, id).await;

    let snap = hub.snapshot(id).await.unwrap().unwrap();
    let page = hub.events_since(id, 0).await.unwrap();
    let mut state = ThreadState::default();
    for (i, f) in page.events.iter().enumerate() {
        assert_eq!(f.seq, i as i64 + 1);
        apply(&mut state, &f.event, &f.actor);
        state.last_seq = f.seq;
    }
    let mut live = snap.state.clone();
    live.messages = snap.messages.clone();
    assert_eq!(state, live);
    assert_eq!(state.status, ThreadStatus::Error);
    assert_eq!(state.meta.model.as_deref(), Some("m"));
    assert_eq!(state.recently_resolved.len(), 2);
    assert!(state.queue.is_empty() && state.host_requests.is_empty() && state.approvals.is_empty());
    // user, yo, next (drained), then Retry cut nothing: the last user message is "next".
    assert_eq!(state.messages.last().unwrap().content.as_deref(), Some("next"));
}

fn finished(outcome: TurnOutcome) -> ThreadCommand {
    ThreadCommand::Portal(PortalInput::Finished { outcome, final_text: None })
}

fn pending(id: &str) -> ThreadCommand {
    let p = crate::domains::coder::types::PendingApproval {
        call_id: id.into(), tool: "run".into(), arguments: json!({}), suggested_rule: String::new(), summary: "ls".into(),
    };
    ThreadCommand::Portal(PortalInput::Pending(p))
}

/// An exhausted turn carries an error, else the UI ends it silently with no Retry.
#[tokio::test]
async fn exhausted_turn_reports_the_iteration_limit() {
    let (hub, _db, _sink, _dir) = setup().await;
    create_portal(&hub, "p-exh").await;
    cmd(&hub, "p-exh", send("go"), "local", None).await;
    cmd(&hub, "p-exh", finished(TurnOutcome::Exhausted), "system", None).await;
    let state = hub.snapshot("p-exh").await.unwrap().unwrap().state;
    assert_eq!(state.error.as_deref(), Some("Agent hit the max iteration limit."));
}

#[tokio::test]
async fn stopped_turn_drops_its_approvals() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    create_portal(&hub, "p-stop").await;
    cmd(&hub, "p-stop", send("go"), "local", None).await;
    cmd(&hub, "p-stop", pending("a1"), "system", None).await;
    cmd(&hub, "p-stop", ThreadCommand::Stop, "local", None).await;
    cmd(&hub, "p-stop", finished(TurnOutcome::Stopped), "system", None).await;
    let late = cmd(&hub, "p-stop", approve("a1", true), "local", None).await;
    assert_eq!(late.status, AckStatus::Rejected);
    // The next turn is not stuck waiting on the old call.
    cmd(&hub, "p-stop", send("again"), "local", None).await;
    cmd(&hub, "p-stop", pending("a2"), "system", None).await;
    assert_eq!(cmd(&hub, "p-stop", approve("a2", true), "local", None).await.status, AckStatus::Accepted);
    assert_eq!(hub.snapshot("p-stop").await.unwrap().unwrap().state.status, ThreadStatus::Running);
    let fx = effects(&rec).await;
    assert!(!fx.iter().any(|e| matches!(e, Effect::ResolveApproval { call_id, .. } if call_id == "a1")));
}

#[tokio::test]
async fn clean_turn_done_after_stop_is_stopped_and_keeps_the_queue() {
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    feed(&hub, vec![td("busy")]);
    cmd(&hub, ID, send("later"), "local", None).await;
    cmd(&hub, ID, ThreadCommand::Stop, "local", None).await;
    feed(&hub, vec![A::TurnDone { final_text: None, is_error: false }]);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    let page = hub.events_since(ID, 0).await.unwrap();
    assert!(page.events.iter().any(|f| matches!(f.event, ThreadEvent::TurnEnded { outcome: TurnOutcome::Stopped, .. })));
    assert_eq!(snap.state.queue.len(), 1);
    assert!(snap.messages.is_empty());
    assert_eq!(snap.state.status, ThreadStatus::Idle);
}

#[tokio::test]
async fn repeated_stop_cancels_again() {
    let (hub, _db, _sink, _dir) = setup().await;
    let rec = record(&hub);
    feed(&hub, vec![td("x")]);
    let a = cmd(&hub, ID, ThreadCommand::Stop, "local", None).await;
    let b = cmd(&hub, ID, ThreadCommand::Stop, "local", None).await;
    assert_eq!((a.status, b.status), (AckStatus::Accepted, AckStatus::Accepted));
    assert_eq!(a.seq, b.seq, "the repeat writes nothing");
    assert_eq!(effects(&rec).await, [Effect::Cancel, Effect::Cancel]);
}

#[tokio::test]
async fn edit_clears_the_queue() {
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    create_portal(&hub, "p-edit").await;
    cmd(&hub, "p-edit", send("hi"), "local", None).await;
    cmd(&hub, "p-edit", send("queued"), "local", None).await;
    let reconcile = ThreadCommand::Portal(PortalInput::Reconcile { messages: vec![say("user", "hi"), say("assistant", "yo")], title: None });
    cmd(&hub, "p-edit", reconcile, "system", None).await;
    cmd(&hub, "p-edit", finished(TurnOutcome::Stopped), "system", None).await;
    let ack = cmd(&hub, "p-edit", ThreadCommand::EditMessage { index: 0, text: "hi2".into() }, "local", None).await;
    assert_eq!(ack.status, AckStatus::Accepted);
    let snap = hub.snapshot("p-edit").await.unwrap().unwrap();
    assert!(snap.state.queue.is_empty());
    assert_eq!(snap.messages.len(), 1);
    assert!(kinds(&hub, "p-edit").await.contains(&"dequeued".to_string()));
}

#[tokio::test]
async fn reconcile_normalises_missing_content() {
    let (hub, db, sink, _dir) = setup().await;
    record(&hub);
    create_portal(&hub, "p-norm").await;
    cmd(&hub, "p-norm", send("hi"), "local", None).await;
    let mut call = crate::domains::coder::types::ChatMessage::assistant_tool_call("t", "Bash", &json!({}), None);
    call.content = None;
    let reconcile = ThreadCommand::Portal(PortalInput::Reconcile { messages: vec![say("user", "hi"), call], title: None });
    cmd(&hub, "p-norm", reconcile, "system", None).await;
    let live = hub.snapshot("p-norm").await.unwrap().unwrap();
    assert_eq!(live.messages[1].content.as_deref(), Some(""));
    let reloaded = ThreadHub::new(db, sink).snapshot("p-norm").await.unwrap().unwrap();
    assert_eq!(live.messages, reloaded.messages);
}

#[tokio::test]
async fn late_join_sees_partial() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(&hub, vec![td("par"), td("tial")]);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.partial_text, "partial");
    assert_eq!(snap.state.status, ThreadStatus::Running);
    // The message supersedes the partial.
    feed(&hub, vec![A::Message { role: "assistant".into(), text: "partial".into(), parent_tool_use_id: None }]);
    assert_eq!(hub.snapshot(ID).await.unwrap().unwrap().partial_text, "");
}

#[tokio::test]
async fn subagent_events_dropped() {
    let (hub, _db, _sink, _dir) = setup().await;
    let p = Some("parent".to_string());
    feed(
        &hub,
        vec![
            A::TextDelta { text: "x".into(), parent_tool_use_id: p.clone() },
            A::Message { role: "assistant".into(), text: "sub".into(), parent_tool_use_id: p.clone() },
            A::ToolCall { id: "c".into(), name: "Read".into(), input: Value::Null, parent_tool_use_id: p },
        ],
    );
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert!(snap.messages.is_empty());
    assert_eq!(snap.partial_text, "");
    assert_eq!(snap.state.status, ThreadStatus::Idle);
}

#[tokio::test]
async fn events_since_resets_on_gap_or_future_seq() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(&hub, script());
    let head = hub.snapshot(ID).await.unwrap().unwrap().seq;
    let tail = hub.events_since(ID, head - 2).await.unwrap();
    assert!(!tail.reset);
    assert_eq!(tail.events.len(), 2);
    assert!(hub.events_since(ID, head + 1).await.unwrap().reset);
    assert!(hub.events_since("nope", 5).await.unwrap().reset);
}

#[tokio::test]
async fn hydration_reloads_the_same_state() {
    let (hub, db, sink, _dir) = setup().await;
    feed(&hub, script());
    let before = hub.snapshot(ID).await.unwrap().unwrap();
    // A fresh hub on the same database is what an evicted actor's next message sees.
    let reborn = ThreadHub::new(db, sink);
    let after = reborn.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(before.state, after.state);
    assert_eq!(before.messages, after.messages);
    assert_eq!(reborn.list().await.unwrap().len(), 1);
    // And it keeps appending where it left off.
    reborn.submit(ID, ThreadCommand::Provider(A::SessionStarted { session_id: "again".into() }));
    let resumed = reborn.snapshot(ID).await.unwrap().unwrap();
    assert!(resumed.seq > before.seq);
    assert_eq!(resumed.state.status, ThreadStatus::Running);
}

#[tokio::test]
async fn delete_drops_the_thread_and_its_actor() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(&hub, script());
    assert!(hub.snapshot(ID).await.unwrap().is_some());
    hub.delete(ID).await.unwrap();
    assert!(hub.list().await.unwrap().is_empty());
    assert!(hub.snapshot(ID).await.unwrap().is_none());
    assert!(hub.events_since(ID, 0).await.unwrap().events.is_empty());
}


#[tokio::test]
async fn partial_offset_counts_utf16_units() {
    let (hub, _db, sink, _dir) = setup().await;
    feed(&hub, vec![td("a😀")]);
    hub.snapshot(ID).await.unwrap(); // flushes the pending delta
    feed(&hub, vec![td("b")]);
    hub.snapshot(ID).await.unwrap();
    let frames = sink.0.lock().unwrap();
    let offsets: Vec<_> = frames
        .iter()
        .filter(|(n, _)| n == "coder://thread-delta")
        .map(|(_, p)| p["offset"].as_u64().unwrap())
        .collect();
    assert_eq!(offsets, [0, 3]); // "a" + a surrogate pair = 3 JS units, not 2 chars
}

#[tokio::test]
async fn user_message_mid_turn_keeps_streamed_thinking() {
    let (hub, _db, _sink, _dir) = setup().await;
    feed(
        &hub,
        vec![
            A::ThinkingDelta { text: "hmm".into(), parent_tool_use_id: None },
            A::Message { role: "user".into(), text: "wait".into(), parent_tool_use_id: None },
            A::ToolCall { id: "t".into(), name: "Bash".into(), input: json!({}), parent_tool_use_id: None },
        ],
    );
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.messages[0].role, "user");
    assert_eq!(snap.messages[1].content.as_deref(), Some("hmm"));
}

#[tokio::test]
async fn a_failed_commit_reloads_and_recovers() {
    use crate::domains::threads::entities::thread_event;
    let (hub, db, _sink, _dir) = setup().await;
    feed(&hub, vec![A::SessionStarted { session_id: "s".into() }]);
    let before = hub.snapshot(ID).await.unwrap().unwrap();
    let say = |t: &str| A::Message { role: "assistant".into(), text: t.into(), parent_tool_use_id: None };

    // A stray row at the next seq makes the actor's commit fail on the primary key.
    let rogue = thread_event::ActiveModel {
        thread_id: Set(ID.into()),
        seq: Set(before.seq + 1),
        kind: Set("rogue".into()),
        payload: Set("{}".into()),
        command_id: Set(None),
        actor: Set("test".into()),
        at: Set("2026-01-01T00:00:00Z".into()),
    };
    thread_event::Entity::insert(rogue).exec(db.get_connection()).await.unwrap();
    feed(&hub, vec![say("lost")]);
    let after = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!((after.seq, after.messages.len()), (before.seq, before.messages.len()));
    assert_eq!(after.state, before.state, "memory was rolled back to the stored state");

    thread_event::Entity::delete_by_id((ID.to_string(), before.seq + 1)).exec(db.get_connection()).await.unwrap();
    feed(&hub, vec![say("kept")]);
    let healed = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(healed.seq, before.seq + 1);
    assert_eq!(healed.messages.last().unwrap().content.as_deref(), Some("kept"));
}

// ---- switching a thread to another backend ----

fn switch(provider: &str, model: Option<&str>) -> ThreadCommand {
    ThreadCommand::SwitchProvider { provider: provider.into(), model: model.map(Into::into) }
}

/// The state a thread's log folds to, as a client replaying it from seq 0 sees it.
async fn replayed(hub: &Arc<ThreadHub>, id: &str) -> ThreadState {
    let mut state = ThreadState::default();
    for f in hub.events_since(id, 0).await.unwrap().events {
        apply(&mut state, &f.event, &f.actor);
        state.last_seq = f.seq;
    }
    state
}

/// A finished Claude Code turn, with the mode and effort the user had picked.
async fn a_claude_conversation(hub: &Arc<ThreadHub>) {
    feed(
        hub,
        vec![
            A::Message { role: "user".into(), text: "go".into(), parent_tool_use_id: None },
            A::SessionStarted { session_id: "sess".into() },
            A::SlashCommands { names: vec!["compact".into()] },
            A::Message { role: "assistant".into(), text: "done".into(), parent_tool_use_id: None },
            A::TurnDone { final_text: Some("done".into()), is_error: false },
        ],
    );
    cmd(hub, ID, ThreadCommand::SetPermissionMode { mode: "plan".into() }, "local", None).await;
    cmd(hub, ID, ThreadCommand::SetEffort { effort: Some("high".into()) }, "local", None).await;
}

#[tokio::test]
async fn an_idle_thread_moves_to_another_backend_and_keeps_its_messages() {
    let (hub, db, sink, _dir) = setup().await;
    let rec = record(&hub);
    a_claude_conversation(&hub).await;
    let before = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(before.state.backend_session_id.as_deref(), Some("sess"));
    assert!(before.state.handoff_from.is_none());

    let ack = cmd(&hub, ID, switch("antigravity", Some("gemini-x")), "local", Some("sw1")).await;
    assert_eq!(ack.status, AckStatus::Accepted);
    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    let state = &snap.state;
    assert_eq!((state.meta.provider.as_str(), state.meta.model.as_deref()), ("antigravity", Some("gemini-x")));
    assert_eq!((snap.thread.provider.as_str(), snap.thread.model.as_deref()), ("antigravity", Some("gemini-x")));
    assert_eq!(state.backend_session_id, None, "the old backend's session is not the new one's");
    assert_eq!((state.permission_mode.clone(), state.effort.clone()), (None, None), "back to the new backend's defaults");
    assert!(state.slash_commands.is_empty());
    assert_eq!(state.handoff_from.as_deref(), Some("claude-code"));
    assert_eq!((state.status, state.turns), (ThreadStatus::Idle, 1));
    assert_eq!(snap.messages, before.messages, "the conversation stays");
    assert_ne!(capabilities_for(&state.meta.provider), capabilities_for("claude-code"), "what it offers follows the new backend");
    assert_eq!(capabilities_for(&state.meta.provider), crate::domains::agents::capabilities_for("antigravity"));

    // One event, framed with the new provider, and no effect: nothing starts until the user sends.
    let page = hub.events_since(ID, before.seq).await.unwrap();
    assert_eq!(page.events.len(), 1);
    assert_eq!(page.events[0].provider, "antigravity");
    assert_eq!(
        serde_json::to_value(&page.events[0].event).unwrap(),
        json!({ "type": "provider_switched", "from": "claude-code", "to": "antigravity", "model": "gemini-x" })
    );
    assert!(effects(&rec).await.is_empty());

    // The same command again is a no-op; the log replays to the same state.
    let again = cmd(&hub, ID, switch("antigravity", Some("gemini-x")), "local", Some("sw1")).await;
    assert_eq!((again.status, again.seq), (AckStatus::Duplicate, ack.seq));
    let mut live = snap.state.clone();
    live.messages = snap.messages.clone();
    assert_eq!(replayed(&hub, ID).await, live);

    // The new backend reporting its session is the end of the handoff.
    feed(&hub, vec![A::SessionStarted { session_id: "agy-1".into() }]);
    let linked = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(linked.state.backend_session_id.as_deref(), Some("agy-1"));
    assert!(linked.state.handoff_from.is_none());
    let mut live = linked.state.clone();
    live.messages = linked.messages.clone();
    assert_eq!(replayed(&hub, ID).await, live);

    // A fresh hub on the same database reads the same thread, handoff included.
    let hydrated = ThreadHub::new(db, sink).snapshot(ID).await.unwrap().unwrap();
    assert_eq!(hydrated.state, linked.state);
}

#[tokio::test]
async fn the_handoff_survives_a_restart_until_the_new_backend_links() {
    let (hub, db, sink, _dir) = setup().await;
    a_claude_conversation(&hub).await;
    cmd(&hub, ID, switch("codex", None), "local", None).await;
    let reborn = ThreadHub::new(db, sink);
    let state = reborn.snapshot(ID).await.unwrap().unwrap().state;
    assert_eq!(state.handoff_from.as_deref(), Some("claude-code"));
    assert_eq!((state.meta.provider.as_str(), state.meta.model.as_deref()), ("codex", None));
}

/// A turn that started on the new backend and failed before it linked has not carried the
/// conversation over: the next switch still names where it came from.
#[tokio::test]
async fn switching_again_before_the_new_backend_links_keeps_the_origin() {
    let (hub, _db, _sink, _dir) = setup().await;
    a_claude_conversation(&hub).await;
    cmd(&hub, ID, switch("antigravity", None), "local", None).await;
    feed(&hub, vec![A::Message { role: "user".into(), text: "try".into(), parent_tool_use_id: None }]);
    feed(&hub, vec![A::TurnDone { final_text: Some("not installed".into()), is_error: true }]);
    let failed = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(failed.state.status, ThreadStatus::Error);
    assert_eq!(failed.state.handoff_from.as_deref(), Some("claude-code"), "a failed start does not end the handoff");

    assert_eq!(cmd(&hub, ID, switch("cursor", None), "local", None).await.status, AckStatus::Accepted, "an errored thread can move on");
    let state = hub.snapshot(ID).await.unwrap().unwrap().state;
    assert_eq!((state.meta.provider.as_str(), state.handoff_from.as_deref()), ("cursor", Some("claude-code")));
}

#[tokio::test]
async fn a_thread_that_is_not_at_rest_stays_where_it_is() {
    let (hub, _db, _sink, _dir) = setup().await;
    a_claude_conversation(&hub).await;
    let refused =|ack: CommandAck, code: &str| {
        assert_eq!((ack.status, ack.code.as_deref()), (AckStatus::Rejected, Some(code)));
    };

    // Same backend, `portal`, and one that is not a backend at all.
    for to in ["claude-code", "portal", "nope", ""] {
        refused(cmd(&hub, ID, switch(to, None), "local", None).await, "invalid");
    }
    // A turn running, and a permission waiting on the user.
    feed(&hub, vec![td("working")]);
    refused(cmd(&hub, ID, switch("codex", None), "local", None).await, "busy");
    feed(&hub, vec![perm("r1")]);
    assert_eq!(hub.snapshot(ID).await.unwrap().unwrap().state.status, ThreadStatus::Waiting);
    refused(cmd(&hub, ID, switch("codex", None), "local", None).await, "busy");
    // Answered, the turn still runs.
    cmd(&hub, ID, approve("r1", true), "local", None).await;
    refused(cmd(&hub, ID, switch("codex", None), "local", None).await, "busy");
    // A question for the user while no turn is open still ties the thread to its process.
    feed(&hub, vec![A::TurnDone { final_text: None, is_error: false }]);
    let host = ThreadCommand::Portal(PortalInput::HostRequest { call_id: "h1".into(), kind: "ask_user".into(), payload: json!({}) });
    cmd(&hub, ID, host, "system", None).await;
    refused(cmd(&hub, ID, switch("codex", None), "local", None).await, "busy");
    cmd(&hub, ID, ThreadCommand::ResolveHost { call_id: "h1".into(), result: json!("ok") }, "local", None).await;

    let snap = hub.snapshot(ID).await.unwrap().unwrap();
    assert_eq!(snap.state.meta.provider, "claude-code");
    assert!(snap.state.handoff_from.is_none());
    assert!(!kinds(&hub, ID).await.contains(&"provider_switched".to_string()), "a refusal writes nothing");

    // Idle again: now it goes.
    assert_eq!(cmd(&hub, ID, switch("codex", None), "local", None).await.status, AckStatus::Accepted);
}

#[tokio::test]
async fn only_a_thread_on_an_agent_backend_can_be_switched() {
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    create_portal(&hub, "p-sw").await;
    let ack = cmd(&hub, "p-sw", switch("claude-code", None), "local", None).await;
    assert_eq!((ack.status, ack.code.as_deref()), (AckStatus::Rejected, Some("invalid")));
    assert_eq!(kinds(&hub, "p-sw").await, ["created"]);
    // No thread: nothing to move.
    let ack = cmd(&hub, "ghost", switch("claude-code", None), "local", None).await;
    assert_eq!(ack.code.as_deref(), Some("not_created"));
}

// ---- turn checkpoints ----

/// An agent: its turn writes the prompt into a file.
struct Writes(std::path::PathBuf);
#[async_trait::async_trait]
impl ThreadEffects for Writes {
    async fn run(&self, _thread_id: &str, effect: Effect) {
        if let Effect::StartTurn { text, .. } = effect {
            std::fs::write(&self.0, text).unwrap();
        }
    }
}

fn git(dir: &std::path::Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git").args(args).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "git {args:?}");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// Waits for `thread_id`'s newest checkpoint to be turn `turn`'s, ended or not.
async fn checkpointed(hub: &Arc<ThreadHub>, thread_id: &str, turn: u32, ended: bool) -> TurnCheckpoint {
    for _ in 0..200 {
        let state = hub.snapshot(thread_id).await.unwrap().unwrap().state;
        if let Some(c) = state.checkpoints.last().filter(|c| c.turn == turn && c.end.is_some() == ended) {
            return c.clone();
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("turn {turn} was not checkpointed");
}

#[tokio::test]
async fn a_turn_is_checkpointed_shown_and_reverted() {
    let (hub, _db, _sink, _dir) = setup().await;
    let repo = tempfile::tempdir().unwrap();
    let file = repo.path().join("a.txt");
    git(repo.path(), &["init", "-q"]);
    git(repo.path(), &["config", "core.autocrlf", "false"]);
    std::fs::write(&file, "before").unwrap();
    hub.register_portal_effects(Arc::new(Writes(file.clone())));
    let meta = |provider: &str| ThreadMeta {
        provider: provider.into(),
        workspace_root: repo.path().to_str().unwrap().into(),
        ..Default::default()
    };
    cmd(&hub, "p", ThreadCommand::Create(meta("portal")), "local", None).await;

    cmd(&hub, "p", send("during"), "local", None).await;
    checkpointed(&hub, "p", 1, false).await;
    for _ in 0..200 {
        if std::fs::read_to_string(&file).unwrap() == "during" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let shown = hub.turn_changes("p", 1).await.unwrap();
    assert_eq!(shown.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["a.txt"], "a running turn shows what it did so far");
    assert!(hub.revert_turn("p", 1).await.unwrap_err().contains("running"));

    hub.submit("p", finished(TurnOutcome::Completed));
    checkpointed(&hub, "p", 1, true).await;
    let shown = hub.turn_changes("p", 1).await.unwrap();
    assert_eq!((shown[0].path.as_str(), shown[0].additions, shown[0].deletions), ("a.txt", 1, 1));
    assert!(hub.turn_changes("p", 2).await.is_err());
    assert_eq!(hub.revert_turn("p", 1).await.unwrap().reverted, ["a.txt"]);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "before");

    // A CLI run: the process is already editing when the hub first hears of the turn.
    cmd(&hub, "cli", ThreadCommand::Create(meta("claude-code")), "local", None).await;
    hub.stage_checkpoint("cli", repo.path().to_str().unwrap()).await;
    std::fs::write(&file, "cli").unwrap();
    hub.submit("cli", ThreadCommand::Provider(td("hi")));
    checkpointed(&hub, "cli", 1, false).await;
    assert_eq!(hub.unstage_checkpoint("cli"), None, "the turn took it");
    hub.submit("cli", ThreadCommand::Provider(A::TurnDone { final_text: None, is_error: false }));
    let first = checkpointed(&hub, "cli", 1, true).await;
    assert_ne!(Some(first.start), first.end);

    let refs = || git(repo.path(), &["for-each-ref", "--format=%(refname)"]);
    let of = |id: &str| format!("refs/portal/checkpoints/{id}/1-end\nrefs/portal/checkpoints/{id}/1-start\n");
    assert_eq!(refs(), of("cli") + &of("p"));
    hub.delete("p").await.unwrap();
    assert_eq!(refs(), of("cli"));
}

// ---- S3d: fixtures the frontend reducer is tested against ----

/// Makes a run reproducible: wall-clock strings and generated queue ids get fixed values.
fn stabilize(v: &mut Value, queue_ids: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, x) in m.iter_mut() {
                match (k.as_str(), &*x) {
                    ("at" | "created_at" | "updated_at" | "timestamp", Value::String(_)) => {
                        *x = json!("2026-01-01T00:00:00Z")
                    }
                    ("queue_id", Value::String(q)) => {
                        let i = queue_ids.iter().position(|e| e == q).unwrap_or_else(|| {
                            queue_ids.push(q.clone());
                            queue_ids.len() - 1
                        });
                        *x = json!(format!("q{}", i + 1));
                    }
                    _ => stabilize(x, queue_ids),
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| stabilize(x, queue_ids)),
        _ => {}
    }
}

/// `{ events, snapshot }` of a finished thread, as the frontend fixtures hold it.
async fn fixture(hub: &Arc<ThreadHub>, id: &str) -> String {
    let snapshot = hub.snapshot(id).await.unwrap().unwrap();
    let events = hub.events_since(id, 0).await.unwrap().events;
    let mut v = json!({ "events": events, "snapshot": snapshot });
    stabilize(&mut v, &mut Vec::new());
    serde_json::to_string_pretty(&v).unwrap() + "\n"
}

/// `UPDATE_THREAD_FIXTURES=1 cargo test threads::tests::fixtures` rewrites them; without it
/// a drifted fold or wire shape fails here instead of in vitest.
#[tokio::test]
async fn fixtures_match_checked_in() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/domains/threads/utils/fixtures");
    let (hub, _db, _sink, _dir) = setup().await;
    record(&hub);
    feed(&hub, script());
    drive_portal_turn(&hub, "p-fixture").await;
    let runs = [("claude_run.json", ID), ("portal_turn.json", "p-fixture")];
    for (name, id) in runs {
        let got = fixture(&hub, id).await;
        let path = dir.join(name);
        if std::env::var_os("UPDATE_THREAD_FIXTURES").is_some() {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(&path, got).unwrap();
        } else {
            let want = std::fs::read_to_string(&path).unwrap_or_default();
            assert_eq!(got, want, "{name} drifted; rerun with UPDATE_THREAD_FIXTURES=1");
        }
    }
}
