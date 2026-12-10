//! Git working-tree and branch diff stats for the coder workspace bar.

use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::domains::projects::move_lock;
use crate::process_ext::NoWindowExt;

/// Longest diff of one file sent to a client, in bytes.
const MAX_DIFF: usize = 200_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffStats {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    pub has_changes: bool,
}

impl GitDiffStats {
    fn empty() -> Self {
        Self {
            is_repo: false,
            branch: None,
            additions: 0,
            deletions: 0,
            changed_files: 0,
            has_changes: false,
        }
    }
}

pub fn git_diff_stats(workspace: &str) -> GitDiffStats {
    let root = Path::new(workspace);
    if workspace.is_empty() || !root.join(".git").exists() {
        return GitDiffStats::empty();
    }

    let branch = git_output(workspace, &["branch", "--show-current"])
        .ok()
        .filter(|s| !s.is_empty());

    let has_commits = git_output(workspace, &["rev-parse", "--verify", "HEAD"]).is_ok();

    let mut additions = 0u32;
    let mut deletions = 0u32;
    let mut changed_files = 0u32;

    if let Some(default) = default_branch(workspace) {
        if branch.as_deref() == Some(default.as_str()) {
            accumulate_numstat(
                workspace,
                &["diff", "HEAD", "--numstat"],
                &mut additions,
                &mut deletions,
                &mut changed_files,
            );
        } else if has_commits {
            let range = format!("{default}...HEAD");
            accumulate_numstat(
                workspace,
                &["diff", "--numstat", &range],
                &mut additions,
                &mut deletions,
                &mut changed_files,
            );
            accumulate_numstat(
                workspace,
                &["diff", "HEAD", "--numstat"],
                &mut additions,
                &mut deletions,
                &mut changed_files,
            );
        }
    } else if has_commits {
        accumulate_numstat(
            workspace,
            &["diff", "HEAD", "--numstat"],
            &mut additions,
            &mut deletions,
            &mut changed_files,
        );
    } else {
        accumulate_numstat(
            workspace,
            &["diff", "--numstat"],
            &mut additions,
            &mut deletions,
            &mut changed_files,
        );
    }

    accumulate_untracked(root, workspace, &mut additions, &mut changed_files);

    GitDiffStats {
        is_repo: true,
        branch,
        additions,
        deletions,
        changed_files,
        has_changes: additions > 0 || deletions > 0 || changed_files > 0,
    }
}

fn default_branch(workspace: &str) -> Option<String> {
    for name in ["main", "master"] {
        if git_output(workspace, &["rev-parse", "--verify", name]).is_ok() {
            return Some(name.to_string());
        }
    }

    git_output(workspace, &["symbolic-ref", "refs/remotes/origin/HEAD"])
        .ok()
        .and_then(|sym| sym.strip_prefix("refs/remotes/origin/").map(str::to_string))
}

