//! `FanoutService` against real git repositories in temp folders and stub agent backends:
//! the worktrees, branches and threads are real, only the CLI is not.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tokio::sync::mpsc::UnboundedSender;

use super::service::{unique_slug, FanoutStart};
use super::{FanoutMemberSpec, FanoutMemberState, FanoutService};
use crate::database::DatabaseManager;
use crate::domains::agents::backend::{AgentBackend, BackendModel, RunControl, StartParams};
use crate::domains::agents::events::AgentEvent;
use crate::domains::agents::AgentRunService;
use crate::domains::threads::ThreadHub;
use crate::events::EventSink;

#[derive(Debug)]
struct NullSink;
impl EventSink for NullSink {
    fn emit_json(&self, _event: &str, _payload: serde_json::Value) -> bool {
        true
    }
}

/// A CLI that starts, then ends when it is killed. `starts` records what it was started with.
struct StubBackend {
    id: &'static str,
    installed: bool,
    fails: bool,
    starts: Arc<Mutex<Vec<StartParams>>>,
}

impl StubBackend {
    fn new(id: &'static str) -> Arc<Self> {
        Arc::new(Self { id, installed: true, fails: false, starts: Arc::default() })
    }
}

struct StubControl(UnboundedSender<AgentEvent>);

#[async_trait]
impl RunControl for StubControl {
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
        let _ = self.0.send(AgentEvent::Exited { code: Some(0) });
        Ok(())
    }
}

#[async_trait]
impl AgentBackend for Arc<StubBackend> {
    fn id(&self) -> &'static str {
        self.id
    }
    fn display_name(&self) -> &'static str {
        self.id
    }
    async fn detect(&self) -> bool {
        self.installed
    }
    async fn list_models(&self) -> Vec<BackendModel> {
        Vec::new()
    }
    async fn start(&self, params: StartParams, tx: UnboundedSender<AgentEvent>) -> Result<Box<dyn RunControl>, String> {
        if self.fails {
            return Err("the CLI would not start".into());
        }
        self.starts.lock().unwrap().push(params);
        Ok(Box::new(StubControl(tx)))
    }
}

struct Harness {
    db: Arc<DatabaseManager>,
    fanout: Arc<FanoutService>,
    agents: Arc<AgentRunService>,
    repo: PathBuf,
    _dirs: [tempfile::TempDir; 2],
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git").args(args).current_dir(dir).output().expect("git runs");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A repository with one commit holding `a.txt`.
fn repo_with_a_commit() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    git(dir.path(), &["init", "-q", "-b", "main"]);
    git(dir.path(), &["config", "user.email", "t@example.com"]);
    git(dir.path(), &["config", "user.name", "t"]);
    git(dir.path(), &["config", "commit.gpgsign", "false"]);
    std::fs::write(dir.path().join("a.txt"), "one\n").unwrap();
    git(dir.path(), &["add", "."]);
    git(dir.path(), &["commit", "-q", "-m", "first"]);
    dir
}

async fn harness(backends: Vec<Arc<StubBackend>>) -> Harness {
    let (repo_dir, data) = (repo_with_a_commit(), tempfile::tempdir().unwrap());
    let db = Arc::new(DatabaseManager::new(data.path().to_path_buf()).await.unwrap());
    let backends: Vec<Arc<dyn AgentBackend>> = backends.into_iter().map(|b| Arc::new(b) as Arc<dyn AgentBackend>).collect();
    let agents = Arc::new(AgentRunService::with_backends(db.clone(), backends));
    agents.attach_thread_hub(ThreadHub::new(db.clone(), Arc::new(NullSink)));
    Harness {
        fanout: Arc::new(FanoutService::new(db.clone(), agents.clone())),
        db,
        agents,
        repo: repo_dir.path().to_path_buf(),
        _dirs: [repo_dir, data],
    }
}

