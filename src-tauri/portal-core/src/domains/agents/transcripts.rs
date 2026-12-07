//! Imports Claude Code sessions that Portal did not start (terminal, desktop
//! app, other tools) from `~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl`
//! into `agent_sessions` / `agent_messages`, so they show up in the Agents
//! list and can be resumed through the normal `--resume` path.
//!
//! Imported rows use `id == backend_session_id == <sessionId>`; that equality
//! is the "imported" marker. A session Portal launched itself has a uuid id
//! and the same `backend_session_id`, so it is skipped (no duplicates).
//! Re-imported only when the file's mtime is newer than the stored
//! `ended_at` *and* its parsed turns differ from the stored ones: a live
//! session's file moves on every tool call, but only text turns are kept, so
//! most of those writes change nothing here and only bump `ended_at`.
//! Subagent transcripts and tool events are not imported.
// ponytail: poll-only (no fs watcher), messages only (no tool events). Add a
// debounced watcher / event rows if 30s latency or tool detail matters.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use chrono::{DateTime, Utc};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, EntityTrait, QueryFilter, QueryOrder, Set,
    Statement, TransactionTrait,
};
use serde_json::Value;

use crate::database::DatabaseManager;

use super::entities::{agent_event, agent_message, agent_session};

const BACKEND_ID: &str = "claude-code";
const INSERT_CHUNK: usize = 100;

#[derive(Debug, PartialEq)]
pub struct ParsedTurn {
    pub role: String,
    pub text: String,
    pub at: Option<String>,
    /// The CLI wrote it itself (task notification, compaction summary, interrupt mark).
    pub injected: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct ParsedSession {
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub turns: Vec<ParsedTurn>,
}

/// Pure: reads jsonl lines, keeps main-thread user/assistant text turns.
pub fn parse_transcript(reader: impl BufRead) -> ParsedSession {
    let mut out = ParsedSession::default();
    for line in reader.lines().map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if out.cwd.is_none() {
            out.cwd = v.get("cwd").and_then(Value::as_str).map(str::to_string);
        }
        let role = match v.get("type").and_then(Value::as_str) {
            Some(r @ ("user" | "assistant")) => r,
            _ => continue,
        };
        if v.get("isSidechain").and_then(Value::as_bool) == Some(true)
            || v.get("isMeta").and_then(Value::as_bool) == Some(true)
        {
            continue;
        }
        let msg = v.get("message");
        if role == "assistant" && out.model.is_none() {
            out.model = msg
                .and_then(|m| m.get("model"))
                .and_then(Value::as_str)
                .filter(|m| !m.starts_with('<'))
                .map(str::to_string);
        }
        let text = match msg.and_then(|m| m.get("content")) {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Array(blocks)) => blocks
                .iter()
                .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n"),
            _ => continue,
        };
        if text.trim().is_empty() {
            continue;
        }
        let injected = v.get("isCompactSummary").and_then(Value::as_bool) == Some(true)
            || v.get("promptSource").and_then(Value::as_str) == Some("system")
            || (role == "user" && (text.starts_with("[Request interrupted by user") || text.starts_with("<local-command-")));
        out.turns.push(ParsedTurn {
            role: role.to_string(),
            text,
            at: v.get("timestamp").and_then(Value::as_str).map(str::to_string),
            injected,
        });
    }
    out
}

fn title_of(turns: &[ParsedTurn]) -> Option<String> {
    let first = turns.iter().find(|t| t.role == "user")?;
    let line = first.text.lines().find(|l| !l.trim().is_empty())?.trim();
    Some(if line.chars().count() > 80 {
        let cut: String = line.chars().take(79).collect();
        format!("{cut}…")
    } else {
        line.to_string()
    })
}

pub(super) fn claude_projects_dir() -> Option<PathBuf> {
    // CLAUDE_CONFIG_DIR is Claude Code's own override for ~/.claude.
    let home = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude")))?;
    Some(home.join("projects"))
}

