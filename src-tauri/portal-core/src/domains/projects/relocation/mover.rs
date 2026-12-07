//! The move engine: copy a project's directory to a new location, verify it
//! byte-for-byte, promote it into place, repoint the database, and only ever
//! remove the original on a separate, explicitly confirmed step.
//!
//! Step 4 of the "safe project relocation" plan. It never does an in-place
//! `rename` of the project tree — rename can't skip regenerable dirs and can't
//! keep the original until the copy is proven good — so it always does a
//! selective copy + hash-verify.
//!
//! ## Crash safety
//!
//! A move is journaled in `project_moves` and leaves two sidecar files under
//! `moves/<id>.*`: a **manifest** (the file set captured at the start) and an
//! append-only **progress log** (one `{rel, sha256}` line per file, fsynced).
//! A `.portal-move` marker inside the staging dir ties the staging/destination
//! tree back to its journal row. After a crash the move is still in
//! `copying`/`verifying`; [`Mover::resume_move`] re-checks the source against
//! the manifest and every logged hash and either resumes or refuses (leaving
//! rollback the only option). The progress log saves re-copying work — it is
//! never treated as proof. The final verify re-hashes *every* destination file
//! against the live source regardless of what the log says.
//!
//! ## Seams for later steps
//!
//! - `#217` source hold: [`source_hold::acquire`] takes deny-write handles on
//!   the whole move set once the manifest is built (it needs that file list)
//!   and both [`Mover::start_move`] and [`Mover::resume_move`] hold them
//!   through [`Mover::run_move`]'s copy/verify/promote/commit, dropping them
//!   when that returns — well before a later, separate call to
//!   [`Mover::remove_moved_source`] ever runs. [`final_verify`]'s re-walk
//!   stays the backstop for what a hold can't catch (a new file appearing) or
//!   doesn't apply to (unix).
//! - `#221` stored-path rewrite: the commit repoints every project row under
//!   the source (the moved project and any nested registered ones), then
//!   [`Mover::rewrite_configs`] rebases the absolute paths buried in those
//!   projects' deployment/pipeline config onto the destination. Anything that
//!   can't be safely rewritten — free text that might hold the old path —
//!   is listed in `project_moves.unrewritten` for the UI instead.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf, MAIN_SEPARATOR_STR};
use std::process::Command;
use std::time::{Duration, UNIX_EPOCH};

use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set, TransactionTrait};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::database::DatabaseManager;
use crate::domains::coder::CoderService;
use crate::domains::deployments::repositories::deployment_repository::DeploymentRepository;
use crate::domains::deployments::services::deployment_service::DeploymentService;
use crate::domains::projects::discovery::scan::REGENERABLE;
use crate::domains::projects::move_lock::{self, is_under};
use crate::domains::projects::pipelines::repositories::pipeline_repository::PipelineRepository;
use crate::domains::projects::pipelines::services::ExecutionService;
use crate::domains::projects::relocation::source_hold::{self, SourceHold};
use crate::domains::projects::relocation::usage::{self, UsageReport};
use crate::domains::scripts::ScriptExecutionService;
use crate::domains::terminal::manager::TerminalManager;
use crate::entities::{project as project_entity, project_move};
use crate::process_ext::NoWindowExt;

/// Marker file written into the staging dir (and carried into the destination
/// by the promote rename) holding the move id. Lets recovery tell "this tree
/// was produced by move X" from a stale leftover.
const SIDECAR: &str = ".portal-move";

/// Bumped only on a breaking change to the manifest format. A manifest written
/// by another version is not trusted for resume.
const MANIFEST_VERSION: i32 = 1;

/// Read/hash buffer. 64 KiB is the usual sweet spot for sequential file I/O.
const BUF: usize = 64 * 1024;

/// Journal the row-counter update every this-many files rather than per file —
/// a project can hold 100k files and the row is only informational (resume
/// reads the progress log, not these counters).
const COUNTER_EVERY: u64 = 256;

/// Waits before each retry of a promote that hit a transient error (#1108): a
/// freshly written tree is often held for a moment by Defender or the indexer.
/// Six tries over ~5s in all, then the error stands.
const PROMOTE_BACKOFF_MS: [u64; 5] = [200, 400, 800, 1600, 2000];

// ── Types ────────────────────────────────────────────────────────────────────

/// One file in the move set. `mtime` is recorded for diagnostics and future
/// change-detection; the gates compare `len` and re-hash content, so a bare
/// `touch` that leaves content intact does not fail a move.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct ManifestEntry {
    rel: String,
    len: u64,
    mtime: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Manifest {
    version: i32,
    /// Regenerable dirs skipped at capture (rel, forward slashes). Carried in
    /// the manifest so the verify/resume re-walk prunes exactly the same dirs
    /// deterministically, instead of re-asking `git check-ignore` — whose
    /// answer can flip mid-move and fail a genuinely-good copy.
    skipped_dirs: Vec<String>,
    /// Every walked (non-skipped) directory, rel, forward slashes. Recreated in
    /// staging before the copy so empty dirs — and dirs emptied by a skip —
    /// survive the move (board #325). `default`: a manifest journaled before
    /// this field existed deserializes to none and behaves as it did.
    #[serde(default)]
    dirs: Vec<String>,
    entries: Vec<ManifestEntry>,
}

#[derive(Serialize, Deserialize)]
struct ProgressLine {
    rel: String,
    sha256: String,
}

/// Emitted as the copy/verify runs so the command layer can throttle it onto a
/// Tauri event. Serialize-able so that layer can forward it as-is.
#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub id: String,
    /// Which project this tick belongs to — lets a listener with several
    /// moves' dialogs/events in flight filter to its own, instead of binding
    /// to whichever move's event arrives first (board #207/#208 review).
    pub project_id: i32,
    /// `copying` | `verifying`
    pub phase: String,
    pub files_done: u64,
    pub file_count: u64,
    pub bytes_done: u64,
    pub total_bytes: u64,
}

/// Why [`Mover::start_move`]/[`Mover::resume_move`] didn't complete.
#[derive(Debug)]
pub enum MoveError {
    /// Refused: the usage audit found blockers, or warnings the caller didn't
    /// acknowledge. The report carries the detail for the UI.
    Blocked(UsageReport),
    /// Everything else — an I/O error, a hash mismatch, a refused resume.
    Failed(String),
}

impl std::fmt::Display for MoveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MoveError::Blocked(r) => write!(f, "blocked by {} signal(s)", r.blockers.len()),
            MoveError::Failed(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for MoveError {}

/// A recovery action the user can pick for a move the previous run left
/// mid-flight. Which ones are legal depends on the move's state and what is
/// still on disk — see [`recovery_options`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecoveryAction {
    /// Pick up a `copying`/`verifying` move where it stopped.
    Resume,
    /// Complete a `verified` move: promote the staging copy if that hadn't
    /// happened, then (re)commit — never re-copies.
    Finish,
    /// Abandon the move. Deletes the staging tree only (the source was never
    /// touched) and marks the move aborted.
    Rollback,
}

/// What recovery offers for one interrupted move: the actions the user may take
/// and, when none apply or one is held back, a human-readable reason.
#[derive(Debug, Clone, Serialize)]
pub struct RecoveryStatus {
    pub id: String,
    pub state: String,
    pub actions: Vec<RecoveryAction>,
    pub note: Option<String>,
}

// `+ Send`: every caller of `start_move`/`resume_move`/etc. is itself an
// `async fn` whose future the Tauri command layer awaits on its (multi-
// threaded) runtime, which requires the whole future — closures captured
// inside it included — to be `Send`.
type ProgressFn<'a> = &'a mut (dyn FnMut(Progress) + Send);

// ── Engine ───────────────────────────────────────────────────────────────────

/// Services the engine needs for the in-use audit and the journal. Bundled so
/// the public methods don't each take the ten-argument [`usage::check`] list.
pub struct Mover<'a> {
    pub db: &'a DatabaseManager,
    pub coder: &'a CoderService,
    pub terminal: &'a TerminalManager,
    pub pipelines: &'a ExecutionService,
    pub scripts: &'a ScriptExecutionService,
    pub deployments: &'a DeploymentRepository,
    /// `#221`: the live, cached service — stored-path rewrite writes through
    /// this (not `deployments` above) so the app's in-memory cache doesn't go
    /// stale after a move. `deployments` stays a throwaway instance used only
    /// by `usage::check`.
    pub deployment_service: &'a DeploymentService,
    pub pipelines_repo: &'a PipelineRepository,
    /// Directory the manifest and progress files live under (app-data `moves/`).
    pub moves_dir: PathBuf,
}

