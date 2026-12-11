//! Finds git repositories and Cargo crates under the scan roots. The worktree
//! and Cargo cleaners both need this walk, so a result is kept for a short while
//! and the second cleaner of one scan reuses it.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use super::util::{self, lexical_join, norm, within};
use super::DevCleanerWalkHooks;
use crate::domains::disk::classify::is_protected;
use crate::domains::disk::scan::Progress;

/// Folders the walk never enters: dependency and build output (huge, and no
/// repository we care about lives in them), caches, and OS folders.
const PRUNE: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    ".cache",
    ".gradle",
    ".cargo",
    ".rustup",
    ".npm",
    ".pnpm-store",
    ".next",
    ".svelte-kit",
    "appdata",
    "programdata",
    "windows",
    "program files",
    "program files (x86)",
    "system volume information",
    "$recycle.bin",
];

const CACHE_TTL: Duration = Duration::from_secs(30);

pub struct Discovery {
    /// One work tree per repository, the main checkout when it is under the roots.
    pub repos: Vec<PathBuf>,
    /// Folders holding a `Cargo.toml`, in every checkout found, worktrees included.
    /// Protected folders are in here too: they still use their build dirs.
    pub crates: Vec<PathBuf>,
}

struct Cached {
    key: String,
    at: Instant,
    value: Arc<Discovery>,
}

static CACHE: Mutex<Option<Cached>> = Mutex::new(None);

/// Walks `roots` once. With `hooks` (a real scan) the result is cached for
/// [`CACHE_TTL`] and the walk reports progress and honours cancel.
pub fn discover(
    roots: &[String],
    extra_protected: &[String],
    hooks: Option<&DevCleanerWalkHooks<'_>>,
) -> Result<Arc<Discovery>, String> {
    let key = format!("{roots:?}|{extra_protected:?}");
    if hooks.is_some() {
        let cache = CACHE.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(c) = cache
            .as_ref()
            .filter(|c| c.key == key && c.at.elapsed() < CACHE_TTL)
        {
            return Ok(c.value.clone());
        }
    }
    let value = Arc::new(build(roots, extra_protected, hooks)?);
    if hooks.is_some() {
        *CACHE.lock().unwrap_or_else(PoisonError::into_inner) = Some(Cached {
            key,
            at: Instant::now(),
            value: value.clone(),
        });
    }
    Ok(value)
}

#[derive(Default)]
struct Found {
    /// common git dir (normalised) → (work tree, is the main checkout)
    repos: HashMap<String, (PathBuf, bool)>,
    crates: Vec<PathBuf>,
}

fn build(
    roots: &[String],
    extra_protected: &[String],
    hooks: Option<&DevCleanerWalkHooks<'_>>,
) -> Result<Discovery, String> {
    let mut found = Found::default();
    for root in roots {
        walk(Path::new(root), extra_protected, hooks, &mut found)?;
    }

    // Linked worktrees can live outside every root; their crates still count.
    if util::git_available() {
        let root_paths: Vec<PathBuf> = roots.iter().map(PathBuf::from).collect();
        let anchors: Vec<PathBuf> = found.repos.values().map(|(p, _)| p.clone()).collect();
        for anchor in anchors {
            let Ok(list) = list_worktrees(&anchor) else {
                continue;
            };
            for wt in list.into_iter().skip(1) {
                if wt.path.is_dir() && !root_paths.iter().any(|r| within(&wt.path, r)) {
                    walk(&wt.path, extra_protected, hooks, &mut found)?;
                }
            }
        }
    }

    let mut repos: Vec<PathBuf> = found.repos.into_values().map(|(p, _)| p).collect();
    repos.sort();
    found.crates.sort();
    found.crates.dedup();
    Ok(Discovery {
        repos,
        crates: found.crates,
    })
}

fn walk(
    root: &Path,
    extra_protected: &[String],
    hooks: Option<&DevCleanerWalkHooks<'_>>,
    found: &mut Found,
) -> Result<(), String> {
    let walker = jwalk::WalkDir::new(root)
        .follow_links(false)
        .skip_hidden(false)
        .process_read_dir(|_, _, _, children| {
            for child in children.iter_mut().flatten() {
                if child.file_type.is_dir()
                    && PRUNE
                        .iter()
                        .any(|p| child.file_name.eq_ignore_ascii_case(p))
                {
                    child.read_children_path = None;
                }
            }
        });

    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut seen = 0u64;
    for entry in walker.into_iter().flatten() {
        if let Some(h) = hooks {
            if h.cancel.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            seen += 1;
            if last_emit.elapsed() >= Duration::from_millis(150) {
                last_emit = Instant::now();
                (h.on_progress)(Progress {
                    phase: "counting",
                    scanned_files: seen,
                    total_files: 0,
                    total_bytes: 0,
                    current_path: entry.path().to_string_lossy().into_owned(),
                    eta_ms: 0,
                    elapsed_ms: started.elapsed().as_millis(),
                });
            }
        }
        let name = entry.file_name();
        let ft = entry.file_type();
        let is_git = name == OsStr::new(".git") && (ft.is_dir() || ft.is_file());
        let is_cargo = name == OsStr::new("Cargo.toml") && ft.is_file();
        if !(is_git || is_cargo) {
            continue;
        }
        let parent = entry.parent_path().to_path_buf();
        if is_cargo {
            // Protected or not: a crate in a folder the user keeps out of the
            // cleaners still uses its build dir, so it must count as live.
            found.crates.push(parent);
        } else if is_protected(&entry.path(), extra_protected) {
            // A protected repository is never offered to the worktree cleaner.
        } else if let Some((common, is_main)) = common_git_dir(&entry.path()) {
            match found.repos.get(&common) {
                Some((_, true)) => {}
                Some((_, false)) if !is_main => {}
                _ => {
                    found.repos.insert(common, (parent, is_main));
                }
            }
        }
    }
    Ok(())
}