/// `<projects>/<proj>/<sid>.jsonl` files, with their mtimes.
fn scan(root: &Path) -> Vec<(String, PathBuf, SystemTime)> {
    let mut out = Vec::new();
    let Ok(projs) = std::fs::read_dir(root) else {
        return out;
    };
    for proj in projs.flatten() {
        let Ok(files) = std::fs::read_dir(proj.path()) else {
            continue;
        };
        for f in files.flatten() {
            let p = f.path();
            if p.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(sid) = p.file_stem().and_then(|s| s.to_str()).map(str::to_string) else {
                continue;
            };
            let Ok(mtime) = f.metadata().and_then(|m| m.modified()) else {
                continue;
            };
            out.push((sid, p, mtime));
        }
    }
    out
}

/// A jsonl no row knows, created more recently than this, waits for a later sweep:
/// a forking `--resume` writes it before the pump records the new backend id, and
/// importing it in that gap duplicates the session (#2066).
const SETTLE: Duration = Duration::from_secs(10);

/// Time since the file appeared (since its last write where the OS has no birth time).
fn age(path: &Path) -> Option<Duration> {
    let meta = std::fs::metadata(path).ok()?;
    meta.created().or_else(|_| meta.modified()).ok()?.elapsed().ok()
}

/// The "imported" marker (see the module doc).
pub fn is_imported(row: &agent_session::Model) -> bool {
    row.backend_id == BACKEND_ID && row.backend_session_id.as_deref() == Some(row.id.as_str())
}

/// How many leading turns were written no later than `until`. A turn with no readable
/// timestamp does not cut.
fn turns_until(turns: &[ParsedTurn], until: DateTime<Utc>) -> usize {
    turns
        .iter()
        .take_while(|t| {
            let at = t.at.as_deref().and_then(|a| DateTime::parse_from_rfc3339(a).ok());
            at.is_none_or(|a| a <= until)
        })
        .count()
}

/// `sid`'s turns on disk up to `until`; `None` if the transcript can't be read.
pub async fn session_turns(root: &Path, sid: &str, until: DateTime<Utc>) -> Option<Vec<ParsedTurn>> {
    let (root, sid) = (root.to_path_buf(), sid.to_string());
    tokio::task::spawn_blocking(move || {
        let (_, path, _) = scan(&root).into_iter().filter(|f| f.0 == sid).max_by_key(|f| f.2)?;
        let file = std::fs::File::open(path).ok()?;
        let mut turns = parse_transcript(BufReader::new(file)).turns;
        turns.truncate(turns_until(&turns, until));
        Some(turns)
    })
    .await
    .ok()?
}

/// Whether the CLI records the run's message `own` as `turn`. A slash command is kept as
/// tags: `<command-name>/x</command-name>` and, with arguments, `<command-args>`.
fn recorded_as(own: &str, turn: &str) -> bool {
    let (own, turn) = (own.trim(), turn.trim());
    if own == turn {
        return true;
    }
    let (name, args) = own.split_once(char::is_whitespace).unwrap_or((own, ""));
    let tag = |t: &str| Some(turn.split_once(&format!("<{t}>"))?.1.split_once(&format!("</{t}>"))?.0.trim());
    name.starts_with('/')
        && turn.starts_with("<command-")
        && tag("command-name") == Some(name)
        && tag("command-args").unwrap_or("") == args.trim()
}

/// The turns a Portal run did not make, out of what the transcript gained while it was open
/// (a terminal on the same session): those from before the run's first reply, and the rest.
/// `own` is the run's `agent_messages`. `Err(n)` if one of them may be among the `n` other
/// turns in a form not recognised: appending those could repeat it.
pub fn others<'a>(turns: &'a [ParsedTurn], own: &[agent_message::Model]) -> Result<(Vec<&'a ParsedTurn>, Vec<&'a ParsedTurn>), usize> {
    let mut unseen: Vec<_> = own.iter().filter(|m| m.parent_tool_use_id.is_none()).collect();
    let replied = unseen.iter().filter(|m| m.role == "assistant").map(|m| m.seq).max();
    let (mut before, mut after, mut answered) = (Vec::new(), Vec::new(), false);
    for t in turns {
        if let Some(i) = unseen.iter().position(|m| m.role == t.role && recorded_as(&m.text, &t.text)) {
            unseen.remove(i);
            answered |= t.role == "assistant";
        } else if !t.injected {
            if answered { &mut after } else { &mut before }.push(t);
        }
    }
    // A plain prompt that nothing answered and is not here was never written (the run was
    // ended first), so there is nothing of it to repeat.
    unseen.retain(|m| m.role != "user" || replied.is_some_and(|seq| m.seq < seq) || m.text.trim_start().starts_with(['/', '!', '#']));
    match before.len() + after.len() {
        n if n > 0 && !unseen.is_empty() => Err(n),
        _ => Ok((before, after)),
    }
}

