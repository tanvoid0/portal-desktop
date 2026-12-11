//! Linked git worktrees that can go: nothing uncommitted, the branch is
//! already in the default branch, git has not touched the worktree for a day,
//! and it is neither on the default branch itself nor one Portal's own fan-out
//! manages. Anything else is listed as kept, with the reason, so it is clear
//! why a folder was not offered.
//!
//! Removal is permanent by nature (ignored files such as `.env` and
//! `node_modules` are not in git and cannot be restored), so it never uses the
//! Recycle Bin. Branches are never deleted.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::discovery::{self, list_worktrees, Worktree};
use super::known_caches::fast_dir_size;
use super::util::{
    self, git, git_raw, lexical_join, norm, par_map, processes, remember_protected,
    remembered_protected, within, ProcInfo,
};
use super::{
    CleanedItem, DevCleaner, DevCleanerGroup, DevCleanerItem, DevCleanerScanContext,
    DevCleanerWalkHooks, FailedCleanItem,
};
use crate::domains::disk::classify::{is_protected, Risk};
use crate::{log_info, log_warn};

const ID: &str = "git_worktrees";
const LABEL: &str = "Git worktrees";
const KIND: &str = "worktree";
/// Listed so the reason is visible, but never selectable or removable.
const KEPT_KIND: &str = "worktree-kept";

/// A worktree git has touched more recently than this may be in use.
const IDLE: Duration = Duration::from_secs(24 * 3600);
/// Folder Portal's fan-out puts its own worktrees in, inside the repository.
const APP_MANAGED_DIR: &str = ".portal-worktrees";

const QUICK: Duration = Duration::from_secs(60);
/// Removing a worktree with a full `node_modules` can take a while.
const REMOVE_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// Ignored folders a toolchain recreates; not worth naming in the reason.
const REGENERABLE: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    ".svelte-kit",
    ".next",
    ".nuxt",
    ".turbo",
    ".parcel-cache",
    ".angular",
    ".cache",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
];

pub struct GitWorktreesCleaner;

impl DevCleaner for GitWorktreesCleaner {
    fn id(&self) -> &'static str {
        ID
    }

    fn label(&self) -> &'static str {
        LABEL
    }

    fn needs_roots(&self) -> bool {
        true
    }

    fn roots_hint(&self) -> &'static str {
        "Pick a folder to look for git repositories and their worktrees"
    }

    fn scan(
        &self,
        ctx: &DevCleanerScanContext,
        hooks: Option<&DevCleanerWalkHooks<'_>>,
    ) -> Result<DevCleanerGroup, String> {
        self.scan_at(ctx, hooks, SystemTime::now())
    }

    fn clean(
        &self,
        items: &[DevCleanerItem],
        _permanent: bool,
    ) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
        clean_with(
            items,
            &processes(),
            SystemTime::now(),
            remembered_protected().as_deref(),
        )
    }
}

impl GitWorktreesCleaner {
    /// `scan` as of `now`, so a test does not have to wait a day.
    fn scan_at(
        &self,
        ctx: &DevCleanerScanContext,
        hooks: Option<&DevCleanerWalkHooks<'_>>,
        now: SystemTime,
    ) -> Result<DevCleanerGroup, String> {
        if !util::git_available() {
            return Ok(group(
                Some("git is not installed or not on PATH".into()),
                vec![],
            ));
        }
        // `clean` gets no scan context: it uses the list this scan saw.
        remember_protected(&ctx.extra_protected);
        let found = discovery::discover(&ctx.roots, &ctx.extra_protected, hooks)?;
        let items = scan_repos(&found.repos, &processes(), now);
        Ok(group(None, items))
    }
}

/// `protected` is the user's list from the last scan; None when no scan has run
/// in this process, in which case nothing is removed.
fn clean_with(
    items: &[DevCleanerItem],
    procs: &[ProcInfo],
    now: SystemTime,
    protected: Option<&[String]>,
) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
    let mut cleaned = Vec::new();
    let mut failed = Vec::new();
    for item in items {
        match remove_worktree(Path::new(&item.path), &item.kind, procs, now, protected) {
            Ok(size_bytes) => cleaned.push(CleanedItem {
                path: item.path.clone(),
                kind: item.kind.clone(),
                size_bytes,
            }),
            Err(error) => {
                log_warn!("DiskCleaner", "worktree {} not removed: {error}", item.path);
                failed.push(FailedCleanItem {
                    path: item.path.clone(),
                    kind: item.kind.clone(),
                    error,
                });
            }
        }
    }
    (cleaned, failed)
}

