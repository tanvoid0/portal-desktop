//! Cargo build output that lives outside the project, where the `target`
//! cleaner in `projects` never looks. With `build-dir = ".../build/{workspace-path-hash}"`
//! in a Cargo config every checkout (main plus each worktree) of every crate dir
//! gets its own 3-30 GB build dir that nothing removes when the checkout goes.
//! This is the in-app version of `scripts/prune-build-dirs.mjs`.
//!
//! Three kinds of item:
//! - `cargo-build-dir`: `<root>/build/<2 hex>/<14 hex>` that no checkout under
//!   the scanned folders uses (Review: a checkout outside them may);
//! - `cargo-incremental`: incremental caches idle for 3 days inside a live dir (Safe);
//! - `cargo-target-dir`: a whole target dir untouched for 7 days that no
//!   checkout uses (Review).
//!
//! `clean` gets no scan roots, so it cannot recompute which dirs are live. It
//! relies on what the last scan in this process recognised, plus the dir's own
//! shape and age, and it refuses while cargo, rustc or a linker runs.

use std::collections::{BTreeSet, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use serde_json::Value;

use super::discovery;
use super::known_caches::fast_dir_size;
use super::util::{norm, par_map, processes, run_cmd, tree_info, within, ProcInfo};
use super::{
    CleanedItem, DevCleaner, DevCleanerGroup, DevCleanerItem, DevCleanerScanContext,
    DevCleanerWalkHooks, FailedCleanItem,
};
use crate::domains::disk::classify::Risk;
use crate::{log_info, log_warn};

const ID: &str = "cargo_build_dirs";
const LABEL: &str = "Cargo build dirs";
const KIND_BUILD: &str = "cargo-build-dir";
const KIND_INCREMENTAL: &str = "cargo-incremental";
const KIND_TARGET: &str = "cargo-target-dir";

const DAY: Duration = Duration::from_secs(24 * 3600);
const INCREMENTAL_IDLE: Duration = Duration::from_secs(3 * 24 * 3600);
const TARGET_IDLE: Duration = Duration::from_secs(7 * 24 * 3600);
const METADATA_TIMEOUT: Duration = Duration::from_secs(60);

/// Process names (lowercase, no `.exe`) that hold locks in a build dir while
/// they run.
const BUILD_TOOLS: &[&str] = &[
    "cargo",
    "rustc",
    "rustdoc",
    "clippy-driver",
    "link",
    "lld-link",
    "rust-lld",
];

pub struct CargoBuildDirsCleaner;

impl DevCleaner for CargoBuildDirsCleaner {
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
        "Pick a folder to look for Rust projects and their build dirs"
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
        let known = RECOGNISED
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        clean_with(items, &processes(), SystemTime::now(), &known)
    }
}

impl CargoBuildDirsCleaner {
    /// `scan` as of `now`; the live test passes a later time to see what idle
    /// dirs would be listed.
    pub(super) fn scan_at(
        &self,
        ctx: &DevCleanerScanContext,
        hooks: Option<&DevCleanerWalkHooks<'_>>,
        now: SystemTime,
    ) -> Result<DevCleanerGroup, String> {
        if let Err(e) = cargo_version() {
            return Ok(group(
                Some(format!(
                    "cargo is not on PATH ({e}); install Rust to use this"
                )),
                vec![],
            ));
        }
        let found = discovery::discover(&ctx.roots, &ctx.extra_protected, hooks)?;
        let started = SystemTime::now();

        // The walk is reused for a short while: a checkout removed since then is
        // gone, not unreadable, and its build dir is exactly what should show up.
        let crates: Vec<&PathBuf> = found
            .crates
            .iter()
            .filter(|d| d.join("Cargo.toml").is_file())
            .collect();
        let results = par_map(&crates, 6, |dir| ((*dir).clone(), crate_dirs(dir)));
        let mut live = Live::default();
        let mut uncertain = 0usize;
        for (dir, r) in results {
            match r {
                Ok(meta) => live.add(&meta),
                // Cargo ran and rejected the manifest or workspace: nothing builds
                // from it, so it cannot own a build dir that is in use.
                Err(e) if !is_environment_error(&e) => {
                    log_info!(
                        "DiskCleaner",
                        "skipping {}: {}",
                        dir.display(),
                        e.lines().next().unwrap_or("manifest rejected")
                    );
                }
                Err(e) => {
                    uncertain += 1;
                    log_warn!(
                        "DiskCleaner",
                        "cargo metadata failed in {}: {e}",
                        dir.display()
                    );
                }
            }
        }
        log_info!(
            "DiskCleaner",
            "cargo build dirs: {} crate dir(s), {} checkout build dir(s), {} target dir(s), {uncertain} unreadable",
            crates.len(),
            live.build_dirs.len(),
            live.targets.len()
        );
        // A crate we could not read may own any build dir, so none counts as orphaned.
        let candidates = plan(&live, now, started, uncertain == 0);
        remember(&live);

        let busy = busy_reason(&processes());
        let sizes = par_map(&candidates, 6, |c| fast_dir_size(&c.path));
        let mut items: Vec<DevCleanerItem> = candidates
            .into_iter()
            .zip(sizes)
            .map(|(c, size)| {
                let mut reason = c.reason;
                if let Some(b) = &busy {
                    reason += &format!(" Cannot be removed while {b}.");
                }
                let path = c.path.to_string_lossy().into_owned();
                DevCleanerItem {
                    id: format!("{ID}:{path}"),
                    cleaner_id: ID.into(),
                    path,
                    kind: c.kind.into(),
                    reason,
                    size_bytes: size,
                    file_count: 0,
                    risk: c.risk,
                    group_label: None,
                }
            })
            .collect();
        items.sort_by_key(|i| std::cmp::Reverse(i.size_bytes));
        Ok(group(None, items))
    }
}

