//! The custom commands and skills Claude Code reads from disk, which the composer lists after a
//! `/` at the start of a message: `commands/**/*.md` and `skills/<name>/SKILL.md`, under the
//! thread's `.claude` folder and under the user's own (`~/.claude`, or `CLAUDE_CONFIG_DIR`).

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::domains::projects::move_lock;

/// Folder levels a command may be nested in (`commands/a/b/c.md` is `a:b:c`).
const MAX_DEPTH: usize = 4;
/// Entries taken from one folder tree; a runaway tree is cut here.
const MAX_PER_SOURCE: usize = 300;
/// Folders looked into per source, so a tree of folders with no commands in it is cut too.
const MAX_DIRS: usize = 500;
/// The head of a file read for its front matter and first line.
const HEAD_BYTES: u64 = 8 * 1024;
/// Characters of a description kept for the menu.
const DESCRIPTION_CHARS: usize = 160;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CommandKind {
    Command,
    Skill,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CommandScope {
    /// Under the thread's own `.claude` folder.
    Project,
    /// Under the user's `~/.claude`.
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SlashCommand {
    /// What follows the `/`: `review`, or `team:review` for `commands/team/review.md`.
    pub name: String,
    pub description: String,
    pub kind: CommandKind,
    pub scope: CommandScope,
}

/// Claude Code's own override for `~/.claude`, else `~/.claude`.
fn claude_config_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude")))
}

/// The commands and skills a Claude Code thread in `root` can run: the project's first, then the
/// user's. A name defined twice is listed once, as the one Claude runs (see `precedence`).
pub fn list_claude_commands(root: &str) -> Result<Vec<SlashCommand>, String> {
    super::tools::reject_unc(root)?;
    move_lock::ensure_unlocked(Path::new(root))?;
    let project = Path::new(root).join(".claude");
    let user = claude_config_dir();
    Ok(collect(&project, user.as_deref()))
}

fn collect(project: &Path, user: Option<&Path>) -> Vec<SlashCommand> {
    let mut all = Vec::new();
    // The user's folder is theirs, so a linked skill (the usual way to install one) is followed;
    // a link inside a repository could point anywhere, so there it is skipped.
    gather(project, CommandScope::Project, false, &mut all);
    if let Some(user) = user {
        // A project that points `CLAUDE_CONFIG_DIR` at itself would list everything twice.
        if user != project {
            gather(user, CommandScope::User, true, &mut all);
        }
    }
    let mut best: HashMap<String, u8> = HashMap::new();
    for c in &all {
        best.entry(c.name.clone())
            .and_modify(|p| *p = (*p).min(precedence(c)))
            .or_insert_with(|| precedence(c));
    }
    let mut seen = HashSet::new();
    all.retain(|c| best[&c.name] == precedence(c) && seen.insert(c.name.clone()));
    all
}

/// Which of several entries with one name Claude runs, lowest first: a skill beats a command, and
/// a personal skill beats the project's (its documented order). Two commands are not documented;
/// the project's is kept.
fn precedence(c: &SlashCommand) -> u8 {
    match (c.kind, c.scope) {
        (CommandKind::Skill, CommandScope::User) => 0,
        (CommandKind::Skill, CommandScope::Project) => 1,
        (CommandKind::Command, CommandScope::Project) => 2,
        (CommandKind::Command, CommandScope::User) => 3,
    }
}

fn gather(dir: &Path, scope: CommandScope, follow_links: bool, out: &mut Vec<SlashCommand>) {
    // Each folder on the way down is checked, not only the entries below it: a repository can
    // carry `.claude/commands` as a link to anywhere (a share included).
    if !is_real_dir(dir, follow_links) {
        return;
    }
    let commands_dir = dir.join("commands");
    if is_real_dir(&commands_dir, follow_links) {
        let mut commands = Vec::new();
        let mut dirs_left = MAX_DIRS;
        read_commands(
            &commands_dir,
            &mut Vec::new(),
            scope,
            follow_links,
            &mut dirs_left,
            &mut commands,
        );
        commands.sort_by_cached_key(|c| c.name.to_lowercase());
        out.append(&mut commands);
    }

    let skills_dir = dir.join("skills");
    if is_real_dir(&skills_dir, follow_links) {
        let mut skills = read_skills(&skills_dir, scope, follow_links);
        skills.sort_by_cached_key(|c| c.name.to_lowercase());
        out.append(&mut skills);
    }
}

/// A directory that is not a link, or a link to one when `follow_links`.
fn is_real_dir(path: &Path, follow_links: bool) -> bool {
    if follow_links {
        path.is_dir()
    } else {
        std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_dir())
    }
}