/// What one sweep wrote.
#[derive(Debug, Default, PartialEq)]
pub struct Sweep {
    /// Sessions no row knew: imported for the first time.
    pub added: Vec<String>,
    /// Known sessions whose transcript gained or lost turns: their rows were replaced.
    pub refreshed: Vec<String>,
}

impl Sweep {
    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.refreshed.is_empty()
    }

    /// Every session whose rows changed, for the caller to refresh their threads.
    pub fn ids(&self) -> Vec<&str> {
        self.added.iter().chain(&self.refreshed).map(String::as_str).collect()
    }
}

/// `abcd1234, ef567890 +3 more`: the first few session ids, for a log line.
pub fn short_ids(ids: &[String]) -> String {
    const SHOWN: usize = 5;
    let mut s = ids.iter().take(SHOWN).map(|id| id.chars().take(8).collect::<String>()).collect::<Vec<_>>().join(", ");
    if ids.len() > SHOWN {
        s.push_str(&format!(" +{} more", ids.len() - SHOWN));
    }
    s
}

/// What `store` did with one session.
#[derive(Debug, PartialEq)]
enum Stored {
    /// Rows written (inserted, or replaced because the turns differ).
    Written,
    /// The row already holds exactly these turns: only `ended_at` moved.
    Unchanged,
    /// Left alone: Portal is running it.
    Skipped,
}

/// One sweep, for the caller to log and to refresh the threads of what changed.
pub async fn sync_claude_transcripts(db: &DatabaseManager) -> Result<Sweep, String> {
    let Some(root) = claude_projects_dir() else {
        return Ok(Sweep::default());
    };
    sync_from(db, &root, SETTLE, None).await
}

/// The sweep for one session only, ahead of a resume.
pub async fn sync_claude_session(db: &DatabaseManager, root: &Path, sid: &str) -> Result<(), String> {
    sync_from(db, root, SETTLE, Some(sid)).await.map(|_| ())
}