impl Mover<'_> {
    async fn usage(
        &self,
        source: &Path,
        dest: &Path,
        dev: Option<u16>,
        prod: Option<u16>,
    ) -> UsageReport {
        usage::check(
            source,
            dest,
            self.db,
            self.coder,
            self.terminal,
            self.pipelines,
            self.scripts,
            self.deployments,
            dev,
            prod,
        )
        .await
    }

    /// In-use blockers for an already-chosen path (resume, source removal).
    async fn in_use(&self, path: &Path) -> Vec<usage::Signal> {
        usage::check_in_use(
            path,
            self.coder,
            self.terminal,
            self.pipelines,
            self.scripts,
            self.deployments,
        )
        .await
    }

    /// Start a fresh move of `project` to `dest`. Takes the source + dest lock
    /// for the whole run (released on return, success or failure), runs the
    /// usage audit, captures the manifest, journals the row, then copies and
    /// verifies. The original is left untouched; [`Mover::remove_moved_source`]
    /// deletes it later.
    pub async fn start_move(
        &self,
        project: &project_entity::Model,
        dest: &Path,
        include_regenerable: bool,
        acknowledge_warnings: bool,
        on_progress: ProgressFn<'_>,
    ) -> Result<project_move::Model, MoveError> {
        let source = PathBuf::from(&project.path);
        let dest = dest.to_path_buf();
        // #413: claim the tree atomically — refuses if any in-flight move (live
        // or boot-rearmed) overlaps, before the journal row exists.
        let _guard = LockGuard::try_new(vec![source.clone(), dest.clone()]).map_err(|hit| {
            MoveError::Blocked(UsageReport {
                blockers: vec![usage::Signal {
                    kind: "move_in_progress".into(),
                    detail: format!(
                        "A move is already in progress for an overlapping path ({})",
                        hit.display()
                    ),
                }],
                warnings: vec![],
            })
        })?;

        let report = self
            .usage(
                &source,
                &dest,
                port(project.dev_port),
                port(project.prod_port),
            )
            .await;
        if !report.blockers.is_empty() || (!acknowledge_warnings && !report.warnings.is_empty()) {
            return Err(MoveError::Blocked(report));
        }

        let (entries, skipped, dirs) =
            blocking(|| build_manifest(&source, include_regenerable)).map_err(MoveError::Failed)?;

        // #217: deny-write hold on the move set, held through the copy below.
        // Needs the file list, so it can't come before the walk above — but it
        // still comes before anything else touches the source or starts
        // copying. A sharing violation here is itself a usage blocker.
        let hold = blocking(|| source_hold::acquire(&source, &rel_paths(&entries)))?;

        let id = Uuid::new_v4().to_string();
        let staging = staging_path(&dest, &id).map_err(MoveError::Failed)?;
        let manifest_path = self.moves_dir.join(format!("{id}.manifest.json"));
        let progress_path = self.moves_dir.join(format!("{id}.progress.jsonl"));

        fs::create_dir_all(&self.moves_dir)
            .map_err(|e| MoveError::Failed(format!("create moves dir: {e}")))?;
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: skipped,
            dirs,
            entries,
        };
        let manifest_sha = write_manifest(&manifest_path, &manifest).map_err(MoveError::Failed)?;

        fs::create_dir_all(&staging)
            .map_err(|e| MoveError::Failed(format!("create staging: {e}")))?;
        write_sidecar(&staging, &id).map_err(MoveError::Failed)?;
        fs::File::create(&progress_path)
            .map_err(|e| MoveError::Failed(format!("create progress log: {e}")))?;

        let total_bytes: i64 = manifest.entries.iter().map(|e| e.len as i64).sum();
        let now = now();
        let am = project_move::ActiveModel {
            id: Set(id.clone()),
            project_id: Set(project.id),
            source_path: Set(source.to_string_lossy().into_owned()),
            dest_path: Set(dest.to_string_lossy().into_owned()),
            staging_path: Set(staging.to_string_lossy().into_owned()),
            state: Set("copying".into()),
            include_regenerable: Set(include_regenerable),
            skipped_dirs: Set(
                serde_json::to_string(&manifest.skipped_dirs).unwrap_or_else(|_| "[]".into())
            ),
            manifest_path: Set(Some(manifest_path.to_string_lossy().into_owned())),
            manifest_sha256: Set(Some(manifest_sha)),
            manifest_version: Set(Some(MANIFEST_VERSION)),
            progress_path: Set(Some(progress_path.to_string_lossy().into_owned())),
            file_count: Set(manifest.entries.len() as i32),
            total_bytes: Set(total_bytes),
            files_done: Set(0),
            bytes_done: Set(0),
            resume_count: Set(0),
            unrewritten: Set("[]".into()),
            error: Set(None),
            started_at: Set(now.clone()),
            updated_at: Set(now),
            finished_at: Set(None),
        };
        // SQLite string-PK insert can report RecordNotFound though the row exists;
        // verify by id instead of trusting the error (see block_repository.rs).
        let row = match am.insert(self.db.get_connection()).await {
            Ok(model) => model,
            Err(e) => {
                let s = e.to_string();
                if s.contains("RecordNotFound") || s.contains("Failed to find inserted item") {
                    project_move::Entity::find_by_id(id.clone())
                        .one(self.db.get_connection())
                        .await
                        .map_err(|e| MoveError::Failed(format!("journal move: verify: {e}")))?
                        .ok_or_else(|| {
                            MoveError::Failed(format!("journal move: inserted row {id} not found"))
                        })?
                } else {
                    return Err(MoveError::Failed(format!("journal move: {e}")));
                }
            }
        };

        match self.run_move(&row, &manifest, hold, on_progress).await {
            Ok(done) => Ok(done),
            Err(e) => {
                // Leave the state in copying/verifying so a later resume can
                // pick it up; just record what went wrong.
                let _ = mark_error(self.db, &id, &e).await;
                Err(MoveError::Failed(e))
            }
        }
    }

    /// Resume an interrupted move. Refuses — leaving rollback the only option —
    /// unless the staging sidecar, the manifest, the live source, and every
    /// logged file's source hash all still match what was journaled.
    pub async fn resume_move(
        &self,
        move_id: &str,
        on_progress: ProgressFn<'_>,
    ) -> Result<project_move::Model, MoveError> {
        let row = load_row(self.db, move_id)
            .await
            .map_err(MoveError::Failed)?;
        if !matches!(row.state.as_str(), "copying" | "verifying") {
            return Err(MoveError::Failed(format!(
                "move is {}, not resumable",
                row.state
            )));
        }
        let source = PathBuf::from(&row.source_path);
        let staging = PathBuf::from(&row.staging_path);
        let _guard = LockGuard::new(vec![source.clone(), PathBuf::from(&row.dest_path)]);

        // In-use check only — the move's own in-flight row and its chosen dest
        // would trip the start-only preconditions.
        let blockers = self.in_use(&source).await;
        if !blockers.is_empty() {
            return Err(MoveError::Blocked(UsageReport {
                blockers,
                warnings: vec![],
            }));
        }

        let manifest = read_validated_manifest(&row).map_err(MoveError::Failed)?;
        let logged = read_progress(&progress_path_of(&row).map_err(MoveError::Failed)?)
            .map_err(MoveError::Failed)?;
        blocking(|| resume_structural_ok(&row.id, &source, &staging, &manifest))
            .map_err(MoveError::Failed)?;

        // #217: a resume re-acquires its own hold — nothing survives a crash
        // or restart to resume from, so this is not optional on the resumed
        // path either. Acquired before the hash loop below so those hashes
        // come from content already denied to other writers, not content
        // that could still be rewritten in the gap between hash and hold.
        let hold = blocking(|| source_hold::acquire(&source, &rel_paths(&manifest.entries)))?;
        blocking(|| resume_source_hashes_ok(&source, &logged)).map_err(MoveError::Failed)?;

        let _ = bump_resume_count(self.db, &row.id).await;
        match self.run_move(&row, &manifest, hold, on_progress).await {
            Ok(done) => Ok(done),
            Err(e) => {
                let _ = mark_error(self.db, &row.id, &e).await;
                Err(MoveError::Failed(e))
            }
        }
    }

    /// The copy → verify → promote → commit core, shared by fresh and resumed
    /// moves. On entry the row is in `copying`, the manifest/progress files and
    /// staging dir exist. `_hold` is the caller's `#217` source hold — it does
    /// nothing here beyond staying alive (and so held) until this returns,
    /// right after commit.
    async fn run_move(
        &self,
        row: &project_move::Model,
        manifest: &Manifest,
        _hold: SourceHold,
        on_progress: ProgressFn<'_>,
    ) -> Result<project_move::Model, String> {
        let source = PathBuf::from(&row.source_path);
        let dest = PathBuf::from(&row.dest_path);
        let staging = PathBuf::from(&row.staging_path);
        let progress_path = progress_path_of(row)?;
        let file_count = manifest.entries.len() as u64;
        let total_bytes: u64 = manifest.entries.iter().map(|e| e.len).sum();

        // The sidecar should already be there; rewrite it so a resume that lost
        // it (e.g. a half-made staging) is anchored before we copy into it.
        write_sidecar(&staging, &row.id)?;

        // Recreate the directory tree first (idempotent, so resume re-runs it):
        // an empty dir has no file entry to carry it across.
        for d in &manifest.dirs {
            let p = os_join(&staging, d);
            fs::create_dir_all(&p).map_err(|e| format!("create {}: {e}", p.display()))?;
        }

        // ── Copy ──
        let logged = read_progress(&progress_path)?;
        let (to_copy, mut files_done, mut bytes_done) =
            blocking(|| plan_copies(&manifest.entries, &staging, &logged))?;

        for chunk in to_copy.chunks(COUNTER_EVERY as usize) {
            blocking(|| -> Result<(), String> {
                for &i in chunk {
                    let e = &manifest.entries[i];
                    let sha = copy_entry(&source, &staging, e)?;
                    if !logged.contains_key(&e.rel) {
                        append_progress(&progress_path, &e.rel, &sha)?;
                    }
                    files_done += 1;
                    bytes_done += e.len;
                    on_progress(Progress {
                        id: row.id.clone(),
                        project_id: row.project_id,
                        phase: "copying".into(),
                        files_done,
                        file_count,
                        bytes_done,
                        total_bytes,
                    });
                }
                Ok(())
            })?;
            let _ = update_counts(self.db, &row.id, files_done, bytes_done).await;
        }
        let _ = update_counts(self.db, &row.id, files_done, bytes_done).await;

        // ── Verify ──
        update_state(self.db, &row.id, "verifying").await?;
        on_progress(Progress {
            id: row.id.clone(),
            project_id: row.project_id,
            phase: "verifying".into(),
            files_done,
            file_count,
            bytes_done,
            total_bytes,
        });
        blocking(|| final_verify(&source, &staging, manifest))?;
        update_state(self.db, &row.id, "verified").await?;

        // ── Promote ── (atomic: staging is a sibling of dest, same volume)
        blocking(|| promote(&staging, &dest))?;

        // ── Commit ── repoint the moved project (and any nested ones) to dest.
        self.commit(&row.id, &row.source_path, &row.dest_path)
            .await?;

        // The marker has done its job; a committed/done move needs no recovery.
        let _ = fs::remove_file(dest.join(SIDECAR));

        // #221: rebase absolute paths inside deployment/pipeline config; append
        // the rows it can't fix to project_moves.unrewritten. Best-effort: the
        // move is already committed, so nothing past this point may fail it.
        self.rewrite_configs(&row.id, &source, &dest).await;

        update_done(self.db, &row.id).await?;
        load_row(self.db, &row.id).await
    }

    /// One transaction: flip the move to `committed` and rebase every project
    /// row whose path sits under the old source onto the new destination.
    async fn commit(&self, move_id: &str, source: &str, dest: &str) -> Result<(), String> {
        let txn = self
            .db
            .get_connection()
            .begin()
            .await
            .map_err(|e| format!("begin commit txn: {e}"))?;

        project_move::ActiveModel {
            id: Set(move_id.to_string()),
            state: Set("committed".into()),
            updated_at: Set(now()),
            ..Default::default()
        }
        .update(&txn)
        .await
        .map_err(|e| format!("mark committed: {e}"))?;

        let projects = project_entity::Entity::find()
            .all(&txn)
            .await
            .map_err(|e| format!("load projects for rebase: {e}"))?;
        for p in projects {
            if let Some(new_path) = rebased_path(&p.path, source, dest) {
                let mut am: project_entity::ActiveModel = p.into();
                am.path = Set(new_path);
                am.update(&txn)
                    .await
                    .map_err(|e| format!("rebase project path: {e}"))?;
            }
        }

        txn.commit().await.map_err(|e| format!("commit txn: {e}"))
    }

    /// `#221`: rewrite the absolute paths that every project currently living
    /// under `dest` has stashed in its deployments/pipelines, from `source`
    /// onto `dest`, then journal (merging with whatever was already flagged)
    /// whichever rows hold free text that might still reference the old path.
    ///
    /// The scope is recomputed fresh every call — whoever is under `dest` right
    /// now, never "whichever ids `commit()` happened to rebase this call" — so
    /// a `finish_move`/`resolve_interrupted_move(Finish)` re-run after `commit()`
    /// already landed (and so rebased nothing this time) still rewrites every
    /// affected project instead of wiping `unrewritten` with an empty list.
    /// Best-effort throughout: nothing here may fail an already-committed move.
    async fn rewrite_configs(&self, move_id: &str, source: &Path, dest: &Path) {
        let dest_s = dest.to_string_lossy();
        let projects = match project_entity::Entity::find()
            .all(self.db.get_connection())
            .await
        {
            Ok(p) => p,
            Err(_) => return,
        };
        let project_ids = projects
            .into_iter()
            .filter(|p| move_lock::is_within(&p.path, &dest_s))
            .map(|p| p.id);

        let mut flagged = Vec::new();
        for project_id in project_ids {
            flagged.extend(
                self.deployment_service
                    .rebase_paths(&project_id.to_string(), source, dest)
                    .await,
            );
            if let Ok(f) =
                rebase_pipeline_paths(self.pipelines_repo, project_id, source, dest).await
            {
                flagged.extend(f);
            }
        }
        let _ = update_unrewritten(self.db, move_id, &flagged).await;
    }

    /// Delete the original, after the move is committed. Re-runs the in-use
    /// audit, confirms the source still matches the manifest and the
    /// destination is a byte-for-byte copy, then sends the source to the
    /// Recycle Bin. Refuses on any mismatch.
    pub async fn remove_moved_source(&self, move_id: &str) -> Result<(), MoveError> {
        let row = load_row(self.db, move_id)
            .await
            .map_err(MoveError::Failed)?;
        if !matches!(row.state.as_str(), "committed" | "done") {
            return Err(MoveError::Failed(format!(
                "move is {}, not committed — refusing to delete the source",
                row.state
            )));
        }
        let source = PathBuf::from(&row.source_path);
        let dest = PathBuf::from(&row.dest_path);
        let _guard = LockGuard::new(vec![source.clone()]);

        let blockers = self.in_use(&source).await;
        if !blockers.is_empty() {
            return Err(MoveError::Blocked(UsageReport {
                blockers,
                warnings: vec![],
            }));
        }

        blocking(|| {
            let manifest = read_validated_manifest(&row).map_err(MoveError::Failed)?;
            let hold = verify_source_removable(&source, &dest, &manifest)?;
            // No share-mode hold can stay open across the Recycle Bin move (any
            // open handle under the source fails the rename), so it closes here.
            // The gap is accepted: a write landing in it goes to the Recycle Bin
            // with the source, and the destination already holds the verified copy.
            drop(hold);
            trash::delete(&source)
                .map_err(|e| MoveError::Failed(format!("recycle source: {e}")))?;
            // #417: over the bin's quota Windows reports success but deletes
            // permanently. Say so instead of leaving the user thinking it's
            // recoverable.
            if !source.exists() && in_recycle_bin(&source) == Some(false) {
                return Err(MoveError::Failed(
                    "the source was too large for the Recycle Bin and was deleted permanently — \
                     it is NOT recoverable; the destination holds the verified copy"
                        .into(),
                ));
            }
            Ok(())
        })
    }

    /// Finish a `verified`/`committed` move whose copy crashed after the verify
    /// — never re-copies. A `verified` move may have crashed either side of the
    /// promote (rename): if the destination already carries this move's marker
    /// the promote is done and only the commit is re-applied; if it doesn't but
    /// the staging copy does, the (already-verified) staging is promoted now and
    /// then committed. The commit is idempotent and the move is marked done.
    /// `#206` routes recovery here. Refuses a `verified` move when neither the
    /// destination nor the staging copy is this move's — roll back instead.
    pub async fn finish_move(&self, move_id: &str) -> Result<project_move::Model, MoveError> {
        let row = load_row(self.db, move_id)
            .await
            .map_err(MoveError::Failed)?;
        let dest = PathBuf::from(&row.dest_path);
        let _guard = LockGuard::new(vec![PathBuf::from(&row.source_path), dest.clone()]);

        match row.state.as_str() {
            "verified" => {
                // The crash could have landed either side of the promote
                // (`update_state(verified)` runs just before the rename).
                if !dest_promoted(&row) {
                    // Promote hadn't happened: the verified tree is still in
                    // staging. Carry it into place now — the exact tail of
                    // `run_move`, which promotes the already-verified staging
                    // without re-hashing (the source can't invalidate a copy
                    // already proven; `remove_moved_source` re-verifies before
                    // it ever deletes the source).
                    let staging = PathBuf::from(&row.staging_path);
                    if read_sidecar(&staging).as_deref() != Some(row.id.as_str()) {
                        return Err(MoveError::Failed(
                            "neither the destination nor the staging copy is this move's — roll back instead".into(),
                        ));
                    }
                    blocking(|| promote(&staging, &dest)).map_err(MoveError::Failed)?;
                }
            }
            // Commit is already durable; nothing to prove, just finish.
            "committed" => {}
            s => return Err(MoveError::Failed(format!("move is {s}, cannot finish"))),
        }

        self.commit(&row.id, &row.source_path, &row.dest_path)
            .await
            .map_err(MoveError::Failed)?;
        let _ = fs::remove_file(dest.join(SIDECAR));
        // #221: same config rewrite seam as run_move.
        self.rewrite_configs(&row.id, Path::new(&row.source_path), &dest)
            .await;
        update_done(self.db, &row.id)
            .await
            .map_err(MoveError::Failed)?;
        load_row(self.db, &row.id).await.map_err(MoveError::Failed)
    }

    /// Roll an interrupted move back: delete the staging tree (only if its
    /// sidecar id matches) and mark the move aborted. The source was never
    /// touched, so there is nothing to restore.
    ///
    /// Refuses a `verified` move whose destination already carries this move's
    /// marker — the promote happened, so rolling back would orphan a fully
    /// copied tree. That case must go through [`finish_move`].
    pub async fn rollback(&self, move_id: &str) -> Result<(), String> {
        let row = load_row(self.db, move_id).await?;
        let dest = PathBuf::from(&row.dest_path);
        match row.state.as_str() {
            "copying" | "verifying" => {}
            "verified" => {
                if dest_promoted(&row) {
                    return Err(
                        "destination is already in place — finish the move instead of rolling back"
                            .into(),
                    );
                }
            }
            s => return Err(format!("move is {s}, nothing to roll back")),
        }
        // Staging lives on the destination volume. If that drive is offline we
        // can neither delete staging nor read the dest marker — refuse rather
        // than abort the move and strand an orphaned staging tree on a drive
        // that will come back (board #206: destination drive absent → retry).
        if !volume_present(&dest) {
            return Err(
                "destination drive not available — reconnect it and retry the rollback".into(),
            );
        }
        let staging = PathBuf::from(&row.staging_path);
        if staging.exists() {
            match read_sidecar(&staging) {
                // Our staging dir, or one we created but hadn't marked yet.
                Some(id) if id == row.id => remove_staging(&staging)?,
                None => remove_staging(&staging)?,
                // #866: a pre-#414 walk copied the source's stale root marker
                // over ours. The dir is still provably this move's: it is the
                // journaled path AND its name is `.portal-staging-<this id>`.
                Some(_) if owns_staging_by_name(&row) => remove_staging(&staging)?,
                Some(_) => {
                    return Err("staging sidecar id does not match — refusing to delete".into())
                }
            }
        }
        update_aborted(self.db, &row.id).await?;
        move_lock::unlock(&[PathBuf::from(&row.source_path), dest]);
        Ok(())
    }

    /// Carry out the user's chosen recovery for an interrupted move. A thin
    /// dispatcher: each engine method enforces that the action is legal for the
    /// move's current state and on-disk facts and refuses otherwise, so the
    /// mapping in [`recovery_options`] is advisory for the UI, not a second
    /// gate here. `Resume`/`Finish` return the updated row; `Rollback` returns
    /// `None` (the move is gone).
    pub async fn resolve_interrupted_move(
        &self,
        move_id: &str,
        action: RecoveryAction,
        on_progress: ProgressFn<'_>,
    ) -> Result<Option<project_move::Model>, MoveError> {
        match action {
            RecoveryAction::Resume => self.resume_move(move_id, on_progress).await.map(Some),
            RecoveryAction::Finish => self.finish_move(move_id).await.map(Some),
            RecoveryAction::Rollback => {
                self.rollback(move_id).await.map_err(MoveError::Failed)?;
                Ok(None)
            }
        }
    }
}