/// A file that is not a link, or a link to one when `follow_links`.
fn is_real_file(path: &Path, follow_links: bool) -> bool {
    if follow_links {
        path.is_file()
    } else {
        std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_file())
    }
}

/// True for a real directory, or a link to one when `follow_links`.
fn is_dir(entry: &std::fs::DirEntry, follow_links: bool) -> bool {
    match entry.file_type() {
        Ok(t) if t.is_symlink() => follow_links && entry.path().is_dir(),
        Ok(t) => t.is_dir(),
        Err(_) => false,
    }
}

fn is_file(entry: &std::fs::DirEntry, follow_links: bool) -> bool {
    match entry.file_type() {
        Ok(t) if t.is_symlink() => follow_links && entry.path().is_file(),
        Ok(t) => t.is_file(),
        Err(_) => false,
    }
}

fn read_commands(
    dir: &Path,
    prefix: &mut Vec<String>,
    scope: CommandScope,
    follow_links: bool,
    dirs_left: &mut usize,
    out: &mut Vec<SlashCommand>,
) {
    if *dirs_left == 0 {
        return;
    }
    *dirs_left -= 1;
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_PER_SOURCE {
            return;
        }
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if is_dir(&entry, follow_links) {
            if prefix.len() < MAX_DEPTH {
                prefix.push(file_name);
                read_commands(&entry.path(), prefix, scope, follow_links, dirs_left, out);
                prefix.pop();
            }
        } else if is_file(&entry, follow_links) {
            let Some(stem) = file_name.strip_suffix(".md") else {
                continue;
            };
            let name = prefix
                .iter()
                .map(String::as_str)
                .chain([stem])
                .collect::<Vec<_>>()
                .join(":");
            if !is_valid_name(&name) {
                continue;
            }
            let parsed = parse(&read_head(&entry.path()));
            out.push(SlashCommand {
                name,
                description: describe(parsed.description, parsed.first_line),
                kind: CommandKind::Command,
                scope,
            });
        }
    }
}

fn read_skills(dir: &Path, scope: CommandScope, follow_links: bool) -> Vec<SlashCommand> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten().take(MAX_DIRS) {
        if out.len() >= MAX_PER_SOURCE {
            break;
        }
        if !is_dir(&entry, follow_links) {
            continue;
        }
        let file = entry.path().join("SKILL.md");
        if !is_real_file(&file, follow_links) {
            continue;
        }
        let parsed = parse(&read_head(&file));
        // `user-invocable: false` keeps a skill out of the user's own `/` menu.
        if parsed.hidden {
            continue;
        }
        // The folder names the command, whatever the file's `name:` says: the CLI lists a skill
        // in a `graphify` folder with `name: graphify-windows` as `/graphify` (v2.1.333, its
        // init line), and does not know the other.
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_name(&name) {
            continue;
        }
        out.push(SlashCommand {
            name,
            description: describe(parsed.description, None),
            kind: CommandKind::Skill,
            scope,
        });
    }
    out
}

/// A name the user can type after a `/`: no spaces and no path separators.
fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name
            .chars()
            .any(|c| c.is_whitespace() || c == '/' || c == '\\')
}

