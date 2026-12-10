//! Turn checkpoints: the working tree saved as a git *tree* (not a commit, so nothing shows
//! in `git log --all`) under `refs/portal/checkpoints/<thread>/<turn>-start|-end`. Built in a
//! copy of the index, so HEAD, the branch and the user's own index are never touched.

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use ts_rs::TS;

use super::git_status::{diff_files, is_repo, GitFileChange};
use crate::domains::projects::move_lock;
use crate::process_ext::NoWindowExt;

/// A turn waits this long for its start checkpoint at most. Below the 10 s the Coder waits
/// for a Retry's or Edit's prepare step.
const TIMEOUT: Duration = Duration::from_secs(8);
/// A revert is not waited on by a turn, and half of one is worse than a slow one.
const REVERT_TIMEOUT: Duration = Duration::from_secs(120);
/// Untracked files past these are left out (size) or stop the checkpoint (count): they are
/// build output nobody ignored.
const MAX_UNTRACKED_BYTES: u64 = 5 * 1024 * 1024;
const MAX_UNTRACKED_FILES: usize = 2_000;
const REFS: &str = "refs/portal/checkpoints";

#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub tree: String,
    /// When the snapshot began, RFC 3339.
    pub at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/coder/generated/")]
pub struct RevertResult {
    /// Paths back as they were before the turn.
    pub reverted: Vec<String>,
    /// Paths the turn changed that were left alone.
    pub skipped: Vec<SkippedFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/coder/generated/")]
pub struct SkippedFile {
    pub path: String,
    pub reason: String,
}

/// One writer per workspace, so a checkpoint never sees half a revert.
fn workspace_lock(root: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: LazyLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(Default::default);
    let mut locks = LOCKS.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(locks.entry(root.to_string()).or_default())
}

async fn within<T>(limit: Duration, what: &str, work: impl Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(limit, work)
        .await
        .unwrap_or_else(|_| Err(format!("{what} took longer than {} s", limit.as_secs())))
}

/// The working tree now, tracked and untracked files. `None` when `root` is not a git repo.
pub async fn snapshot(root: &str) -> Result<Option<Snapshot>, String> {
    if !is_repo(root) {
        return Ok(None);
    }
    let at = Utc::now().to_rfc3339();
    let tree = within(TIMEOUT, "the git checkpoint", async {
        let _only = workspace_lock(root).lock_owned().await;
        write_tree(root).await
    })
    .await?;
    Ok(Some(Snapshot { tree, at }))
}

/// Keeps `tree` from git's garbage collection, as one end of `turn`. Drops the refs of the
/// turn `keep` turns back, which the thread's state has forgotten by now.
pub async fn save(root: &str, thread_id: &str, turn: u32, end: bool, tree: &str, keep: u32) -> Result<(), String> {
    let dir = ref_dir(thread_id)?;
    let side = if end { "end" } else { "start" };
    within(TIMEOUT, "saving the git checkpoint", async {
        git(root, None, &["update-ref", &format!("{dir}/{turn}-{side}"), tree], None).await?;
        match turn.checked_sub(keep) {
            Some(old) => delete_matching(root, &[format!("{dir}/{old}-start"), format!("{dir}/{old}-end")]).await,
            None => Ok(()),
        }
    })
    .await
}

/// Drop every checkpoint of a deleted thread.
pub async fn delete_refs(root: &str, thread_id: &str) -> Result<(), String> {
    if !is_repo(root) {
        return Ok(());
    }
    let dir = ref_dir(thread_id)?;
    within(TIMEOUT, "deleting the git checkpoints", delete_matching(root, &[dir])).await
}

/// What changed from `start` to `end`, or to the working tree now for a turn still open.
pub async fn changes(root: &str, start: &str, end: Option<&str>) -> Result<Vec<GitFileChange>, String> {
    let end = match end {
        Some(tree) => tree.to_string(),
        None => snapshot(root).await?.ok_or("The workspace is not a git repository.")?.tree,
    };
    let (root, start) = (root.to_string(), start.to_string());
    tokio::task::spawn_blocking(move || diff_files(&root, &[&start, &end])).await.map_err(|e| e.to_string())?
}

/// Puts back the files that changed from `start` to `end`. Anything that is not exactly as
/// `end` left it, or that cannot be put back without touching something else, is skipped and
/// listed: other sessions work in the same folder. `still_allowed` is asked once the
/// workspace is locked, when no turn can start on it before the files are back.
pub async fn revert(
    root: &str,
    start: &str,
    end: &str,
    began: DateTime<Utc>,
    still_allowed: impl Future<Output = Result<(), String>>,
) -> Result<RevertResult, String> {
    if !is_repo(root) {
        return Err("The workspace is not a git repository.".into());
    }
    within(REVERT_TIMEOUT, "the revert", async {
        let _only = workspace_lock(root).lock_owned().await;
        still_allowed.await?;
        revert_locked(root, start, end, began).await
    })
    .await
}

async fn revert_locked(root: &str, start: &str, end: &str, began: DateTime<Utc>) -> Result<RevertResult, String> {
    let now = write_tree(root).await?;
    let turn = changed(root, start, end).await?;
    let since: HashSet<String> = changed(root, end, &now).await?.into_iter().map(|c| c.path).collect();
    let differs: HashSet<String> = changed(root, start, &now).await?.into_iter().map(|c| c.path).collect();

    let mut out = RevertResult::default();
    let (mut added, mut lost) = (Vec::new(), Vec::new());
    for c in turn {
        let skip = |reason: &str| SkippedFile { path: c.path.clone(), reason: reason.into() };
        if !differs.contains(&c.path) {
            continue; // Already as it was before the turn.
        }
        if c.submodule {
            out.skipped.push(skip("it is a submodule"));
        } else if since.contains(&c.path) {
            out.skipped.push(skip("it was edited after the turn"));
        } else if c.new {
            added.push(c);
        } else {
            lost.push(c);
        }
    }

    // Added files go first: one may sit where a deleted file or folder has to come back.
    for c in added {
        match remove_added(Path::new(root), &c.path, began) {
            Ok(()) => out.reverted.push(c.path),
            Err(reason) => out.skipped.push(SkippedFile { path: c.path, reason }),
        }
    }
    let mut back = Vec::new();
    for c in lost {
        match blocked(Path::new(root), &c) {
            Some(reason) => out.skipped.push(SkippedFile { path: c.path, reason }),
            None => back.push(c.path),
        }
    }
    if !back.is_empty() {
        let index = TempIndex::new();
        git(root, Some(&index), &["read-tree", start], None).await?;
        let checkout = git(root, Some(&index), &["checkout-index", "-f", "-z", "--stdin"], Some(nul_list(&back))).await;
        // git goes on past a file it cannot write (one another program holds open), so look.
        let failed: HashSet<String> = match checkout {
            Ok(_) => HashSet::new(),
            Err(e) => {
                eprintln!("coder: revert in {root}: {e}");
                let now = write_tree(root).await?;
                changed(root, start, &now).await?.into_iter().map(|c| c.path).collect()
            }
        };
        for path in back {
            if failed.contains(&path) {
                out.skipped.push(SkippedFile { path, reason: "git could not write it; another program may have it open".into() });
            } else {
                out.reverted.push(path);
            }
        }
    }
    out.reverted.sort();
    out.skipped.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// One path that differs between two trees.
struct Changed {
    path: String,
    /// Absent in the first tree.
    new: bool,
    /// Absent in the second tree.
    gone: bool,
    submodule: bool,
}

async fn changed(root: &str, from: &str, to: &str) -> Result<Vec<Changed>, String> {
    let out = git(root, None, &["diff-tree", "-r", "-z", "--raw", "--no-renames", from, to], None).await?;
    let out = String::from_utf8_lossy(&out);
    let mut fields = out.split('\0');
    let mut list = Vec::new();
    // ":<old mode> <new mode> <old id> <new id> <status>", then the path.
    while let (Some(meta), Some(path)) = (fields.next(), fields.next()) {
        let mut modes = meta.trim_start_matches(':').split(' ');
        let (old, new) = (modes.next().unwrap_or_default(), modes.next().unwrap_or_default());
        list.push(Changed {
            path: path.to_string(),
            new: old == "000000",
            gone: new == "000000",
            submodule: old == "160000" || new == "160000",
        });
    }
    Ok(list)
}


/// Deletes a file the turn added, and the folders it leaves empty.
fn remove_added(root: &Path, path: &str, began: DateTime<Utc>) -> Result<(), String> {
    let file = root.join(path);
    let meta = file.symlink_metadata().map_err(|e| e.to_string())?;
    // A file can also turn up in the second tree only because it was ignored, too large or
    // locked when the first was taken. Deleting it would lose something the turn did not make.
    if !meta.created().is_ok_and(|t| DateTime::<Utc>::from(t) >= began) {
        return Err("it was there before the turn".into());
    }
    std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    // `remove_dir` refuses a folder that still holds something.
    for dir in file.ancestors().skip(1).take_while(|d| *d != root) {
        if std::fs::remove_dir(dir).is_err() {
            break;
        }
    }
    Ok(())
}

/// Why git must not write `c` back: `checkout-index -f` deletes whatever is in its way, a
/// whole folder included.
fn blocked(root: &Path, c: &Changed) -> Option<String> {
    let file = root.join(&c.path);
    let there = file.symlink_metadata().ok();
    let parent_is_not_a_folder = file
        .ancestors()
        .skip(1)
        .take_while(|d| *d != root)
        .any(|d| d.symlink_metadata().is_ok_and(|m| !m.is_dir()));
    (parent_is_not_a_folder || there.as_ref().is_some_and(|m| m.is_dir()) || (c.gone && there.is_some()))
        .then(|| "something else is in its place now".into())
}

/// The working tree as a tree object, through a copy of the index so that git only re-reads
/// files whose size or time moved. The caller holds the workspace lock.
async fn write_tree(root: &str) -> Result<String, String> {
    let index = TempIndex::new();
    let real = git(root, None, &["rev-parse", "--git-path", "index"], None).await?;
    let real = Path::new(root).join(String::from_utf8_lossy(&real).trim());
    if real.exists() {
        copy_index(&real, &index.0).map_err(|e| format!("copying the git index failed: {e}"))?;
    }
    let untracked = git(root, Some(&index), &["ls-files", "--others", "--exclude-standard", "-z"], None).await?;
    let untracked = String::from_utf8_lossy(&untracked);
    let files: Vec<&str> = untracked.split('\0').filter(|p| !p.is_empty()).collect();
    if files.len() > MAX_UNTRACKED_FILES {
        return Err(format!("{} untracked files are too many to checkpoint; add the folder to .gitignore", files.len()));
    }
    // A name ending in '/' is another repository inside this one.
    let files: Vec<&str> = files.into_iter().filter(|p| !p.ends_with('/') && can_add(&Path::new(root).join(p))).collect();

    git(root, Some(&index), &["add", "-u"], None).await?;
    if !files.is_empty() {
        let add = ["--literal-pathspecs", "add", "--pathspec-from-file=-", "--pathspec-file-nul"];
        git(root, Some(&index), &add, Some(nul_list(&files))).await?;
    }
    let tree = git(root, Some(&index), &["write-tree"], None).await?;
    Ok(String::from_utf8_lossy(&tree).trim().to_string())
}

/// Small enough, and readable: one file git cannot open would fail them all.
fn can_add(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.len() <= MAX_UNTRACKED_BYTES) && std::fs::File::open(path).is_ok()
}

/// Git re-reads an entry whose file is as new as the index itself, so the copy keeps the
/// original's time: a newer one would hide an edit made in the same instant.
fn copy_index(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::copy(from, to)?;
    let modified = std::fs::metadata(from)?.modified()?;
    std::fs::File::options().write(true).open(to)?.set_modified(modified)
}

/// A throwaway `GIT_INDEX_FILE`.
struct TempIndex(PathBuf);

impl TempIndex {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("portal-index-{}", uuid::Uuid::new_v4())))
    }
}