/// The repository a `.git` entry belongs to (its common dir, normalised) and
/// whether it is the main checkout. A linked worktree's `.git` is a file that
/// points into `<repo>/.git/worktrees/<name>`.
fn common_git_dir(dot_git: &Path) -> Option<(String, bool)> {
    if dot_git.is_dir() {
        return Some((norm(dot_git), true));
    }
    let text = std::fs::read_to_string(dot_git).ok()?;
    let gitdir = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim();
    let gitdir = lexical_join(dot_git.parent()?, Path::new(gitdir));
    let linked = gitdir
        .parent()
        .is_some_and(|p| p.file_name().is_some_and(|n| n == "worktrees"));
    let common = if linked {
        gitdir.parent()?.parent()?.to_path_buf()
    } else {
        gitdir
    };
    Some((norm(&common), false))
}

// ── git worktree list ───────────────────────────────────────────────────────

pub struct Worktree {
    pub path: PathBuf,
    /// Short branch name; None when detached or bare.
    pub branch: Option<String>,
    pub detached: bool,
    pub bare: bool,
    /// The lock reason (possibly empty) when the worktree is locked.
    pub locked: Option<String>,
    pub prunable: bool,
}

/// The first entry is the main worktree.
pub fn list_worktrees(dir: &Path) -> Result<Vec<Worktree>, String> {
    util::git(dir, &["worktree", "list", "--porcelain"]).map(|s| parse_worktrees(&s))
}

pub fn parse_worktrees(porcelain: &str) -> Vec<Worktree> {
    let mut out = Vec::new();
    let mut cur: Option<Worktree> = None;
    for line in porcelain.lines() {
        let line = line.trim_end();
        if let Some(p) = line.strip_prefix("worktree ") {
            out.extend(cur.take());
            cur = Some(Worktree {
                path: PathBuf::from(p),
                branch: None,
                detached: false,
                bare: false,
                locked: None,
                prunable: false,
            });
            continue;
        }
        let Some(w) = cur.as_mut() else { continue };
        if let Some(b) = line.strip_prefix("branch ") {
            w.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
        } else if line == "detached" {
            w.detached = true;
        } else if line == "bare" {
            w.bare = true;
        } else if let Some(rest) = line.strip_prefix("locked") {
            w.locked = Some(rest.trim().to_string());
        } else if line.starts_with("prunable") {
            w.prunable = true;
        }
    }
    out.extend(cur);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_worktree_porcelain() {
        let text = "worktree D:/code/app\nHEAD aaa\nbranch refs/heads/main\n\n\
                    worktree D:/code/app/.claude/worktrees/x\nHEAD bbb\nbranch refs/heads/feat/x\nlocked in use\n\n\
                    worktree D:/code/other\nHEAD ccc\ndetached\nprunable gitdir file points to non-existent location\n";
        let list = parse_worktrees(text);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].branch.as_deref(), Some("main"));
        assert_eq!(list[1].branch.as_deref(), Some("feat/x"));
        assert_eq!(list[1].locked.as_deref(), Some("in use"));
        assert!(list[2].detached && list[2].prunable && list[2].branch.is_none());
    }

    #[test]
    fn finds_repos_once_and_crates_but_not_inside_pruned_dirs() {
        let d = tempfile::tempdir().unwrap();
        let repo = d.path().join("app");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join("node_modules/dep/.git")).unwrap();
        std::fs::create_dir_all(repo.join("src-tauri")).unwrap();
        std::fs::write(repo.join("src-tauri/Cargo.toml"), "[package]").unwrap();
        std::fs::create_dir_all(repo.join("target/x")).unwrap();
        std::fs::write(repo.join("target/x/Cargo.toml"), "[package]").unwrap();
        // A linked worktree inside the repo points back at the same common dir.
        let wt = repo.join(".claude/worktrees/w1");
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::write(
            wt.join(".git"),
            format!("gitdir: {}", repo.join(".git/worktrees/w1").display()),
        )
        .unwrap();

        let found = build(&[d.path().to_string_lossy().into_owned()], &[], None).unwrap();
        assert_eq!(found.repos, vec![repo.clone()]);
        assert_eq!(found.crates, vec![repo.join("src-tauri")]);
    }

    #[test]
    fn a_protected_folder_hides_its_repos_but_its_crates_still_count_as_live() {
        let d = tempfile::tempdir().unwrap();
        let open = d.path().join("open");
        let kept = d.path().join("kept");
        for dir in [&open, &kept] {
            std::fs::create_dir_all(dir.join(".git")).unwrap();
            std::fs::write(dir.join("Cargo.toml"), "[package]").unwrap();
        }
        let protected = vec![kept.to_string_lossy().into_owned()];

        let found = build(&[d.path().to_string_lossy().into_owned()], &protected, None).unwrap();
        assert_eq!(
            found.repos,
            vec![open.clone()],
            "never offered for cleaning"
        );
        assert_eq!(
            found.crates,
            vec![kept.clone(), open.clone()],
            "but its build dir is still in use"
        );
    }
}
