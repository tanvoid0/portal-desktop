//! File lookup behind the composer's `@` mentions: the files of a workspace, ranked against what
//! was typed after the `@`.

use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::domains::projects::move_lock;
use crate::process_ext::NoWindowExt;

/// Files read from one workspace; a bigger tree is cut here instead of scanned for ever.
const MAX_FILES: usize = 100_000;
/// How long a listing is reused, so the keystrokes of one mention run git once.
const LISTING_TTL: Duration = Duration::from_secs(5);
/// Hits returned when the caller names no limit, and the most it may ask for.
const DEFAULT_LIMIT: usize = 12;
const MAX_LIMIT: usize = 50;

struct Listing {
    root: String,
    at: Instant,
    files: Arc<Vec<String>>,
}

/// The last workspace listed. One composer is in front at a time, so one entry is enough.
static LISTING: Mutex<Option<Listing>> = Mutex::new(None);

/// Up to `limit` files of `root` whose path matches `query`, best first, as `/`-separated paths
/// relative to `root`. An empty query lists the shallowest files.
pub fn find_files(root: &str, query: &str, limit: Option<usize>) -> Result<Vec<String>, String> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let files = workspace_files(root)?;
    let base = Path::new(root);
    Ok(best_matches(&files, query, limit, |p| {
        base.join(p).is_file()
    }))
}

fn workspace_files(root: &str) -> Result<Arc<Vec<String>>, String> {
    super::tools::reject_unc(root)?;
    move_lock::ensure_unlocked(Path::new(root))?;
    if let Some(l) = LISTING
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
    {
        if l.root == root && l.at.elapsed() < LISTING_TTL {
            return Ok(Arc::clone(&l.files));
        }
    }
    let files = Arc::new(list_files(root));
    *LISTING.lock().unwrap_or_else(PoisonError::into_inner) = Some(Listing {
        root: root.to_string(),
        at: Instant::now(),
        files: Arc::clone(&files),
    });
    Ok(files)
}

/// Tracked and untracked files minus what `.gitignore` hides when `root` is a git working tree,
/// else a walk that skips the heavy folders (`tools::walk`).
fn list_files(root: &str) -> Vec<String> {
    if Path::new(root).join(".git").exists() {
        if let Some(files) = git_files(root) {
            return files;
        }
    }
    let base = Path::new(root);
    let mut files = Vec::new();
    super::tools::walk(base, &mut |file| {
        if let Ok(rel) = file.strip_prefix(base) {
            files.push(rel.to_string_lossy().replace('\\', "/"));
        }
        files.len() < MAX_FILES
    });
    files
}

fn git_files(root: &str) -> Option<Vec<String>> {
    // `core.fsmonitor=` stops a repo-local config from running its own hook.
    let output = Command::new("git")
        .no_window()
        .args([
            "-c",
            "core.fsmonitor=",
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
        ])
        .current_dir(root)
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| parse_listing(&String::from_utf8_lossy(&output.stdout)))
}

/// `git ls-files -z` output: NUL-separated, sorted, with a path repeated once per merge stage.
fn parse_listing(text: &str) -> Vec<String> {
    let mut files: Vec<String> = text
        .split('\0')
        .filter(|p| !p.is_empty())
        .take(MAX_FILES)
        .map(str::to_string)
        .collect();
    files.dedup();
    files
}

