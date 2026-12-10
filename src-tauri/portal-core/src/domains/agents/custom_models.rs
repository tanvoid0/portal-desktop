//! Model ids a user adds to a provider by hand, kept in one small file in the config folder
//! (`agent-models.json`, `{ "<backend id>": [{ "id", "label" }] }`). A CLI's own list is never all
//! of its models (a pinned snapshot, a 1M-context variant, a model released after Portal), and a
//! typed id in the picker lasts one thread. `AgentRunService::list_backends` merges these after
//! the CLI's own models, so the launcher and an open thread's picker offer them like any other.
//!
//! Portal does not ask the CLI whether an id exists (that would cost a model call): a wrong one
//! is reported by the CLI when a thread starts on it.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::backend::check_model;

/// At most this many ids per provider: the picker is a list to scan, not a library.
pub const MAX_PER_BACKEND: usize = 30;
const MAX_LABEL_CHARS: usize = 40;
const FILE: &str = "agent-models.json";

/// One model id the user added, and the name the picker shows for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct CustomModel {
    /// Sent to the CLI verbatim (`--model <id>`).
    pub id: String,
    /// What the picker shows; saved as the id when none was given.
    pub label: String,
}

pub type CustomModels = BTreeMap<String, Vec<CustomModel>>;

pub struct CustomModelStore {
    path: PathBuf,
    /// Serializes read-modify-write; the file is small and read fresh each time, so there is no
    /// cache to go stale.
    write: Mutex<()>,
}

impl CustomModelStore {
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

    /// Every provider's ids. No file is no ids; a file that cannot be read or parsed is an
    /// error, so the page can say so instead of showing an empty list that the next save would
    /// overwrite.
    pub fn all(&self) -> Result<CustomModels, String> {
        let text = match std::fs::read_to_string(&self.path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(CustomModels::new()),
            Err(e) => return Err(format!("Could not read {}: {e}", self.path.display())),
        };
        serde_json::from_str(&text).map_err(|e| {
            format!(
                "{} is not valid ({e}). Fix or delete the file.",
                self.path.display()
            )
        })
    }

    /// Replace one provider's ids. Returns what was saved (labels filled in).
    pub fn set(&self, backend_id: &str, models: Vec<CustomModel>) -> Result<Vec<CustomModel>, String> {
        let clean = normalize(models)?;
        let _guard = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let mut all = self.all()?;
        if clean.is_empty() {
            all.remove(backend_id);
        } else {
            all.insert(backend_id.to_string(), clean.clone());
        }
        let text = serde_json::to_string_pretty(&all).map_err(|e| e.to_string())?;
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        }
        // Written beside the file and renamed over it, so a crash leaves the old list whole.
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
        std::fs::rename(&tmp, &self.path)
            .map_err(|e| format!("Could not replace {}: {e}", self.path.display()))?;
        Ok(clean)
    }
}

/// Trim, check each id the way a launch does, fill an empty label with the id, refuse a repeat.
fn normalize(models: Vec<CustomModel>) -> Result<Vec<CustomModel>, String> {
    if models.len() > MAX_PER_BACKEND {
        return Err(format!("At most {MAX_PER_BACKEND} model ids per provider."));
    }
    let mut out: Vec<CustomModel> = Vec::with_capacity(models.len());
    for m in models {
        let id = m.id.trim().to_string();
        if id.is_empty() {
            return Err("A model id cannot be empty.".into());
        }
        check_model(&id)?;
        if out.iter().any(|o| o.id == id) {
            return Err(format!("'{id}' is listed twice."));
        }
        let label = m.label.trim();
        if label.chars().count() > MAX_LABEL_CHARS {
            return Err(format!("A name is at most {MAX_LABEL_CHARS} characters: '{label}'."));
        }
        let label = if label.is_empty() { id.clone() } else { label.to_string() };
        out.push(CustomModel { id, label });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(id: &str, label: &str) -> CustomModel {
        CustomModel {
            id: id.into(),
            label: label.into(),
        }
    }

    fn store() -> (CustomModelStore, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("tempdir");
        (CustomModelStore::at(dir.path().join("sub").join(FILE)), dir)
    }

    #[test]
    fn no_file_is_no_ids() {
        let (s, _dir) = store();
        assert!(s.all().unwrap().is_empty());
    }

    #[test]
    fn saved_ids_come_back_per_provider_with_labels_filled_in() {
        let (s, _dir) = store();
        let saved = s
            .set("claude-code", vec![model(" claude-opus-5-5[1m] ", ""), model("x", " Mine ")])
            .unwrap();
        assert_eq!(saved, vec![model("claude-opus-5-5[1m]", "claude-opus-5-5[1m]"), model("x", "Mine")]);
        s.set("agy", vec![model("gemini-x", "Gemini X")]).unwrap();

        let all = s.all().unwrap();
        assert_eq!(all["claude-code"], saved);
        assert_eq!(all["agy"], vec![model("gemini-x", "Gemini X")]);
    }

    #[test]
    fn an_empty_list_forgets_the_provider() {
        let (s, _dir) = store();
        s.set("claude-code", vec![model("x", "")]).unwrap();
        s.set("agy", vec![model("y", "")]).unwrap();
        s.set("claude-code", vec![]).unwrap();
        let all = s.all().unwrap();
        assert!(!all.contains_key("claude-code"));
        assert!(all.contains_key("agy"));
    }

    #[test]
    fn what_a_shell_would_read_is_refused_and_nothing_is_written() {
        let (s, _dir) = store();
        for bad in ["x&calc", "a b", "--settings", "x|y", ""] {
            assert!(s.set("claude-code", vec![model(bad, "")]).is_err(), "{bad}");
        }
        assert!(s.all().unwrap().is_empty());
    }

    #[test]
    fn a_repeat_a_long_name_and_too_many_are_refused() {
        let (s, _dir) = store();
        assert!(s.set("a", vec![model("x", ""), model(" x", "")]).is_err());
        assert!(s.set("a", vec![model("x", &"n".repeat(41))]).is_err());
        let many = (0..=MAX_PER_BACKEND).map(|i| model(&format!("m{i}"), "")).collect();
        assert!(s.set("a", many).is_err());
        let ok = (0..MAX_PER_BACKEND).map(|i| model(&format!("m{i}"), "")).collect();
        assert_eq!(s.set("a", ok).unwrap().len(), MAX_PER_BACKEND);
    }

    #[test]
    fn a_damaged_file_is_reported_and_not_overwritten() {
        let (s, _dir) = store();
        std::fs::create_dir_all(s.path.parent().unwrap()).unwrap();
        std::fs::write(&s.path, "{ not json").unwrap();
        assert!(s.all().unwrap_err().contains("not valid"));
        assert!(s.set("claude-code", vec![model("x", "")]).is_err());
        assert_eq!(std::fs::read_to_string(&s.path).unwrap(), "{ not json");
    }
}