fn group(unavailable: Option<String>, items: Vec<DevCleanerItem>) -> DevCleanerGroup {
    DevCleanerGroup {
        cleaner_id: ID.into(),
        label: LABEL.into(),
        available: unavailable.is_none(),
        unavailable_reason: unavailable,
        // Kept worktrees are shown, not reclaimable.
        total_bytes: items
            .iter()
            .filter(|i| i.risk != Risk::Danger)
            .map(|i| i.size_bytes)
            .sum(),
        items,
    }
}

// ── Repository facts ────────────────────────────────────────────────────────

struct Repo {
    main: PathBuf,
    default_name: Option<String>,
    /// Existing refs of the default branch (local and `origin/`) to compare with.
    default_refs: Vec<String>,
}

fn ref_exists(dir: &Path, name: &str) -> bool {
    git_raw(dir, &["rev-parse", "--verify", "--quiet", name], QUICK)
        .map(|o| o.success)
        .unwrap_or(false)
}

/// origin/HEAD, else main or master, else whatever the main worktree has out.
fn default_branch_name(dir: &Path, main_branch: Option<&str>) -> Option<String> {
    if let Ok(s) = git(
        dir,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    ) {
        if let Some(n) = s.trim().strip_prefix("origin/").filter(|n| !n.is_empty()) {
            return Some(n.to_string());
        }
    }
    ["main", "master"]
        .into_iter()
        .find(|n| {
            ref_exists(dir, &format!("refs/heads/{n}"))
                || ref_exists(dir, &format!("refs/remotes/origin/{n}"))
        })
        .map(str::to_string)
        .or_else(|| main_branch.map(str::to_string))
}

fn repo_for(main: &Worktree) -> Repo {
    let default_name = default_branch_name(&main.path, main.branch.as_deref());
    let default_refs = default_name
        .iter()
        .flat_map(|n| {
            [
                format!("refs/heads/{n}"),
                format!("refs/remotes/origin/{n}"),
            ]
        })
        .filter(|r| ref_exists(&main.path, r))
        .collect();
    Repo {
        main: main.path.clone(),
        default_name,
        default_refs,
    }
}

/// True if every commit of `branch` is already in one of the default refs:
/// reachable from it, or (rebased / cherry-picked) with an equal patch there.
fn is_merged(dir: &Path, branch: &str, default_refs: &[String]) -> Result<bool, String> {
    let tip = format!("refs/heads/{branch}");
    for d in default_refs {
        let o = git_raw(dir, &["merge-base", "--is-ancestor", &tip, d], QUICK)?;
        match o.code {
            Some(0) => return Ok(true),
            Some(1) => {}
            _ => return Err(o.message("git merge-base failed")),
        }
    }
    for d in default_refs {
        let o = git_raw(dir, &["cherry", d, &tip], QUICK)?;
        if !o.success {
            return Err(o.message("git cherry failed"));
        }
        if !o.stdout.lines().any(|l| l.starts_with('+')) {
            return Ok(true);
        }
    }
    Ok(false)
}

struct Status {
    /// Entries that are modified, staged, deleted or untracked and not ignored.
    dirty: usize,
    /// Ignored paths, folders collapsed (`node_modules/`).
    ignored: Vec<String>,
}

fn parse_status(z: &str) -> Status {
    let mut st = Status {
        dirty: 0,
        ignored: vec![],
    };
    let mut parts = z.split('\0');
    while let Some(e) = parts.next() {
        let (Some(xy), Some(path)) = (e.get(..2), e.get(3..)) else {
            continue;
        };
        if xy == "!!" {
            st.ignored.push(path.to_string());
        } else {
            st.dirty += 1;
            // A rename or copy is followed by its source path.
            if xy.contains('R') || xy.contains('C') {
                parts.next();
            }
        }
    }
    st
}

fn is_env_file(path: &str) -> bool {
    if path.ends_with('/') {
        return false;
    }
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    let templates = ["example", "sample", "template", "dist", "tpl", "defaults"];
    (name == ".env" || name.starts_with(".env."))
        && !templates.iter().any(|t| name.ends_with(&format!(".{t}")))
}

// ── Assessment ──────────────────────────────────────────────────────────────

enum Assessment {
    Removable {
        branch: String,
        default_name: String,
        idle: Duration,
        env_files: Vec<String>,
        other_ignored: Vec<String>,
    },
    Kept(String),
}

/// Worktrees Portal's own fan-out creates, uses and removes itself.
fn is_app_managed(path: &Path) -> bool {
    path.components()
        .any(|c| c.as_os_str().eq_ignore_ascii_case(APP_MANAGED_DIR))
}

/// Is `branch` the one every other branch is compared with? The detected default
/// plus the conventional names, whatever git was able to detect.
fn is_default_branch(branch: &str, repo: &Repo) -> bool {
    repo.default_name.as_deref() == Some(branch) || ["main", "master"].contains(&branch)
}

/// The git dir of a linked worktree, from the `gitdir:` line of its `.git` file.
fn git_dir_of(wt: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(wt.join(".git")).ok()?;
    let rel = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim();
    Some(lexical_join(wt, Path::new(rel)))
}