fn group(unavailable: Option<String>, items: Vec<DevCleanerItem>) -> DevCleanerGroup {
    DevCleanerGroup {
        cleaner_id: ID.into(),
        label: LABEL.into(),
        available: unavailable.is_none(),
        unavailable_reason: unavailable,
        total_bytes: items.iter().map(|i| i.size_bytes).sum(),
        items,
    }
}

fn busy_reason(procs: &[ProcInfo]) -> Option<String> {
    procs
        .iter()
        .find(|p| BUILD_TOOLS.contains(&p.short_name().as_str()))
        .map(|p| format!("{} (pid {}) is running", p.name, p.pid))
}

// ── cargo metadata ──────────────────────────────────────────────────────────

fn cargo_version() -> Result<(), String> {
    let o = run_cmd("cargo", &["--version"], None, &[], Duration::from_secs(30))?;
    if o.success {
        Ok(())
    } else {
        Err(o.message("cargo --version failed"))
    }
}

struct CrateDirs {
    workspace_root: PathBuf,
    target: PathBuf,
    /// Set when Cargo keeps intermediates apart from final artifacts.
    build: Option<PathBuf>,
}

/// A failure that says nothing about the crate: cargo did not run, hung, or
/// rustup could not pick a toolchain.
fn is_environment_error(msg: &str) -> bool {
    [
        "could not start",
        "did not finish within",
        "rustup",
        "toolchain",
    ]
    .iter()
    .any(|m| msg.contains(m))
}