fn spec(backend: &str, model: Option<&str>) -> FanoutMemberSpec {
    FanoutMemberSpec { backend_id: backend.into(), model: model.map(String::from) }
}

fn start_of(h: &Harness, members: Vec<FanoutMemberSpec>) -> FanoutStart {
    FanoutStart {
        repo_root: h.repo.to_string_lossy().into_owned(),
        prompt: "add a b.txt".into(),
        members,
        base_ref: None,
        accept_edits: true,
    }
}

fn branches(repo: &Path) -> Vec<String> {
    git(repo, &["branch", "--format=%(refname:short)"]).lines().map(String::from).collect()
}

#[test]
fn a_copys_folder_names_its_model_and_never_repeats() {
    let mut taken = Vec::new();
    let mut slug = |b: &str, m: Option<&str>| {
        let s = unique_slug(b, m, &taken);
        taken.push(s.clone());
        s
    };
    assert_eq!(slug("claude-code", Some("haiku")), "claude-code-haiku");
    assert_eq!(slug("claude-code", Some("haiku")), "claude-code-haiku-2");
    assert_eq!(slug("claude-code", Some("haiku")), "claude-code-haiku-3");
    assert_eq!(slug("antigravity", None), "antigravity-default");
    // Ids with brackets and slashes still make a folder name, and a long one is cut.
    assert_eq!(slug("claude-code", Some("claude-opus-5-5[1m]")), "claude-code-claude-opus-5-5-1m");
    assert!(slug("x", Some(&"m".repeat(200))).len() <= 40);
}

#[tokio::test]
async fn inspect_says_what_the_copies_would_start_from() {
    let h = harness(vec![StubBackend::new("fake-a")]).await;
    std::fs::write(h.repo.join("scratch.txt"), "x").unwrap();
    let info = h.fanout.inspect(&h.repo.to_string_lossy()).await.unwrap();
    assert!(info.is_repo && info.has_commits);
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert_eq!(info.head.as_deref().map(str::len), Some(8));
    assert_eq!(info.dirty_files, 1);

    let plain = tempfile::tempdir().unwrap();
    let info = h.fanout.inspect(&plain.path().to_string_lossy()).await.unwrap();
    assert!(!info.is_repo && !info.has_commits && info.head.is_none());

    // A repository with nothing committed yet has nothing to copy.
    let empty = tempfile::tempdir().unwrap();
    git(empty.path(), &["init", "-q"]);
    let info = h.fanout.inspect(&empty.path().to_string_lossy()).await.unwrap();
    assert!(info.is_repo && !info.has_commits);
}

#[tokio::test]
async fn start_makes_a_worktree_a_branch_and_a_thread_for_each_model() {
    let (a, b) = (StubBackend::new("fake-a"), StubBackend::new("fake-b"));
    let h = harness(vec![a.clone(), b.clone()]).await;
    // Uncommitted work is not in the copies, and the group says so.
    std::fs::write(h.repo.join("scratch.txt"), "mine").unwrap();
    std::fs::write(h.repo.join("a.txt"), "one\nedited\n").unwrap();

    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", Some("m1")), spec("fake-b", None)]), "tester")
        .await
        .unwrap();

    assert_eq!(group.members.len(), 2);
    assert_eq!(group.dirty_files, 2);
    assert_eq!(group.base_sha, git(&h.repo, &["rev-parse", "HEAD"]));
    for m in &group.members {
        assert_eq!(m.state, FanoutMemberState::Active);
        assert!(m.session_id.is_some());
        assert!(m.branch.starts_with("portal/fanout-"), "{}", m.branch);
        let dir = Path::new(&m.worktree_path);
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap().replace("\r\n", "\n"), "one\n");
        assert!(!dir.join("scratch.txt").exists());
        assert!(branches(&h.repo).contains(&m.branch));
        assert!(m.worktree_path.contains(".portal-worktrees"));
    }
    assert_ne!(group.members[0].branch, group.members[1].branch);

    // Each model's thread runs in its own copy, with the same prompt.
    let (sa, sb) = (a.starts.lock().unwrap().clone(), b.starts.lock().unwrap().clone());
    assert_eq!((sa.len(), sb.len()), (1, 1));
    assert_eq!(sa[0].cwd, group.members[0].worktree_path);
    assert_eq!(sb[0].cwd, group.members[1].worktree_path);
    assert_eq!((sa[0].model.as_deref(), sb[0].model.as_deref()), (Some("m1"), None));
    assert_eq!((sa[0].prompt.as_str(), sb[0].prompt.as_str()), ("add a b.txt", "add a b.txt"));
    assert_eq!(h.agents.list_sessions().await.unwrap().len(), 2);

    // The folder of copies is hidden from the repository's own status: only the user's two files.
    let status = git(&h.repo, &["status", "--porcelain"]);
    assert!(!status.contains("portal-worktrees"), "{status}");
    assert_eq!(status.lines().count(), 2, "{status}");

    // It is listed, and found by id.
    assert_eq!(h.fanout.list().await.unwrap(), vec![group.clone()]);
    assert_eq!(h.fanout.get(&group.id).await.unwrap(), group);
}