async fn sync_from(db: &DatabaseManager, root: &Path, settle: Duration, only: Option<&str>) -> Result<Sweep, String> {
    let conn = db.get_connection();
    let root = root.to_path_buf();
    let mut files = tokio::task::spawn_blocking(move || scan(&root))
        .await
        .map_err(|e| e.to_string())?;
    files.retain(|f| only.is_none_or(|sid| f.0 == sid));
    // A resumed/forked session can leave the same sessionId file in more than
    // one project dir; keep the newest so the id inserts once per sweep.
    files.sort_by(|a, b| a.0.cmp(&b.0).then(b.2.cmp(&a.2)));
    files.dedup_by(|b, a| a.0 == b.0);

    // sessionId -> (row id, ended_at, status) for every claude-code row we know.
    let known: HashMap<String, (String, Option<String>, String)> = agent_session::Entity::find()
        .filter(agent_session::Column::BackendId.eq(BACKEND_ID))
        .all(conn)
        .await
        .map_err(|e| format!("agents: load sessions for import failed: {e}"))?
        .into_iter()
        .filter_map(|r| r.backend_session_id.map(|b| (b, (r.id, r.ended_at, r.status))))
        .collect();
    // Sessions the user deleted (#2019) and ids a forking `--resume` moved on from (#1976).
    let deleted: HashSet<String> = conn
        .query_all(Statement::from_string(DbBackend::Sqlite, "SELECT session_id FROM agent_session_tombstones"))
        .await
        .map_err(|e| format!("agents: load tombstones failed: {e}"))?
        .iter()
        .filter_map(|r| r.try_get_by_index(0).ok())
        .collect();

    let mut swept = Sweep::default();
    for (sid, path, mtime) in files {
        let mtime: DateTime<Utc> = mtime.into();
        if deleted.contains(&sid) {
            continue;
        }
        match known.get(&sid) {
            // Portal-launched run: its own persistence is authoritative.
            Some((id, ..)) if *id != sid => continue,
            // Portal is resuming it (its own persistence is authoritative; a replace
            // here would wipe the run's rows, #1976).
            Some((_, _, status)) if status == "running" => continue,
            // Imported earlier and file hasn't moved since.
            Some((_, Some(ended), _)) if DateTime::parse_from_rfc3339(ended)
                .map(|e| mtime <= e.with_timezone(&Utc))
                .unwrap_or(false) =>
            {
                continue
            }
            None if age(&path).is_some_and(|a| a < settle) => continue,
            _ => {}
        }
        let parsed = tokio::task::spawn_blocking(move || {
            std::fs::File::open(&path).map(|f| parse_transcript(BufReader::new(f)))
        })
        .await
        .map_err(|e| e.to_string())?;
        let Ok(parsed) = parsed else { continue };
        let Some(cwd) = parsed.cwd.clone() else { continue };
        if parsed.turns.is_empty() {
            continue;
        }
        let was_known = known.contains_key(&sid);
        match store(db, &sid, &cwd, &parsed, mtime, was_known).await {
            Ok(Stored::Written) if was_known => swept.refreshed.push(sid),
            Ok(Stored::Written) => swept.added.push(sid),
            // Nothing a thread or the UI shows has changed.
            Ok(Stored::Unchanged | Stored::Skipped) => {}
            Err(e) => eprintln!("agents: import {sid} failed: {e}"),
        }
    }
    Ok(swept)
}

