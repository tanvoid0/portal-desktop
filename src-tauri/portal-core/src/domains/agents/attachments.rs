//! Files attached to a message (a pasted screenshot, a dropped file), kept where the agent can
//! read them and a checkpoint cannot see them: a folder of the app's own data dir, never the
//! workspace. A checkpoint walks the workspace, so a screenshot saved there would show as the
//! turn's change and a revert would delete it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::{log_info, log_warn};

/// The folder under the data dir.
const DIR: &str = "attachments";
const MB: usize = 1024 * 1024;
/// The largest file taken. The composer holds the same number (`MAX_ATTACHMENT_BYTES`), so a huge
/// drop is refused before it is read.
const MAX_BYTES: usize = 20 * MB;
/// How long a saved file is kept. A message that carried one has long since been sent.
const KEEP: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Characters of a file name kept, before its extension.
const NAME_CHARS: usize = 80;

/// A file as base64, which is how it crosses the command boundary: 4 bytes for every 3.
const MAX_BASE64: usize = MAX_BYTES.div_ceil(3) * 4;
/// The largest request body that can carry a file: its base64 and the JSON around it. Over HTTP
/// (`/rpc`) the body is what a server limit counts.
pub const MAX_REQUEST_BYTES: usize = MAX_BASE64 + 64 * 1024;
/// The line that starts the files in a message's text (`utils/attachment.ts` writes it).
pub const HEADER: &str = "Attached files:";

/// Where attachments are saved.
pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join(DIR)
}

/// `dir`, created: a run is handed it as a folder it may read, and the CLI ignores one that does
/// not exist yet, so a session started before the first save could not read what came after.
pub fn ensure_dir(data_dir: &Path) -> std::io::Result<PathBuf> {
    let dir = dir(data_dir);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// The file a line of a message names as `@"<path>"`: its name, not its folder.
pub fn mentioned_name(line: &str) -> Option<String> {
    let path = line.trim().strip_prefix("@\"")?.strip_suffix('"')?;
    path.rsplit(['/', '\\']).next().filter(|n| !n.is_empty()).map(str::to_owned)
}

/// `save` for a file that crossed the command boundary as base64.
pub fn save_base64(data_dir: &Path, name: &str, data: &str) -> Result<PathBuf, String> {
    use base64::Engine;
    // Refused before it is decoded, so a huge body never becomes a huge buffer.
    if data.len() > MAX_BASE64 {
        return Err(format!("'{}' is over the {} MB limit", safe_name(name), MAX_BYTES / MB));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| format!("'{}' did not arrive intact: {e}", safe_name(name)))?;
    save(data_dir, name, &bytes)
}

/// Writes `bytes` to `<data dir>/attachments/<id>/<name>` (one folder each, so two files named
/// alike never meet) and returns that path. Saving also clears out the ones past `KEEP`.
pub fn save(data_dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let shown = safe_name(name);
    if bytes.is_empty() {
        return Err(format!("'{shown}' is empty"));
    }
    if bytes.len() > MAX_BYTES {
        return Err(format!(
            "'{shown}' is {} MB; attachments are limited to {} MB",
            bytes.len().div_ceil(MB),
            MAX_BYTES / MB
        ));
    }
    let root = dir(data_dir);
    prune(&root, KEEP);
    let folder = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&folder)
        .map_err(|e| format!("could not create {}: {e}", folder.display()))?;
    let path = folder.join(&shown);
    std::fs::write(&path, bytes).map_err(|e| {
        // Not `remove_dir`: a write that failed part way leaves a file in it.
        let _ = std::fs::remove_dir_all(&folder);
        format!("could not write {}: {e}", path.display())
    })?;
    Ok(path)
}

/// Removes the saved files `max_age` or more old. A failure is logged and the rest go on.
fn prune(root: &Path, max_age: Duration) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return; // nothing saved yet
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let age = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok());
        if age.is_none_or(|a| a < max_age) {
            continue;
        }
        match std::fs::remove_dir_all(entry.path()) {
            Ok(()) => removed += 1,
            Err(e) => log_warn!("Attachments", "could not remove {}: {e}", entry.path().display()),
        }
    }
    if removed > 0 {
        log_info!("Attachments", "removed {removed} saved file(s) older than {} days", max_age.as_secs() / 86_400);
    }
}

/// A file name that is safe to create anywhere: no folder parts, nothing a shell or a path reads
/// specially, not a name Windows reserves, and not hidden.
fn safe_name(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = leaf
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let cleaned = cleaned.trim_matches('.');
    let (stem, ext) = match cleaned.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ext.len() <= 10 => (stem, Some(ext)),
        _ => (cleaned, None),
    };
    let mut stem: String = stem.chars().take(NAME_CHARS).collect();
    if stem.is_empty() {
        stem = "attachment".into();
    } else if is_reserved(&stem) {
        stem.insert(0, '_');
    }
    match ext {
        Some(ext) => format!("{stem}.{ext}"),
        None => stem,
    }
}

