//! The agents a user registered by command, kept in one small file in the config folder
//! (`acp-agents.json`, a list of `{ id, name, command, args }`). Each one is an agent that
//! speaks the Agent Client Protocol over stdio (`agy acp`, `gemini --experimental-acp`,
//! `opencode acp`, ...), so Portal needs no adapter of its own for it: `acp::AcpBackend` runs
//! them all. `AgentRunService` builds its backends from this file on each use, so an agent
//! saved here is in the launcher's list from the next one.
//!
//! The command is run on this PC as the user. Whoever can save it can run a program, so the
//! commands that read, write and check the list need `agents.exec`, the capability that is
//! already RCE-equivalent (a paired device holding it can make an agent run any command). A
//! device without it cannot see or change the list.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Every registered agent's id starts with this; `capabilities_for` and the service tell an ACP
/// agent from a built-in one by it.
pub const ID_PREFIX: &str = "acp-";
/// A list to scan in a picker, not a library.
pub const MAX_AGENTS: usize = 12;
const MAX_NAME_CHARS: usize = 40;
const MAX_WORD_CHARS: usize = 260;
const MAX_ARGS: usize = 16;
const FILE: &str = "acp-agents.json";

/// One agent the user registered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct AcpAgent {
    /// `acp-<name>`, kept for the agent's life so its threads keep their provider. Empty on a
    /// new agent: the store makes it from the name.
    #[serde(default)]
    pub id: String,
    /// What the pickers show.
    pub name: String,
    /// A program on PATH or a full path. Never run through a shell line, so no arguments here.
    pub command: String,
    /// One entry per argument (`["acp"]`, `["--experimental-acp"]`).
    #[serde(default)]
    pub args: Vec<String>,
}

pub struct AcpAgentStore {
    path: PathBuf,
    /// Serializes read-modify-write; the file is small and read fresh each time.
    write: Mutex<()>,
}

impl AcpAgentStore {
    /// The store in this build's config folder (dev and release keep separate ones).
    pub fn in_config_dir() -> Self {
        Self::at(crate::app_paths::config_dir().join(FILE))
    }

    pub fn at(path: PathBuf) -> Self {
        Self {
            path,
            write: Mutex::new(()),
        }
    }

    /// Every registered agent. No file is none; a file that cannot be read or parsed is an
    /// error, so the page can say so instead of showing an empty list that the next save would
    /// overwrite.
    pub fn all(&self) -> Result<Vec<AcpAgent>, String> {
        let text = match std::fs::read_to_string(&self.path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(format!("Could not read {}: {e}", self.path.display())),
        };
        serde_json::from_str(&text).map_err(|e| {
            format!(
                "{} is not valid ({e}). Fix or delete the file.",
                self.path.display()
            )
        })
    }

    /// Replace the whole list. Returns what was saved (ids made, text trimmed).
    pub fn set(&self, agents: Vec<AcpAgent>) -> Result<Vec<AcpAgent>, String> {
        let clean = normalize(agents)?;
        let _guard = self.write.lock().unwrap_or_else(|e| e.into_inner());
        // A damaged file is reported, not replaced.
        self.all()?;
        let text = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
        write_whole(&self.path, &text)?;
        Ok(clean)
    }
}

/// Written beside the file and renamed over it, so a crash leaves the old one whole.
pub(super) fn write_whole(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Could not replace {}: {e}", path.display()))
}

/// A command or an argument lands on a Windows `cmd /C` line for an npm shim, so it holds
/// nothing that line reads, and no control character.
pub fn check_word(word: &str, what: &str) -> Result<(), String> {
    if word.chars().count() > MAX_WORD_CHARS {
        return Err(format!("{what} is at most {MAX_WORD_CHARS} characters."));
    }
    if word.chars().any(|c| c.is_control() || "&|<>^%\"`".contains(c)) {
        return Err(format!("{what} cannot hold & | < > ^ % \" ` or a control character: '{word}'."));
    }
    Ok(())
}

/// `Gemini CLI` -> `acp-gemini-cli`.
fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-');
    let out: String = out.chars().take(30).collect();
    let out = out.trim_end_matches('-');
    format!("{ID_PREFIX}{}", if out.is_empty() { "agent" } else { out })
}