/// When git last worked in the worktree: the newer of its `index` and `HEAD`.
fn last_used(wt: &Path) -> Option<SystemTime> {
    let dir = git_dir_of(wt)?;
    ["index", "HEAD"]
        .iter()
        .filter_map(|f| std::fs::metadata(dir.join(f)).ok()?.modified().ok())
        .max()
}

fn ago(d: Duration) -> String {
    let hours = d.as_secs() / 3600;
    match hours {
        0 => "under an hour".into(),
        1..=47 => format!("{hours} hour{}", if hours == 1 { "" } else { "s" }),
        _ => format!("{} days", hours / 24),
    }
}

/// Decides, from the repository as it is right now, whether `wt` may be removed.
/// Used by the scan and again by `clean`, which cannot trust a scan's result.
fn assess(wt: &Worktree, repo: &Repo, procs: &[ProcInfo], now: SystemTime) -> Assessment {
    use Assessment::Kept;
    if let Some(reason) = &wt.locked {
        let why = if reason.is_empty() {
            String::new()
        } else {
            format!(" ({reason})")
        };
        return Kept(format!("locked{why}; unlock it with git first"));
    }
    if wt.bare {
        return Kept("bare repository".into());
    }
    let Some(branch) = wt.branch.as_deref() else {
        return Kept("detached HEAD: its commits may exist nowhere else".into());
    };
    // Merged into itself, so the merge test below would call it removable.
    if is_default_branch(branch, repo) {
        return Kept(format!(
            "it is on {branch}, the default branch, which is never removed here"
        ));
    }
    if let Some(p) = procs.iter().find(|p| p.is_inside(&wt.path)) {
        return Kept(format!(
            "in use: {} (pid {}) is running here; close it first",
            p.name, p.pid
        ));
    }
    let idle = match last_used(&wt.path) {
        None => return Kept("could not tell when git last used it".into()),
        // A time in the future (clock change) counts as just used.
        Some(t) => now.duration_since(t).unwrap_or_default(),
    };
    if idle < IDLE {
        return Kept(format!(
            "git used it {} ago; it is offered once it has been idle for 24 hours",
            ago(idle)
        ));
    }
    let status = match git(
        &wt.path,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--ignored",
            "--untracked-files=normal",
        ],
    ) {
        Ok(s) => parse_status(&s),
        Err(e) => return Kept(format!("could not read git status: {e}")),
    };
    if status.dirty > 0 {
        let s = if status.dirty == 1 { "" } else { "s" };
        return Kept(format!(
            "{} uncommitted or untracked change{s}; commit or discard them first",
            status.dirty
        ));
    }
    let Some(default_name) = repo
        .default_name
        .as_deref()
        .filter(|_| !repo.default_refs.is_empty())
    else {
        return Kept("no default branch found to compare with".into());
    };
    match is_merged(&wt.path, branch, &repo.default_refs) {
        Ok(true) => {}
        Ok(false) => {
            return Kept(format!(
                "branch {branch} has commits that are not in {default_name} yet"
            ))
        }
        Err(e) => return Kept(format!("could not compare with {default_name}: {e}")),
    }
    let env_files = status
        .ignored
        .iter()
        .filter(|p| is_env_file(p))
        .cloned()
        .collect();
    let other_ignored = status
        .ignored
        .iter()
        .filter(|p| !is_env_file(p))
        .filter(|p| {
            let top = p.trim_end_matches('/').rsplit('/').next().unwrap_or(p);
            !REGENERABLE.contains(&top)
        })
        .cloned()
        .collect();
    Assessment::Removable {
        branch: branch.to_string(),
        default_name: default_name.to_string(),
        idle,
        env_files,
        other_ignored,
    }
}

fn names(list: &[String]) -> String {
    let shown: Vec<&str> = list.iter().take(4).map(String::as_str).collect();
    let more = list.len().saturating_sub(shown.len());
    if more > 0 {
        format!("{} and {more} more", shown.join(", "))
    } else {
        shown.join(", ")
    }
}

fn item_for(wt: &Worktree, repo: &Repo, verdict: Assessment, size_bytes: u64) -> DevCleanerItem {
    let (kind, risk, reason) = match verdict {
        Assessment::Kept(why) => (KEPT_KIND, Risk::Danger, format!("Kept: {why}")),
        Assessment::Removable {
            branch,
            default_name,
            idle,
            env_files,
            other_ignored,
        } => {
            let mut reason = format!(
                "Branch {branch} is merged into {default_name}, nothing is uncommitted and git has not used it for {}. \
                 Deleted for good, not to the Recycle Bin, along with git-ignored files such as node_modules.",
                ago(idle)
            );
            if !env_files.is_empty() {
                reason += &format!(
                    " Contains .env files that go with it: {}.",
                    names(&env_files)
                );
            }
            if !other_ignored.is_empty() {
                reason += &format!(" Other ignored files: {}.", names(&other_ignored));
            }
            reason += " The branch itself is kept.";
            (KIND, Risk::Review, reason)
        }
    };
    let path = wt.path.to_string_lossy().into_owned();
    DevCleanerItem {
        id: format!("{ID}:{path}"),
        cleaner_id: ID.into(),
        path,
        kind: kind.into(),
        reason,
        size_bytes,
        file_count: 0,
        risk,
        group_label: Some(repo.main.to_string_lossy().into_owned()),
    }
}

