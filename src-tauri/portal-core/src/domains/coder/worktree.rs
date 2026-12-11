use std::path::{Path, PathBuf};
use std::process::Command;

use crate::domains::projects::move_lock;
use crate::process_ext::NoWindowExt;

pub struct WorktreeSpec {
    pub path: PathBuf,
    pub branch: String,
    pub base_ref: String,
}

pub fn is_git_repo(path: &Path) -> bool {
    git_ok(path, ["rev-parse", "--show-toplevel"])
}

pub fn has_uncommitted_changes(path: &Path) -> bool {
    match git_output(path, ["status", "--porcelain"]) {
        Ok(out) => !out.trim().is_empty(),
        Err(_) => false,
    }
}

/// How many paths `git status` lists as changed or untracked.
pub fn uncommitted_count(path: &Path) -> usize {
    git_output(path, ["status", "--porcelain"])
        .map(|out| out.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

/// The branch checked out in `path`; `None` on a detached HEAD or outside a repository.
pub fn current_branch(path: &Path) -> Option<String> {
    git_output(path, ["branch", "--show-current"]).ok().filter(|b| !b.is_empty())
}

/// The full id of the commit `rev` names, so every copy made from it starts at the same one
/// even if HEAD moves meanwhile. `rev` is the user's, so it must not read as a git option.
pub fn resolve_commit(repo_root: &Path, rev: &str) -> Result<String, String> {
    let rev = rev.trim();
    if rev.is_empty() || rev.starts_with('-') {
        return Err(format!("'{rev}' is not a commit"));
    }
    let spec = format!("{rev}^{{commit}}");
    git_output(repo_root, ["rev-parse", "--verify", spec.as_str()])
        .map_err(|_| format!("'{rev}' is not a commit in this repository (a new repository needs a first commit)"))
}

pub fn branch_exists(repo_root: &Path, branch: &str) -> bool {
    let full = format!("refs/heads/{branch}");
    git_ok(repo_root, ["show-ref", "--verify", "--quiet", full.as_str()])
}

/// Deletes a local branch whether or not it was merged: only for one this app made.
pub fn delete_branch(repo_root: &Path, branch: &str) -> Result<(), String> {
    if branch.starts_with('-') {
        return Err(format!("'{branch}' is not a branch name"));
    }
    git_run(repo_root, ["branch", "-D", branch])
}

/// Forgets worktree entries whose folder is gone.
pub fn prune_worktrees(repo_root: &Path) -> Result<(), String> {
    git_run(repo_root, ["worktree", "prune"])
}

/// Keeps `.portal-worktrees/` out of the repository's own `git status`, through the
/// repository's local exclude file (never a tracked `.gitignore`, so nothing shows as changed).
pub fn exclude_worktree_dir(repo_root: &Path) -> Result<(), String> {
    const ENTRY: &str = ".portal-worktrees/";
    let found = git_output(repo_root, ["rev-parse", "--git-path", "info/exclude"])?;
    let file = if Path::new(&found).is_absolute() { PathBuf::from(found) } else { repo_root.join(found) };
    let current = std::fs::read_to_string(&file).unwrap_or_default();
    if current.lines().any(|l| l.trim() == ENTRY || l.trim() == ".portal-worktrees") {
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    }
    let sep = if current.is_empty() || current.ends_with('\n') { "" } else { "\n" };
    std::fs::write(&file, format!("{current}{sep}{ENTRY}\n")).map_err(|e| format!("write {}: {e}", file.display()))
}

pub fn create_worktree(repo_root: &Path, spec: &WorktreeSpec) -> Result<(), String> {
    move_lock::ensure_unlocked(repo_root)?;
    if let Some(parent) = spec.path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create worktree dir: {e}"))?;
    }
    let args = vec![
        "worktree".to_string(),
        "add".to_string(),
        "-b".to_string(),
        spec.branch.clone(),
        spec.path.to_string_lossy().to_string(),
        spec.base_ref.clone(),
    ];
    git_run(repo_root, args)
}

pub fn remove_worktree(repo_root: &Path, path: &Path, force: bool) -> Result<(), String> {
    move_lock::ensure_unlocked(repo_root)?;
    let mut args = vec!["worktree".to_string(), "remove".to_string()];
    if force {
        args.push("--force".to_string());
    }
    args.push(path.to_string_lossy().to_string());
    git_run(repo_root, args)
}

pub fn worktree_root(repo_root: &Path, coordinator_thread_id: &str) -> PathBuf {
    repo_root
        .join(".portal-worktrees")
        .join(sanitize_slug(coordinator_thread_id))
}

pub fn sanitize_slug(input: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in input.chars() {
        let keep = ch.is_ascii_alphanumeric();
        if keep {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

fn git_ok(path: &Path, args: impl IntoIterator<Item = impl AsRef<str>>) -> bool {
    git_run(path, args).is_ok()
}

fn git_output(
    path: &Path,
    args: impl IntoIterator<Item = impl AsRef<str>>,
) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(path).no_window();
    for arg in args {
        cmd.arg(arg.as_ref());
    }
    let output = cmd.output().map_err(|e| format!("git spawn failed: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn git_run(path: &Path, args: impl IntoIterator<Item = impl AsRef<str>>) -> Result<(), String> {
    git_output(path, args).map(|_| ())
}