/// True when `sid`'s row already holds exactly what `p` parses to: a live session's
/// file moves on every tool call and thinking block, which are not kept.
async fn holds_same_turns(txn: &DatabaseTransaction, sid: &str, cwd: &str, p: &ParsedSession) -> Result<bool, String> {
    let Some(row) = agent_session::Entity::find_by_id(sid).one(txn).await.map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    let first_at = p.turns.iter().find_map(|t| t.at.as_deref());
    if row.cwd != cwd
        || row.model != p.model
        || row.title != title_of(&p.turns)
        || first_at.is_some_and(|a| row.started_at != a)
    {
        return Ok(false);
    }
    let stored = agent_message::Entity::find()
        .filter(agent_message::Column::SessionId.eq(sid))
        .order_by_asc(agent_message::Column::Seq)
        .all(txn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(stored.len() == p.turns.len()
        && stored.iter().zip(&p.turns).enumerate().all(|(i, (m, t))| {
            m.seq == i as i64
                && m.parent_tool_use_id.is_none()
                && m.role == t.role
                && m.text == t.text
                && t.at.as_deref().is_none_or(|a| m.created_at == a)
        }))
}

async fn store(
    db: &DatabaseManager,
    sid: &str,
    cwd: &str,
    p: &ParsedSession,
    mtime: DateTime<Utc>,
    replace: bool,
) -> Result<Stored, String> {
    // One transaction, so a failure can't leave the session deleted but not re-inserted.
    let txn = db.get_connection().begin().await.map_err(|e| e.to_string())?;
    let started = p
        .turns
        .iter()
        .find_map(|t| t.at.clone())
        .unwrap_or_else(|| mtime.to_rfc3339());
    let ended = mtime.to_rfc3339();

    if replace {
        // Same turns: keep the rows (and a Portal run's events, which the cascade below
        // would wipe) and only move `ended_at`, so the next sweep skips this file until
        // it moves again. Guarded like the delete: a run may have started since.
        if holds_same_turns(&txn, sid, cwd, p).await? {
            let moved = agent_session::Entity::update_many()
                .col_expr(agent_session::Column::EndedAt, Expr::value(ended))
                .filter(agent_session::Column::Id.eq(sid))
                .filter(agent_session::Column::Status.ne("running"))
                .exec(&txn)
                .await
                .map_err(|e| e.to_string())?;
            txn.commit().await.map_err(|e| e.to_string())?;
            return Ok(if moved.rows_affected == 0 { Stored::Skipped } else { Stored::Unchanged });
        }
        // Re-checked in the delete itself: `resume_session` may have flipped the row to
        // running since the sweep loaded it, and the cascade would wipe the run's events.
        let gone = agent_session::Entity::delete_many()
            .filter(agent_session::Column::Id.eq(sid))
            .filter(agent_session::Column::Status.ne("running"))
            .exec(&txn)
            .await
            .map_err(|e| e.to_string())?;
        if gone.rows_affected == 0 {
            return Ok(Stored::Skipped);
        }
        // Not left to the cascade alone: `legacy_import` appends nothing while a Portal run's
        // events remain, which hides every later terminal turn (QA-198).
        let left = agent_event::Entity::delete_many()
            .filter(agent_event::Column::SessionId.eq(sid))
            .exec(&txn)
            .await
            .map_err(|e| e.to_string())?;
        if left.rows_affected > 0 {
            crate::log_warn!("Agents", "{sid}: {} events outlived their session row (cascade did not run)", left.rows_affected);
        }
        agent_message::Entity::delete_many()
            .filter(agent_message::Column::SessionId.eq(sid))
            .exec(&txn)
            .await
            .map_err(|e| e.to_string())?;
    }
    agent_session::Entity::insert(agent_session::ActiveModel {
        id: Set(sid.to_string()),
        backend_id: Set(BACKEND_ID.to_string()),
        model: Set(p.model.clone()),
        cwd: Set(cwd.to_string()),
        status: Set("exited".to_string()),
        started_at: Set(started.clone()),
        ended_at: Set(Some(ended)),
        exit_code: Set(None),
        title: Set(title_of(&p.turns)),
        task_id: Set(None),
        backend_session_id: Set(Some(sid.to_string())),
    })
    .exec(&txn)
    .await
    .map_err(|e| e.to_string())?;

    for (chunk_i, chunk) in p.turns.chunks(INSERT_CHUNK).enumerate() {
        let rows = chunk.iter().enumerate().map(|(i, t)| agent_message::ActiveModel {
            id: Set(uuid::Uuid::new_v4().to_string()),
            session_id: Set(sid.to_string()),
            seq: Set((chunk_i * INSERT_CHUNK + i) as i64),
            role: Set(t.role.clone()),
            text: Set(t.text.clone()),
            parent_tool_use_id: Set(None),
            created_at: Set(t.at.clone().unwrap_or_else(|| started.clone())),
        });
        agent_message::Entity::insert_many(rows)
            .exec(&txn)
            .await
            .map_err(|e| e.to_string())?;
    }
    txn.commit().await.map_err(|e| e.to_string())?;
    Ok(Stored::Written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::ActiveModelTrait;

    #[tokio::test]
    async fn sweep_imports_once_dedups_across_dirs_and_reimports_on_growth() {
        let data = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(data.path().to_path_buf()).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        let line = r#"{"type":"user","cwd":"D:\\p","timestamp":"2026-11-11T00:00:00Z","message":{"content":"hi"}}"#;
        for proj in ["a", "b"] {
            std::fs::create_dir(root.path().join(proj)).unwrap();
            std::fs::write(root.path().join(proj).join("sid1.jsonl"), line).unwrap();
        }
        assert!(sync_from(&db, root.path(), Duration::ZERO, Some("other")).await.unwrap().is_empty());
        let first = sync_from(&db, root.path(), Duration::ZERO, Some("sid1")).await.unwrap();
        assert_eq!(first.added, ["sid1"]);
        assert!(first.refreshed.is_empty());
        assert!(sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap().is_empty()); // unchanged
        let rows = agent_session::Entity::find().all(db.get_connection()).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].backend_session_id.as_deref(), Some("sid1"));

        std::thread::sleep(std::time::Duration::from_millis(50));
        let grown = format!("{line}\n{}", r#"{"type":"assistant","message":{"content":[{"type":"text","text":"yo"}]}}"#);
        std::fs::write(root.path().join("a").join("sid1.jsonl"), grown).unwrap();
        // A Portal run's events go with the replaced row, which `legacy_import` relies on.
        db.get_connection()
            .execute_unprepared("INSERT INTO agent_events (id, session_id, seq, event_json, created_at) VALUES ('e', 'sid1', 1, '{}', 'now')")
            .await
            .unwrap();
        let grew = sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap();
        assert!(grew.added.is_empty());
        assert_eq!(grew.refreshed, ["sid1"]);
        let msgs = agent_message::Entity::find().all(db.get_connection()).await.unwrap();
        assert_eq!(msgs.len(), 2);
        let events = db.get_connection().query_all(Statement::from_string(DbBackend::Sqlite, "SELECT id FROM agent_events")).await.unwrap();
        assert!(events.is_empty());

        // Portal is running it: the sync leaves it alone even though the file moved.
        let mut am: agent_session::ActiveModel = rows[0].clone().into();
        am.status = Set("running".into());
        am.ended_at = Set(None);
        am.update(db.get_connection()).await.unwrap();
        std::fs::write(root.path().join("a").join("sid1.jsonl"), line).unwrap();
        assert!(sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap().is_empty());
        assert_eq!(agent_message::Entity::find().all(db.get_connection()).await.unwrap().len(), 2);

        // Flipped to running after the sweep loaded it: store itself leaves it alone.
        let p = parse_transcript(line.as_bytes());
        assert_eq!(store(&db, "sid1", "cwd", &p, Utc::now(), true).await.unwrap(), Stored::Skipped);
        assert_eq!(agent_message::Entity::find().all(db.get_connection()).await.unwrap().len(), 2);
        assert_eq!(agent_session::Entity::find().one(db.get_connection()).await.unwrap().unwrap().status, "running");
    }

    /// #2066: a file that just appeared may be a fork whose id isn't recorded yet.
    #[tokio::test]
    async fn sweep_leaves_a_just_created_unknown_file() {
        let data = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(data.path().to_path_buf()).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("p")).unwrap();
        let line = r#"{"type":"user","cwd":"D:\\p","message":{"content":"hi"}}"#;
        std::fs::write(root.path().join("p").join("fork.jsonl"), line).unwrap();
        let hour = Duration::from_secs(3600);
        assert!(sync_from(&db, root.path(), hour, None).await.unwrap().is_empty());
        assert_eq!(sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap().ids(), ["fork"]);
    }

    /// A live session's file moves on every tool call, but only text turns are kept: a
    /// sweep that parses the same turns moves `ended_at` and rewrites nothing.
    #[tokio::test]
    async fn sweep_ignores_writes_that_add_no_turns() {
        let data = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(data.path().to_path_buf()).await.unwrap();
        let conn = db.get_connection();
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("p")).unwrap();
        let path = root.path().join("p").join("live.jsonl");
        let user = r#"{"type":"user","cwd":"D:\\p","timestamp":"2026-11-11T00:00:00Z","message":{"content":"hi"}}"#;
        let tool = r#"{"type":"assistant","timestamp":"2026-11-11T00:00:01Z","message":{"content":[{"type":"tool_use","name":"Read"}]}}"#;
        let meta = r#"{"type":"last-prompt"}"#;
        let text = r#"{"type":"assistant","timestamp":"2026-11-11T00:00:02Z","message":{"content":[{"type":"text","text":"yo"}]}}"#;
        let sweep = || async { sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap() };
        let rows = |table: &'static str| async move {
            let sql = format!("SELECT id FROM {table} ORDER BY seq");
            conn.query_all(Statement::from_string(DbBackend::Sqlite, sql))
                .await
                .unwrap()
                .iter()
                .map(|r| r.try_get_by_index::<String>(0).unwrap())
                .collect::<Vec<_>>()
        };
        let ended = || async move {
            let row = agent_session::Entity::find_by_id("live").one(conn).await.unwrap().unwrap();
            DateTime::parse_from_rfc3339(&row.ended_at.unwrap()).unwrap()
        };

        std::fs::write(&path, user).unwrap();
        assert_eq!(sweep().await.added, ["live"]);
        let (message_ids, first_end) = (rows("agent_messages").await, ended().await);
        conn.execute_unprepared("INSERT INTO agent_events (id, session_id, seq, event_json, created_at) VALUES ('e', 'live', 1, '{}', 'now')")
            .await
            .unwrap();

        // A tool call and a metadata line: the file is newer, the turns are the same.
        std::thread::sleep(Duration::from_millis(50));
        std::fs::write(&path, format!("{user}\n{tool}\n{meta}")).unwrap();
        assert!(sweep().await.is_empty());
        assert_eq!(rows("agent_messages").await, message_ids, "rows were rewritten");
        assert_eq!(rows("agent_events").await.len(), 1, "a Portal run's events were wiped");
        assert!(ended().await > first_end, "ended_at did not move, so the next sweep re-reads the file");
        assert!(sweep().await.is_empty());

        // A new text turn replaces the rows, and says so.
        std::thread::sleep(Duration::from_millis(50));
        std::fs::write(&path, format!("{user}\n{tool}\n{meta}\n{text}")).unwrap();
        let swept = sweep().await;
        assert!(swept.added.is_empty());
        assert_eq!(swept.refreshed, ["live"]);
        assert_eq!(rows("agent_messages").await.len(), 2);
    }

    #[test]
    fn short_ids_lists_a_few() {
        let ids: Vec<String> = (0..7).map(|i| format!("{i}0123456789")).collect();
        assert_eq!(short_ids(&ids[..2]), "00123456, 10123456");
        assert_eq!(short_ids(&ids), "00123456, 10123456, 20123456, 30123456, 40123456 +2 more");
    }

    #[test]
    fn turns_until_cuts_at_the_timestamp() {
        let turn = |at: Option<&str>| ParsedTurn { role: "user".into(), text: "t".into(), at: at.map(Into::into), injected: false };
        let turns = [
            turn(Some("2026-11-11T00:00:00.000Z")),
            turn(None),
            turn(Some("2026-11-11T00:00:01.500Z")),
            turn(Some("2026-11-11T00:00:02.000Z")),
            turn(None),
        ];
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert_eq!(turns_until(&turns, at("2026-11-11T00:00:01.500+00:00")), 3);
        assert_eq!(turns_until(&turns, at("2026-11-10T00:00:00Z")), 0);
        assert_eq!(turns_until(&turns, at("2026-11-12T00:00:00Z")), 5);
    }

    /// QA-198: a run's own turns are never repeated, and the CLI's own notes are left out.
    #[test]
    fn others_never_repeats_an_own_turn() {
        let jsonl = [
            r#"{"type":"user","message":{"content":"mine"}}"#,
            r#"{"type":"user","promptSource":"system","message":{"content":"<task-notification>"}}"#,
            r#"{"type":"user","message":{"content":"[Request interrupted by user]"}}"#,
            r#"{"type":"user","isCompactSummary":true,"message":{"content":"summary"}}"#,
            r#"{"type":"user","message":{"content":"theirs"}}"#,
        ]
        .join("\n");
        let turns = parse_transcript(jsonl.as_bytes()).turns;
        let own = |seq: i64, role: &str, text: &str| agent_message::Model {
            id: "m".into(),
            session_id: "s".into(),
            seq,
            role: role.into(),
            text: text.into(),
            parent_tool_use_id: None,
            created_at: String::new(),
        };
        let left = |turns: &[ParsedTurn], own: &[agent_message::Model]| {
            others(turns, own).map(|(before, after)| before.iter().chain(&after).map(|t| t.text.clone()).collect::<Vec<_>>())
        };
        assert_eq!(left(&turns, &[own(0, "user", "mine")]).unwrap(), ["theirs"]);
        // Never written (the run was ended first): everything here is someone else's.
        assert_eq!(left(&turns, &[own(0, "user", "unsent")]).unwrap(), ["mine", "theirs"]);
        // It may be here in a form not recognised: a command, an answered prompt, a reply.
        assert_eq!(left(&turns, &[own(0, "user", "/unknown")]), Err(2));
        assert_eq!(left(&turns, &[own(0, "user", "unsent"), own(1, "assistant", "reply")]), Err(2));
        // ...unless there is nothing else to add.
        assert_eq!(left(&[], &[own(0, "user", "/unknown")]), Ok(vec![]));

        assert!(recorded_as("/x", "<command-message>x</command-message>\n<command-name>/x</command-name>"));
        assert!(recorded_as("/x a b", "<command-name>/x</command-name><command-args>a b</command-args>"));
        assert!(!recorded_as("/x a", "<command-name>/x</command-name><command-args>b</command-args>"));
        assert!(!recorded_as("/x", "<command-name>/y</command-name>"));
    }

    /// Forked resumes (#1976) and deleted sessions (#2019) are not imported.
    #[tokio::test]
    async fn sweep_skips_forked_and_deleted() {
        let data = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(data.path().to_path_buf()).await.unwrap();
        let conn = db.get_connection();
        let root = tempfile::tempdir().unwrap();
        let proj = root.path().join("p");
        std::fs::create_dir(&proj).unwrap();
        let line = r#"{"type":"user","cwd":"D:\\p","timestamp":"2026-11-11T00:00:00Z","message":{"content":"hi"}}"#;
        let write = |sid: &str| std::fs::write(proj.join(format!("{sid}.jsonl")), line).unwrap();
        let sweep = || async { sync_from(&db, root.path(), Duration::ZERO, None).await.unwrap() };

        write("live");
        assert_eq!(sweep().await.ids(), ["live"]);

        // Forked resume: the row id names the old file, the backend id moved on.
        agent_session::Entity::insert(agent_session::ActiveModel {
            id: Set("old".into()),
            backend_id: Set(BACKEND_ID.into()),
            model: Set(None),
            cwd: Set("c".into()),
            status: Set("exited".into()),
            started_at: Set("2026-11-11T00:00:00Z".into()),
            ended_at: Set(Some("2026-11-11T00:00:00Z".into())),
            exit_code: Set(None),
            title: Set(None),
            task_id: Set(None),
            backend_session_id: Set(Some("new".into())),
        })
        .exec(conn)
        .await
        .unwrap();
        conn.execute_unprepared("INSERT INTO agent_session_tombstones VALUES ('old', 'now')").await.unwrap(); // what persist_backend_session_id does
        write("old");
        assert!(sweep().await.is_empty());

        // Deleted: tombstoned, so the jsonl that is still on disk stays gone.
        conn.execute_unprepared("INSERT INTO agent_session_tombstones VALUES ('live', 'now')").await.unwrap();
        agent_session::Entity::delete_by_id("live").exec(conn).await.unwrap();
        assert!(sweep().await.is_empty());
        assert_eq!(agent_session::Entity::find().all(conn).await.unwrap().len(), 1);
    }

    #[test]
    fn parses_main_thread_text_turns_only() {
        let jsonl = [
            r#"{"type":"session-owner","sessionId":"s"}"#,
            r#"{"type":"user","cwd":"D:\\p","timestamp":"2026-11-11T00:00:00Z","message":{"role":"user","content":"hello\nworld"}}"#,
            r#"{"type":"assistant","message":{"model":"claude-x","content":[{"type":"thinking","thinking":"x"},{"type":"text","text":"hi"},{"type":"tool_use","id":"t","name":"Bash","input":{}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t","content":"out"}]}}"#,
            r#"{"type":"user","isSidechain":true,"message":{"content":"sub"}}"#,
            r#"{"type":"user","isMeta":true,"message":{"content":"meta"}}"#,
            "not json",
        ]
        .join("\n");
        let p = parse_transcript(jsonl.as_bytes());
        assert_eq!(p.cwd.as_deref(), Some("D:\\p"));
        assert_eq!(p.model.as_deref(), Some("claude-x"));
        assert_eq!(p.turns.len(), 2);
        assert_eq!(p.turns[0].text, "hello\nworld");
        assert_eq!(p.turns[1].role, "assistant");
        assert_eq!(title_of(&p.turns).as_deref(), Some("hello"));
    }
}