impl Drop for TempIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        // Left behind when a timeout kills git.
        let _ = std::fs::remove_file(self.0.with_extension("lock"));
    }
}

fn ref_dir(thread_id: &str) -> Result<String, String> {
    let safe = !thread_id.is_empty() && thread_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    safe.then(|| format!("{REFS}/{thread_id}")).ok_or_else(|| format!("'{thread_id}' cannot name a git ref"))
}

/// Deletes the refs `patterns` name, or the ones under them.
async fn delete_matching(root: &str, patterns: &[String]) -> Result<(), String> {
    let mut list = vec!["for-each-ref", "--format=delete %(refname)"];
    list.extend(patterns.iter().map(String::as_str));
    let commands = git(root, None, &list, None).await?;
    if commands.is_empty() {
        return Ok(());
    }
    git(root, None, &["update-ref", "--stdin"], Some(commands)).await.map(|_| ())
}

fn nul_list<S: AsRef<str>>(paths: &[S]) -> Vec<u8> {
    paths.iter().flat_map(|p| p.as_ref().bytes().chain([0])).collect()
}

/// Runs git in `root`, killed if the caller's timeout drops it.
async fn git(root: &str, index: Option<&TempIndex>, args: &[&str], stdin: Option<Vec<u8>>) -> Result<Vec<u8>, String> {
    super::tools::reject_unc(root)?;
    move_lock::ensure_unlocked(Path::new(root))?;
    let mut cmd = tokio::process::Command::new("git");
    cmd.no_window()
        // No hook, no file-system monitor, no refusal over line endings, whatever the repo sets.
        .args(["-c", "core.fsmonitor=", "-c", "core.hooksPath=/dev/null", "-c", "core.safecrlf=false"])
        .args(args)
        .current_dir(root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        // Set by git for a hook, and inherited when a hook is what relaunched Portal.
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(index) = index {
        cmd.env("GIT_INDEX_FILE", &index.0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Failed to run git: {e}"))?;
    let pipe = child.stdin.take();
    let feed = async move {
        if let (Some(mut pipe), Some(bytes)) = (pipe, stdin) {
            // A git that stops early says why on stderr.
            let _ = pipe.write_all(&bytes).await;
        }
    };
    let (_, out) = tokio::join!(feed, child.wait_with_output());
    let out = out.map_err(|e| format!("Failed to run git: {e}"))?;
    if !out.status.success() {
        return Err(format!("git {}: {}", args[0], String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(out.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Repo(tempfile::TempDir);

    impl Repo {
        fn new() -> Self {
            let repo = Self(tempfile::tempdir().unwrap());
            repo.git(&["init", "-q", "-b", "main"]);
            for (k, v) in [("user.email", "t@example.com"), ("user.name", "t"), ("core.autocrlf", "false")] {
                repo.git(&["config", k, v]);
            }
            repo.write("keep.txt", "one\ntwo\n");
            repo.write("gone.txt", "to delete\n");
            repo.git(&["add", "."]);
            repo.git(&["commit", "-qm", "first"]);
            repo
        }
        fn root(&self) -> &str {
            self.0.path().to_str().unwrap()
        }
        fn git(&self, args: &[&str]) -> String {
            let out = std::process::Command::new("git").args(args).current_dir(self.0.path()).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).into_owned()
        }
        fn write(&self, path: &str, text: &str) {
            let file = self.0.path().join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        fn read(&self, path: &str) -> Option<String> {
            fs::read_to_string(self.0.path().join(path)).ok()
        }
        fn rm(&self, path: &str) {
            fs::remove_file(self.0.path().join(path)).unwrap();
        }
        async fn snap(&self) -> Snapshot {
            snapshot(self.root()).await.unwrap().unwrap()
        }
        async fn revert(&self, start: &Snapshot, end: &Snapshot) -> RevertResult {
            let began = DateTime::parse_from_rfc3339(&start.at).unwrap().to_utc();
            revert(self.root(), &start.tree, &end.tree, began, async { Ok(()) }).await.unwrap()
        }
        async fn diff(&self, start: &Snapshot, end: Option<&Snapshot>) -> Vec<(String, String)> {
            let files = changes(self.root(), &start.tree, end.map(|s| s.tree.as_str())).await.unwrap();
            files.into_iter().map(|c| (c.path, c.status)).collect()
        }
        /// HEAD, the index's entries, and every ref.
        fn untouchable(&self) -> String {
            self.git(&["rev-parse", "HEAD"]) + &self.git(&["ls-files", "-s"]) + &self.git(&["for-each-ref"])
        }
    }

    fn strs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[tokio::test]
    async fn a_turn_shows_its_own_changes_and_reverts_them() {
        let r = Repo::new();
        // Work in progress from before the turn, staged, unstaged and untracked.
        r.write("staged.txt", "staged\n");
        r.git(&["add", "staged.txt"]);
        r.write("keep.txt", "one\nmine\n");
        r.write("note.md", "untracked\n");
        let before = r.untouchable();
        let start = r.snap().await;

        r.write("keep.txt", "one\nmine\nagent\n");
        r.rm("gone.txt");
        r.write("new dir/added ü.txt", "hello\n");
        r.write("note.md", "untracked, then edited\n");
        assert_eq!(r.diff(&start, None).await.len(), 4, "a turn still open diffs against the working tree");
        let end = r.snap().await;
        assert_eq!(
            r.diff(&start, Some(&end)).await,
            strs(&[("gone.txt", "deleted"), ("keep.txt", "modified"), ("new dir/added ü.txt", "added"), ("note.md", "modified")])
        );

        let got = r.revert(&start, &end).await;
        assert_eq!(got.reverted, ["gone.txt", "keep.txt", "new dir/added ü.txt", "note.md"]);
        assert_eq!(got.skipped, []);
        assert_eq!(r.read("keep.txt").unwrap(), "one\nmine\n", "the edit from before the turn is still there");
        assert_eq!(r.read("gone.txt").unwrap(), "to delete\n");
        assert_eq!(r.read("note.md").unwrap(), "untracked\n");
        assert!(!r.0.path().join("new dir").exists());
        assert_eq!(r.snap().await.tree, start.tree);
        assert_eq!(r.untouchable(), before, "HEAD, the index and the refs never moved");

        assert_eq!(r.revert(&start, &end).await, RevertResult::default(), "nothing left to revert");
    }

    #[tokio::test]
    async fn a_file_edited_after_the_turn_is_left_alone() {
        let r = Repo::new();
        let start = r.snap().await;
        r.write("keep.txt", "agent\n");
        r.write("new.txt", "agent\n");
        r.write("other.txt", "agent\n");
        r.rm("gone.txt");
        let end = r.snap().await;
        r.write("keep.txt", "someone else\n");
        r.write("new.txt", "someone else\n");
        r.write("gone.txt", "someone else\n");

        let got = r.revert(&start, &end).await;
        assert_eq!(got.reverted, ["other.txt"]);
        let skipped: Vec<_> = got.skipped.iter().map(|s| (s.path.as_str(), s.reason.as_str())).collect();
        let edited = "it was edited after the turn";
        assert_eq!(skipped, [("gone.txt", edited), ("keep.txt", edited), ("new.txt", edited)]);
        for path in ["keep.txt", "new.txt", "gone.txt"] {
            assert_eq!(r.read(path).unwrap(), "someone else\n");
        }
    }

    #[tokio::test]
    async fn revert_never_deletes_a_file_the_turn_did_not_make() {
        let r = Repo::new();
        r.write(".gitignore", "secret.txt\n");
        r.write("secret.txt", "mine\n");
        r.write("big.bin", &"x".repeat(MAX_UNTRACKED_BYTES as usize + 1));
        tokio::time::sleep(Duration::from_millis(20)).await;
        let start = r.snap().await;
        // Both now look added: one is no longer ignored, the other no longer too large.
        r.rm(".gitignore");
        r.write("big.bin", "small\n");
        let end = r.snap().await;

        let got = r.revert(&start, &end).await;
        assert_eq!(got.reverted, [".gitignore"]);
        assert_eq!(got.skipped.iter().map(|s| s.path.as_str()).collect::<Vec<_>>(), ["big.bin", "secret.txt"]);
        assert_eq!(r.read("secret.txt").unwrap(), "mine\n");
        assert_eq!(r.read("big.bin").unwrap(), "small\n");
    }

    #[tokio::test]
    async fn revert_does_not_clear_what_took_a_files_place() {
        let r = Repo::new();
        r.write("dir/inner.txt", "inner\n");
        let start = r.snap().await;
        r.rm("gone.txt");
        r.rm("dir/inner.txt");
        fs::remove_dir(r.0.path().join("dir")).unwrap();
        let end = r.snap().await;
        // A folder where a file was, and a file where a folder was. Ignored, so no tree has them.
        fs::write(r.0.path().join(".git/info/exclude"), "gone.txt/\ndir\n").unwrap();
        r.write("gone.txt/precious.txt", "keep me\n");
        r.write("dir", "keep me too\n");

        let got = r.revert(&start, &end).await;
        assert_eq!(got.reverted, Vec::<String>::new());
        assert_eq!(got.skipped.len(), 2);
        assert_eq!(r.read("gone.txt/precious.txt").unwrap(), "keep me\n");
        assert_eq!(r.read("dir").unwrap(), "keep me too\n");
    }

    #[tokio::test]
    async fn a_file_replaced_by_a_folder_comes_back() {
        let r = Repo::new();
        let start = r.snap().await;
        r.rm("gone.txt");
        r.write("gone.txt/child.txt", "agent\n");
        let end = r.snap().await;
        let got = r.revert(&start, &end).await;
        assert_eq!(got.skipped, []);
        assert_eq!(r.read("gone.txt").unwrap(), "to delete\n");
    }

    #[tokio::test]
    async fn revert_asks_before_it_writes() {
        let r = Repo::new();
        let start = r.snap().await;
        r.write("keep.txt", "agent\n");
        let end = r.snap().await;
        let busy = revert(r.root(), &start.tree, &end.tree, Utc::now(), async { Err("busy".into()) }).await;
        assert_eq!(busy, Err("busy".into()));
        assert_eq!(r.read("keep.txt").unwrap(), "agent\n");
    }

    #[tokio::test]
    async fn an_edit_too_quick_for_the_index_to_notice_is_seen() {
        let r = Repo::new();
        // Same size, right after git wrote the index.
        r.write("keep.txt", "one\nTWO\n");
        assert_eq!(r.diff(&Snapshot { tree: "HEAD".into(), at: String::new() }, None).await, strs(&[("keep.txt", "modified")]));
    }

    #[tokio::test]
    async fn refs_are_saved_pruned_and_deleted() {
        let r = Repo::new();
        let tree = r.snap().await.tree;
        for turn in 1..=3 {
            for end in [false, true] {
                save(r.root(), "t-1", turn, end, &tree, 2).await.unwrap();
            }
        }
        save(r.root(), "t-10", 1, false, &tree, 2).await.unwrap();
        let refs = || r.git(&["for-each-ref", "--format=%(refname)", REFS]);
        let of = |turn: u32| format!("{REFS}/t-1/{turn}-end\n{REFS}/t-1/{turn}-start\n");
        assert_eq!(refs(), of(2) + &of(3) + &format!("{REFS}/t-10/1-start\n"), "turn 1 is past the 2 kept");
        assert!(!r.git(&["log", "--all", "--format=%d"]).contains("portal"));
        delete_refs(r.root(), "t-1").await.unwrap();
        assert_eq!(refs(), format!("{REFS}/t-10/1-start\n"));
        delete_refs(r.root(), "t-1").await.unwrap();
        assert!(save(r.root(), "../heads/main", 1, false, &tree, 2).await.is_err());
    }

    #[tokio::test]
    async fn no_commits_yet_no_repo_and_too_many_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        assert_eq!(snapshot(root).await, Ok(None));
        let git = |args: &[&str]| std::process::Command::new("git").args(args).current_dir(root).output().unwrap();
        git(&["init", "-q"]);
        fs::write(dir.path().join("a.txt"), "a\n").unwrap();
        let tree = snapshot(root).await.unwrap().unwrap().tree;
        assert_eq!(String::from_utf8_lossy(&git(&["ls-tree", "--name-only", &tree]).stdout), "a.txt\n");
        for i in 0..=MAX_UNTRACKED_FILES {
            fs::write(dir.path().join(format!("{i}.tmp")), "").unwrap();
        }
        assert!(snapshot(root).await.unwrap_err().contains("too many"));
    }
}