fn read_head(path: &Path) -> String {
    let mut bytes = Vec::new();
    if let Ok(file) = std::fs::File::open(path) {
        // A failed or short read leaves what was read; the menu then shows less, not nothing.
        let _ = file.take(HEAD_BYTES).read_to_end(&mut bytes);
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn describe(description: Option<String>, first_line: Option<String>) -> String {
    let text = description
        .filter(|d| !d.is_empty())
        .or(first_line)
        .unwrap_or_default();
    if text.chars().count() > DESCRIPTION_CHARS {
        let cut: String = text.chars().take(DESCRIPTION_CHARS - 1).collect();
        format!("{}…", cut.trim_end())
    } else {
        text
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Parsed {
    description: Option<String>,
    /// The first line of the body, without a heading's `#`: the stand-in for a missing description.
    first_line: Option<String>,
    /// `user-invocable: false`: Claude hides the skill from the `/` menu.
    hidden: bool,
}

/// The `description` and `user-invocable` of a markdown file's front matter, and its first body
/// line. Not its `name`: a file's place on disk names the command.
fn parse(text: &str) -> Parsed {
    let text = text.trim_start_matches('\u{feff}');
    let lines: Vec<&str> = text.lines().collect();
    let mut parsed = Parsed::default();
    let mut body_from = 0;
    if lines.first().is_some_and(|l| l.trim_end() == "---") {
        if let Some(close) = lines
            .iter()
            .skip(1)
            .position(|l| l.trim_end() == "---")
            .map(|i| i + 1)
        {
            read_fields(&lines[1..close], &mut parsed);
            body_from = close + 1;
        }
    }
    parsed.first_line = lines[body_from..]
        .iter()
        .map(|l| l.trim().trim_start_matches('#').trim())
        // A `---` line is a fence whose other half was cut off, not a first line.
        .find(|l| !l.is_empty() && *l != "---")
        .map(str::to_string);
    parsed
}

fn read_fields(lines: &[&str], parsed: &mut Parsed) {
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        if line.starts_with(char::is_whitespace) {
            continue;
        }
        let Some((key, rest)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if !matches!(key, "description" | "user-invocable") {
            continue;
        }
        let rest = rest.trim();
        let value = if rest.is_empty() || matches!(rest, ">" | ">-" | ">+" | "|" | "|-" | "|+") {
            // A block scalar, or a value that starts on the next line: the indented lines that
            // follow, ended by the next key.
            let mut parts = Vec::new();
            while i < lines.len()
                && (lines[i].starts_with(char::is_whitespace) || lines[i].trim().is_empty())
            {
                let t = lines[i].trim();
                if !t.is_empty() {
                    parts.push(t);
                }
                i += 1;
            }
            parts.join(" ")
        } else {
            unquote(rest).to_string()
        };
        match key {
            "description" => parsed.description = Some(value),
            _ => parsed.hidden = value.eq_ignore_ascii_case("false"),
        }
    }
}

fn unquote(value: &str) -> &str {
    for quote in ['"', '\''] {
        if let Some(inner) = value
            .strip_prefix(quote)
            .and_then(|v| v.strip_suffix(quote))
        {
            return inner;
        }
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn names(list: &[SlashCommand]) -> Vec<&str> {
        list.iter().map(|c| c.name.as_str()).collect()
    }

    #[test]
    fn front_matter_gives_the_description_and_a_block_scalar_is_joined() {
        let text = "---\r\nname: review\r\ndescription: >-\r\n  Review a diff\r\n  for bugs\r\nmodel: x\r\n---\r\n# Body\r\n";
        let p = parse(text);
        assert_eq!(p.description.as_deref(), Some("Review a diff for bugs"));
        assert_eq!(p.first_line.as_deref(), Some("Body"));
    }

    #[test]
    fn a_quoted_description_loses_its_quotes_and_indented_keys_are_ignored() {
        let p = parse("---\ndescription: \"Say hi\"\nargs:\n  description: nested\n---\nHello");
        assert_eq!(p.description.as_deref(), Some("Say hi"));
        assert_eq!(p.first_line.as_deref(), Some("Hello"));
    }

    #[test]
    fn without_front_matter_the_first_line_stands_in_for_the_description() {
        let p = parse("\n## Fix the build\nmore");
        assert_eq!(p.description, None);
        assert_eq!(p.first_line.as_deref(), Some("Fix the build"));
        // An unclosed fence is a body, not front matter.
        let p = parse("---\ndescription: x\nnot closed");
        assert_eq!(p.description, None);
    }

    #[test]
    fn a_long_description_is_cut_with_an_ellipsis() {
        let long = "x".repeat(400);
        let d = describe(Some(long), None);
        assert_eq!(d.chars().count(), DESCRIPTION_CHARS);
        assert!(d.ends_with('…'));
    }

    #[test]
    fn commands_nest_into_colon_names_and_skills_are_named_by_their_folder() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path();
        write(
            claude,
            "commands/ship.md",
            "---\ndescription: Ship it\n---\nbody",
        );
        write(claude, "commands/team/review.md", "Review the diff\nmore");
        write(claude, "commands/notes.txt", "not a command");
        write(claude, "commands/has space.md", "skipped");
        write(
            claude,
            "skills/graph/SKILL.md",
            // The CLI lists this one as `/graph`; it does not know the front matter's name.
            "---\nname: graphify\ndescription: Build a graph\n---\n",
        );
        write(claude, "skills/plain/SKILL.md", "no front matter");
        write(claude, "skills/empty/readme.md", "no SKILL.md here");

        let list = collect(claude, None);
        assert_eq!(names(&list), ["ship", "team:review", "graph", "plain"]);
        assert_eq!(list[0].description, "Ship it");
        assert_eq!(list[1].description, "Review the diff");
        assert_eq!(list[2].kind, CommandKind::Skill);
        assert_eq!(list[2].description, "Build a graph");
        assert_eq!(list[3].description, "");
        assert!(list.iter().all(|c| c.scope == CommandScope::Project));
    }

    #[test]
    fn the_project_wins_a_name_both_define_and_the_user_adds_the_rest() {
        let project = tempfile::tempdir().unwrap();
        let user = tempfile::tempdir().unwrap();
        write(project.path(), "commands/ship.md", "project ship");
        write(user.path(), "commands/ship.md", "user ship");
        write(user.path(), "commands/lint.md", "user lint");

        let list = collect(project.path(), Some(user.path()));
        assert_eq!(names(&list), ["ship", "lint"]);
        assert_eq!(list[0].scope, CommandScope::Project);
        assert_eq!(list[0].description, "project ship");
        assert_eq!(list[1].scope, CommandScope::User);
    }

    #[test]
    fn a_missing_folder_lists_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(collect(&dir.path().join("nope"), None).is_empty());
    }

    #[test]
    fn a_unc_workspace_is_refused() {
        assert!(list_claude_commands(r"\\server\share\repo").is_err());
    }

    #[test]
    fn a_value_on_the_next_line_is_read_and_a_cut_off_fence_is_not_a_description() {
        let p = parse("---\ndescription:\n  Starts below\nuser-invocable: false\n---\nbody");
        assert_eq!(p.description.as_deref(), Some("Starts below"));
        assert!(p.hidden, "the next key still reads after a value that starts on its own line");
        // Front matter longer than the head read has no closing fence in what was read.
        let p = parse("---\ndescription: long\nmore: stuff");
        assert_eq!(p.first_line.as_deref(), Some("description: long"));
    }

    #[test]
    fn a_skill_marked_not_user_invocable_is_left_out() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path();
        write(
            claude,
            "skills/hidden/SKILL.md",
            "---\nname: hidden\nuser-invocable: false\n---\n",
        );
        write(
            claude,
            "skills/shown/SKILL.md",
            "---\nname: shown\nuser-invocable: true\n---\n",
        );
        assert_eq!(names(&collect(claude, None)), ["shown"]);
    }

    #[test]
    fn a_skill_beats_a_command_and_a_personal_skill_beats_the_projects() {
        let project = tempfile::tempdir().unwrap();
        let user = tempfile::tempdir().unwrap();
        // `deploy`: a project command and a project skill: the skill runs.
        write(project.path(), "commands/deploy.md", "command");
        write(project.path(), "skills/deploy/SKILL.md", "project skill");
        // `lint`: a project skill and a personal one: the personal one runs.
        write(
            project.path(),
            "skills/lint/SKILL.md",
            "---\ndescription: project lint\n---\n",
        );
        write(
            user.path(),
            "skills/lint/SKILL.md",
            "---\ndescription: personal lint\n---\n",
        );

        let list = collect(project.path(), Some(user.path()));
        let of = |name: &str| list.iter().find(|c| c.name == name).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(of("deploy").kind, CommandKind::Skill);
        assert_eq!(of("deploy").scope, CommandScope::Project);
        assert_eq!(of("lint").scope, CommandScope::User);
        assert_eq!(of("lint").description, "personal lint");
    }

    /// A directory link: a symlink on Unix, a junction on Windows (no privilege needed).
    #[cfg(unix)]
    fn link_dir(target: &Path, link: &Path) {
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[cfg(windows)]
    fn link_dir(target: &Path, link: &Path) {
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(made.status.success(), "mklink /J failed");
    }

    #[test]
    fn a_link_in_the_project_is_not_followed_but_one_in_the_users_folder_is() {
        let outside = tempfile::tempdir().unwrap();
        write(outside.path(), "secret.md", "Outside the repository");

        let project = tempfile::tempdir().unwrap();
        link_dir(outside.path(), &project.path().join("commands"));
        assert!(collect(project.path(), None).is_empty());

        // The same link under the project's `.claude` folder itself.
        let repo = tempfile::tempdir().unwrap();
        let claude = repo.path().join(".claude");
        link_dir(project.path(), &claude);
        assert!(collect(&claude, None).is_empty());

        // The user's own folder may be assembled from links.
        let user = tempfile::tempdir().unwrap();
        link_dir(outside.path(), &user.path().join("commands"));
        let list = collect(&repo.path().join("none"), Some(user.path()));
        assert_eq!(names(&list), ["secret"]);
    }
}