#[tokio::test]
async fn the_same_model_twice_gets_two_copies() {
    let a = StubBackend::new("fake-a");
    let h = harness(vec![a]).await;
    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", Some("m1")), spec("fake-a", Some("m1"))]), "tester")
        .await
        .unwrap();
    assert_ne!(group.members[0].branch, group.members[1].branch);
    assert_ne!(group.members[0].worktree_path, group.members[1].worktree_path);
}

#[tokio::test]
async fn discard_removes_each_copys_thread_worktree_and_branch() {
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b")]).await;
    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", None), spec("fake-b", None)]), "tester")
        .await
        .unwrap();
    // A copy with work in it (untracked and edited) goes all the same.
    std::fs::write(Path::new(&group.members[0].worktree_path).join("b.txt"), "new").unwrap();
    std::fs::write(Path::new(&group.members[0].worktree_path).join("a.txt"), "changed").unwrap();

    // One at a time: the group stays until the last is decided.
    let rest = h.fanout.discard(&group.id, Some(&group.members[0].id)).await.unwrap().expect("one left");
    assert_eq!(rest.members.len(), 1);
    assert!(!Path::new(&group.members[0].worktree_path).exists());
    assert!(Path::new(&group.members[1].worktree_path).exists());
    assert_eq!(h.agents.list_sessions().await.unwrap().len(), 1);

    assert!(h.fanout.discard(&group.id, None).await.unwrap().is_none());
    assert!(!Path::new(&group.members[1].worktree_path).exists());
    assert_eq!(branches(&h.repo), ["main"]);
    assert!(h.fanout.list().await.unwrap().is_empty());
    assert!(h.agents.list_sessions().await.unwrap().is_empty());
    // The user's own folder is as it was.
    assert_eq!(std::fs::read_to_string(h.repo.join("a.txt")).unwrap().replace("\r\n", "\n"), "one\n");
    assert!(git(&h.repo, &["worktree", "list"]).lines().count() == 1);
}

#[tokio::test]
async fn keep_leaves_the_copy_alone_and_can_discard_the_others() {
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b")]).await;
    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", None), spec("fake-b", None)]), "tester")
        .await
        .unwrap();
    let (kept, other) = (&group.members[1], &group.members[0]);
    std::fs::write(Path::new(&kept.worktree_path).join("b.txt"), "the good one").unwrap();

    // Nothing is left to decide, so the group is gone; the kept copy is just a thread and a branch.
    assert!(h.fanout.keep(&kept.id, true).await.unwrap().is_none());
    assert!(h.fanout.list().await.unwrap().is_empty());
    assert_eq!(std::fs::read_to_string(Path::new(&kept.worktree_path).join("b.txt")).unwrap(), "the good one");
    assert!(branches(&h.repo).contains(&kept.branch));
    assert!(!branches(&h.repo).contains(&other.branch));
    assert!(!Path::new(&other.worktree_path).exists());
    let left = h.agents.list_sessions().await.unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(Some(left[0].id.as_str()), kept.session_id.as_deref());
    // Never merged: the user's branch has no new commit and no b.txt.
    assert_eq!(git(&h.repo, &["rev-parse", "HEAD"]), group.base_sha);
    assert!(!h.repo.join("b.txt").exists());
}