/// Whether `path` now sits in the Recycle Bin. `None` = can't tell (non-Windows,
/// or the bin listing failed) — callers must not treat that as "permanently deleted".
#[cfg(windows)]
fn in_recycle_bin(path: &Path) -> Option<bool> {
    let want = move_lock::norm(&path.to_string_lossy());
    let items = trash::os_limited::list().ok()?;
    Some(
        items
            .iter()
            .any(|i| move_lock::norm(&i.original_path().to_string_lossy()) == want),
    )
}

#[cfg(not(windows))]
fn in_recycle_bin(_path: &Path) -> Option<bool> {
    None
}

// ── Lock guard ───────────────────────────────────────────────────────────────

/// Holds the move lock for a scope and releases it on drop, so every early
/// return and `?` unlocks the source/dest exactly once.
struct LockGuard {
    paths: Vec<PathBuf>,
}

impl LockGuard {
    fn new(paths: Vec<PathBuf>) -> Self {
        move_lock::lock(&paths);
        // A held guard is exactly "an engine op is running now" — what the close
        // guard watches. Boot recovery re-locks via the raw `lock`, deliberately
        // without a guard, so a merely-interrupted move never counts as active.
        move_lock::begin_active();
        Self { paths }
    }

    /// [`LockGuard::new`] that refuses an overlapping lock (see `move_lock::try_lock`).
    fn try_new(paths: Vec<PathBuf>) -> Result<Self, PathBuf> {
        move_lock::try_lock(&paths)?;
        move_lock::begin_active();
        Ok(Self { paths })
    }
}

impl Drop for LockGuard {
    fn drop(&mut self) {
        move_lock::end_active();
        move_lock::unlock(&self.paths);
    }
}

/// What a move of `source` would copy, for the preflight display: the same
/// walk and skip rules [`build_manifest`] uses (so what's reported matches
/// what a real move would do), plus the size of each skipped dir — which the
/// manifest itself doesn't carry, to keep the journal small.
#[derive(Debug)]
pub struct PreflightWalk {
    pub file_count: u64,
    pub total_bytes: u64,
    /// `(rel dir, bytes)`, one entry per dir [`build_manifest`] skipped.
    pub skipped: Vec<(String, u64)>,
}

pub fn preflight_walk(source: &Path, include_regenerable: bool) -> Result<PreflightWalk, String> {
    let (entries, skipped_dirs, _) = build_manifest(source, include_regenerable)?;
    let file_count = entries.len() as u64;
    let total_bytes = entries.iter().map(|e| e.len).sum();
    let skipped = skipped_dirs
        .into_iter()
        .map(|rel| {
            let bytes = dir_size(&os_join(source, &rel));
            (rel, bytes)
        })
        .collect();
    Ok(PreflightWalk {
        file_count,
        total_bytes,
        skipped,
    })
}

/// Total size of every file under `dir` — used only to report a skipped dir's
/// size; it is never copied, so this doesn't need the manifest's skip logic.
fn dir_size(dir: &Path) -> u64 {
    jwalk::WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

// ── Manifest / walk ──────────────────────────────────────────────────────────

/// Files to copy, entries skipped, directories walked.
type WalkedTree = (Vec<ManifestEntry>, Vec<String>, Vec<String>);

/// Walk `source` and record every file (path relative to the root, forward
/// slashes), skipping regenerable dirs (`node_modules`, `target`, …) that git
/// confirms are ignored — unless `include_regenerable`. Entries are sorted by
/// `rel` so the manifest and every re-walk are directly comparable.
/// Also returns every walked directory so empty ones can be recreated.
fn build_manifest(source: &Path, include_regenerable: bool) -> Result<WalkedTree, String> {
    let mut entries = Vec::new();
    let mut skipped = Vec::new();
    let mut dirs = Vec::new();
    walk(
        source,
        source,
        include_regenerable,
        &mut entries,
        &mut skipped,
        &mut dirs,
    )?;
    entries.sort_by(|a, b| a.rel.cmp(&b.rel));
    skipped.sort();
    dirs.sort();
    Ok((entries, skipped, dirs))
}

/// `rel` of every manifest entry, for [`source_hold::acquire`] — it doesn't
/// know about [`ManifestEntry`], just the relative paths it needs to hold.
fn rel_paths(entries: &[ManifestEntry]) -> Vec<String> {
    entries.iter().map(|e| e.rel.clone()).collect()
}

fn walk(
    root: &Path,
    dir: &Path,
    include_regenerable: bool,
    entries: &mut Vec<ManifestEntry>,
    skipped: &mut Vec<String>,
    dirs: &mut Vec<String>,
) -> Result<(), String> {
    let read = fs::read_dir(dir).map_err(|e| format!("read {}: {e}", dir.display()))?;
    for entry in read {
        let entry = entry.map_err(|e| format!("read entry in {}: {e}", dir.display()))?;
        let path = entry.path();
        let ft = entry
            .file_type()
            .map_err(|e| format!("file type of {}: {e}", path.display()))?;

        // #414: a stray root marker from an earlier move is not project data.
        if dir == root && entry.file_name() == SIDECAR {
            continue;
        }
        // Symlinks/junctions are refused up front by usage::check; never follow
        // or copy a reparse point here.
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = rel_path(root, &path);
            if !include_regenerable
                && REGENERABLE.contains(&name.as_str())
                && is_git_ignored(root, &rel)
            {
                skipped.push(rel);
                continue;
            }
            dirs.push(rel);
            walk(root, &path, include_regenerable, entries, skipped, dirs)?;
        } else if ft.is_file() {
            let md = entry
                .metadata()
                .map_err(|e| format!("metadata of {}: {e}", path.display()))?;
            entries.push(ManifestEntry {
                rel: rel_path(root, &path),
                len: md.len(),
                mtime: mtime_millis(&md),
            });
        }
    }
    Ok(())
}