/// Trim and check each entry, keep the ids it has, make one for a new entry, refuse a repeat.
fn normalize(agents: Vec<AcpAgent>) -> Result<Vec<AcpAgent>, String> {
    if agents.len() > MAX_AGENTS {
        return Err(format!("At most {MAX_AGENTS} agents."));
    }
    let mut out: Vec<AcpAgent> = Vec::with_capacity(agents.len());
    // Ids the list already holds are taken first, so a new entry never steals one.
    let kept: Vec<String> = agents
        .iter()
        .map(|a| a.id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect();
    for a in agents {
        let name = a.name.trim().to_string();
        if name.is_empty() {
            return Err("An agent needs a name.".into());
        }
        if name.chars().count() > MAX_NAME_CHARS {
            return Err(format!("A name is at most {MAX_NAME_CHARS} characters: '{name}'."));
        }
        if out.iter().any(|o| o.name.eq_ignore_ascii_case(&name)) {
            return Err(format!("'{name}' is listed twice."));
        }
        let command = a.command.trim().to_string();
        if command.is_empty() {
            return Err(format!("'{name}' needs a command."));
        }
        if command.starts_with('-') {
            return Err(format!("The command of '{name}' is a program, not an option."));
        }
        check_word(&command, "A command")?;
        if a.args.len() > MAX_ARGS {
            return Err(format!("At most {MAX_ARGS} arguments for '{name}'."));
        }
        let mut args = Vec::with_capacity(a.args.len());
        for arg in &a.args {
            let arg = arg.trim();
            if arg.is_empty() {
                continue;
            }
            check_word(arg, "An argument")?;
            args.push(arg.to_string());
        }
        let id = a.id.trim().to_string();
        let id = if id.is_empty() {
            let base = slug(&name);
            let mut candidate = base.clone();
            let mut n = 2;
            while out.iter().any(|o| o.id == candidate) || kept.contains(&candidate) {
                candidate = format!("{base}-{n}");
                n += 1;
            }
            candidate
        } else {
            if !id.starts_with(ID_PREFIX)
                || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
            {
                return Err(format!("'{id}' is not an agent id."));
            }
            if out.iter().any(|o| o.id == id) {
                return Err(format!("The id '{id}' is listed twice."));
            }
            id
        };
        out.push(AcpAgent {
            id,
            name,
            command,
            args,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(id: &str, name: &str, command: &str, args: &[&str]) -> AcpAgent {
        AcpAgent {
            id: id.into(),
            name: name.into(),
            command: command.into(),
            args: args.iter().map(|a| a.to_string()).collect(),
        }
    }

    fn store() -> (AcpAgentStore, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("tempdir");
        (AcpAgentStore::at(dir.path().join("sub").join(FILE)), dir)
    }

    #[test]
    fn no_file_is_no_agents() {
        let (s, _dir) = store();
        assert!(s.all().unwrap().is_empty());
    }

    #[test]
    fn a_new_agent_gets_an_id_from_its_name_and_keeps_it() {
        let (s, _dir) = store();
        let saved = s
            .set(vec![agent("", " Gemini CLI ", " gemini ", &[" --experimental-acp ", ""])])
            .unwrap();
        assert_eq!(saved, vec![agent("acp-gemini-cli", "Gemini CLI", "gemini", &["--experimental-acp"])]);
        assert_eq!(s.all().unwrap(), saved);
        // Saved again with another command and name: the id stays, so its threads keep working.
        let again = s.set(vec![agent("acp-gemini-cli", "Gemini", "gemini2", &[])]).unwrap();
        assert_eq!(again[0].id, "acp-gemini-cli");
        assert_eq!(again[0].command, "gemini2");
    }

    #[test]
    fn two_new_agents_with_the_same_slug_get_apart() {
        let (s, _dir) = store();
        let saved = s
            .set(vec![agent("", "My Agent", "a", &[]), agent("", "my-agent!", "b", &[])])
            .unwrap();
        let ids: Vec<_> = saved.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, ["acp-my-agent", "acp-my-agent-2"]);
    }

    #[test]
    fn a_new_agent_never_takes_an_id_a_later_entry_already_has() {
        let (s, _dir) = store();
        let saved = s
            .set(vec![agent("", "Zed", "a", &[]), agent("acp-zed", "Old", "b", &[])])
            .unwrap();
        assert_eq!(saved[1].id, "acp-zed");
        assert_eq!(saved[0].id, "acp-zed-2");
    }

    #[test]
    fn what_a_cmd_line_reads_is_refused_and_nothing_is_written() {
        let (s, _dir) = store();
        for bad in ["x&calc", "a|b", "x>y", "%PATH%", "x\"y", "a\nb", "--flag", "", "x^y"] {
            assert!(s.set(vec![agent("", "A", bad, &[])]).is_err(), "command {bad:?}");
        }
        for bad in ["--x&y", "$(a)`b`", "a\u{0}b", "100%"] {
            assert!(s.set(vec![agent("", "A", "ok", &[bad])]).is_err(), "arg {bad:?}");
        }
        assert!(s.all().unwrap().is_empty());
    }

    #[test]
    fn names_ids_and_counts_are_checked() {
        let (s, _dir) = store();
        assert!(s.set(vec![agent("", " ", "a", &[])]).is_err());
        assert!(s.set(vec![agent("", &"n".repeat(41), "a", &[])]).is_err());
        assert!(s.set(vec![agent("", "A", "a", &[]), agent("", "a", "b", &[])]).is_err());
        assert!(s.set(vec![agent("claude-code", "A", "a", &[])]).is_err(), "not an acp id");
        assert!(s.set(vec![agent("acp-X y", "A", "a", &[])]).is_err());
        assert!(s.set(vec![agent("acp-a", "A", "a", &[]), agent("acp-a", "B", "b", &[])]).is_err());
        let many: Vec<_> = (0..=MAX_AGENTS).map(|i| agent("", &format!("n{i}"), "a", &[])).collect();
        assert!(s.set(many).is_err());
        let args: Vec<_> = (0..=MAX_ARGS).map(|i| i.to_string()).collect();
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        assert!(s.set(vec![agent("", "A", "a", &args)]).is_err());
    }

    #[test]
    fn an_empty_list_forgets_them_all() {
        let (s, _dir) = store();
        s.set(vec![agent("", "A", "a", &[])]).unwrap();
        assert!(s.set(vec![]).unwrap().is_empty());
        assert!(s.all().unwrap().is_empty());
    }

    #[test]
    fn a_damaged_file_is_reported_and_not_overwritten() {
        let (s, _dir) = store();
        std::fs::create_dir_all(s.path.parent().unwrap()).unwrap();
        std::fs::write(&s.path, "[ not json").unwrap();
        assert!(s.all().unwrap_err().contains("not valid"));
        assert!(s.set(vec![agent("", "A", "a", &[])]).is_err());
        assert_eq!(std::fs::read_to_string(&s.path).unwrap(), "[ not json");
    }
}