/// False when the path starts on a drive that is not mounted.
fn drive_exists(p: &Path) -> bool {
    let root: PathBuf = p
        .components()
        .take_while(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
        .collect();
    root.as_os_str().is_empty() || root.exists()
}

fn read_metadata(dir: &Path, env: &[(&str, &str)]) -> Result<CrateDirs, String> {
    // cwd matters: .cargo/config.toml is found from the working dir, not the manifest.
    // No auto-install of a pinned toolchain: this is a read-only scan.
    let mut full_env = vec![("RUSTUP_AUTO_INSTALL", "0")];
    full_env.extend_from_slice(env);
    let o = run_cmd(
        "cargo",
        &["metadata", "--no-deps", "--format-version", "1"],
        Some(dir),
        &full_env,
        METADATA_TIMEOUT,
    )?;
    if !o.success {
        return Err(o.message("cargo metadata failed"));
    }
    parse_metadata(&o.stdout)
}

fn parse_metadata(json: &str) -> Result<CrateDirs, String> {
    let v: Value =
        serde_json::from_str(json).map_err(|e| format!("unreadable cargo metadata: {e}"))?;
    let path = |key: &str| v.get(key).and_then(Value::as_str).map(PathBuf::from);
    Ok(CrateDirs {
        workspace_root: path("workspace_root").ok_or("cargo metadata has no workspace_root")?,
        target: path("target_directory").ok_or("cargo metadata has no target_directory")?,
        build: path("build_directory"),
    })
}

/// The dirs Cargo would use for the crate in `dir`. The Cargo config may name a
/// drive this machine does not have; then, like `scripts/release-install.mjs`,
/// the target moves to `PORTAL_BUILD_ROOT` or `<this drive>:\build\cargo\portal-desktop`.
/// `CARGO_TARGET_DIR` and `CARGO_BUILD_BUILD_DIR` in our environment are honoured
/// because the child inherits them.
fn crate_dirs(dir: &Path) -> Result<CrateDirs, String> {
    let meta = read_metadata(dir, &[])?;
    let missing =
        meta.build.as_deref().is_some_and(|b| !drive_exists(b)) || !drive_exists(&meta.target);
    if !missing {
        return Ok(meta);
    }
    let target = match std::env::var("CARGO_TARGET_DIR") {
        Ok(t) if drive_exists(Path::new(&t)) => PathBuf::from(t),
        _ => fallback_target(dir),
    };
    let build = target.join("build").join("{workspace-path-hash}");
    let (target, build) = (target.to_string_lossy(), build.to_string_lossy());
    read_metadata(
        dir,
        &[
            ("CARGO_TARGET_DIR", &*target),
            ("CARGO_BUILD_BUILD_DIR", &*build),
        ],
    )
}

fn fallback_target(dir: &Path) -> PathBuf {
    if let Ok(root) = std::env::var("PORTAL_BUILD_ROOT") {
        return PathBuf::from(root);
    }
    let drive: PathBuf = dir
        .components()
        .take_while(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
        .collect();
    drive.join("build").join("cargo").join("portal-desktop")
}

// ── What is live, what is not ───────────────────────────────────────────────

/// What the scanned checkouts use.
#[derive(Default)]
struct Live {
    /// Per-checkout build dirs: `<root>/build/<2 hex>/<14 hex>`.
    build_dirs: BTreeSet<PathBuf>,
    /// Out-of-tree target dirs with intermediates inside (no separate build dir).
    shared_targets: BTreeSet<PathBuf>,
    /// Every out-of-tree target dir in use.
    targets: BTreeSet<PathBuf>,
}

impl Live {
    fn add(&mut self, meta: &CrateDirs) {
        if let Some(b) = meta
            .build
            .as_ref()
            .filter(|b| norm(b) != norm(&meta.target))
        {
            self.build_dirs.insert(b.clone());
        }
        // A target inside the project is the `projects` cleaner's business.
        if within(&meta.target, &meta.workspace_root) {
            return;
        }
        self.targets.insert(meta.target.clone());
        if meta
            .build
            .as_ref()
            .is_none_or(|b| norm(b) == norm(&meta.target))
        {
            self.shared_targets.insert(meta.target.clone());
        }
    }

    /// `<root>/build` of every hashed build dir.
    fn build_roots(&self) -> BTreeSet<PathBuf> {
        self.build_dirs
            .iter()
            .filter(|d| hashed_layout(d))
            .filter_map(|d| Some(d.parent()?.parent()?.to_path_buf()))
            .collect()
    }

    /// Folders that hold sibling target dirs.
    fn containers(&self) -> BTreeSet<PathBuf> {
        let from_targets = self.targets.iter().filter_map(|t| t.parent());
        let from_roots = self.build_roots();
        let from_roots = from_roots
            .iter()
            .filter_map(|r| r.parent()?.parent())
            .map(Path::to_path_buf)
            .collect::<Vec<_>>();
        from_targets
            .map(Path::to_path_buf)
            .chain(from_roots)
            .collect()
    }

    /// Dirs whose `debug/incremental` and `release/incremental` are worth trimming.
    fn incremental_homes(&self) -> impl Iterator<Item = &PathBuf> {
        self.build_dirs.iter().chain(self.shared_targets.iter())
    }
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn name_of(p: &Path) -> &str {
    p.file_name().and_then(|n| n.to_str()).unwrap_or("")
}

/// `…/<2 hex>/<14 hex>`
fn hashed_layout(dir: &Path) -> bool {
    is_hex(name_of(dir), 14) && dir.parent().is_some_and(|p| is_hex(name_of(p), 2))
}

/// A Cargo target dir: Cargo writes `.rustc_info.json` at its top, and the
/// standard CACHEDIR.TAG together with a profile or build folder.
fn looks_like_target(dir: &Path) -> bool {
    dir.join(".rustc_info.json").is_file()
        || (dir.join("CACHEDIR.TAG").is_file()
            && ["debug", "release", "build"]
                .iter()
                .any(|d| dir.join(d).is_dir()))
}

// ── Plan ────────────────────────────────────────────────────────────────────

struct Candidate {
    path: PathBuf,
    kind: &'static str,
    risk: Risk,
    reason: String,
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return vec![];
    };
    rd.flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path())
        .collect()
}

fn modified(p: &Path) -> Option<SystemTime> {
    std::fs::symlink_metadata(p).ok()?.modified().ok()
}

fn age_days(now: SystemTime, t: Option<SystemTime>) -> u64 {
    t.and_then(|t| now.duration_since(t).ok())
        .map_or(0, |d| d.as_secs() / DAY.as_secs())
}

/// Candidates, given what is live. `started` is when the live set was read: a
/// dir born after it may belong to a checkout that was not in that set.
/// `orphans` is false when the live set may be incomplete.
fn plan(live: &Live, now: SystemTime, started: SystemTime, orphans: bool) -> Vec<Candidate> {
    let mut out = Vec::new();
    let live_keys: HashSet<String> = live.build_dirs.iter().map(|d| norm(d)).collect();

    if orphans {
        for root in live.build_roots() {
            for a in subdirs(&root).into_iter().filter(|a| is_hex(name_of(a), 2)) {
                for dir in subdirs(&a).into_iter().filter(|b| is_hex(name_of(b), 14)) {
                    let born = std::fs::symlink_metadata(&dir)
                        .and_then(|m| m.created())
                        .ok();
                    if live_keys.contains(&norm(&dir)) || born.is_some_and(|b| b >= started) {
                        continue;
                    }
                    // Only the scanned folders were searched, so a checkout on
                    // another drive or folder may still use this: Review, not Safe.
                    out.push(Candidate {
                        reason: "Not used by any checkout found in the scanned folders. A checkout outside \
                                 them could still use it; the next build recreates what it needs."
                            .into(),
                        path: dir,
                        kind: KIND_BUILD,
                        risk: Risk::Review,
                    });
                }
            }
        }
    }

    let cutoff = now
        .checked_sub(INCREMENTAL_IDLE)
        .unwrap_or(SystemTime::UNIX_EPOCH);
    for home in live.incremental_homes() {
        for profile in ["debug", "release"] {
            for child in subdirs(&home.join(profile).join("incremental")) {
                let t = modified(&child);
                if t.is_some_and(|t| t < cutoff) {
                    out.push(Candidate {
                        reason: format!(
                            "Incremental cache idle for {} days, inside a build dir that is still used; rebuilt on demand.",
                            age_days(now, t)
                        ),
                        path: child,
                        kind: KIND_INCREMENTAL,
                        risk: Risk::Safe,
                    });
                }
            }
        }
    }

    let cutoff = now
        .checked_sub(TARGET_IDLE)
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let live_roots = live.build_roots();
    for container in live.containers() {
        for dir in subdirs(&container) {
            if !looks_like_target(&dir) {
                continue;
            }
            // Equal to, holding, or inside something a checkout uses.
            let related = live
                .targets
                .iter()
                .chain(live.build_dirs.iter())
                .chain(live_roots.iter())
                .any(|l| within(&dir, l) || within(l, &dir));
            if related {
                continue;
            }
            let info = tree_info(&dir, cutoff, 3, true);
            if info.recent {
                continue;
            }
            out.push(Candidate {
                reason: format!(
                    "Cargo target dir untouched for {} days and not used by any checkout under the scanned \
                     folders. The next build in it starts from scratch.",
                    age_days(now, info.newest)
                ),
                path: dir,
                kind: KIND_TARGET,
                risk: Risk::Review,
            });
        }
    }
    out
}

// ── Recognised dirs (what clean may touch) ──────────────────────────────────

/// Accumulated over every scan in this process: each entry came from a scan, so
/// `clean` refuses anything a scan has not recognised.
#[derive(Default, Clone)]
struct Recognised {
    build_roots: HashSet<String>,
    /// Dirs some scan found in use; never removed as orphans.
    live_dirs: HashSet<String>,
    containers: HashSet<String>,
    /// Every target dir, build dir and build root a checkout uses: a target dir
    /// equal to, holding or inside one of these is in use.
    in_use: HashSet<String>,
}

impl Recognised {
    fn of(live: &Live) -> Self {
        let roots = live.build_roots();
        Self {
            build_roots: roots.iter().map(|p| norm(p)).collect(),
            live_dirs: live.incremental_homes().map(|p| norm(p)).collect(),
            containers: live.containers().iter().map(|p| norm(p)).collect(),
            in_use: live
                .targets
                .iter()
                .chain(live.build_dirs.iter())
                .chain(roots.iter())
                .map(|p| norm(p))
                .collect(),
        }
    }

    fn absorb(&mut self, other: Self) {
        self.build_roots.extend(other.build_roots);
        self.live_dirs.extend(other.live_dirs);
        self.containers.extend(other.containers);
        self.in_use.extend(other.in_use);
    }

    /// `dir` (normalised) is, holds, or sits inside something a checkout uses.
    fn is_in_use(&self, dir: &str) -> bool {
        self.in_use.iter().any(|l| {
            dir == l || dir.starts_with(&format!("{l}/")) || l.starts_with(&format!("{dir}/"))
        })
    }
}

static RECOGNISED: LazyLock<Mutex<Recognised>> = LazyLock::new(Mutex::default);

fn remember(live: &Live) {
    RECOGNISED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .absorb(Recognised::of(live));
}

/// True when any segment of the text is `.` or `..`. `Path::components` drops
/// an inner `.`, so the raw text is what gets checked.
fn has_dot_segments(path: &Path) -> bool {
    path.to_string_lossy()
        .split(['/', '\\'])
        .any(|s| s == "." || s == "..")
}

// ── Clean ───────────────────────────────────────────────────────────────────

fn clean_with(
    items: &[DevCleanerItem],
    procs: &[ProcInfo],
    now: SystemTime,
    known: &Recognised,
) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
    let mut cleaned = Vec::new();
    let mut failed = Vec::new();
    for item in items {
        let path = Path::new(&item.path);
        let outcome = match busy_reason(procs) {
            Some(b) => Err(format!(
                "{b}, which holds locks in build dirs; try again when it exits"
            )),
            None => validate(path, &item.kind, now, known),
        }
        .and_then(|()| {
            let bytes = fast_dir_size(path);
            log_info!("DiskCleaner", "deleting {} ({bytes} bytes)", path.display());
            std::fs::remove_dir_all(path)
                .map(|()| bytes)
                .map_err(|e| format!("could not delete {}: {e}", path.display()))
        });
        match outcome {
            Ok(size_bytes) => cleaned.push(CleanedItem {
                path: item.path.clone(),
                kind: item.kind.clone(),
                size_bytes,
            }),
            Err(error) => {
                log_warn!("DiskCleaner", "{} not removed: {error}", item.path);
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

/// Is `path` still the kind of thing a scan offered, in a place a scan found?
fn validate(path: &Path, kind: &str, now: SystemTime, known: &Recognised) -> Result<(), String> {
    // `<live>/debug/incremental/..` passes every shape check below and deletes
    // the whole `debug` dir, so a path that is not already plain text is refused.
    if has_dot_segments(path) {
        return Err("the path contains . or .. segments".into());
    }
    let meta = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("not a plain folder".into());
    }
    // What would be deleted is what the shape checks looked at: no link, junction
    // or alias in the middle of the path.
    let real = std::fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if norm(&real) != norm(path) {
        return Err(format!(
            "the path resolves to {} through a link or alias; scan again",
            real.display()
        ));
    }
    let ancestor = |n: usize| path.ancestors().nth(n);
    let in_set =
        |set: &HashSet<String>, p: Option<&Path>| p.is_some_and(|p| set.contains(&norm(p)));
    let not_found = "not inside a folder the last scan recognised; scan again first";
    match kind {
        KIND_BUILD => {
            if !hashed_layout(path) {
                return Err("not a Cargo per-checkout build dir (<2 hex>/<14 hex>)".into());
            }
            if known.live_dirs.contains(&norm(path)) {
                return Err("a checkout is using this build dir".into());
            }
            if !in_set(&known.build_roots, ancestor(2)) {
                return Err(not_found.into());
            }
        }
        KIND_INCREMENTAL => {
            let in_incremental = path.parent().is_some_and(|p| name_of(p) == "incremental");
            let profile = ancestor(2).is_some_and(|p| matches!(name_of(p), "debug" | "release"));
            if !in_incremental || !profile {
                return Err("not an incremental cache folder".into());
            }
            if !in_set(&known.live_dirs, ancestor(3)) {
                return Err(not_found.into());
            }
            let cutoff = now
                .checked_sub(INCREMENTAL_IDLE)
                .unwrap_or(SystemTime::UNIX_EPOCH);
            if modified(path).is_none_or(|t| t >= cutoff) {
                return Err("used within the last 3 days".into());
            }
        }
        KIND_TARGET => {
            if !looks_like_target(path) {
                return Err("does not look like a Cargo target dir".into());
            }
            if !in_set(&known.containers, ancestor(1)) {
                return Err(not_found.into());
            }
            // Same liveness test the scan used; a checkout may have started
            // using it since.
            if known.is_in_use(&norm(path)) {
                return Err("a checkout is using this target dir".into());
            }
            let cutoff = now
                .checked_sub(TARGET_IDLE)
                .unwrap_or(SystemTime::UNIX_EPOCH);
            if tree_info(path, cutoff, 3, true).recent {
                return Err("touched within the last 7 days".into());
            }
        }
        other => return Err(format!("not a Cargo build item ({other})")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(c: char, n: usize) -> String {
        std::iter::repeat_n(c, n).collect()
    }

    fn mk(path: &Path) {
        std::fs::create_dir_all(path).unwrap();
        std::fs::write(path.join("data.bin"), vec![1u8; 64]).unwrap();
    }

    fn later(days: u64) -> SystemTime {
        SystemTime::now() + DAY * days as u32
    }

    /// `<root>/build/<ab>/<live>` and `<…>/<dead>`, plus a checkout's `Live` set.
    struct Layout {
        /// Keeps the folder alive.
        _tmp: tempfile::TempDir,
        /// The folder with every alias resolved, which is what `clean` compares paths to.
        root: PathBuf,
        live_dir: PathBuf,
        orphan: PathBuf,
        live: Live,
    }

    fn layout() -> Layout {
        let tmp = tempfile::tempdir().unwrap();
        // Without the `\\?\` prefix canonicalize adds on Windows: pushing `..` on
        // a verbatim path resolves it by text, which would hide what these tests aim at.
        let canon = std::fs::canonicalize(tmp.path()).unwrap();
        let text = canon.to_string_lossy().into_owned();
        let root = match text.strip_prefix(r"\\?\") {
            Some(plain) if !plain.starts_with("UNC") => PathBuf::from(plain),
            _ => canon,
        };
        let target = root.join("cargo").join("proj");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join(".rustc_info.json"), "{}").unwrap();
        let live_dir = target.join("build").join("ab").join(hex('1', 14));
        let orphan = target.join("build").join("ab").join(hex('2', 14));
        mk(&live_dir.join("debug").join("deps"));
        mk(&live_dir.join("debug").join("incremental").join("crate-xyz"));
        mk(&orphan.join("debug").join("deps"));

        let mut live = Live::default();
        live.add(&CrateDirs {
            workspace_root: root.join("src").join("proj"),
            target: target.clone(),
            build: Some(live_dir.clone()),
        });
        Layout {
            _tmp: tmp,
            root,
            live_dir,
            orphan,
            live,
        }
    }

    #[test]
    fn metadata_json_is_read() {
        let m = parse_metadata(
            r#"{"workspace_root":"D:/p/app","target_directory":"D:/b/app","build_directory":"D:/b/app/build/ab/cd","packages":[]}"#,
        )
        .unwrap();
        assert_eq!(m.target, PathBuf::from("D:/b/app"));
        assert_eq!(m.build, Some(PathBuf::from("D:/b/app/build/ab/cd")));
        assert!(parse_metadata("{}").is_err());
        // Older cargo has no build_directory.
        assert!(
            parse_metadata(r#"{"workspace_root":"/a","target_directory":"/b"}"#)
                .unwrap()
                .build
                .is_none()
        );
    }

    #[test]
    fn plans_orphans_and_stale_incremental_but_never_the_live_dir() {
        let l = layout();
        let now = later(10);
        let c = plan(&l.live, now, SystemTime::now(), true);

        let build: Vec<_> = c
            .iter()
            .filter(|c| c.kind == KIND_BUILD)
            .map(|c| &c.path)
            .collect();
        assert_eq!(build, vec![&l.orphan]);
        // A checkout outside the scanned folders may still use it: never Safe.
        assert!(c
            .iter()
            .filter(|c| c.kind == KIND_BUILD)
            .all(|c| c.risk == Risk::Review
                && c.reason
                    .contains("Not used by any checkout found in the scanned folders")));

        let inc: Vec<_> = c.iter().filter(|c| c.kind == KIND_INCREMENTAL).collect();
        assert_eq!(inc.len(), 1);
        assert!(inc[0].path.starts_with(&l.live_dir));

        // The target dir itself is in use, so it is not a whole-dir candidate.
        assert!(c.iter().all(|c| c.kind != KIND_TARGET));
    }

    #[test]
    fn nothing_idle_is_offered_when_everything_was_just_touched() {
        let l = layout();
        let c = plan(&l.live, SystemTime::now(), SystemTime::now(), true);
        assert!(
            c.iter().all(|c| c.kind == KIND_BUILD),
            "only orphans are age-free"
        );
    }

    #[test]
    fn orphans_wait_when_the_live_set_may_be_incomplete() {
        let l = layout();
        let c = plan(&l.live, later(10), SystemTime::now(), false);
        assert!(c.iter().all(|c| c.kind != KIND_BUILD));
    }

    #[test]
    fn a_dir_born_after_the_live_set_was_read_is_left_alone() {
        let l = layout();
        let c = plan(
            &l.live,
            later(10),
            SystemTime::now() - Duration::from_secs(3600),
            true,
        );
        assert!(c.iter().all(|c| c.kind != KIND_BUILD));
    }

    #[test]
    fn idle_unreferenced_target_dirs_are_review_items() {
        let l = layout();
        let stale = l.root.join("cargo").join("old-session");
        mk(&stale.join("debug"));
        std::fs::write(stale.join(".rustc_info.json"), "{}").unwrap();
        let not_cargo = l.root.join("cargo").join("photos");
        mk(&not_cargo);

        let c = plan(&l.live, later(10), SystemTime::now(), true);
        let t: Vec<_> = c.iter().filter(|c| c.kind == KIND_TARGET).collect();
        assert_eq!(t.len(), 1);
        assert!(t[0].path == stale && t[0].risk == Risk::Review);

        // Fresh, it stays.
        let c = plan(&l.live, SystemTime::now(), SystemTime::now(), true);
        assert!(c.iter().all(|c| c.kind != KIND_TARGET));
    }

    fn items_from(c: Vec<Candidate>) -> Vec<DevCleanerItem> {
        c.into_iter()
            .map(|c| DevCleanerItem {
                id: String::new(),
                cleaner_id: ID.into(),
                path: c.path.to_string_lossy().into_owned(),
                kind: c.kind.into(),
                reason: String::new(),
                size_bytes: 0,
                file_count: 0,
                risk: Risk::Safe,
                group_label: None,
            })
            .collect()
    }

    fn recognised(live: &Live) -> Recognised {
        Recognised::of(live)
    }

    #[test]
    fn clean_removes_what_the_scan_offered_and_reports_its_size() {
        let l = layout();
        let now = later(10);
        let stale = l.root.join("cargo").join("old-session");
        mk(&stale.join("debug"));
        std::fs::write(stale.join(".rustc_info.json"), "{}").unwrap();

        let items = items_from(plan(&l.live, now, SystemTime::now(), true));
        assert_eq!(items.len(), 3);
        let (cleaned, failed) = clean_with(&items, &[], now, &recognised(&l.live));

        assert!(
            failed.is_empty(),
            "{:?}",
            failed.iter().map(|f| &f.error).collect::<Vec<_>>()
        );
        assert_eq!(cleaned.len(), 3);
        assert!(cleaned.iter().all(|c| c.size_bytes >= 64));
        assert!(!l.orphan.exists() && !stale.exists());
        assert!(
            l.live_dir.join("debug").join("deps").exists(),
            "the live build dir stays"
        );
    }

    #[test]
    fn clean_refuses_while_cargo_runs_and_when_unrecognised_or_live_or_fresh() {
        let l = layout();
        let now = later(10);
        let known = recognised(&l.live);
        let items = items_from(plan(&l.live, now, SystemTime::now(), true));
        let orphan = items.iter().find(|i| i.kind == KIND_BUILD).unwrap().clone();

        // A cargo process anywhere holds locks.
        let cargo = ProcInfo {
            name: "cargo.exe".into(),
            pid: 7,
            cwd: None,
            exe: None,
        };
        let (c, f) = clean_with(std::slice::from_ref(&orphan), &[cargo], now, &known);
        assert!(
            c.is_empty() && f[0].error.contains("cargo.exe"),
            "{:?}",
            f[0].error
        );
        assert!(l.orphan.exists());

        // A scan never saw this root.
        let (c, f) = clean_with(
            std::slice::from_ref(&orphan),
            &[],
            now,
            &Recognised::default(),
        );
        assert!(
            c.is_empty() && f[0].error.contains("scan again"),
            "{}",
            f[0].error
        );

        // The live checkout's own dir, even with a doctored item.
        let live_item = DevCleanerItem {
            path: l.live_dir.to_string_lossy().into_owned(),
            ..orphan.clone()
        };
        let (c, f) = clean_with(&[live_item], &[], now, &known);
        assert!(
            c.is_empty() && f[0].error.contains("using"),
            "{}",
            f[0].error
        );
        assert!(l.live_dir.exists());

        // Something that is not a build dir at all, and an unknown kind.
        let junk = DevCleanerItem {
            path: l.root.to_string_lossy().into_owned(),
            ..orphan.clone()
        };
        let other = DevCleanerItem {
            kind: "rm-rf".into(),
            ..orphan.clone()
        };
        let (c, f) = clean_with(&[junk, other], &[], now, &known);
        assert!(c.is_empty() && f.len() == 2);
        assert!(l.root.exists());

        // An incremental dir touched just now.
        let inc = items
            .iter()
            .find(|i| i.kind == KIND_INCREMENTAL)
            .unwrap()
            .clone();
        let (c, f) = clean_with(&[inc], &[], SystemTime::now(), &known);
        assert!(
            c.is_empty() && f[0].error.contains("3 days"),
            "{}",
            f[0].error
        );
    }

    fn item(kind: &str, path: &Path) -> DevCleanerItem {
        DevCleanerItem {
            id: String::new(),
            cleaner_id: ID.into(),
            path: path.to_string_lossy().into_owned(),
            kind: kind.into(),
            reason: String::new(),
            size_bytes: 0,
            file_count: 0,
            risk: Risk::Safe,
            group_label: None,
        }
    }

    #[test]
    fn dot_segments_cannot_aim_the_delete_at_something_else() {
        let l = layout();
        let now = later(10);
        let known = recognised(&l.live);
        let incremental = l.live_dir.join("debug").join("incremental");
        let ab = l.live_dir.parent().unwrap();

        // `…/incremental/..` is the whole `debug` dir; `…/ab/./<live>` hides the
        // live build dir from the liveness check by spelling.
        let aimed = [
            item(KIND_INCREMENTAL, &incremental.join("..")),
            item(KIND_INCREMENTAL, &incremental.join("crate-xyz").join("..")),
            item(KIND_BUILD, &ab.join(".").join(hex('1', 14))),
            item(KIND_BUILD, &ab.join("..").join("ab").join(hex('1', 14))),
        ];
        let (cleaned, failed) = clean_with(&aimed, &[], now, &known);

        assert!(
            cleaned.is_empty(),
            "removed {:?}",
            cleaned.iter().map(|c| &c.path).collect::<Vec<_>>()
        );
        assert_eq!(failed.len(), aimed.len());
        assert!(l.live_dir.join("debug").join("deps").is_dir());
        assert!(incremental.join("crate-xyz").is_dir());
    }

    #[test]
    fn a_link_inside_the_path_is_refused_not_followed() {
        let l = layout();
        let build_root = l.live_dir.parent().unwrap().parent().unwrap();
        let outside = l.root.join("other").join("build").join("ab");
        let victim = outside.join(hex('3', 14));
        mk(&victim);
        // `<build>/cd` is a link to somewhere a scan never looked.
        if !super::super::util::make_dir_link(&build_root.join("cd"), &outside) {
            return;
        }
        let through = build_root.join("cd").join(hex('3', 14));

        let (cleaned, failed) = clean_with(
            &[item(KIND_BUILD, &through)],
            &[],
            later(10),
            &recognised(&l.live),
        );
        assert!(cleaned.is_empty() && failed.len() == 1);
        assert!(
            failed[0].error.contains("link or alias"),
            "{}",
            failed[0].error
        );
        assert!(
            victim.join("data.bin").is_file(),
            "the target of the link is untouched"
        );
    }

    #[test]
    fn a_target_dir_a_checkout_uses_is_never_removed() {
        let l = layout();
        let live_target = l.root.join("cargo").join("proj");
        let known = recognised(&l.live);

        // The scan skips it, but a doctored or stale item must not get past clean.
        let (cleaned, failed) =
            clean_with(&[item(KIND_TARGET, &live_target)], &[], later(10), &known);
        assert!(cleaned.is_empty(), "removed the live target dir");
        assert!(failed[0].error.contains("using"), "{}", failed[0].error);
        assert!(live_target.join(".rustc_info.json").is_file());

        // An idle sibling nothing uses is still fine.
        let stale = l.root.join("cargo").join("old-session");
        mk(&stale.join("debug"));
        std::fs::write(stale.join(".rustc_info.json"), "{}").unwrap();
        let (cleaned, failed) = clean_with(&[item(KIND_TARGET, &stale)], &[], later(10), &known);
        assert!(
            failed.is_empty() && cleaned.len() == 1,
            "{:?}",
            failed.iter().map(|f| &f.error).collect::<Vec<_>>()
        );
    }

    #[test]
    fn drive_check_and_layout_helpers() {
        assert!(drive_exists(Path::new("relative/path")));
        assert!(hashed_layout(Path::new(&format!(
            "x/build/ab/{}",
            hex('f', 14)
        ))));
        assert!(!hashed_layout(Path::new("x/build/ab/short")));
        assert!(!is_environment_error(
            "error: failed to parse manifest at `x`"
        ));
        assert!(!is_environment_error(
            "current package believes it's in a workspace when it's not"
        ));
        assert!(is_environment_error(
            "rustup could not choose a version of cargo"
        ));
        assert!(is_environment_error(
            "cargo could not start: program not found"
        ));
    }
}