/// True only when `git check-ignore` positively confirms `rel` is ignored
/// inside `repo`. Any other outcome — not a git repo, git missing, path not
/// ignored — is false, so an uncertain dir is copied rather than dropped.
fn is_git_ignored(repo: &Path, rel: &str) -> bool {
    Command::new("git")
        .current_dir(repo)
        .no_window()
        .args(["check-ignore", "-q", rel])
        .status()
        .map(|s| s.code() == Some(0))
        .unwrap_or(false)
}

/// Re-walk `source` for verify/resume, pruning exactly the dirs captured in the
/// manifest's `skipped_dirs` — no `git check-ignore`, so the result is
/// independent of git state drifting mid-move. A regenerable dir that appears
/// *after* capture is not in the prune set, so it is walked and makes the set
/// differ from the manifest — which is the point: the source changed.
fn rewalk(source: &Path, skipped_dirs: &[String]) -> Result<Vec<ManifestEntry>, String> {
    let prune: HashSet<&str> = skipped_dirs.iter().map(String::as_str).collect();
    let mut entries = Vec::new();
    rewalk_dir(source, source, &prune, &mut entries)?;
    entries.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(entries)
}

fn rewalk_dir(
    root: &Path,
    dir: &Path,
    prune: &HashSet<&str>,
    entries: &mut Vec<ManifestEntry>,
) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("read {}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| format!("read entry in {}: {e}", dir.display()))?;
        let path = entry.path();
        let ft = entry
            .file_type()
            .map_err(|e| format!("file type of {}: {e}", path.display()))?;
        if dir == root && entry.file_name() == SIDECAR {
            continue;
        }
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            if prune.contains(rel_path(root, &path).as_str()) {
                continue;
            }
            rewalk_dir(root, &path, prune, entries)?;
        } else if ft.is_file() {
            let md = entry
                .metadata()
                .map_err(|e| format!("metadata of {}: {e}", path.display()))?;
            entries.push(ManifestEntry {
                rel: rel_path(root, &path),
                len: md.len(),
                mtime: mtime_millis(&md),
            });
        }
    }
    Ok(())
}

// ── Copy / verify ────────────────────────────────────────────────────────────

/// Decide which manifest entries still need copying. A file counts as done
/// only if it is in the progress log *and* its staging copy is present with the
/// right length and still hashes to the logged value (`#414`: same-length bit
/// rot would otherwise fail every resume at verify); anything else — unlogged
/// (possibly mid-write at the crash), missing, wrong-length or rotted — is deleted from staging and queued for re-copy.
/// Returns the indices to copy plus the done file/byte counts.
fn plan_copies(
    entries: &[ManifestEntry],
    staging: &Path,
    logged: &HashMap<String, String>,
) -> Result<(Vec<usize>, u64, u64), String> {
    let mut to_copy = Vec::new();
    let mut files_done = 0u64;
    let mut bytes_done = 0u64;
    for (i, e) in entries.iter().enumerate() {
        let st = os_join(staging, &e.rel);
        // The logged hash is the source's at copy time, and resume has already
        // re-proven the source still matches it, so a recopy is safe.
        let done = file_len(&st) == Some(e.len)
            && logged
                .get(&e.rel)
                .is_some_and(|h| hash_file(&st).as_ref() == Ok(h));
        if done {
            files_done += 1;
            bytes_done += e.len;
        } else {
            if st.exists() {
                fs::remove_file(&st)
                    .map_err(|err| format!("drop stale staging {}: {err}", st.display()))?;
            }
            to_copy.push(i);
        }
    }
    Ok((to_copy, files_done, bytes_done))
}

/// `#414`: the pre-delete proof for [`Mover::remove_moved_source`], run under a
/// fresh `#217` hold so a source write can't slip in between a file's hash and
/// the caller's delete. Returns the hold; the caller drops it when done.
fn verify_source_removable(
    source: &Path,
    dest: &Path,
    manifest: &Manifest,
) -> Result<SourceHold, MoveError> {
    let hold =
        source_hold::acquire(source, &rel_paths(&manifest.entries)).map_err(|e| match e {
            // A file gone since the move (os error 2/3) is "source changed", not a hold failure.
            MoveError::Failed(m) if m.contains("(os error 2)") || m.contains("(os error 3)") => {
                MoveError::Failed("source changed since the move — refusing to delete it".into())
            }
            e => e,
        })?;
    let current = rewalk(source, &manifest.skipped_dirs).map_err(MoveError::Failed)?;
    if !same_set(&current, &manifest.entries) {
        return Err(MoveError::Failed(
            "source changed since the move — refusing to delete it".into(),
        ));
    }
    for e in &manifest.entries {
        let src_h = hash_file(&os_join(source, &e.rel)).map_err(MoveError::Failed)?;
        let dst_h = hash_file(&os_join(dest, &e.rel)).map_err(MoveError::Failed)?;
        if src_h != dst_h {
            return Err(MoveError::Failed(format!(
                "destination differs from source at {} — refusing to delete the source",
                e.rel
            )));
        }
    }
    Ok(hold)
}

/// Copy one file into staging, fsync it, then prove it by hashing the source
/// and the destination through separate reads. Returns the shared hash.
fn copy_entry(source: &Path, staging: &Path, e: &ManifestEntry) -> Result<String, String> {
    let src = os_join(source, &e.rel);
    let dst = os_join(staging, &e.rel);
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("create {}: {err}", parent.display()))?;
    }
    fs::copy(&src, &dst)
        .map_err(|err| format!("copy {} -> {}: {err}", src.display(), dst.display()))?;

    // fs::copy carries the source's permissions onto dst (the ReadOnly
    // attribute on Windows, the mode bits on Unix), so reopening it below for
    // write fails for any read-only source (e.g. git's pack/idx files). Clear
    // it first, then restore it so the staged copy ends up matching the
    // source's real mode.
    let dst_perms = {
        let perms = fs::metadata(&dst)
            .map_err(|err| format!("stat {}: {err}", dst.display()))?
            .permissions();
        if perms.readonly() {
            let mut writable = perms.clone();
            // World-writable on Unix only until the original mode is restored below.
            #[allow(clippy::permissions_set_readonly_false)]
            writable.set_readonly(false);
            fs::set_permissions(&dst, writable)
                .map_err(|err| format!("clear readonly {}: {err}", dst.display()))?;
        }
        perms
    };

    // Reopen for write and fsync: flushing OS buffers needs write access on
    // Windows (FlushFileBuffers).
    fs::OpenOptions::new()
        .write(true)
        .open(&dst)
        .and_then(|f| f.sync_all())
        .map_err(|err| format!("fsync {}: {err}", dst.display()))?;

    fs::set_permissions(&dst, dst_perms)
        .map_err(|err| format!("restore permissions {}: {err}", dst.display()))?;

    let src_h = hash_file(&src)?;
    let dst_h = hash_file(&dst)?;
    if src_h != dst_h {
        return Err(format!("copy of {} does not match its source", e.rel));
    }
    Ok(src_h)
}

/// The real proof the copy is good: re-walk the source and confirm its file set
/// still matches the manifest (nothing added/removed/resized mid-move), then
/// re-hash every destination file against the live source. The progress log is
/// never consulted here.
fn final_verify(source: &Path, staging: &Path, manifest: &Manifest) -> Result<(), String> {
    let current = rewalk(source, &manifest.skipped_dirs)?;
    if !same_set(&current, &manifest.entries) {
        return Err("source changed during the move (files added, removed, or resized)".into());
    }
    for e in &manifest.entries {
        let src_h = hash_file(&os_join(source, &e.rel))?;
        let dst_h = hash_file(&os_join(staging, &e.rel))?;
        if src_h != dst_h {
            return Err(format!("verify failed: {} differs from its source", e.rel));
        }
    }
    for d in &manifest.dirs {
        if !os_join(staging, d).is_dir() {
            return Err(format!(
                "verify failed: directory {d} missing from the copy"
            ));
        }
    }
    Ok(())
}

/// Resume gate: [`resume_structural_ok`] then [`resume_source_hashes_ok`]. `Ok`
/// only when the staging sidecar matches, the live source still matches the
/// manifest, every logged file's source still hashes to its logged value, and
/// staging holds nothing the manifest doesn't know. Any `Err` means resume is
/// unsafe and the caller should offer rollback only. [`Mover::resume_move`]
/// runs the two halves itself, with the `#217` hold acquired in between —
/// this combined form is test-only convenience.
#[cfg(test)]
fn can_resume(
    move_id: &str,
    source: &Path,
    staging: &Path,
    manifest: &Manifest,
    logged: &HashMap<String, String>,
) -> Result<(), String> {
    resume_structural_ok(move_id, source, staging, manifest)?;
    resume_source_hashes_ok(source, logged)
}

/// The one expensive check: every already-copied file's *source* must still
/// hash to what the log recorded. Split out of the structural checks so the
/// UI classifier ([`recovery_options`]) can decide Resume-vs-rollback from
/// metadata alone, and so [`Mover::resume_move`] can run it after acquiring
/// the `#217` hold rather than before — otherwise a file rewritten at the
/// same length in the gap between this hash and the hold would pass here and
/// only be caught later, after a wasted re-copy, by [`final_verify`].
fn resume_source_hashes_ok(source: &Path, logged: &HashMap<String, String>) -> Result<(), String> {
    for (rel, sha) in logged {
        if &hash_file(&os_join(source, rel))? != sha {
            return Err(format!(
                "source file {rel} changed since it was copied — roll back"
            ));
        }
    }
    Ok(())
}

/// The metadata-only half of the resume gate: staging sidecar matches, the live
/// source file *set* still matches the manifest, and staging holds nothing the
/// manifest doesn't know. No content hashing, so it is cheap enough to run just
/// to render the recovery dialog.
fn resume_structural_ok(
    move_id: &str,
    source: &Path,
    staging: &Path,
    manifest: &Manifest,
) -> Result<(), String> {
    match read_sidecar(staging) {
        Some(id) if id == move_id => {}
        _ => return Err("staging marker missing or from another move — roll back".into()),
    }
    let current = rewalk(source, &manifest.skipped_dirs)?;
    if !same_set(&current, &manifest.entries) {
        return Err("source changed since the copy began — roll back".into());
    }
    let known: HashSet<&str> = manifest.entries.iter().map(|e| e.rel.as_str()).collect();
    for rel in list_rel_files(staging)? {
        if rel != SIDECAR && !known.contains(rel.as_str()) {
            return Err(format!(
                "staging holds an unexpected file {rel} — roll back"
            ));
        }
    }
    Ok(())
}

// ── Boot recovery ──────────────────────────────────────────────────────────

/// What boot recovery did with the moves the previous run left mid-flight:
/// which got their lock re-armed to await the user, and which zero-progress
/// `copying` moves were auto-rolled-back instead (board #419).
#[derive(Debug, Default)]
pub struct RearmOutcome {
    /// Moves whose source/dest lock was re-armed; the user resolves these.
    pub rearmed: Vec<String>,
    /// `copying` moves that provably never copied a byte and were aborted here.
    pub auto_aborted: Vec<String>,
}

/// Re-arm the move lock for every move the previous run left mid-flight, so no
/// coder/terminal/pipeline touches those trees before the user decides what to
/// do. Loads the `copying`/`verifying`/`verified` rows and, for each, either
/// auto-rolls-back a zero-progress `copying` move ([`never_started`]) or
/// re-locks its source and destination. Beyond that one rollback it takes
/// **no** filesystem action — `committed`/`done` moves need no lock, and
/// recovery otherwise waits for an explicit user choice
/// ([`Mover::resolve_interrupted_move`]).
pub async fn rearm_interrupted_moves(db: &DatabaseManager) -> Result<RearmOutcome, String> {
    let rows = project_move::Entity::find()
        .filter(project_move::Column::State.is_in(["copying", "verifying", "verified"]))
        .all(db.get_connection())
        .await
        .map_err(|e| format!("load interrupted moves: {e}"))?;
    let mut out = RearmOutcome::default();
    for row in &rows {
        // board #419: a `copying` move that provably never copied a byte. Its
        // process is gone — nothing runs this early at boot — and the copy
        // writes only to staging, so the source was never touched and there is
        // nothing to resume. A silent process abort can leave such a row at
        // `copying` with error=null forever (the Err branch's `mark_error`
        // never ran), so re-locking it would wedge the project behind the
        // interrupted-move banner on every launch. Roll it back here instead.
        // Anything with real progress still re-locks and waits for the user.
        if never_started(row) && abort_never_started(db, row).await.is_ok() {
            out.auto_aborted.push(row.id.clone());
            continue;
        }
        // Couldn't clean staging (e.g. drive offline): fall through and
        // re-lock so the user can still resolve it by hand.
        move_lock::lock(&[
            PathBuf::from(&row.source_path),
            PathBuf::from(&row.dest_path),
        ]);
        out.rearmed.push(row.id.clone());
    }
    Ok(out)
}

