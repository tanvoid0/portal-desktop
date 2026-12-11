//! Old leftovers in the OS temp folder (`%TEMP%`): top-level entries in which
//! nothing has changed or appeared for two days (the newer of a file's modified
//! and created time counts, so an old archive unpacked today is new). Deleted for
//! good: the Recycle Bin is pointless for temp junk.
//!
//! Left alone: a folder named `claude` (the agent's scratch space), anything
//! starting with `portal` (our own and sibling sessions' work files) and
//! anything touched inside the window. A file another program has open cannot be
//! deleted and is skipped; an entry where that leaves nothing deleted is reported
//! as skipped, not dropped. A temp setting that points at a drive root or the home
//! folder is refused outright.

use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::util::{norm, par_map, stamp, tree_info, within};
use super::{
    CleanedItem, DevCleaner, DevCleanerGroup, DevCleanerItem, DevCleanerScanContext,
    DevCleanerWalkHooks, FailedCleanItem,
};
use crate::domains::disk::classify::Risk;
use crate::{log_info, log_warn};

const ID: &str = "temp_files";
const LABEL: &str = "Temp files";
const KIND_FILE: &str = "temp-file";
const KIND_DIR: &str = "temp-dir";
/// Entries newer than this are in use or about to be.
const MIN_AGE: Duration = Duration::from_secs(2 * 24 * 3600);

#[derive(Default)]
pub struct TempFilesCleaner {
    /// The folder to clean; the OS temp dir unless a test says otherwise.
    dir: Option<PathBuf>,
}

impl TempFilesCleaner {
    fn dir(&self) -> PathBuf {
        self.dir.clone().unwrap_or_else(std::env::temp_dir)
    }
}

impl DevCleaner for TempFilesCleaner {
    fn id(&self) -> &'static str {
        ID
    }

    fn label(&self) -> &'static str {
        LABEL
    }

    fn needs_roots(&self) -> bool {
        false
    }

    fn scan(
        &self,
        _ctx: &DevCleanerScanContext,
        _hooks: Option<&DevCleanerWalkHooks<'_>>,
    ) -> Result<DevCleanerGroup, String> {
        let dir = self.dir();
        if let Err(why) = check_dir(&dir, home_dir().as_deref()) {
            return Ok(unavailable(why));
        }
        if !dir.is_dir() {
            return Ok(unavailable(format!(
                "temp folder {} not found",
                dir.display()
            )));
        }
        let items = scan_dir(&dir, SystemTime::now());
        Ok(DevCleanerGroup {
            cleaner_id: ID.into(),
            label: LABEL.into(),
            available: true,
            unavailable_reason: None,
            total_bytes: items.iter().map(|i| i.size_bytes).sum(),
            items,
        })
    }

    fn clean(
        &self,
        items: &[DevCleanerItem],
        _permanent: bool,
    ) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
        clean_dir_with(&self.dir(), items, SystemTime::now(), home_dir().as_deref())
    }
}