#[tokio::test]
async fn keeping_one_copy_keeps_the_comparison_until_the_rest_are_decided() {
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b")]).await;
    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", None), spec("fake-b", None)]), "tester")
        .await
        .unwrap();
    let after = h.fanout.keep(&group.members[0].id, false).await.unwrap().expect("one still to decide");
    assert_eq!(after.members[0].state, FanoutMemberState::Kept);
    assert_eq!(after.members[1].state, FanoutMemberState::Active);
    // A stale click on the kept copy does not remove it.
    let err = h.fanout.discard(&group.id, Some(&group.members[0].id)).await.unwrap_err();
    assert!(err.contains("was kept"), "{err}");
    assert!(Path::new(&group.members[0].worktree_path).exists());
    // "Discard the rest" leaves the kept one.
    assert!(h.fanout.discard(&group.id, None).await.unwrap().is_none());
    assert!(Path::new(&group.members[0].worktree_path).exists());
    assert!(!Path::new(&group.members[1].worktree_path).exists());
}

#[tokio::test]
async fn a_model_that_cannot_start_takes_the_others_down_with_it() {
    let good = StubBackend::new("fake-a");
    let bad = Arc::new(StubBackend { id: "fake-b", installed: true, fails: true, starts: Arc::default() });
    let h = harness(vec![good.clone(), bad]).await;

    let err = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", None), spec("fake-b", Some("m2"))]), "tester")
        .await
        .unwrap_err();
    assert!(err.contains("fake-b m2") && err.contains("could not start") && err.contains("Nothing was kept"), "{err}");

    // The first model's run had started: it was ended and everything of it removed.
    assert_eq!(good.starts.lock().unwrap().len(), 1);
    assert_eq!(branches(&h.repo), ["main"]);
    assert_eq!(git(&h.repo, &["worktree", "list"]).lines().count(), 1);
    assert!(h.fanout.list().await.unwrap().is_empty());
    assert!(h.agents.list_sessions().await.unwrap().is_empty());
    let root = h.repo.join(".portal-worktrees");
    let left: Vec<_> = std::fs::read_dir(&root).map(|d| d.flatten().collect()).unwrap_or_default();
    assert!(left.iter().all(|e| std::fs::read_dir(e.path()).map(|mut d| d.next().is_none()).unwrap_or(true)));
}