/// True for a `copying` move with no recorded progress at all: an empty (or
/// absent) progress log *and* no staged files beyond the sidecar. The copy loop
/// copies a file into staging and fsyncs its progress line before it counts the
/// file done, so "nothing logged and nothing staged" means not one byte was
/// copied and the source is untouched — safe to abandon without asking.
/// Conservative on any read error (returns false): an unreadable log or staging
/// dir re-locks for manual recovery rather than being auto-aborted.
fn never_started(row: &project_move::Model) -> bool {
    if row.state != "copying" {
        return false;
    }
    let progress_empty = match progress_path_of(row).and_then(|p| read_progress(&p)) {
        Ok(logged) => logged.is_empty(),
        Err(_) => return false,
    };
    if !progress_empty {
        return false;
    }
    let staging = PathBuf::from(&row.staging_path);
    if !staging.exists() {
        return true; // no staging tree ⇒ nothing was copied
    }
    match list_rel_files(&staging) {
        Ok(files) => files.iter().all(|rel| rel.as_str() == SIDECAR),
        Err(_) => false,
    }
}

/// Remove a never-started move's staging tree (only when its sidecar is this
/// move's, or it was never marked) and mark the move aborted. Never touches the
/// source. Boot-recovery only, for a [`never_started`] row.
async fn abort_never_started(
    db: &DatabaseManager,
    row: &project_move::Model,
) -> Result<(), String> {
    let staging = PathBuf::from(&row.staging_path);
    if staging.exists() {
        match read_sidecar(&staging) {
            Some(id) if id == row.id => remove_staging(&staging)?,
            None => remove_staging(&staging)?,
            Some(_) => {
                return Err(format!(
                    "staging {} belongs to another move — not removing",
                    staging.display()
                ))
            }
        }
    }
    update_aborted(db, &row.id).await
}

/// Map an interrupted move's state and on-disk facts to the recovery actions
/// the UI should offer (board #206):
/// - `copying`/`verifying` → Resume (unless the resume gate refuses) + Rollback;
///   destination drive offline → nothing, retry later.
/// - `verified` + destination already promoted → Finish (commit only).
/// - `verified` + staging copy still present → Finish or Rollback.
/// - `committed`, or anything with no recoverable tree → nothing, facts only.
///
/// Reads the filesystem (cheap metadata/sidecar checks only, never a full
/// content re-hash), so it is for on-demand UI use, not the no-FS boot scan.
pub fn recovery_options(row: &project_move::Model) -> RecoveryStatus {
    use RecoveryAction::{Finish, Resume, Rollback};
    let dest = PathBuf::from(&row.dest_path);
    let staging = PathBuf::from(&row.staging_path);
    let mine = |p: &Path| read_sidecar(p).as_deref() == Some(row.id.as_str());

    let (actions, note) = match row.state.as_str() {
        "copying" | "verifying" => {
            if !volume_present(&dest) {
                (vec![], Some("destination drive not available — retry when it is connected".into()))
            } else if let Some(reason) = resume_refusal(row) {
                (vec![Rollback], Some(format!("resume unavailable — {reason}")))
            } else {
                (vec![Resume, Rollback], None)
            }
        }
        "verified" if dest_promoted(row) => (vec![Finish], None),
        // staging sits on the dest volume (staging_path = dest.parent()/…), so
        // its existence already implies the drive is present — no volume check.
        "verified" if staging.exists() && mine(&staging) => (vec![Finish, Rollback], None),
        // #866: marker overwritten by a stale one, but the dir is ours by name.
        "verified" if staging.exists() && owns_staging_by_name(row) => (
            vec![Rollback],
            Some("staging marker was overwritten by a stale one — only rollback is safe".into()),
        ),
        "verified" if !volume_present(&dest) => (
            vec![],
            Some("destination drive not available — retry when it is connected".into()),
        ),
        "verified" => (
            vec![],
            Some("neither the staging copy nor the destination marker is present — nothing to recover automatically".into()),
        ),
        "committed" => (vec![], Some("already committed — nothing to recover".into())),
        other => (vec![], Some(format!("state {other} is not an interrupted move"))),
    };
    RecoveryStatus {
        id: row.id.clone(),
        state: row.state.clone(),
        actions,
        note,
    }
}

/// `None` if resume looks safe on the cheap (structural) checks, else why it is
/// refused. The full per-file source re-hash is left to [`Mover::resume_move`].
fn resume_refusal(row: &project_move::Model) -> Option<String> {
    let manifest = match read_validated_manifest(row) {
        Ok(m) => m,
        Err(e) => return Some(e),
    };
    match progress_path_of(row).and_then(|p| read_progress(&p)) {
        Ok(_) => {}
        Err(e) => return Some(e),
    }
    resume_structural_ok(
        &row.id,
        Path::new(&row.source_path),
        Path::new(&row.staging_path),
        &manifest,
    )
    .err()
}

/// Whether the volume `path` sits on is mounted. ponytail: naive — stats the
/// path's root (e.g. `E:\`). Enough to tell an offline destination drive from a
/// present one; swap for a real volume query if a mounted-but-unwritable case
/// ever matters.
fn volume_present(path: &Path) -> bool {
    match path.ancestors().last() {
        Some(root) => root.exists(),
        None => false,
    }
}

// ── Hashing / small fs helpers ───────────────────────────────────────────────

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; BUF];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("read {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn write_manifest(path: &Path, manifest: &Manifest) -> Result<String, String> {
    let bytes = serde_json::to_vec(manifest).map_err(|e| format!("serialize manifest: {e}"))?;
    let mut f = fs::File::create(path).map_err(|e| format!("create manifest: {e}"))?;
    f.write_all(&bytes)
        .map_err(|e| format!("write manifest: {e}"))?;
    f.sync_all().map_err(|e| format!("fsync manifest: {e}"))?;
    Ok(sha256_bytes(&bytes))
}

fn read_validated_manifest(row: &project_move::Model) -> Result<Manifest, String> {
    let path = row
        .manifest_path
        .as_deref()
        .ok_or("move has no manifest path")?;
    let expected = row
        .manifest_sha256
        .as_deref()
        .ok_or("move has no manifest hash")?;
    let bytes = fs::read(path).map_err(|e| format!("read manifest {path}: {e}"))?;
    if sha256_bytes(&bytes) != expected {
        return Err("manifest hash mismatch — roll back".into());
    }
    let manifest: Manifest =
        serde_json::from_slice(&bytes).map_err(|e| format!("parse manifest: {e}"))?;
    if manifest.version != MANIFEST_VERSION {
        return Err(format!(
            "manifest version {} is not {MANIFEST_VERSION} — roll back",
            manifest.version
        ));
    }
    Ok(manifest)
}

fn append_progress(path: &Path, rel: &str, sha: &str) -> Result<(), String> {
    let line = serde_json::to_string(&ProgressLine {
        rel: rel.to_string(),
        sha256: sha.to_string(),
    })
    .map_err(|e| format!("serialize progress line: {e}"))?;
    let mut f = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("open progress log: {e}"))?;
    f.write_all(line.as_bytes())
        .and_then(|_| f.write_all(b"\n"))
        .map_err(|e| format!("write progress log: {e}"))?;
    f.sync_all()
        .map_err(|e| format!("fsync progress log: {e}"))?;
    Ok(())
}

/// Parse the append-only log into rel → sha. A truncated last line (a crash
/// mid-append) is skipped rather than fatal — that file simply isn't "done".
fn read_progress(path: &Path) -> Result<HashMap<String, String>, String> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(HashMap::new()),
        Err(e) => return Err(format!("read progress log: {e}")),
    };
    let mut out = HashMap::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(p) = serde_json::from_str::<ProgressLine>(line) {
            out.insert(p.rel, p.sha256);
        }
    }
    Ok(out)
}

fn write_sidecar(staging: &Path, id: &str) -> Result<(), String> {
    fs::write(staging.join(SIDECAR), id).map_err(|e| format!("write staging marker: {e}"))
}

fn read_sidecar(staging: &Path) -> Option<String> {
    fs::read_to_string(staging.join(SIDECAR))
        .ok()
        .map(|s| s.trim().to_string())
}

/// True when the journaled staging path is exactly the one this move would have
/// created (`dest.parent()/.portal-staging-<id>`). Move ids are unique, so a
/// directory with that name is ours even if its marker file is not.
fn owns_staging_by_name(row: &project_move::Model) -> bool {
    staging_path(Path::new(&row.dest_path), &row.id)
        .is_ok_and(|p| p == Path::new(&row.staging_path))
}

/// Whether a `verified` move's promote (the staging → dest rename) has already
/// happened: dest carries this move's marker, or (#908, a pre-#414 move whose
/// marker was overwritten by a stale one) staging is gone, its name proves it
/// was this move's, and dest exists holding some marker. A rename leaves only
/// one of the two dirs, and a verified move's dest did not exist beforehand.
fn dest_promoted(row: &project_move::Model) -> bool {
    let dest = Path::new(&row.dest_path);
    match read_sidecar(dest) {
        Some(id) if id == row.id => true,
        Some(_) => owns_staging_by_name(row) && !Path::new(&row.staging_path).exists(),
        None => false,
    }
}

/// Promote: rename the verified staging tree into place. Retries a transient
/// Windows error ([`is_transient_promote_error`]) on [`PROMOTE_BACKOFF_MS`], and
/// only while the rename is provably still a no-op — staging in place, nothing
/// at dest. Anything else may be a half-done promote, which recovery
/// ([`dest_promoted`]) sorts out and a retry must not. The last error is
/// surfaced as-is.
fn promote(staging: &Path, dest: &Path) -> Result<(), String> {
    promote_with(staging, dest, &PROMOTE_BACKOFF_MS, |from, to| {
        fs::rename(from, to)
    })
}