/// Every linked worktree of every repository, assessed. Removable ones first.
fn scan_repos(repos: &[PathBuf], procs: &[ProcInfo], now: SystemTime) -> Vec<DevCleanerItem> {
    let lists = par_map(repos, 6, |anchor| list_worktrees(anchor));

    let mut known: Vec<Repo> = Vec::new();
    let mut jobs: Vec<(usize, Worktree)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for list in lists {
        let Ok(list) = list else { continue };
        let Some(main) = list.first() else { continue };
        if !seen.insert(norm(&main.path)) {
            continue; // reached through another checkout of the same repository
        }
        known.push(repo_for(main));
        let idx = known.len() - 1;
        for wt in list.into_iter().skip(1) {
            // Portal's fan-out creates and removes its own worktrees.
            if !wt.bare && !wt.prunable && wt.path.is_dir() && !is_app_managed(&wt.path) {
                jobs.push((idx, wt));
            }
        }
    }

    let verdicts = par_map(&jobs, 6, |(idx, wt)| {
        (
            assess(wt, &known[*idx], procs, now),
            fast_dir_size(&wt.path),
        )
    });
    let mut items: Vec<DevCleanerItem> = jobs
        .iter()
        .zip(verdicts)
        .map(|((idx, wt), (verdict, size))| item_for(wt, &known[*idx], verdict, size))
        .collect();
    items.sort_by_key(|i| (i.risk == Risk::Danger, std::cmp::Reverse(i.size_bytes)));
    items
}

// ── Removal ─────────────────────────────────────────────────────────────────

/// Re-checks everything, then removes the worktree and returns its size.
/// `protected` is the user's list from the last scan; None means no scan has
/// run in this process, so it is not known and nothing is removed.
fn remove_worktree(
    path: &Path,
    kind: &str,
    procs: &[ProcInfo],
    now: SystemTime,
    protected: Option<&[String]>,
) -> Result<u64, String> {
    if kind != KIND {
        return Err(if kind == KEPT_KIND {
            "this worktree was kept (uncommitted, unmerged, in use or recently used), so it cannot be removed"
                .into()
        } else {
            format!("not a removable worktree item ({kind})")
        });
    }
    if is_app_managed(path) {
        return Err(format!(
            "this worktree is managed by Portal's fan-out ({APP_MANAGED_DIR}); remove it from there"
        ));
    }
    match protected {
        None => return Err("the folders you protect are not known yet; scan again first".into()),
        // git prints `C:/a/b`; the list holds what the user picked, `C:\a\b`.
        Some(list) if is_protected(&path.components().collect::<PathBuf>(), list) => {
            return Err("this folder is on your protected list, so it is left alone".into())
        }
        Some(_) => {}
    }
    if !path.is_dir() {
        return Err("the folder no longer exists".into());
    }
    if !path.join(".git").is_file() {
        return Err(
            "this is a main checkout (it has its own .git folder), never removed here".into(),
        );
    }
    let list =
        list_worktrees(path).map_err(|e| format!("git could not list the worktrees: {e}"))?;
    let main = list.first().ok_or("git listed no worktrees")?;
    if norm(&main.path) == norm(path) {
        return Err("this is the main worktree, never removed here".into());
    }
    let wt = list
        .iter()
        .find(|w| norm(&w.path) == norm(path))
        .ok_or("git does not list this folder as a worktree")?;
    if let Assessment::Kept(why) = assess(wt, &repo_for(main), procs, now) {
        return Err(format!("no longer safe to remove: {why}"));
    }
    // Before git touches anything: a link in the tree that leaves it may be
    // followed by whatever deletes the tree, `git worktree remove --force` too.
    checked_tree(path)?;

    let bytes = fast_dir_size(path);
    log_info!(
        "DiskCleaner",
        "removing worktree {} ({bytes} bytes)",
        path.display()
    );
    match git_raw(
        &main.path,
        &["worktree", "remove", "--force", &wt.path.to_string_lossy()],
        REMOVE_TIMEOUT,
    ) {
        Ok(o) if o.success => {}
        Ok(o) => log_warn!(
            "DiskCleaner",
            "git worktree remove left {}: {}",
            path.display(),
            o.message("failed")
        ),
        Err(e) => log_warn!("DiskCleaner", "git worktree remove {}: {e}", path.display()),
    }
    // pnpm trees exceed MAX_PATH, where git stops with "Filename too long".
    if path.exists() {
        log_info!(
            "DiskCleaner",
            "{} remains, deleting it directly",
            path.display()
        );
        remove_tree_no_follow(path)?;
    }
    if let Err(e) = git(&main.path, &["worktree", "prune"]) {
        log_warn!(
            "DiskCleaner",
            "git worktree prune in {}: {e}",
            main.path.display()
        );
    }
    if path.exists() {
        return Err("the folder is still there after removal".into());
    }
    Ok(bytes)
}