/// How well `path` fits `query`, lower is better; `None` when it does not fit at all. Both are
/// lower case and `/`-separated.
fn rank(path: &str, query: &str) -> Option<u8> {
    if query.is_empty() {
        return Some(0);
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    if name == query {
        Some(0)
    } else if name.starts_with(query) {
        Some(1)
    } else if name.contains(query) {
        Some(2)
    } else if path.contains(query) {
        Some(3)
    } else if is_subsequence(query, name) {
        // Letters of the file name only: across a whole path nearly any query "fits".
        Some(4)
    } else {
        None
    }
}

fn is_subsequence(needle: &str, hay: &str) -> bool {
    let mut hay = hay.chars();
    needle.chars().all(|c| hay.any(|h| h == c))
}

/// The `limit` best paths for `query` that `exists` still confirms (a tracked file may be
/// deleted since the listing). Ties go to the shorter file name (the closer fit), then the
/// shallower, then shorter, then alphabetical path. An empty query has no fit to measure, so it
/// lists the shallowest files first.
fn best_matches(
    files: &[String],
    query: &str,
    limit: usize,
    exists: impl Fn(&str) -> bool,
) -> Vec<String> {
    let query = query.trim().replace('\\', "/").to_lowercase();
    let query = query.trim_start_matches("./");
    let mut ranked: Vec<(u8, usize, usize, usize, &str)> = files
        .iter()
        .filter_map(|p| {
            let r = rank(&p.to_lowercase(), query)?;
            let name_len = if query.is_empty() {
                0
            } else {
                p.rsplit('/').next().map_or(0, str::len)
            };
            Some((r, name_len, p.matches('/').count(), p.len(), p.as_str()))
        })
        .collect();
    ranked.sort_unstable();
    ranked
        .into_iter()
        .map(|(.., p)| p)
        .filter(|p| exists(p))
        .take(limit)
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn find(files: &[&str], query: &str, limit: usize) -> Vec<String> {
        best_matches(&paths(files), query, limit, |_| true)
    }

    #[test]
    fn an_exact_name_beats_a_prefix_beats_a_part_of_the_name() {
        let files = ["a/foo.rs", "x/my-foo.rs", "foo.rs", "foo"];
        assert_eq!(
            find(&files, "foo", 10),
            ["foo", "foo.rs", "a/foo.rs", "x/my-foo.rs"]
        );
    }

    #[test]
    fn a_query_with_a_slash_matches_the_path_and_ignores_case_and_backslashes() {
        let files = ["src/lib/foo.rs", "src/other/bar.rs", "README.md"];
        assert_eq!(find(&files, "SRC\\lib", 10), ["src/lib/foo.rs"]);
        assert_eq!(find(&files, "./src/lib/f", 10), ["src/lib/foo.rs"]);
    }

    #[test]
    fn letters_in_order_in_the_file_name_match_as_a_last_resort() {
        let files = ["src/lib/foo_bar.rs", "README.md"];
        assert_eq!(find(&files, "fbr", 10), ["src/lib/foo_bar.rs"]);
        // Letters scattered over the folders do not make a file fit.
        assert!(find(&files, "slf", 10).is_empty());
        assert!(find(&files, "zzz", 10).is_empty());
    }

    #[test]
    fn a_closer_file_name_beats_a_shallower_path() {
        let files = [
            "docs/QA-135-coder-composer-notes.md",
            "src/lib/components/CoderComposer.svelte",
        ];
        assert_eq!(
            find(&files, "composer", 10),
            [
                "src/lib/components/CoderComposer.svelte",
                "docs/QA-135-coder-composer-notes.md"
            ]
        );
    }

    #[test]
    fn an_empty_query_lists_the_shallowest_files_first() {
        let files = ["a/b/deep.rs", "a/mid.rs", "top.rs", "README.md"];
        assert_eq!(find(&files, "  ", 3), ["top.rs", "README.md", "a/mid.rs"]);
    }

    #[test]
    fn a_file_deleted_since_the_listing_is_skipped_without_shortening_the_answer() {
        let files = paths(&["a.rs", "b.rs", "c.rs"]);
        let found = best_matches(&files, "rs", 2, |p| p != "a.rs");
        assert_eq!(found, ["b.rs", "c.rs"]);
    }

    #[test]
    fn a_merge_conflict_lists_a_path_once() {
        assert_eq!(
            parse_listing("a.rs\0b.rs\0b.rs\0b.rs\0c.rs\0"),
            ["a.rs", "b.rs", "c.rs"]
        );
        assert!(parse_listing("").is_empty());
    }

    #[test]
    fn a_plain_folder_is_walked_without_the_heavy_directories() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        for file in [
            "src/main.rs",
            "README.md",
            "node_modules/pkg/index.js",
            "target/debug/x",
        ] {
            let path = dir.path().join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        }
        let mut files = list_files(root);
        files.sort();
        assert_eq!(files, ["README.md", "src/main.rs"]);
    }

    #[test]
    fn a_git_working_tree_lists_tracked_and_new_files_but_not_ignored_ones() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        let git = |args: &[&str]| {
            assert!(
                Command::new("git")
                    .args(args)
                    .current_dir(root)
                    .status()
                    .unwrap()
                    .success(),
                "git {args:?}"
            );
        };
        let write = |name: &str, text: &str| {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        git(&["init", "-q", "-b", "main"]);
        write(".gitignore", "ignored.txt\nbuild-output/\n");
        write("tracked.rs", "x");
        git(&["add", "."]);
        write("ignored.txt", "x");
        write("build-output/out.js", "x");
        write("new/untracked.rs", "x");
        assert_eq!(
            find_files(root, "", None).unwrap(),
            [".gitignore", "tracked.rs", "new/untracked.rs"]
        );
        assert_eq!(
            find_files(root, "untr", None).unwrap(),
            ["new/untracked.rs"]
        );
    }
}