/// Names Windows opens as a device whatever the extension.
fn is_reserved(stem: &str) -> bool {
    let up = stem.to_ascii_uppercase();
    matches!(up.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((up.starts_with("COM") || up.starts_with("LPT"))
            && up.len() == 4
            && up.as_bytes()[3].is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_loses_its_folders_and_anything_unsafe() {
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name(r"C:\Users\me\evil.exe"), "evil.exe");
        assert_eq!(safe_name("Screenshot 2026-12-10 at 9.41.png"), "Screenshot_2026-12-10_at_9.41.png");
        assert_eq!(safe_name("a&b|c\"d.txt"), "a_b_c_d.txt");
        assert_eq!(safe_name(".hidden"), "hidden");
        assert_eq!(safe_name(""), "attachment");
        assert_eq!(safe_name("..."), "attachment");
        assert_eq!(safe_name("ảnh chụp.png"), "ảnh_chụp.png");
    }

    #[test]
    fn a_name_windows_reserves_is_prefixed() {
        assert_eq!(safe_name("nul.txt"), "_nul.txt");
        assert_eq!(safe_name("COM1"), "_COM1");
        assert_eq!(safe_name("lpt9.log"), "_lpt9.log");
        assert_eq!(safe_name("com10.txt"), "com10.txt");
        assert_eq!(safe_name("console.txt"), "console.txt");
    }

    #[test]
    fn a_long_name_is_cut_before_its_extension() {
        let name = safe_name(&format!("{}.png", "x".repeat(300)));
        assert_eq!(name.len(), NAME_CHARS + ".png".len());
        assert!(name.ends_with(".png"));
    }

    #[test]
    fn a_file_is_saved_under_the_data_dir_in_its_own_folder() {
        let data = tempfile::tempdir().unwrap();
        let a = save(data.path(), "shot.png", b"one").unwrap();
        let b = save(data.path(), "shot.png", b"two").unwrap();
        assert_ne!(a, b, "two files named alike do not meet");
        assert!(a.starts_with(dir(data.path())) && a.is_absolute());
        assert_eq!(a.file_name().unwrap(), "shot.png");
        assert_eq!(std::fs::read(&a).unwrap(), b"one");
        assert_eq!(std::fs::read(&b).unwrap(), b"two");
    }

    #[test]
    fn nothing_is_saved_for_an_empty_or_oversized_file() {
        let data = tempfile::tempdir().unwrap();
        assert!(save(data.path(), "a.txt", b"").unwrap_err().contains("empty"));
        let big = vec![0u8; MAX_BYTES + 1];
        let err = save(data.path(), "big.bin", &big).unwrap_err();
        assert!(err.contains("limited to 20 MB"), "{err}");
        assert!(!dir(data.path()).exists(), "a refused file leaves nothing behind");
    }

    #[test]
    fn a_file_that_arrives_as_base64_is_decoded_or_refused() {
        let data = tempfile::tempdir().unwrap();
        let path = save_base64(data.path(), "n.txt", "aGVsbG8=").unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"hello");
        assert!(save_base64(data.path(), "n.txt", "not base64!").unwrap_err().contains("intact"));
        let huge = "A".repeat(MAX_BYTES.div_ceil(3) * 4 + 4);
        assert!(save_base64(data.path(), "n.txt", &huge).unwrap_err().contains("20 MB"));
    }

    #[test]
    fn a_request_can_carry_the_largest_file() {
        use base64::Engine;
        let largest = base64::engine::general_purpose::STANDARD.encode(vec![0u8; MAX_BYTES]);
        assert_eq!(largest.len(), MAX_BASE64);
        let body = serde_json::json!({ "name": "n".repeat(255), "dataBase64": largest }).to_string();
        assert!(body.len() <= MAX_REQUEST_BYTES, "{} > {MAX_REQUEST_BYTES}", body.len());
        // ... and it is the file that is limited, not just the body.
        let data = tempfile::tempdir().unwrap();
        assert!(save_base64(data.path(), "n.bin", &largest).is_ok());
    }

    #[test]
    fn the_folder_is_made_before_anything_is_saved_in_it() {
        let data = tempfile::tempdir().unwrap();
        assert!(!dir(data.path()).exists());
        let made = ensure_dir(data.path()).unwrap();
        assert!(made.is_dir() && made == dir(data.path()));
        ensure_dir(data.path()).unwrap(); // already there: fine
    }

    #[test]
    fn a_mention_names_its_file() {
        assert_eq!(mentioned_name(r#"@"C:\a\b\shot.png""#).as_deref(), Some("shot.png"));
        assert_eq!(mentioned_name(r#"  @"/a/b/notes.txt"  "#).as_deref(), Some("notes.txt"));
        assert_eq!(mentioned_name(HEADER), None);
        assert_eq!(mentioned_name("@\"unclosed"), None);
        assert_eq!(mentioned_name(r#"@"/a/b/""#), None);
    }

    #[test]
    fn saving_clears_out_only_what_is_old() {
        let data = tempfile::tempdir().unwrap();
        let old = save(data.path(), "old.txt", b"x").unwrap();
        // Everything counts as old for a zero age; nothing does for an hour.
        prune(&dir(data.path()), Duration::from_secs(3600));
        assert!(old.exists());
        prune(&dir(data.path()), Duration::ZERO);
        assert!(!old.exists() && !old.parent().unwrap().exists());
        // No folder yet: nothing to do, and no panic.
        prune(&data.path().join("missing"), Duration::ZERO);
    }
}