/// Deletes a folder tree without ever following a link, and refuses to start if
/// any link in it points outside the tree.
fn remove_tree_no_follow(path: &Path) -> Result<(), String> {
    let root = checked_tree(path)?;
    std::fs::remove_dir_all(&root).map_err(|e| format!("could not delete {}: {e}", path.display()))
}

/// The canonical form of `path` once it is known to be a real folder none of
/// whose links leave it; an error says what to look at otherwise.
fn checked_tree(path: &Path) -> Result<PathBuf, String> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.file_type().is_symlink() {
        return Err(format!("{} is a link; not following it", path.display()));
    }
    // On Windows the canonical form is `\\?\...`, which lifts the MAX_PATH limit.
    let root = std::fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if let Some(msg) = find_escaping_link(&root)? {
        return Err(format!("refusing to delete: {msg}"));
    }
    Ok(root)
}

/// The first link under `root` that points outside it (or that is a kind of
/// reparse point we do not understand), described for the user.
fn find_escaping_link(root: &Path) -> Result<Option<String>, String> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let rd = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for entry in rd {
            let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
            let ft = entry
                .file_type()
                .map_err(|e| format!("{}: {e}", entry.path().display()))?;
            let p = entry.path();
            if ft.is_symlink() {
                let target = std::fs::read_link(&p).map_err(|e| format!("{}: {e}", p.display()))?;
                let target = lexical_join(&dir, &target);
                if !within(&target, root) {
                    return Ok(Some(format!(
                        "{} links to {}, outside the worktree",
                        p.display(),
                        target.display()
                    )));
                }
            } else if is_other_reparse_point(&entry) {
                return Ok(Some(format!(
                    "{} is a reparse point of an unknown kind",
                    p.display()
                )));
            } else if ft.is_dir() {
                stack.push(p);
            }
        }
    }
    Ok(None)
}

#[cfg(windows)]
fn is_other_reparse_point(entry: &std::fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    entry
        .metadata()
        .is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
}