fn promote_with(
    staging: &Path,
    dest: &Path,
    backoff_ms: &[u64],
    mut rename: impl FnMut(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), String> {
    let mut retries = 0;
    loop {
        match rename(staging, dest) {
            Ok(()) => return Ok(()),
            Err(e)
                if retries < backoff_ms.len()
                    && is_transient_promote_error(&e)
                    && matches!(staging.try_exists(), Ok(true))
                    && matches!(dest.try_exists(), Ok(false)) =>
            {
                std::thread::sleep(Duration::from_millis(backoff_ms[retries]));
                retries += 1;
            }
            Err(e) => {
                return Err(format!(
                    "promote {} -> {}: {e}",
                    staging.display(),
                    dest.display()
                ))
            }
        }
    }
}

/// ERROR_ACCESS_DENIED (5), ERROR_SHARING_VIOLATION (32), ERROR_LOCK_VIOLATION
/// (33): what Windows returns while something else briefly holds a file in the
/// tree. Windows-only — on unix 5/32/33 are EIO/EPIPE/EDOM, never retried.
fn is_transient_promote_error(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

fn remove_staging(staging: &Path) -> Result<(), String> {
    blocking(|| fs::remove_dir_all(staging))
        .map_err(|e| format!("delete staging {}: {e}", staging.display()))
}

/// List every file under `root`, path relative with forward slashes. Unlike
/// [`build_manifest`] it skips nothing — used to find stray files in staging.
fn list_rel_files(root: &Path) -> Result<Vec<String>, String> {
    fn rec(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), String> {
        for entry in fs::read_dir(dir).map_err(|e| format!("read {}: {e}", dir.display()))? {
            let entry = entry.map_err(|e| format!("read entry: {e}"))?;
            let path = entry.path();
            let ft = entry.file_type().map_err(|e| format!("file type: {e}"))?;
            if ft.is_dir() {
                rec(root, &path, out)?;
            } else if ft.is_file() {
                out.push(rel_path(root, &path));
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    rec(root, root, &mut out)?;
    Ok(out)
}

/// Run tree-wide sync filesystem work (walk, copy, hash, share-deny open)
/// without stalling the async worker it's called from. Board #423: the SQLite
/// pool is ONE connection (SeaORM's default), and sqlx hands a dropped
/// connection back via a task spawned onto this same worker — so a long sync
/// stretch here kept the app's only DB connection checked out and every other
/// command timed out acquiring it. `block_in_place` moves the worker's queued
/// tasks to another thread first. Current-thread runtimes (tests) can't, and
/// just run `f` inline. `pub`: preflight (Tauri command layer) and
/// `usage`'s tree walks need it too.
pub fn blocking<T>(f: impl FnOnce() -> T) -> T {
    use tokio::runtime::{Handle, RuntimeFlavor};
    match Handle::try_current() {
        Ok(h) if h.runtime_flavor() == RuntimeFlavor::MultiThread => tokio::task::block_in_place(f),
        _ => f(),
    }
}

// ── Journal helpers ──────────────────────────────────────────────────────────

async fn load_row(db: &DatabaseManager, id: &str) -> Result<project_move::Model, String> {
    project_move::Entity::find_by_id(id.to_string())
        .one(db.get_connection())
        .await
        .map_err(|e| format!("load move {id}: {e}"))?
        .ok_or_else(|| format!("no move with id {id}"))
}

async fn update_state(db: &DatabaseManager, id: &str, state: &str) -> Result<(), String> {
    project_move::ActiveModel {
        id: Set(id.to_string()),
        state: Set(state.to_string()),
        updated_at: Set(now()),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("set move state {state}: {e}"))
}

async fn update_counts(
    db: &DatabaseManager,
    id: &str,
    files_done: u64,
    bytes_done: u64,
) -> Result<(), String> {
    project_move::ActiveModel {
        id: Set(id.to_string()),
        files_done: Set(files_done as i32),
        bytes_done: Set(bytes_done as i64),
        updated_at: Set(now()),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("update move counts: {e}"))
}

/// `#221`: journals which deployment/pipeline rows the config rewrite couldn't
/// safely touch — free text (`command`/`steps_json`/`variables_json`) that
/// might still hold the old path, flagged rather than edited. Merges `new`
/// into whatever is already stored rather than overwriting it, so a re-run
/// (crash recovery's `finish_move`) never loses flags a first attempt recorded.
async fn update_unrewritten(db: &DatabaseManager, id: &str, new: &[String]) -> Result<(), String> {
    let mut existing: HashSet<String> = load_row(db, id)
        .await
        .ok()
        .and_then(|r| serde_json::from_str::<Vec<String>>(&r.unrewritten).ok())
        .unwrap_or_default()
        .into_iter()
        .collect();
    existing.extend(new.iter().cloned());
    let mut merged: Vec<String> = existing.into_iter().collect();
    merged.sort();

    project_move::ActiveModel {
        id: Set(id.to_string()),
        unrewritten: Set(serde_json::to_string(&merged).unwrap_or_else(|_| "[]".into())),
        updated_at: Set(now()),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("record unrewritten rows: {e}"))
}

async fn update_done(db: &DatabaseManager, id: &str) -> Result<(), String> {
    let now = now();
    project_move::ActiveModel {
        id: Set(id.to_string()),
        state: Set("done".into()),
        // #1109: an earlier failed promote's error is stale once the move is done.
        error: Set(None),
        updated_at: Set(now.clone()),
        finished_at: Set(Some(now)),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("mark move done: {e}"))
}

async fn update_aborted(db: &DatabaseManager, id: &str) -> Result<(), String> {
    let now = now();
    project_move::ActiveModel {
        id: Set(id.to_string()),
        state: Set("aborted".into()),
        updated_at: Set(now.clone()),
        finished_at: Set(Some(now)),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("mark move aborted: {e}"))
}

async fn mark_error(db: &DatabaseManager, id: &str, err: &str) -> Result<(), String> {
    project_move::ActiveModel {
        id: Set(id.to_string()),
        error: Set(Some(err.to_string())),
        updated_at: Set(now()),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("record move error: {e}"))
}

async fn bump_resume_count(db: &DatabaseManager, id: &str) -> Result<(), String> {
    let row = load_row(db, id).await?;
    project_move::ActiveModel {
        id: Set(id.to_string()),
        resume_count: Set(row.resume_count + 1),
        updated_at: Set(now()),
        ..Default::default()
    }
    .update(db.get_connection())
    .await
    .map(|_| ())
    .map_err(|e| format!("bump resume count: {e}"))
}

// ── Path helpers ─────────────────────────────────────────────────────────────

/// Staging sits next to the destination so the promote is an atomic
/// same-volume `rename`.
fn staging_path(dest: &Path, id: &str) -> Result<PathBuf, String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("destination {} has no parent", dest.display()))?;
    Ok(parent.join(format!(".portal-staging-{id}")))
}

fn progress_path_of(row: &project_move::Model) -> Result<PathBuf, String> {
    row.progress_path
        .as_deref()
        .map(PathBuf::from)
        .ok_or_else(|| "move has no progress path".into())
}

/// Join a forward-slash manifest rel onto an OS path.
pub(super) fn os_join(base: &Path, rel: &str) -> PathBuf {
    base.join(rel.replace('/', MAIN_SEPARATOR_STR))
}

fn rel_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// New path for a project row sitting under `source`, rebased onto `dest`. The
/// relative tail keeps its original case and separators; only the prefix moves.
/// `None` when `old` isn't under `source`. `pub(crate)`: also the rewrite rule
/// [`DeploymentService::rebase_paths`] and [`rebase_pipeline_paths`] mirror for
/// `#221`'s stored-path rewrite.
pub(crate) fn rebased_path(old: &str, source: &str, dest: &str) -> Option<String> {
    if !is_under(old, source) {
        return None;
    }
    let src_n = split_components(source).len();
    let parts = split_components(old);
    if parts.len() < src_n {
        return None;
    }
    let mut p = PathBuf::from(dest);
    for c in &parts[src_n..] {
        p.push(c);
    }
    Some(p.to_string_lossy().into_owned())
}

fn split_components(s: &str) -> Vec<&str> {
    s.split(['/', '\\']).filter(|c| !c.is_empty()).collect()
}

/// `#221`: rewrites the `workingDirectory`/`dockerContext`/`dockerfile` keys of
/// every pipeline's `execution_context_json` for `project_id` that are
/// absolute and under `source`, onto `dest` — same prefix-replace rule as
/// [`rebased_path`]. A row whose `execution_context_json` doesn't parse as a
/// JSON object is left as-is, not flagged (spec: unparseable rows are left
/// alone). Returns the ids of pipelines whose `steps_json`/`variables_json`
/// (free text, never edited) looks like it holds `source` as a substring.
async fn rebase_pipeline_paths(
    repo: &PipelineRepository,
    project_id: i32,
    source: &Path,
    dest: &Path,
) -> Result<Vec<String>, String> {
    let source_s = source.to_string_lossy();
    let dest_s = dest.to_string_lossy();
    let mut flagged = Vec::new();
    for p in repo.get_all_by_project(project_id).await? {
        if json_text_holds_path(&p.steps_json, &source_s)
            || json_text_holds_path(&p.variables_json, &source_s)
        {
            flagged.push(p.id.to_string());
        }

        let Ok(mut ctx) = serde_json::from_str::<serde_json::Value>(&p.execution_context_json)
        else {
            continue;
        };
        let Some(obj) = ctx.as_object_mut() else {
            continue;
        };
        let mut changed = false;
        for key in ["workingDirectory", "dockerContext", "dockerfile"] {
            if let Some(new_path) = obj
                .get(key)
                .and_then(|v| v.as_str())
                .filter(|v| Path::new(v).is_absolute())
                .and_then(|v| rebased_path(v, &source_s, &dest_s))
            {
                obj.insert(key.to_string(), serde_json::Value::String(new_path));
                changed = true;
            }
        }
        if changed {
            // Best-effort per row: a DB error rewriting one pipeline must not
            // abort the rest of this project's (or any other project's)
            // rewrite — the move is already committed by the time this runs.
            let ok = match serde_json::to_string(&ctx) {
                Ok(json) => repo
                    .update(
                        p.id,
                        None,
                        None,
                        None,
                        None,
                        None,
                        Some(json),
                        None,
                        None,
                        None,
                    )
                    .await
                    .is_ok(),
                Err(_) => false,
            };
            if !ok {
                flagged.push(p.id.to_string());
            }
        }
    }
    Ok(flagged)
}

/// `#221`: does `haystack` (raw JSON text) look like it holds `needle` (a
/// filesystem path) as a substring? Case-insensitive, and checks both the raw
/// and the JSON-escaped-backslash form of `needle` — a Windows path's
/// backslashes are escaped when the path sits inside JSON text (`D:\old\proj`
/// appears in `steps_json`/`variables_json` as `D:\\old\\proj`), so comparing
/// against the raw needle alone never matches on Windows.
fn json_text_holds_path(haystack: &str, needle: &str) -> bool {
    let haystack = haystack.to_lowercase();
    let needle = needle.to_lowercase();
    haystack.contains(&needle) || haystack.contains(&needle.replace('\\', "\\\\"))
}

fn same_set(a: &[ManifestEntry], b: &[ManifestEntry]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| x.rel == y.rel && x.len == y.len)
}

fn file_len(p: &Path) -> Option<u64> {
    fs::metadata(p).ok().map(|m| m.len())
}

fn mtime_millis(md: &fs::Metadata) -> i64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn port(p: Option<i32>) -> Option<u16> {
    p.and_then(|v| u16::try_from(v).ok())
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

// ── Tests (temp dirs only; never a real project) ─────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write(path: &Path, body: &str) {
        if let Some(p) = path.parent() {
            fs::create_dir_all(p).unwrap();
        }
        fs::write(path, body).unwrap();
    }

    /// Board #423: a query's dropped connection goes back to the (1-connection)
    /// pool via a task queued on the worker that ran it. If that worker then
    /// sits in sync I/O, the pool stays empty and a query on another worker
    /// times out. `blocking` must let it through. Fails with `blocking`
    /// replaced by a plain `f()`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn blocking_frees_the_only_db_connection() {
        use sea_orm::{ConnectOptions, ConnectionTrait, Database};
        use std::time::Duration;

        let mut opt = ConnectOptions::new("sqlite::memory:");
        opt.max_connections(1)
            .acquire_timeout(Duration::from_secs(1));
        let db = Database::connect(opt).await.unwrap();

        let other = tokio::spawn(async move {
            let db2 = db.clone();
            // Woken by the timer, so it queries from the other worker.
            let other = tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(300)).await;
                db2.execute_unprepared("SELECT 1").await
            });
            // Leaves the connection's return task queued on this worker.
            db.execute_unprepared("SELECT 1").await.unwrap();
            blocking(|| std::thread::sleep(Duration::from_secs(2)));
            other.await.unwrap()
        });
        other
            .await
            .unwrap()
            .expect("query on the other worker timed out waiting for the pool");
    }

    #[test]
    fn hash_file_matches_known_vector() {
        let dir = tempdir().unwrap();
        let f = dir.path().join("a");
        fs::write(&f, b"abc").unwrap();
        // SHA-256("abc")
        assert_eq!(
            hash_file(&f).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn manifest_lists_files_relative_and_sorted() {
        let dir = tempdir().unwrap();
        write(&dir.path().join("b.txt"), "two");
        write(&dir.path().join("sub/a.txt"), "one");
        let (entries, skipped, _) = build_manifest(dir.path(), false).unwrap();
        let rels: Vec<_> = entries.iter().map(|e| e.rel.clone()).collect();
        assert_eq!(rels, vec!["b.txt", "sub/a.txt"]); // sorted, forward slashes
        assert!(skipped.is_empty());
        assert_eq!(entries[1].len, 3);
    }

    #[test]
    fn include_regenerable_keeps_node_modules() {
        let dir = tempdir().unwrap();
        write(&dir.path().join("node_modules/dep/index.js"), "x");
        write(&dir.path().join("src/main.rs"), "y");
        // include_regenerable=true never consults git; node_modules is copied.
        let (entries, _, _) = build_manifest(dir.path(), true).unwrap();
        assert!(entries.iter().any(|e| e.rel == "node_modules/dep/index.js"));
    }

    #[test]
    fn rewalk_prunes_exactly_the_captured_skip_set_without_git() {
        let dir = tempdir().unwrap();
        write(&dir.path().join("node_modules/dep/index.js"), "x");
        write(&dir.path().join("src/main.rs"), "y");
        // Pruned deterministically from the captured set — no git involved.
        let pruned = rewalk(dir.path(), &["node_modules".to_string()]).unwrap();
        assert_eq!(
            pruned.iter().map(|e| e.rel.as_str()).collect::<Vec<_>>(),
            vec!["src/main.rs"]
        );
        // Empty skip set walks everything.
        let full = rewalk(dir.path(), &[]).unwrap();
        assert_eq!(full.len(), 2);
    }

    #[test]
    fn empty_dirs_are_captured_and_verified() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "alpha");
        fs::create_dir_all(src.path().join("logs/empty")).unwrap();
        let (entries, skipped, dirs) = build_manifest(src.path(), false).unwrap();
        assert_eq!(dirs, vec!["logs", "logs/empty"]);
        for e in &entries {
            copy_entry(src.path(), stg.path(), e).unwrap();
        }
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: skipped,
            dirs,
            entries,
        };
        // Files copied but the empty dirs never recreated: verify must refuse.
        assert!(final_verify(src.path(), stg.path(), &manifest).is_err());
        fs::create_dir_all(stg.path().join("logs/empty")).unwrap();
        final_verify(src.path(), stg.path(), &manifest).unwrap();
    }

    #[test]
    fn copy_then_verify_roundtrips_and_catches_tamper() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "alpha");
        write(&src.path().join("sub/b.txt"), "beta");
        let (entries, skipped, _) = build_manifest(src.path(), false).unwrap();

        for e in &entries {
            copy_entry(src.path(), stg.path(), e).unwrap();
        }
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: skipped,
            dirs: vec![],
            entries,
        };
        final_verify(src.path(), stg.path(), &manifest).unwrap();

        // Tampered destination: verify must catch it (it re-hashes dest vs src).
        fs::write(stg.path().join("a.txt"), "ALPHA!").unwrap();
        assert!(final_verify(src.path(), stg.path(), &manifest).is_err());
    }

    #[test]
    fn copy_entry_survives_a_readonly_source_file() {
        // #412: fs::copy carries ReadOnly onto the staging copy on Windows;
        // reopening it for fsync must not choke on that, and the staged copy
        // should end up read-only again, matching the source.
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        let src_file = src.path().join("packed.idx");
        write(&src_file, "immutable");
        let mut perms = fs::metadata(&src_file).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&src_file, perms).unwrap();

        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        copy_entry(src.path(), stg.path(), &entries[0]).unwrap();

        let dst = stg.path().join("packed.idx");
        assert!(fs::metadata(&dst).unwrap().permissions().readonly());
    }

    #[test]
    fn verify_detects_a_new_source_file() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "alpha");
        let (entries, skipped, _) = build_manifest(src.path(), false).unwrap();
        copy_entry(src.path(), stg.path(), &entries[0]).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: skipped,
            dirs: vec![],
            entries,
        };
        // A file appears in the source mid-move.
        write(&src.path().join("new.txt"), "surprise");
        assert!(final_verify(src.path(), stg.path(), &manifest).is_err());
    }

    #[test]
    fn plan_copies_recopies_unlogged_and_wrong_length_keeps_logged() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("done.txt"), "aaaa");
        write(&src.path().join("partial.txt"), "bbbbbb");
        write(&src.path().join("missing.txt"), "cc");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();

        // Stage all three, but: only "done" is logged with a matching length;
        // "partial" is logged but wrong length; "missing" is not staged at all.
        for e in &entries {
            copy_entry(src.path(), stg.path(), e).unwrap();
        }
        fs::remove_file(stg.path().join("missing.txt")).unwrap();
        fs::write(stg.path().join("partial.txt"), "short").unwrap(); // wrong length

        let mut logged = HashMap::new();
        logged.insert(
            "done.txt".to_string(),
            hash_file(&src.path().join("done.txt")).unwrap(),
        );
        logged.insert("partial.txt".to_string(), "h".to_string());

        let (to_copy, files_done, _) = plan_copies(&entries, stg.path(), &logged).unwrap();
        let rels: Vec<_> = to_copy.iter().map(|&i| entries[i].rel.clone()).collect();
        assert_eq!(files_done, 1); // only done.txt counts
        assert!(rels.contains(&"missing.txt".to_string()));
        assert!(rels.contains(&"partial.txt".to_string()));
        assert!(!rels.contains(&"done.txt".to_string()));
        // The wrong-length staging file was dropped so it will be re-copied clean.
        assert!(!stg.path().join("partial.txt").exists());
    }

    /// #414: same-length rot in a logged staging file is recopied, not left to
    /// fail `final_verify` on every resume.
    #[test]
    fn plan_copies_recopies_a_same_length_rotted_staging_file() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "aaaa");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        let sha = copy_entry(src.path(), stg.path(), &entries[0]).unwrap();
        fs::write(stg.path().join("a.txt"), "aaab").unwrap(); // same length
        let logged = HashMap::from([("a.txt".to_string(), sha)]);

        let (to_copy, files_done, _) = plan_copies(&entries, stg.path(), &logged).unwrap();
        assert_eq!((to_copy, files_done), (vec![0], 0));
    }

    /// #414: a `.portal-move` at the walk root is skipped; a nested one is data.
    #[test]
    fn walks_skip_the_sidecar_at_the_root_only() {
        let src = tempdir().unwrap();
        write(&src.path().join(SIDECAR), "old-move");
        write(&src.path().join("a.txt"), "a");
        write(&src.path().join("sub").join(SIDECAR), "mine");
        let want = vec!["a.txt".to_string(), format!("sub/{SIDECAR}")];
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        assert_eq!(rel_paths(&entries), want);
        let re = rewalk(src.path(), &[]).unwrap();
        assert_eq!(rel_paths(&re), want);
    }

    /// #414: the pre-delete verify returns a live hold, so a source write after
    /// the hash check is refused until the caller drops it.
    #[cfg(target_os = "windows")]
    #[test]
    fn verify_source_removable_returns_a_live_hold() {
        let src = tempdir().unwrap();
        let dst = tempdir().unwrap();
        write(&src.path().join("a.txt"), "a");
        write(&dst.path().join("a.txt"), "a");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: vec![],
            dirs: vec![],
            entries,
        };
        let hold = verify_source_removable(src.path(), dst.path(), &manifest).unwrap();
        let open_w = || {
            fs::OpenOptions::new()
                .write(true)
                .open(src.path().join("a.txt"))
        };
        assert!(open_w().is_err());
        drop(hold);
        assert!(open_w().is_ok());
    }

    /// #414: the hold must be gone before the Recycle Bin move — a live hold
    /// fails the directory rename (os error 32). Rename stands in for the trash.
    #[cfg(target_os = "windows")]
    #[test]
    fn source_is_movable_only_after_the_hold_drops() {
        let root = tempdir().unwrap();
        let src = root.path().join("src");
        let dst = root.path().join("dst");
        write(&src.join("a.txt"), "a");
        write(&dst.join("a.txt"), "a");
        let (entries, _, _) = build_manifest(&src, false).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: vec![],
            dirs: vec![],
            entries,
        };
        let hold = verify_source_removable(&src, &dst, &manifest).unwrap();
        assert!(fs::rename(&src, root.path().join("gone")).is_err());
        drop(hold);
        fs::rename(&src, root.path().join("gone")).unwrap();
    }

    /// #414: a source file deleted since the move reads as "source changed".
    #[test]
    fn verify_source_removable_reports_a_vanished_file_as_changed() {
        let src = tempdir().unwrap();
        let dst = tempdir().unwrap();
        write(&src.path().join("a.txt"), "a");
        write(&dst.path().join("a.txt"), "a");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: vec![],
            dirs: vec![],
            entries,
        };
        fs::remove_file(src.path().join("a.txt")).unwrap();
        match verify_source_removable(src.path(), dst.path(), &manifest) {
            Err(MoveError::Failed(m)) => assert!(m.contains("source changed"), "{m}"),
            other => panic!("unexpected: {other:?}"),
        }
    }

    #[test]
    fn can_resume_refuses_when_a_logged_source_changed() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "original");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: vec![],
            dirs: vec![],
            entries,
        };
        write_sidecar(stg.path(), "move-1").unwrap();

        let sha = hash_file(&src.path().join("a.txt")).unwrap();
        let mut logged = HashMap::new();
        logged.insert("a.txt".to_string(), sha);

        // Matching source + logged hash + sidecar → resume allowed. But the
        // source set must still match: nothing else staged, manifest intact.
        can_resume("move-1", src.path(), stg.path(), &manifest, &logged).unwrap();

        // Change the source content: the logged hash no longer matches.
        fs::write(src.path().join("a.txt"), "changed").unwrap();
        assert!(can_resume("move-1", src.path(), stg.path(), &manifest, &logged).is_err());
    }

    #[test]
    fn can_resume_refuses_on_sidecar_mismatch() {
        let src = tempdir().unwrap();
        let stg = tempdir().unwrap();
        write(&src.path().join("a.txt"), "x");
        let (entries, _, _) = build_manifest(src.path(), false).unwrap();
        let manifest = Manifest {
            version: MANIFEST_VERSION,
            skipped_dirs: vec![],
            dirs: vec![],
            entries,
        };
        write_sidecar(stg.path(), "some-other-move").unwrap();
        let err =
            can_resume("move-1", src.path(), stg.path(), &manifest, &HashMap::new()).unwrap_err();
        assert!(err.contains("roll back"));
    }

    #[test]
    fn rebased_path_moves_prefix_keeps_tail_and_ignores_siblings() {
        // Moved project itself.
        assert_eq!(
            rebased_path(r"D:\old\proj", r"D:\old\proj", r"E:\new\proj"),
            Some(r"E:\new\proj".to_string())
        );
        // Nested registered project keeps its tail (and tail case).
        assert_eq!(
            rebased_path(r"D:\old\proj\Pkg\api", r"D:\old\proj", r"E:\new\proj"),
            Some(
                PathBuf::from(r"E:\new\proj")
                    .join("Pkg")
                    .join("api")
                    .to_string_lossy()
                    .into_owned()
            )
        );
        // A sibling sharing a prefix is not rebased.
        assert_eq!(
            rebased_path(r"D:\old\project2", r"D:\old\proj", r"E:\new\proj"),
            None
        );
    }

    #[test]
    fn list_rel_files_finds_everything_including_the_sidecar() {
        let dir = tempdir().unwrap();
        write(&dir.path().join("x.txt"), "1");
        write(&dir.path().join("d/y.txt"), "2");
        write_sidecar(dir.path(), "id").unwrap();
        let mut files = list_rel_files(dir.path()).unwrap();
        files.sort();
        assert_eq!(files, vec![".portal-move", "d/y.txt", "x.txt"]);
    }

    /// Bare row with the five fields `recovery_options` reads; everything else
    /// is a don't-care default.
    fn mv(id: &str, state: &str, source: &str, dest: &str, staging: &str) -> project_move::Model {
        project_move::Model {
            id: id.into(),
            project_id: 1,
            source_path: source.into(),
            dest_path: dest.into(),
            staging_path: staging.into(),
            state: state.into(),
            include_regenerable: false,
            skipped_dirs: "[]".into(),
            manifest_path: None,
            manifest_sha256: None,
            manifest_version: None,
            progress_path: None,
            file_count: 0,
            total_bytes: 0,
            files_done: 0,
            bytes_done: 0,
            resume_count: 0,
            unrewritten: "[]".into(),
            error: None,
            started_at: "t".into(),
            updated_at: "t".into(),
            finished_at: None,
        }
    }

    /// #866: staging whose marker was overwritten by a stale one is still ours
    /// when it is the journaled path named for this move; offer rollback only.
    #[test]
    fn stale_marker_staging_is_rollback_only_when_named_for_the_move() {
        use RecoveryAction::Rollback;
        let dir = tempdir().unwrap();
        let dest = dir.path().join("dest");
        let ours = staging_path(&dest, "m5").unwrap();
        fs::create_dir_all(&ours).unwrap();
        write_sidecar(&ours, "stale-old-move").unwrap();
        let src = dir.path().to_str().unwrap();
        let row = mv(
            "m5",
            "verified",
            src,
            dest.to_str().unwrap(),
            ours.to_str().unwrap(),
        );
        assert!(owns_staging_by_name(&row));
        assert_eq!(recovery_options(&row).actions, vec![Rollback]);

        // Same stale marker, but the journaled path is not this move's name.
        let other = dir.path().join("elsewhere");
        fs::create_dir_all(&other).unwrap();
        write_sidecar(&other, "stale-old-move").unwrap();
        let row = mv(
            "m5",
            "verified",
            src,
            dest.to_str().unwrap(),
            other.to_str().unwrap(),
        );
        assert!(!owns_staging_by_name(&row));
        assert!(recovery_options(&row).actions.is_empty());
    }

    /// #908: promoted with a stale marker at dest and staging gone → Finish,
    /// never Rollback-by-accident; staging still present → not "promoted".
    #[test]
    fn dest_with_stale_marker_counts_as_promoted_only_when_staging_is_gone() {
        use RecoveryAction::Finish;
        let dir = tempdir().unwrap();
        let dest = dir.path().join("dest");
        let ours = staging_path(&dest, "m6").unwrap();
        fs::create_dir_all(&dest).unwrap();
        write_sidecar(&dest, "stale-old-move").unwrap();
        let src = dir.path().to_str().unwrap();
        let row = mv(
            "m6",
            "verified",
            src,
            dest.to_str().unwrap(),
            ours.to_str().unwrap(),
        );
        assert!(dest_promoted(&row));
        assert_eq!(recovery_options(&row).actions, vec![Finish]);

        // Staging still on disk: the rename did not happen.
        fs::create_dir_all(&ours).unwrap();
        assert!(!dest_promoted(&row));

        // Staging gone but the name is not this move's: not provably ours.
        let other = dir.path().join("elsewhere");
        let row = mv(
            "m6",
            "verified",
            src,
            dest.to_str().unwrap(),
            other.to_str().unwrap(),
        );
        assert!(!dest_promoted(&row));

        // No marker at dest at all: unknown dir, never promoted.
        fs::remove_file(dest.join(SIDECAR)).unwrap();
        fs::remove_dir_all(&ours).unwrap();
        let row = mv(
            "m6",
            "verified",
            src,
            dest.to_str().unwrap(),
            ours.to_str().unwrap(),
        );
        assert!(!dest_promoted(&row));
    }

    #[test]
    fn recovery_options_maps_states_to_actions() {
        use RecoveryAction::{Finish, Rollback};
        let dir = tempdir().unwrap(); // a present volume for `dest`
        let dest = dir.path().join("dest");
        let staging = dir.path().join("staging");

        // copying, but no manifest on the row → resume refused, rollback only.
        let r = recovery_options(&mv(
            "m1",
            "copying",
            dir.path().to_str().unwrap(),
            dest.to_str().unwrap(),
            staging.to_str().unwrap(),
        ));
        assert_eq!(r.actions, vec![Rollback]);
        assert!(r.note.is_some());

        // verified, promote already done (dest carries this move's marker) → finish only.
        fs::create_dir_all(&dest).unwrap();
        write_sidecar(&dest, "m2").unwrap();
        let r = recovery_options(&mv(
            "m2",
            "verified",
            dir.path().to_str().unwrap(),
            dest.to_str().unwrap(),
            staging.to_str().unwrap(),
        ));
        assert_eq!(r.actions, vec![Finish]);

        // verified, promote not done, staging copy present → finish or rollback.
        fs::create_dir_all(&staging).unwrap();
        write_sidecar(&staging, "m3").unwrap();
        let destless = dir.path().join("destless");
        let r = recovery_options(&mv(
            "m3",
            "verified",
            dir.path().to_str().unwrap(),
            destless.to_str().unwrap(),
            staging.to_str().unwrap(),
        ));
        assert_eq!(r.actions, vec![Finish, Rollback]);

        // committed / unknown → nothing to recover.
        assert!(recovery_options(&mv("m4", "committed", "s", "d", "g"))
            .actions
            .is_empty());
    }

    #[test]
    fn never_started_only_for_zero_progress_copying_moves() {
        // board #419: boot recovery auto-rolls-back a `copying` move only when
        // nothing was copied — this predicate is that gate.
        let dir = tempdir().unwrap();
        let progress = dir.path().join("p.jsonl");
        let staging = dir.path().join("staging");
        let base = |state: &str| project_move::Model {
            progress_path: Some(progress.to_string_lossy().into_owned()),
            ..mv("m", state, "src", "dst", staging.to_str().unwrap())
        };

        // No progress file and no staging dir → nothing was copied.
        assert!(never_started(&base("copying")));

        // Empty progress log + staging holding only the sidecar → still nothing.
        fs::write(&progress, "").unwrap();
        fs::create_dir_all(&staging).unwrap();
        write_sidecar(&staging, "m").unwrap();
        assert!(never_started(&base("copying")));

        // A real staged file → something was copied; leave it for the user.
        write(&staging.join("a.txt"), "data");
        assert!(!never_started(&base("copying")));
        fs::remove_file(staging.join("a.txt")).unwrap();

        // A logged progress line → not zero-progress.
        fs::write(&progress, "{\"rel\":\"a.txt\",\"sha256\":\"h\"}\n").unwrap();
        assert!(!never_started(&base("copying")));

        // Non-copying states never qualify, however empty the log.
        fs::write(&progress, "").unwrap();
        assert!(!never_started(&base("verifying")));
        assert!(!never_started(&base("verified")));
    }

    /// #1109: a failed promote leaves its error on the row; the Finish that then
    /// completes the move (`update_done`, the one terminal write `run_move` and
    /// `finish_move` share) must not leave it on a `done` move. `aborted` keeps
    /// its reason.
    #[tokio::test]
    async fn done_clears_the_error_a_failed_promote_left_but_aborted_keeps_it() {
        let dir = tempdir().unwrap();
        // An existing (empty) DB file: otherwise `DatabaseManager::new` seeds the
        // temp dir from the release's real data dir in a debug build.
        fs::write(dir.path().join("portal_desktop.db"), b"").unwrap();
        let db = DatabaseManager::new(dir.path().to_path_buf())
            .await
            .unwrap();
        let conn = db.get_connection();
        // `project_moves.project_id` is a foreign key.
        let project = project_entity::ActiveModel {
            name: Set("p".into()),
            path: Set("p".into()),
            status: Set("active".into()),
            starred: Set(false),
            open_count: Set(0),
            size: Set(0),
            file_count: Set(0),
            has_uncommitted_changes: Set(false),
            ..Default::default()
        }
        .insert(conn)
        .await
        .unwrap();

        let promote_err = "promote a -> b: Access is denied. (os error 5)";
        for id in ["to-done", "to-aborted"] {
            let row = project_move::Model {
                project_id: project.id,
                ..mv(id, "verified", "s", "d", "g")
            };
            project_move::Entity::insert(project_move::ActiveModel::from(row))
                .exec_without_returning(conn)
                .await
                .unwrap();
            mark_error(&db, id, promote_err).await.unwrap(); // the failed promote
        }

        update_done(&db, "to-done").await.unwrap(); // the Finish
        let done = load_row(&db, "to-done").await.unwrap();
        assert_eq!(done.state, "done");
        assert_eq!(done.error, None);

        update_aborted(&db, "to-aborted").await.unwrap();
        let aborted = load_row(&db, "to-aborted").await.unwrap();
        assert_eq!(aborted.state, "aborted");
        assert_eq!(aborted.error.as_deref(), Some(promote_err));
    }

    fn os_err(code: i32) -> std::io::Error {
        std::io::Error::from_raw_os_error(code)
    }

    /// A temp root holding a staging dir (with a file) and a not-yet-existing dest.
    fn promote_dirs() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let root = tempdir().unwrap();
        let (staging, dest) = (root.path().join("staging"), root.path().join("dest"));
        write(&staging.join("a.txt"), "a");
        (root, staging, dest)
    }

    /// #1108: only the three transient Windows codes retry — and only on Windows.
    #[test]
    fn promote_error_classifier_matches_only_the_transient_windows_codes() {
        for code in [5, 32, 33] {
            assert_eq!(is_transient_promote_error(&os_err(code)), cfg!(windows));
        }
        // file/path not found, not-same-device, already-exists: real failures.
        for code in [2, 3, 17, 183] {
            assert!(!is_transient_promote_error(&os_err(code)));
        }
    }

    #[cfg(windows)]
    #[test]
    fn promote_retries_a_transient_error_then_succeeds() {
        let (_root, staging, dest) = promote_dirs();
        let mut calls = 0;
        promote_with(&staging, &dest, &[0, 0, 0], |from, to| {
            calls += 1;
            if calls < 3 {
                Err(os_err(5))
            } else {
                fs::rename(from, to)
            }
        })
        .unwrap();
        assert_eq!(calls, 3);
        assert!(dest.join("a.txt").exists() && !staging.exists());
    }

    /// The schedule is a bound: one try plus one per backoff entry, then the
    /// last error comes back with the same text a single un-retried failure has.
    #[cfg(windows)]
    #[test]
    fn promote_gives_up_after_the_schedule_and_surfaces_the_last_error() {
        let (_root, staging, dest) = promote_dirs();
        let mut calls = 0;
        let err = promote_with(&staging, &dest, &[0, 0], |_, _| {
            calls += 1;
            Err(os_err(32))
        })
        .unwrap_err();
        assert_eq!(calls, 3);
        assert_eq!(
            err,
            format!(
                "promote {} -> {}: {}",
                staging.display(),
                dest.display(),
                os_err(32)
            )
        );
        assert!(staging.exists()); // untouched
    }

    #[test]
    fn promote_does_not_retry_a_non_transient_error() {
        let (_root, staging, dest) = promote_dirs();
        let mut calls = 0;
        promote_with(&staging, &dest, &[0, 0], |_, _| {
            calls += 1;
            Err(os_err(2))
        })
        .unwrap_err();
        assert_eq!(calls, 1);
    }

    /// A transient error is still not retried once the state is ambiguous: dest
    /// appeared, or staging is gone (the rename may have landed). Recovery
    /// (`dest_promoted`) owns those, not a blind second rename.
    #[cfg(windows)]
    #[test]
    fn promote_does_not_retry_when_dest_appeared_or_staging_vanished() {
        let (_root, staging, dest) = promote_dirs();
        let mut calls = 0;
        promote_with(&staging, &dest, &[0, 0], |_, to| {
            calls += 1;
            fs::create_dir(to).unwrap();
            Err(os_err(5))
        })
        .unwrap_err();
        assert_eq!(calls, 1);

        let (_root, staging, dest) = promote_dirs();
        let mut calls = 0;
        promote_with(&staging, &dest, &[0, 0], |from, _| {
            calls += 1;
            fs::remove_dir_all(from).unwrap();
            Err(os_err(5))
        })
        .unwrap_err();
        assert_eq!(calls, 1);
    }
}