#[tokio::test]
async fn a_start_that_cannot_work_is_refused_before_anything_is_made() {
    let missing = Arc::new(StubBackend { id: "fake-gone", installed: false, fails: false, starts: Arc::default() });
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b"), missing]).await;
    let two = || vec![spec("fake-a", None), spec("fake-b", None)];
    let untouched = |h: &Harness| {
        assert!(!h.repo.join(".portal-worktrees").exists());
        assert_eq!(branches(&h.repo), ["main"]);
    };

    let mut one = start_of(&h, vec![spec("fake-a", None)]);
    assert!(h.fanout.start(one, "t").await.unwrap_err().contains("between 2 and 4"));
    let five = start_of(&h, (0..5).map(|_| spec("fake-a", None)).collect());
    assert!(h.fanout.start(five, "t").await.unwrap_err().contains("between 2 and 4"));
    one = start_of(&h, two());
    one.prompt = "   ".into();
    assert!(h.fanout.start(one, "t").await.unwrap_err().contains("prompt"));
    let gone = start_of(&h, vec![spec("fake-a", None), spec("fake-gone", None)]);
    assert!(h.fanout.start(gone, "t").await.unwrap_err().contains("not installed"));
    let unknown = start_of(&h, vec![spec("fake-a", None), spec("nope", None)]);
    assert!(h.fanout.start(unknown, "t").await.unwrap_err().contains("unknown provider"));
    let option_like = start_of(&h, vec![spec("fake-a", Some("--settings")), spec("fake-b", None)]);
    assert!(h.fanout.start(option_like, "t").await.is_err());
    let mut bad_ref = start_of(&h, two());
    bad_ref.base_ref = Some("--output=x".into());
    assert!(h.fanout.start(bad_ref, "t").await.is_err());
    let mut no_ref = start_of(&h, two());
    no_ref.base_ref = Some("no-such-branch".into());
    assert!(h.fanout.start(no_ref, "t").await.unwrap_err().contains("not a commit"));

    let plain = tempfile::tempdir().unwrap();
    let mut elsewhere = start_of(&h, two());
    elsewhere.repo_root = plain.path().to_string_lossy().into_owned();
    assert!(h.fanout.start(elsewhere, "t").await.unwrap_err().contains("git repository"));
    let mut relative = start_of(&h, two());
    relative.repo_root = "some/folder".into();
    assert!(h.fanout.start(relative, "t").await.unwrap_err().contains("full path"));
    let mut unc = start_of(&h, two());
    unc.repo_root = r"\\server\share\repo".into();
    assert!(h.fanout.start(unc, "t").await.unwrap_err().contains("UNC"));

    untouched(&h);
    assert!(h.fanout.list().await.unwrap().is_empty());
    assert!(h.agents.list_sessions().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_repository_with_no_commit_is_refused() {
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b")]).await;
    let empty = tempfile::tempdir().unwrap();
    git(empty.path(), &["init", "-q"]);
    let mut req = start_of(&h, vec![spec("fake-a", None), spec("fake-b", None)]);
    req.repo_root = empty.path().to_string_lossy().into_owned();
    let err = h.fanout.start(req, "t").await.unwrap_err();
    assert!(err.contains("first commit"), "{err}");
}

#[tokio::test]
async fn a_discard_never_removes_a_folder_outside_the_worktrees_it_made() {
    let h = harness(vec![StubBackend::new("fake-a"), StubBackend::new("fake-b")]).await;
    let group = h
        .fanout
        .start(start_of(&h, vec![spec("fake-a", None), spec("fake-b", None)]), "tester")
        .await
        .unwrap();
    // A damaged row pointing at the user's own folder.
    let victim = tempfile::tempdir().unwrap();
    std::fs::write(victim.path().join("keep.txt"), "mine").unwrap();
    {
        use sea_orm::{ConnectionTrait, DbBackend, Statement};
        let sql = Statement::from_sql_and_values(
            DbBackend::Sqlite,
            "UPDATE fanout_members SET worktree_path = ? WHERE id = ?",
            [victim.path().to_string_lossy().into_owned().into(), group.members[0].id.clone().into()],
        );
        h.db.get_connection().execute(sql).await.unwrap();
    }
    let err = h.fanout.discard(&group.id, Some(&group.members[0].id)).await.unwrap_err();
    assert!(err.contains("is not inside"), "{err}");
    assert!(victim.path().join("keep.txt").exists());
    // It stays, with the reason, so the user can see and retry it.
    let left = h.fanout.get(&group.id).await.unwrap();
    assert_eq!(left.members[0].state, FanoutMemberState::Discarding);
    assert!(left.members[0].error.as_deref().is_some_and(|e| e.contains("is not inside")));
    // A copy whose discard stopped half way cannot be "kept": its thread may be gone.
    let err = h.fanout.keep(&group.members[0].id, false).await.unwrap_err();
    assert!(err.contains("being discarded"), "{err}");
}