#[cfg(not(windows))]
fn is_other_reparse_point(_entry: &std::fs::DirEntry) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::util::make_dir_link;
    use super::*;
    use std::process::Command;

    fn run_git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .current_dir(dir)
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// A repo on `main` with one commit and a `.gitignore` for `.env` and `node_modules`.
    fn repo(root: &Path) -> PathBuf {
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        run_git(&repo, &["init", "-q", "-b", "main"]);
        run_git(&repo, &["config", "user.email", "t@example.com"]);
        run_git(&repo, &["config", "user.name", "t"]);
        run_git(&repo, &["config", "commit.gpgsign", "false"]);
        std::fs::write(repo.join(".gitignore"), ".env\nnode_modules/\n").unwrap();
        std::fs::write(repo.join("a.txt"), "a").unwrap();
        run_git(&repo, &["add", "."]);
        run_git(&repo, &["commit", "-q", "-m", "init"]);
        repo
    }

    fn worktree(repo: &Path, root: &Path, name: &str, extra: &[&str]) -> PathBuf {
        let wt = root.join("wts").join(name);
        let mut args = vec!["worktree", "add", "-q"];
        args.extend_from_slice(extra);
        let wt_str = wt.to_string_lossy().into_owned();
        args.push(&wt_str);
        run_git(repo, &args);
        wt
    }

    fn commit_file(dir: &Path, file: &str) {
        std::fs::write(dir.join(file), file).unwrap();
        run_git(dir, &["add", "."]);
        run_git(dir, &["commit", "-q", "-m", file]);
    }

    /// Two days on, so the worktrees these tests just made count as idle.
    fn later() -> SystemTime {
        SystemTime::now() + Duration::from_secs(2 * 24 * 3600)
    }

    fn scan(root: &Path) -> Vec<DevCleanerItem> {
        scan_with(root, later())
    }

    fn scan_with(root: &Path, now: SystemTime) -> Vec<DevCleanerItem> {
        let ctx = DevCleanerScanContext {
            roots: vec![root.to_string_lossy().into_owned()],
            extra_protected: vec![],
        };
        GitWorktreesCleaner.scan_at(&ctx, None, now).unwrap().items
    }

    fn find<'a>(items: &'a [DevCleanerItem], wt: &Path) -> &'a DevCleanerItem {
        items
            .iter()
            .find(|i| norm(Path::new(&i.path)) == norm(wt))
            .unwrap_or_else(|| panic!("no item for {}", wt.display()))
    }

    /// What `clean_items` hands a cleaner: a bare item with a made-up risk.
    fn as_clean_request(i: &DevCleanerItem) -> DevCleanerItem {
        DevCleanerItem {
            reason: String::new(),
            size_bytes: 0,
            risk: Risk::Safe,
            group_label: None,
            ..i.clone()
        }
    }

    #[test]
    fn offers_only_clean_merged_worktrees() {
        if !util::git_available() {
            eprintln!("git not installed; skipping");
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());

        let merged = worktree(&repo, tmp.path(), "merged", &["-b", "merged"]);
        std::fs::write(merged.join(".env"), "SECRET=1").unwrap();
        std::fs::create_dir_all(merged.join("node_modules/x")).unwrap();
        std::fs::write(merged.join("node_modules/x/i.js"), "x").unwrap();

        let dirty = worktree(&repo, tmp.path(), "dirty", &["-b", "dirty"]);
        std::fs::write(dirty.join("new.txt"), "wip").unwrap();

        let unmerged = worktree(&repo, tmp.path(), "unmerged", &["-b", "unmerged"]);
        commit_file(&unmerged, "work.txt");

        let detached = worktree(&repo, tmp.path(), "detached", &["--detach"]);

        // Same change made on main by cherry-pick: merged by patch, not by ancestry.
        let cherried = worktree(&repo, tmp.path(), "cherried", &["-b", "cherried"]);
        commit_file(&cherried, "picked.txt");
        let sha = run_git(&cherried, &["rev-parse", "HEAD"]);
        run_git(&repo, &["cherry-pick", sha.trim()]);

        let items = scan(tmp.path());
        assert_eq!(
            items.len(),
            5,
            "{:?}",
            items.iter().map(|i| &i.path).collect::<Vec<_>>()
        );

        let m = find(&items, &merged);
        assert!(m.kind == KIND && m.risk == Risk::Review);
        assert!(m.reason.contains(".env"), "{}", m.reason);
        assert!(m.reason.contains("for good"), "{}", m.reason);
        assert!(m.size_bytes > 0);

        let c = find(&items, &cherried);
        assert!(c.kind == KIND && c.risk == Risk::Review);

        for (wt, why) in [
            (&dirty, "uncommitted"),
            (&unmerged, "not in main"),
            (&detached, "detached"),
        ] {
            let i = find(&items, wt);
            assert!(i.kind == KEPT_KIND && i.risk == Risk::Danger);
            assert!(i.reason.contains(why), "{}: {}", wt.display(), i.reason);
        }

        // Kept worktrees are shown but not counted as reclaimable.
        let ctx = DevCleanerScanContext {
            roots: vec![tmp.path().to_string_lossy().into_owned()],
            extra_protected: vec![],
        };
        let g = GitWorktreesCleaner.scan_at(&ctx, None, later()).unwrap();
        let removable: u64 = g
            .items
            .iter()
            .filter(|i| i.kind == KIND)
            .map(|i| i.size_bytes)
            .sum();
        assert_eq!(g.total_bytes, removable);
        assert!(
            g.items.iter().take(2).all(|i| i.kind == KIND),
            "removable items come first"
        );
    }

    #[test]
    fn clean_removes_the_folder_keeps_the_branch_and_refuses_unsafe_items() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let merged = worktree(&repo, tmp.path(), "merged", &["-b", "merged"]);
        std::fs::write(merged.join(".env"), "SECRET=1").unwrap();
        let dirty = worktree(&repo, tmp.path(), "dirty", &["-b", "dirty"]);
        std::fs::write(dirty.join("new.txt"), "wip").unwrap();
        let unmerged = worktree(&repo, tmp.path(), "unmerged", &["-b", "unmerged"]);
        commit_file(&unmerged, "work.txt");

        let items = scan(tmp.path());
        // The UI could hand back a stale "worktree" kind for a worktree that has
        // since become dirty or unmerged: clean must look again.
        let mut requests = vec![
            as_clean_request(find(&items, &merged)),
            as_clean_request(find(&items, &dirty)),
            as_clean_request(find(&items, &unmerged)),
        ];
        requests[1].kind = KIND.into();
        requests[2].kind = KIND.into();
        requests.push(DevCleanerItem {
            path: repo.to_string_lossy().into_owned(),
            kind: KIND.into(),
            ..requests[0].clone()
        });

        let (cleaned, failed) = clean_with(&requests, &[], later(), Some(&[]));

        assert_eq!(
            cleaned.len(),
            1,
            "failed: {:?}",
            failed.iter().map(|f| &f.error).collect::<Vec<_>>()
        );
        assert!(norm(Path::new(&cleaned[0].path)) == norm(&merged));
        assert!(cleaned[0].size_bytes > 0);
        assert!(!merged.exists());
        assert!(dirty.exists() && unmerged.exists() && repo.exists());
        assert_eq!(failed.len(), 3);
        assert!(
            failed[0].error.contains("uncommitted"),
            "{}",
            failed[0].error
        );
        assert!(
            failed[1].error.contains("not in main"),
            "{}",
            failed[1].error
        );
        assert!(failed[2].error.contains("main"), "{}", failed[2].error);

        // Pruned from git's list, and the branch survives.
        let list = run_git(&repo, &["worktree", "list", "--porcelain"]);
        assert!(!list.to_lowercase().contains("wts/merged"), "{list}");
        assert!(run_git(&repo, &["branch", "--list", "merged"]).contains("merged"));
    }

    #[test]
    fn a_running_process_inside_blocks_removal() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let wt = worktree(&repo, tmp.path(), "busy", &["-b", "busy"]);
        let editor = ProcInfo {
            name: "pwsh.exe".into(),
            pid: 4242,
            cwd: Some(wt.join("src")),
            exe: None,
        };
        let err = remove_worktree(&wt, KIND, &[editor], later(), Some(&[])).unwrap_err();
        assert!(err.contains("in use") && err.contains("4242"), "{err}");
        assert!(wt.exists());
        assert!(remove_worktree(&wt, KEPT_KIND, &[], later(), Some(&[])).is_err());
    }

    #[test]
    fn status_parsing() {
        let st =
            parse_status("?? a.txt\0 M b.txt\0R  new.txt\0old.txt\0!! node_modules/\0!! .env\0");
        assert_eq!(st.dirty, 3);
        assert_eq!(st.ignored, vec!["node_modules/", ".env"]);
        assert_eq!(parse_status("").dirty, 0);
    }

    #[test]
    fn env_files_are_recognised_but_templates_are_not() {
        assert!(is_env_file(".env"));
        assert!(is_env_file("apps/web/.env.local"));
        assert!(!is_env_file(".env.example"));
        assert!(!is_env_file("node_modules/"));
        assert!(!is_env_file("env.txt"));
    }

    #[test]
    fn removes_paths_longer_than_the_windows_limit() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("wt");
        let mut deep = root.clone();
        for _ in 0..12 {
            deep.push("a-folder-name-that-is-long-enough-to-add-up");
        }
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("f.txt"), "x").unwrap();
        assert!(deep.to_string_lossy().len() > 260);

        remove_tree_no_follow(&root).unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn refuses_a_tree_whose_link_points_outside_and_leaves_the_target_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("keep.txt"), "precious").unwrap();
        let inside = tmp.path().join("wt");
        std::fs::create_dir_all(inside.join("sub")).unwrap();
        if !make_dir_link(&inside.join("sub").join("lnk"), &outside) {
            eprintln!("cannot create links here; skipping");
            return;
        }

        let err = remove_tree_no_follow(&inside).unwrap_err();
        assert!(err.contains("outside the worktree"), "{err}");
        assert!(inside.exists());
        assert!(outside.join("keep.txt").exists());
    }

    #[test]
    fn a_link_that_stays_inside_is_removed_as_a_link_not_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let wt = tmp.path().join("wt");
        std::fs::create_dir_all(wt.join("real")).unwrap();
        std::fs::write(wt.join("real/f.txt"), "x").unwrap();
        if !make_dir_link(&wt.join("lnk"), &wt.join("real")) {
            eprintln!("cannot create links here; skipping");
            return;
        }
        remove_tree_no_follow(&wt).unwrap();
        assert!(!wt.exists());
    }

    /// A request for `wt` as the UI would send it, whatever the scan said.
    fn forged(i: &DevCleanerItem) -> DevCleanerItem {
        DevCleanerItem {
            kind: KIND.into(),
            ..as_clean_request(i)
        }
    }

    #[test]
    fn a_worktree_on_the_default_branch_is_never_offered() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        // Free `main` in the repo so a linked worktree can have it checked out.
        run_git(&repo, &["checkout", "-q", "-b", "elsewhere"]);
        let on_main = tmp.path().join("wts").join("on-main");
        run_git(
            &repo,
            &["worktree", "add", "-q", &on_main.to_string_lossy(), "main"],
        );

        let items = scan(tmp.path());
        let i = find(&items, &on_main);
        assert!(
            i.kind == KEPT_KIND && i.risk == Risk::Danger,
            "offered: {}",
            i.reason
        );
        assert!(i.reason.contains("default branch"), "{}", i.reason);

        let (c, f) = clean_with(&[forged(i)], &[], later(), Some(&[]));
        assert!(c.is_empty() && f[0].error.contains("default branch"));
        assert!(on_main.exists());
    }

    #[test]
    fn portals_own_fan_out_worktrees_are_neither_listed_nor_removed() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let managed = repo.join(APP_MANAGED_DIR).join("thread-1");
        run_git(
            &repo,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "fanout-1",
                &managed.to_string_lossy(),
            ],
        );
        let plain = worktree(&repo, tmp.path(), "plain", &["-b", "plain"]);

        let items = scan(tmp.path());
        assert!(
            items
                .iter()
                .all(|i| norm(Path::new(&i.path)) != norm(&managed)),
            "listed: {:?}",
            items.iter().map(|i| &i.path).collect::<Vec<_>>()
        );
        let other = find(&items, &plain);
        assert!(other.kind == KIND);

        let request = DevCleanerItem {
            path: managed.to_string_lossy().into_owned(),
            ..forged(other)
        };
        let (c, f) = clean_with(&[request], &[], later(), Some(&[]));
        assert!(
            c.is_empty() && f[0].error.contains("fan-out"),
            "{}",
            f[0].error
        );
        assert!(managed.exists());
    }

    #[test]
    fn a_worktree_git_used_in_the_last_day_waits() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let wt = worktree(&repo, tmp.path(), "fresh", &["-b", "fresh"]);

        // Just made: kept, with the reason, and clean looks again.
        let now = SystemTime::now();
        let items = scan_with(tmp.path(), now + Duration::from_secs(3600));
        let i = find(&items, &wt);
        assert!(i.kind == KEPT_KIND, "offered: {}", i.reason);
        assert!(i.reason.contains("idle for 24 hours"), "{}", i.reason);
        let (c, f) = clean_with(
            &[forged(i)],
            &[],
            now + Duration::from_secs(23 * 3600),
            Some(&[]),
        );
        assert!(c.is_empty() && f[0].error.contains("no longer safe"));
        assert!(wt.exists());

        // A day and an hour on it is offered, and goes.
        let day_on = now + Duration::from_secs(25 * 3600);
        let items = scan_with(tmp.path(), day_on);
        let i = find(&items, &wt);
        assert!(i.kind == KIND, "{}", i.reason);
        let (c, f) = clean_with(&[as_clean_request(i)], &[], day_on, Some(&[]));
        assert!(f.is_empty() && c.len() == 1);
        assert!(!wt.exists());
    }

    #[test]
    fn a_link_leaving_the_worktree_stops_the_removal_before_git_starts() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let wt = worktree(&repo, tmp.path(), "linked", &["-b", "linked"]);
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("keep.txt"), "precious").unwrap();
        // Ignored (`node_modules/`), so git status calls the worktree clean.
        std::fs::create_dir_all(wt.join("node_modules")).unwrap();
        if !make_dir_link(&wt.join("node_modules").join("lnk"), &outside) {
            eprintln!("cannot create links here; skipping");
            return;
        }

        let items = scan(tmp.path());
        let i = find(&items, &wt);
        assert!(i.kind == KIND, "{}", i.reason);
        let (c, f) = clean_with(&[as_clean_request(i)], &[], later(), Some(&[]));

        assert!(
            c.is_empty() && f[0].error.contains("outside the worktree"),
            "{}",
            f.first().map_or("", |f| f.error.as_str())
        );
        assert!(wt.exists() && outside.join("keep.txt").exists());
        let list = run_git(&repo, &["worktree", "list", "--porcelain"]);
        assert!(
            list.to_lowercase().contains("wts/linked"),
            "git was asked to remove it anyway: {list}"
        );
    }

    #[test]
    fn the_users_protected_list_is_honoured_when_cleaning() {
        if !util::git_available() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(tmp.path());
        let wt = worktree(&repo, tmp.path(), "kept", &["-b", "kept"]);
        let items = scan(tmp.path());
        let request = as_clean_request(find(&items, &wt));
        let protected = vec![wt.parent().unwrap().to_string_lossy().into_owned()];

        let (c, f) = clean_with(
            std::slice::from_ref(&request),
            &[],
            later(),
            Some(&protected),
        );
        assert!(
            c.is_empty() && f[0].error.contains("protected list"),
            "{}",
            f[0].error
        );
        assert!(wt.exists());

        // Nothing is removed before a scan has told us what is protected.
        let (c, f) = clean_with(std::slice::from_ref(&request), &[], later(), None);
        assert!(
            c.is_empty() && f[0].error.contains("scan again"),
            "{}",
            f[0].error
        );
        assert!(wt.exists());

        let (c, f) = clean_with(&[request], &[], later(), Some(&[]));
        assert!(f.is_empty() && c.len() == 1);
    }
}