fn git_output(workspace: &str, args: &[&str]) -> Result<String, String> {
    super::tools::reject_unc(workspace)?;
    move_lock::ensure_unlocked(Path::new(workspace))?;
    // `core.fsmonitor=` stops a repo-local config from running its own hook
    // when git status refreshes the index.
    let output = Command::new("git")
        .no_window()
        .args(["-c", "core.fsmonitor="])
        .args(args)
        .current_dir(workspace)
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn accumulate_numstat(
    workspace: &str,
    args: &[&str],
    additions: &mut u32,
    deletions: &mut u32,
    changed_files: &mut u32,
) {
    let Ok(output) = git_output(workspace, args) else {
        return;
    };

    for line in output.lines() {
        if let Some((add, del)) = parse_numstat_line(line) {
            *additions += add;
            *deletions += del;
            *changed_files += 1;
        }
    }
}

fn accumulate_untracked(
    root: &Path,
    workspace: &str,
    additions: &mut u32,
    changed_files: &mut u32,
) {
    let Ok(output) = git_output(workspace, &["ls-files", "--others", "--exclude-standard"]) else {
        return;
    };

    for rel in output.lines().filter(|l| !l.is_empty()) {
        let full = root.join(rel);
        if !full.is_file() {
            continue;
        }
        if let Ok(content) = std::fs::read_to_string(&full) {
            let lines = content.lines().count() as u32;
            if lines > 0 {
                *additions += lines;
                *changed_files += 1;
            }
        }
    }
}

/// The working tree against the last commit, untracked files included.
pub fn git_list_changes(workspace: &str) -> Result<Vec<GitFileChange>, String> {
    if !is_repo(workspace) {
        return Ok(Vec::new());
    }
    let has_commits = git_output(workspace, &["rev-parse", "--verify", "HEAD"]).is_ok();
    list_changes(workspace, if has_commits { &["HEAD"] } else { &[] })
}

/// The working tree against the point where this branch left its base branch. On the base
/// branch itself that is its remote copy, so the commits not pushed yet show.
pub fn git_branch_changes(workspace: &str) -> Result<Vec<GitFileChange>, String> {
    if !is_repo(workspace) {
        return Ok(Vec::new());
    }
    let none = || "This branch has no base branch to compare with.".to_string();
    let default = default_branch(workspace).ok_or_else(none)?;
    let on_default = git_output(workspace, &["branch", "--show-current"]).is_ok_and(|b| b == default);
    let base = if on_default { format!("refs/remotes/origin/{default}") } else { default };
    let fork = git_output(workspace, &["merge-base", &base, "HEAD"]).map_err(|_| none())?;
    list_changes(workspace, &[&fork])
}

pub(super) fn is_repo(workspace: &str) -> bool {
    !workspace.is_empty() && Path::new(workspace).join(".git").exists()
}

/// Each file's diff between `revs`: two trees, or one revision against the working tree
/// (untracked files not included).
pub(super) fn diff_files(workspace: &str, revs: &[&str]) -> Result<Vec<GitFileChange>, String> {
    let mut args = vec!["diff", "--raw", "-p", "-z", "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--submodule=short"];
    args.extend(revs);
    parse_raw_patch(&git_output(workspace, &args)?)
}

/// `git diff --raw -p -z`: NUL-separated records, one more NUL, then the patches in the
/// same order.
fn parse_raw_patch(out: &str) -> Result<Vec<GitFileChange>, String> {
    let unreadable = || "git's diff could not be read".to_string();
    let mut files = Vec::new();
    let mut rest = out;
    while rest.starts_with(':') {
        let mut fields = rest.splitn(3, '\0');
        let code = fields.next().and_then(|meta| meta.rsplit(' ').next()).and_then(|c| c.chars().next());
        let code = code.ok_or_else(unreadable)?;
        let mut path = fields.next().ok_or_else(unreadable)?;
        rest = fields.next().unwrap_or_default();
        if matches!(code, 'R' | 'C') {
            (path, rest) = rest.split_once('\0').ok_or_else(unreadable)?;
        }
        files.push((code, path));
    }

    let patch = rest.trim_start_matches('\0');
    // Every line of a hunk starts with ' ', '+', '-' or '\', so this only matches headers.
    let mut starts: Vec<usize> = patch.match_indices("\ndiff --git ").map(|(i, _)| i + 1).collect();
    if patch.starts_with("diff --git ") {
        starts.insert(0, 0);
    }
    starts.push(patch.len());
    let mut sections = starts.windows(2).map(|w| patch[w[0]..w[1]].trim_end_matches('\n'));
    let mut changes = Vec::with_capacity(files.len());
    for (code, path) in files {
        let mut diff = sections.next().ok_or_else(unreadable)?.to_string();
        // A type change is a deletion and then a creation.
        if code == 'T' {
            diff = format!("{diff}\n{}", sections.next().ok_or_else(unreadable)?);
        }
        let (additions, deletions) = count_diff_lines(&diff);
        if diff.len() > MAX_DIFF {
            diff.truncate(diff.floor_char_boundary(MAX_DIFF));
            diff.push_str("\n… the rest of this diff is too long to show");
        }
        changes.push(GitFileChange { path: path.to_string(), status: status_name(code).into(), additions, deletions, diff });
    }
    Ok(changes)
}

fn list_changes(workspace: &str, revs: &[&str]) -> Result<Vec<GitFileChange>, String> {
    let root = Path::new(workspace);
    let mut changes = diff_files(workspace, revs)?;

    if let Ok(output) = git_output(workspace, &["ls-files", "--others", "--exclude-standard"]) {
        for rel in output.lines().filter(|l| !l.is_empty()) {
            let full = root.join(rel);
            if !full.is_file() {
                continue;
            }
            let content = std::fs::read_to_string(&full).unwrap_or_default();
            let lines: Vec<&str> = content.lines().collect();
            let additions = lines.len() as u32;
            let diff = if lines.is_empty() {
                String::new()
            } else {
                lines
                    .iter()
                    .map(|line| format!("+{line}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            };
            changes.push(GitFileChange {
                path: rel.to_string(),
                status: "untracked".into(),
                additions,
                deletions: 0,
                diff,
            });
        }
    }

    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(changes)
}

fn status_name(code: char) -> &'static str {
    match code {
        'M' => "modified",
        'A' => "added",
        'D' => "deleted",
        'R' => "renamed",
        'C' => "copied",
        'T' => "type changed",
        _ => "changed",
    }
}

/// Counts inside hunks only: the `+++` and `---` header lines are not changes, while an
/// added line that itself starts with `++` is.
fn count_diff_lines(diff: &str) -> (u32, u32) {
    let (mut additions, mut deletions) = (0, 0);
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("@@") {
            in_hunk = true;
        } else if line.starts_with("diff --git ") {
            in_hunk = false;
        } else if in_hunk && line.starts_with('+') {
            additions += 1;
        } else if in_hunk && line.starts_with('-') {
            deletions += 1;
        }
    }
    (additions, deletions)
}

fn parse_numstat_line(line: &str) -> Option<(u32, u32)> {
    let mut parts = line.split('\t');
    let add = parts.next()?;
    let del = parts.next()?;
    let _path = parts.next()?;

    if add == "-" || del == "-" {
        return None;
    }

    Some((add.parse().ok()?, del.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_numstat_adds_and_dels() {
        assert_eq!(parse_numstat_line("12\t3\tsrc/foo.rs"), Some((12, 3)));
        assert_eq!(parse_numstat_line("0\t5\tREADME.md"), Some((0, 5)));
    }

    #[test]
    fn parse_numstat_skips_binary() {
        assert_eq!(parse_numstat_line("-\t-\timage.png"), None);
    }

    #[test]
    fn branch_changes_run_from_the_base_branch_to_the_working_tree() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        let git = |args: &[&str]| assert!(Command::new("git").args(args).current_dir(root).status().unwrap().success(), "git {args:?}");
        let write = |name: &str, text: &str| std::fs::write(dir.path().join(name), text).unwrap();
        let commit = |name: &str| {
            write(name, "x\n");
            git(&["add", "."]);
            git(&["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", name]);
        };
        let paths = || git_branch_changes(root).map(|l| l.into_iter().map(|c| c.path).collect::<Vec<_>>());
        git(&["init", "-q", "-b", "main"]);
        commit("first");
        assert!(paths().unwrap_err().contains("no base branch"), "the base branch itself, never pushed");
        git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
        commit("unpushed");
        assert_eq!(paths().unwrap(), ["unpushed"]);

        git(&["checkout", "-qb", "feature"]);
        commit("committed");
        write("first", "edited\n");
        write("untracked", "x\n");
        assert_eq!(paths().unwrap(), ["committed", "first", "untracked"]);
        let mut uncommitted: Vec<_> = git_list_changes(root).unwrap().into_iter().map(|c| c.path).collect();
        uncommitted.sort();
        assert_eq!(uncommitted, ["first", "untracked"]);
    }

    #[test]
    fn diff_counts_skip_the_header_lines() {
        let diff = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n same\n-old\n+new\n+++ starts with pluses";
        assert_eq!(count_diff_lines(diff), (2, 1));
    }

    #[test]
    fn raw_patch_pairs_each_path_with_its_patch() {
        let out = ":100644 100644 a b M\0x.rs\0:100644 100644 a b R090\0old name\0new name\0:000000 100644 0 c A\0empty\0\0\
            diff --git a/x.rs b/x.rs\n--- a/x.rs\n+++ b/x.rs\n@@ -1 +1 @@\n-a\n+diff --git is only text here\n\
            diff --git a/old name b/new name\nsimilarity index 90%\n\
            diff --git a/empty b/empty\nnew file mode 100644";
        let got = parse_raw_patch(out).unwrap();
        let brief: Vec<_> = got.iter().map(|c| (c.path.as_str(), c.status.as_str(), c.additions, c.deletions)).collect();
        assert_eq!(brief, [("x.rs", "modified", 1, 1), ("new name", "renamed", 0, 0), ("empty", "added", 0, 0)]);
        assert!(got[2].diff.ends_with("new file mode 100644"));
        assert!(parse_raw_patch("").unwrap().is_empty());
    }
}