fn unavailable(reason: String) -> DevCleanerGroup {
    DevCleanerGroup {
        cleaner_id: ID.into(),
        label: LABEL.into(),
        available: false,
        unavailable_reason: Some(reason),
        total_bytes: 0,
        items: vec![],
    }
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// Refuses a temp folder that is not one: a drive root, or the home folder or
/// anything above it. A `TEMP` set wrongly would otherwise turn "delete what is
/// old in temp" into deleting old files from a whole drive or profile.
fn check_dir(dir: &Path, home: Option<&Path>) -> Result<(), String> {
    let mut has_name = false;
    for c in dir.components() {
        match c {
            Component::Normal(_) => has_name = true,
            Component::ParentDir | Component::CurDir => {
                return Err(format!(
                    "temp folder {} is not a plain path, so it is not cleaned",
                    dir.display()
                ))
            }
            _ => {}
        }
    }
    if !has_name {
        return Err(format!(
            "temp folder {} is a drive root, so it is not cleaned",
            dir.display()
        ));
    }
    if home.is_some_and(|h| within(h, dir)) {
        return Err(format!(
            "temp folder {} is your home folder or a folder above it, so it is not cleaned",
            dir.display()
        ));
    }
    Ok(())
}

/// Names we never touch, whatever their age. Windows ignores case and trailing
/// dots and spaces, so `Claude.` and `PORTAL ` are the same folders.
fn protected_name(name: &str) -> bool {
    let n = name.trim_end_matches(['.', ' ']).to_lowercase();
    n == "claude" || n.starts_with("portal")
}

fn age_cutoff(now: SystemTime) -> SystemTime {
    now.checked_sub(MIN_AGE).unwrap_or(SystemTime::UNIX_EPOCH)
}

/// Top-level entries of `dir` whose newest file is older than [`MIN_AGE`],
/// largest first.
fn scan_dir(dir: &Path, now: SystemTime) -> Vec<DevCleanerItem> {
    let cutoff = age_cutoff(now);
    let Ok(rd) = std::fs::read_dir(dir) else {
        return vec![];
    };
    let entries: Vec<(PathBuf, bool)> = rd
        .flatten()
        .filter(|e| !protected_name(&e.file_name().to_string_lossy()))
        .filter_map(|e| {
            let ft = e.file_type().ok()?;
            // Links are neither followed nor removed.
            (!ft.is_symlink()).then(|| (e.path(), ft.is_dir()))
        })
        .collect();

    let measured = par_map(&entries, 6, |(path, is_dir)| {
        let info = tree_info(path, cutoff, usize::MAX, false);
        if info.recent {
            return None;
        }
        // A folder with no files has only its own time to go by.
        let newest = info
            .newest
            .or_else(|| stamp(&std::fs::symlink_metadata(path).ok()?));
        if newest.is_none_or(|t| t >= cutoff) {
            return None;
        }
        Some((info.bytes, info.files, newest, *is_dir))
    });

    let mut items: Vec<DevCleanerItem> = entries
        .iter()
        .zip(measured)
        .filter_map(|((path, _), m)| {
            let (size_bytes, file_count, newest, is_dir) = m?;
            let days = newest
                .and_then(|t| now.duration_since(t).ok())
                .map_or(0, |d| d.as_secs() / 86_400);
            let path = path.to_string_lossy().into_owned();
            let kind = if is_dir { KIND_DIR } else { KIND_FILE };
            Some(DevCleanerItem {
                id: format!("{ID}:{path}"),
                cleaner_id: ID.into(),
                path,
                kind: kind.into(),
                reason: format!("Nothing in it has changed for {days} days; deleted for good"),
                size_bytes,
                file_count,
                risk: Risk::Safe,
                group_label: None,
            })
        })
        .collect();
    items.sort_by_key(|i| std::cmp::Reverse(i.size_bytes));
    items
}

/// `clean_dir_with` with the real home folder; the tests' way in.
#[cfg(test)]
fn clean_dir(
    dir: &Path,
    items: &[DevCleanerItem],
    now: SystemTime,
) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
    clean_dir_with(dir, items, now, home_dir().as_deref())
}

fn clean_dir_with(
    dir: &Path,
    items: &[DevCleanerItem],
    now: SystemTime,
    home: Option<&Path>,
) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
    let mut cleaned = Vec::new();
    let mut failed = Vec::new();
    if let Err(error) = check_dir(dir, home) {
        log_warn!("DiskCleaner", "{error}");
        failed.extend(items.iter().map(|item| FailedCleanItem {
            path: item.path.clone(),
            kind: item.kind.clone(),
            error: error.clone(),
        }));
        return (cleaned, failed);
    }
    let mut in_use = 0usize;
    for item in items {
        let path = Path::new(&item.path);
        match validate(dir, path, &item.kind, now) {
            Err(error) => {
                log_warn!(
                    "DiskCleaner",
                    "temp entry {} not removed: {error}",
                    item.path
                );
                failed.push(FailedCleanItem {
                    path: item.path.clone(),
                    kind: item.kind.clone(),
                    error,
                });
            }
            Ok(()) => {
                let (freed, skipped) = delete_best_effort(path);
                if skipped > 0 {
                    log_info!(
                        "DiskCleaner",
                        "{}: skipped {skipped} file(s) in use, freed {freed} bytes",
                        item.path
                    );
                }
                // Locked leftovers are skipped, not failures, while the rest of
                // the entry went. An entry where nothing could be deleted is
                // reported, so it is not mistaken for one that was cleaned.
                if freed > 0 || !path.exists() {
                    cleaned.push(CleanedItem {
                        path: item.path.clone(),
                        kind: item.kind.clone(),
                        size_bytes: freed,
                    });
                } else {
                    in_use += 1;
                    failed.push(FailedCleanItem {
                        path: item.path.clone(),
                        kind: item.kind.clone(),
                        error: format!(
                            "in use: {} open in another program, so nothing was deleted; skipped",
                            if skipped <= 1 {
                                "a file is".to_string()
                            } else {
                                format!("{skipped} files are")
                            }
                        ),
                    });
                }
            }
        }
    }
    if in_use > 0 {
        log_warn!(
            "DiskCleaner",
            "{in_use} temp entr{} in use, skipped",
            if in_use == 1 { "y" } else { "ies" }
        );
    }
    (cleaned, failed)
}

/// Is `path` still a direct, old, unprotected child of the temp dir?
fn validate(dir: &Path, path: &Path, kind: &str, now: SystemTime) -> Result<(), String> {
    if kind != KIND_FILE && kind != KIND_DIR {
        return Err(format!("not a temp item ({kind})"));
    }
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err("the path contains . or .. segments".into());
    }
    let parent_ok = path.parent().is_some_and(|p| norm(p) == norm(dir));
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
    let Some(name) = name.filter(|_| parent_ok) else {
        return Err("not directly inside the temp folder".into());
    };
    if protected_name(&name) {
        return Err("protected name; never removed".into());
    }
    let meta = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.file_type().is_symlink() {
        return Err("a link; not followed".into());
    }
    if tree_info(path, age_cutoff(now), usize::MAX, false).recent {
        return Err("something in it changed in the last 2 days".into());
    }
    Ok(())
}

/// Deletes what it can: `(bytes freed, files that could not be deleted)`. Never
/// follows a link.
fn delete_best_effort(path: &Path) -> (u64, u64) {
    let mut freed = 0u64;
    let mut skipped = 0u64;
    let mut dirs = Vec::new();
    let mut stack = vec![path.to_path_buf()];
    while let Some(p) = stack.pop() {
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.is_dir() {
            if let Ok(rd) = std::fs::read_dir(&p) {
                stack.extend(rd.flatten().map(|e| e.path()));
            }
            dirs.push(p);
            continue;
        }
        let size = if meta.is_file() { meta.len() } else { 0 };
        // A directory link needs remove_dir; a file or file link needs remove_file.
        let removed = std::fs::remove_file(&p).or_else(|e| {
            if meta.file_type().is_symlink() {
                std::fs::remove_dir(&p)
            } else {
                Err(e)
            }
        });
        match removed {
            Ok(()) => freed += size,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => skipped += 1,
        }
    }
    // Deepest first; a folder that still holds a locked file stays.
    for d in dirs.iter().rev() {
        let _ = std::fs::remove_dir(d);
    }
    (freed, skipped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(p: &Path, bytes: usize) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, vec![7u8; bytes]).unwrap();
    }

    fn days(n: u64) -> SystemTime {
        SystemTime::now() + Duration::from_secs(n * 86_400)
    }

    #[test]
    fn offers_old_entries_largest_first_and_skips_protected_and_fresh_ones() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("small.tmp"), 10);
        write(&t.join("big-dir/a/b.bin"), 5000);
        write(&t.join("claude/scratch.txt"), 100);
        write(&t.join("Portal-test/x"), 100);
        write(&t.join("portal_x.log"), 100);

        // Five days on, everything is old.
        let items = scan_dir(t, days(5));
        let names: Vec<_> = items
            .iter()
            .map(|i| {
                Path::new(&i.path)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(
            names,
            vec!["big-dir", "small.tmp"],
            "largest first, protected names skipped"
        );
        assert_eq!(items[0].kind, KIND_DIR);
        assert_eq!((items[0].size_bytes, items[0].file_count), (5000, 1));
        assert_eq!(items[1].kind, KIND_FILE);
        assert!(items.iter().all(|i| i.risk == Risk::Safe));

        // Right now everything was just written, so nothing is offered.
        assert!(scan_dir(t, SystemTime::now()).is_empty());
    }

    #[test]
    fn one_recent_file_keeps_the_whole_entry() {
        let d = tempfile::tempdir().unwrap();
        write(&d.path().join("mixed/new.txt"), 10);
        // The folder holds one file written just now: at day 1 it is recent.
        assert!(scan_dir(d.path(), days(1)).is_empty());
        assert_eq!(scan_dir(d.path(), days(3)).len(), 1);
    }

    #[test]
    fn group_totals_the_items() {
        let d = tempfile::tempdir().unwrap();
        write(&d.path().join("a"), 30);
        let cleaner = TempFilesCleaner {
            dir: Some(d.path().to_path_buf()),
        };
        // The cleaner scans at the real time: nothing is old enough yet.
        let g = cleaner
            .scan(&DevCleanerScanContext::default(), None)
            .unwrap();
        assert!(g.available && g.items.is_empty() && g.total_bytes == 0);
        let g = TempFilesCleaner {
            dir: Some(d.path().join("missing")),
        }
        .scan(&DevCleanerScanContext::default(), None)
        .unwrap();
        assert!(!g.available);
    }

    #[test]
    fn clean_deletes_old_entries_and_refuses_everything_else() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("old-dir/a.bin"), 400);
        write(&t.join("old.tmp"), 25);
        write(&t.join("claude/keep.txt"), 5);
        write(&t.join("sub/nested/deep.tmp"), 5);
        let outside = tempfile::tempdir().unwrap();
        write(&outside.path().join("elsewhere.tmp"), 5);

        let later = days(5);
        let items = scan_dir(t, later);
        assert_eq!(items.len(), 3, "old-dir, old.tmp, sub");

        let req = |p: PathBuf, kind: &str| DevCleanerItem {
            path: p.to_string_lossy().into_owned(),
            kind: kind.into(),
            ..items[0].clone()
        };
        let mut batch: Vec<DevCleanerItem> = items.clone();
        batch.push(req(t.join("claude"), KIND_DIR)); // protected name
        batch.push(req(t.join("sub").join("nested"), KIND_DIR)); // not a direct child
        batch.push(req(outside.path().join("elsewhere.tmp"), KIND_FILE)); // other folder
        batch.push(req(t.join("old.tmp"), "projects")); // wrong kind

        let (cleaned, failed) = clean_dir(t, &batch, later);

        assert_eq!(cleaned.len(), 3);
        assert_eq!(
            cleaned.iter().map(|c| c.size_bytes).sum::<u64>(),
            400 + 25 + 5
        );
        assert!(
            !t.join("old-dir").exists() && !t.join("old.tmp").exists() && !t.join("sub").exists()
        );
        assert!(t.join("claude/keep.txt").exists());
        assert!(outside.path().join("elsewhere.tmp").exists());
        assert_eq!(
            failed.len(),
            4,
            "{:?}",
            failed.iter().map(|f| &f.error).collect::<Vec<_>>()
        );
    }

    #[test]
    fn clean_refuses_what_changed_since_the_scan() {
        let d = tempfile::tempdir().unwrap();
        write(&d.path().join("a.tmp"), 10);
        let items = scan_dir(d.path(), days(5));
        // Time has not actually passed: the file is brand new to clean.
        let (cleaned, failed) = clean_dir(d.path(), &items, SystemTime::now());
        assert!(cleaned.is_empty());
        assert!(failed[0].error.contains("2 days"), "{}", failed[0].error);
        assert!(d.path().join("a.tmp").exists());
    }

    #[test]
    #[cfg(windows)]
    fn a_locked_file_is_skipped_not_failed() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("mixed/free.bin"), 100);
        write(&t.join("mixed/locked.bin"), 50);
        // share_mode(0) = nobody else may open or delete it.
        let _held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(t.join("mixed/locked.bin"))
            .unwrap();

        let later = days(5);
        let items = scan_dir(t, later);
        let (cleaned, failed) = clean_dir(t, &items, later);

        let errors: Vec<_> = failed.iter().map(|f| &f.error).collect();
        assert!(
            failed.is_empty(),
            "locked files are not failures: {errors:?}"
        );
        assert_eq!(cleaned.len(), 1);
        assert_eq!(cleaned[0].size_bytes, 100, "only the freed bytes count");
        assert!(t.join("mixed/locked.bin").exists());
        assert!(!t.join("mixed/free.bin").exists());
    }

    #[test]
    fn a_temp_setting_that_is_a_drive_root_or_home_is_refused() {
        let root = if cfg!(windows) { r"C:\" } else { "/" };
        assert!(check_dir(Path::new(root), None)
            .unwrap_err()
            .contains("drive root"));
        assert!(check_dir(Path::new("a/../b"), None)
            .unwrap_err()
            .contains("plain path"));

        let home = PathBuf::from(if cfg!(windows) {
            r"C:\Users\me"
        } else {
            "/home/me"
        });
        assert!(check_dir(
            &home.join("AppData").join("Local").join("Temp"),
            Some(&home)
        )
        .is_ok());
        assert!(check_dir(&home, Some(&home))
            .unwrap_err()
            .contains("home folder"));
        assert!(check_dir(home.parent().unwrap(), Some(&home))
            .unwrap_err()
            .contains("home folder"));

        // Clean refuses too, and leaves the old files alone.
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("old.tmp"), 10);
        let later = days(5);
        let items = scan_dir(t, later);
        assert_eq!(items.len(), 1);
        let (cleaned, failed) = clean_dir_with(t, &items, later, Some(t));
        assert!(cleaned.is_empty() && failed.len() == 1);
        assert!(
            failed[0].error.contains("home folder"),
            "{}",
            failed[0].error
        );
        assert!(t.join("old.tmp").exists());

        // And the scan reports it instead of listing a drive's files.
        let g = TempFilesCleaner {
            dir: Some(PathBuf::from(root)),
        }
        .scan(&DevCleanerScanContext::default(), None)
        .unwrap();
        assert!(!g.available && g.items.is_empty());
    }

    #[test]
    fn an_old_modified_time_does_not_hide_a_new_file() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("unpacked.tmp"), 10);
        let f = std::fs::OpenOptions::new()
            .write(true)
            .open(t.join("unpacked.tmp"))
            .unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(30 * 86_400))
            .unwrap();
        drop(f);
        let meta = std::fs::metadata(t.join("unpacked.tmp")).unwrap();
        if meta.created().is_err() {
            eprintln!("no creation time on this filesystem; skipping");
            return;
        }
        // Modified a month ago, but it appeared a moment ago.
        assert!(scan_dir(t, SystemTime::now()).is_empty());
        let items = scan_dir(t, days(5));
        assert_eq!(items.len(), 1);
        let (cleaned, failed) = clean_dir(t, &items, SystemTime::now());
        assert!(cleaned.is_empty() && failed.len() == 1);
        assert!(t.join("unpacked.tmp").exists());
    }

    #[test]
    fn protected_names_ignore_case_trailing_dots_and_spaces() {
        for name in [
            "claude",
            "Claude",
            "CLAUDE.",
            "claude ",
            "claude. .",
            "portal",
            "Portal-x",
            "PORTAL_y. ",
        ] {
            assert!(protected_name(name), "{name:?}");
        }
        for name in ["claudes", "xclaude", "my-portal", "cache"] {
            assert!(!protected_name(name), "{name:?}");
        }
    }

    /// Windows drops trailing dots and spaces, so `claude.` opens `claude`.
    #[test]
    #[cfg(windows)]
    fn a_protected_folder_cannot_be_named_through_a_trailing_dot() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("claude/keep.txt"), 5);
        write(&t.join("old.tmp"), 10);
        let later = days(5);
        let items = scan_dir(t, later);
        let aimed = DevCleanerItem {
            path: t.join("claude.").to_string_lossy().into_owned(),
            kind: KIND_DIR.into(),
            ..items[0].clone()
        };
        let (cleaned, failed) = clean_dir(t, &[aimed], later);
        assert!(cleaned.is_empty() && failed[0].error.contains("protected"));
        assert!(t.join("claude/keep.txt").exists());
    }

    #[test]
    #[cfg(windows)]
    fn an_entry_where_everything_is_locked_is_reported_not_dropped() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = tempfile::tempdir().unwrap();
        let t = d.path();
        write(&t.join("held/locked.bin"), 50);
        write(&t.join("free.tmp"), 10);
        let _held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(t.join("held/locked.bin"))
            .unwrap();

        let later = days(5);
        let items = scan_dir(t, later);
        let (cleaned, failed) = clean_dir(t, &items, later);

        assert_eq!(cleaned.len(), 1, "free.tmp goes");
        assert_eq!(failed.len(), 1, "the locked entry is not silently dropped");
        assert!(failed[0].path.ends_with("held"));
        assert!(
            failed[0].error.contains("in use") && failed[0].error.contains("skipped"),
            "{}",
            failed[0].error
        );
        assert!(t.join("held/locked.bin").exists());
    }
}
