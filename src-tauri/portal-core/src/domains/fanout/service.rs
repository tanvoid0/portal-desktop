//! `FanoutService`: starts one prompt on several models, each in a worktree of its own, and
//! cleans up what the user does not keep. See the module docs for what it never does (merge).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, TransactionTrait,
};

use crate::database::DatabaseManager;
use crate::domains::agents::backend::StartParams;
use crate::domains::agents::AgentRunService;
use crate::domains::coder::worktree::{self, WorktreeSpec};
use crate::domains::projects::move_lock;

use super::entities::{fanout_group, fanout_member};
use super::types::{
    FanoutGroup, FanoutMember, FanoutMemberSpec, FanoutMemberState, FanoutRepoInfo, MAX_MEMBERS, MIN_MEMBERS,
};

/// Longest slug a copy's branch and folder carry for its model.
const MAX_SLUG: usize = 40;

/// What a start needs.
pub struct FanoutStart {
    pub repo_root: String,
    pub prompt: String,
    pub members: Vec<FanoutMemberSpec>,
    /// Commit, branch or tag to copy from; empty = `HEAD`.
    pub base_ref: Option<String>,
    /// Run each copy in the provider's "accept edits" mode, where it has one, so a model
    /// can write its files in its own worktree without asking.
    pub accept_edits: bool,
}

pub struct FanoutService {
    db: Arc<DatabaseManager>,
    agents: Arc<AgentRunService>,
    /// Groups a start, keep or discard is working on right now.
    busy: std::sync::Mutex<HashSet<String>>,
}

/// Marks a group as being changed until dropped.
struct BusyGuard<'a>(&'a std::sync::Mutex<HashSet<String>>, String);

impl<'a> BusyGuard<'a> {
    fn new(set: &'a std::sync::Mutex<HashSet<String>>, id: &str) -> Result<Self, String> {
        if !set.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string()) {
            return Err("this fan-out is being changed right now; try again in a moment".to_string());
        }
        Ok(Self(set, id.to_string()))
    }
}

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.1);
    }
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// A git call blocks, and a checkout of a big repository takes seconds.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| format!("git task failed: {e}"))
}

impl FanoutService {
    pub fn new(db: Arc<DatabaseManager>, agents: Arc<AgentRunService>) -> Self {
        Self { db, agents, busy: std::sync::Mutex::new(HashSet::new()) }
    }

    /// What the launcher shows about a folder: whether a fan-out can start there, and what
    /// the copies will leave out.
    pub async fn inspect(&self, repo_root: &str) -> Result<FanoutRepoInfo, String> {
        crate::domains::coder::tools::reject_unc(repo_root)?;
        let repo = PathBuf::from(repo_root.trim());
        if !repo.is_absolute() {
            return Err("the folder must be a full path".into());
        }
        blocking(move || {
            let is_repo = repo.is_dir() && repo.join(".git").exists();
            if !is_repo {
                return FanoutRepoInfo { is_repo: false, has_commits: false, branch: None, head: None, dirty_files: 0 };
            }
            let head = worktree::resolve_commit(&repo, "HEAD").ok();
            FanoutRepoInfo {
                is_repo: true,
                has_commits: head.is_some(),
                branch: worktree::current_branch(&repo),
                head: head.map(|h| h.chars().take(8).collect()),
                dirty_files: worktree::uncommitted_count(&repo).try_into().unwrap_or(i32::MAX),
            }
        })
        .await
    }

    /// Every fan-out that still has a copy to decide on, newest first.
    pub async fn list(&self) -> Result<Vec<FanoutGroup>, String> {
        let conn = self.db.get_connection();
        let groups = fanout_group::Entity::find()
            .order_by_desc(fanout_group::Column::CreatedAt)
            .all(conn)
            .await
            .map_err(|e| format!("fanout: load groups failed: {e}"))?;
        let mut members = fanout_member::Entity::find()
            .order_by_asc(fanout_member::Column::Position)
            .all(conn)
            .await
            .map_err(|e| format!("fanout: load members failed: {e}"))?;
        Ok(groups
            .into_iter()
            .map(|g| {
                let (mine, rest): (Vec<_>, Vec<_>) = members.drain(..).partition(|m| m.group_id == g.id);
                members = rest;
                FanoutGroup::new(g, mine.into_iter().map(FanoutMember::from).collect())
            })
            .collect())
    }

    pub async fn get(&self, group_id: &str) -> Result<FanoutGroup, String> {
        let conn = self.db.get_connection();
        let group = fanout_group::Entity::find_by_id(group_id.to_string())
            .one(conn)
            .await
            .map_err(|e| format!("fanout: load group failed: {e}"))?
            .ok_or("fan-out not found")?;
        let members = self.members_of(group_id).await?;
        Ok(FanoutGroup::new(group, members.into_iter().map(FanoutMember::from).collect()))
    }

    async fn members_of(&self, group_id: &str) -> Result<Vec<fanout_member::Model>, String> {
        fanout_member::Entity::find()
            .filter(fanout_member::Column::GroupId.eq(group_id))
            .order_by_asc(fanout_member::Column::Position)
            .all(self.db.get_connection())
            .await
            .map_err(|e| format!("fanout: load members failed: {e}"))
    }

    /// One prompt on every model, each in its own worktree. All or nothing: a model that
    /// cannot start takes the others down with it (their copies, branches and threads are
    /// removed) and the error names it.
    pub async fn start(&self, req: FanoutStart, actor: &str) -> Result<FanoutGroup, String> {
        let prompt = req.prompt.trim().to_string();
        if prompt.is_empty() {
            return Err("write the prompt every model will get".into());
        }
        if !(MIN_MEMBERS..=MAX_MEMBERS).contains(&req.members.len()) {
            return Err(format!("pick between {MIN_MEMBERS} and {MAX_MEMBERS} models"));
        }
        crate::domains::coder::tools::reject_unc(&req.repo_root)?;
        let repo = PathBuf::from(req.repo_root.trim());
        if !repo.is_absolute() {
            return Err("the folder must be a full path".into());
        }
        let base_ref = req.base_ref.as_deref().map(str::trim).filter(|r| !r.is_empty()).unwrap_or("HEAD").to_string();

        // Everything that can be refused is refused before anything is made.
        let probe = repo.clone();
        let probe_ref = base_ref.clone();
        let (base_sha, dirty) = blocking(move || {
            if !probe.is_dir() || !probe.join(".git").exists() {
                return Err("a fan-out needs the root folder of a git repository".to_string());
            }
            let sha = worktree::resolve_commit(&probe, &probe_ref)?;
            Ok((sha, worktree::uncommitted_count(&probe)))
        })
        .await??;

        let specs: Vec<FanoutMemberSpec> = req
            .members
            .iter()
            .map(|m| FanoutMemberSpec {
                backend_id: m.backend_id.trim().to_string(),
                model: m.model.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from),
            })
            .collect();
        let mut modes = Vec::with_capacity(specs.len());
        for spec in &specs {
            let caps = self.agents.check_launch(&spec.backend_id, spec.model.as_deref()).await?;
            // Not every provider has the mode, nor calls it the same.
            let mode = if req.accept_edits && caps.offers_mode("acceptEdits") { "acceptEdits" } else { "" };
            modes.push(mode.to_string());
        }
        let free = self.agents.free_run_slots();
        if free < specs.len() {
            return Err(format!(
                "{} runs are needed and only {free} can start now: end a running thread or wait for one to finish",
                specs.len()
            ));
        }

        let group_id = uuid::Uuid::new_v4().to_string();
        let short: String = group_id.chars().take(8).collect();
        let dir = worktree::worktree_root(&repo, &format!("fanout-{short}"));
        let mut taken: Vec<String> = Vec::new();
        let members: Vec<fanout_member::ActiveModel> = specs
            .iter()
            .enumerate()
            .map(|(i, spec)| {
                let slug = unique_slug(&spec.backend_id, spec.model.as_deref(), &taken);
                taken.push(slug.clone());
                fanout_member::ActiveModel {
                    id: Set(uuid::Uuid::new_v4().to_string()),
                    group_id: Set(group_id.clone()),
                    position: Set(i as i32),
                    backend_id: Set(spec.backend_id.clone()),
                    model: Set(spec.model.clone()),
                    branch: Set(format!("portal/fanout-{short}/{slug}")),
                    worktree_path: Set(dir.join(&slug).to_string_lossy().into_owned()),
                    session_id: Set(None),
                    state: Set(FanoutMemberState::Starting.as_str().to_string()),
                    error: Set(None),
                }
            })
            .collect();

        // The rows go in first, so a crash between here and the end leaves a record the
        // user can discard, not worktrees nobody remembers.
        let conn = self.db.get_connection();
        let txn = conn.begin().await.map_err(|e| format!("fanout: start failed: {e}"))?;
        fanout_group::ActiveModel {
            id: Set(group_id.clone()),
            repo_root: Set(req.repo_root.trim().to_string()),
            prompt: Set(prompt.clone()),
            base_ref: Set(base_ref.clone()),
            base_sha: Set(base_sha.clone()),
            dirty_files: Set(dirty.try_into().unwrap_or(i32::MAX)),
            created_at: Set(now_iso()),
        }
        .insert(&txn)
        .await
        .map_err(|e| format!("fanout: save the fan-out failed: {e}"))?;
        for m in members {
            m.insert(&txn).await.map_err(|e| format!("fanout: save a copy failed: {e}"))?;
        }
        txn.commit().await.map_err(|e| format!("fanout: start failed: {e}"))?;

        let _busy = BusyGuard::new(&self.busy, &group_id)?;
        match self.launch(&group_id, &repo, &base_sha, &prompt, &modes, actor).await {
            Ok(()) => self.get(&group_id).await,
            Err(e) => {
                crate::log_warn!("Fanout", "start failed, removing the copies: {e}");
                let everyone = self.members_of(&group_id).await.unwrap_or_default();
                let cleaned = self.discard_members(&group_id, everyone).await;
                // A group with no copy left goes too; one with a stuck copy stays, so it can be retried.
                if let Err(e) = self.dissolve_if_decided(&group_id).await {
                    crate::log_warn!("Fanout", "could not forget the failed fan-out: {e}");
                }
                Err(match cleaned {
                    Ok(()) => format!("{e}. Nothing was kept."),
                    Err(c) => format!("{e}. Some copies could not be removed: {c}"),
                })
            }
        }
    }

    /// The worktrees, then the runs. A failure leaves whatever was made for `start` to remove.
    async fn launch(
        &self,
        group_id: &str,
        repo: &Path,
        base_sha: &str,
        prompt: &str,
        modes: &[String],
        actor: &str,
    ) -> Result<(), String> {
        let members = self.members_of(group_id).await?;
        let repo_owned = repo.to_path_buf();
        if let Err(e) = blocking(move || worktree::exclude_worktree_dir(&repo_owned)).await? {
            // The copies still work; the repository's own status just lists the folder.
            crate::log_warn!("Fanout", "could not hide .portal-worktrees from git status: {e}");
        }
        for m in &members {
            let (repo, path, branch, sha) =
                (repo.to_path_buf(), PathBuf::from(&m.worktree_path), m.branch.clone(), base_sha.to_string());
            blocking(move || worktree::create_worktree(&repo, &WorktreeSpec { path, branch, base_ref: sha }))
                .await?
                .map_err(|e| format!("{}: could not make its worktree: {e}", label(m)))?;
        }
        for (m, mode) in members.iter().zip(modes) {
            let params = StartParams {
                cwd: m.worktree_path.clone(),
                model: m.model.clone(),
                prompt: prompt.to_string(),
                permission_mode: mode.clone(),
                isolate_settings: false,
                ..StartParams::default()
            };
            let session_id = self
                .agents
                .start_run(&m.backend_id, params, actor, None)
                .await
                .map_err(|e| format!("{}: could not start: {e}", label(m)))?;
            let mut am: fanout_member::ActiveModel = m.clone().into();
            am.session_id = Set(Some(session_id.clone()));
            am.state = Set(FanoutMemberState::Active.as_str().to_string());
            if let Err(e) = am.update(self.db.get_connection()).await {
                // Its thread is running and no row knows it: end it here, or nothing will.
                if let Err(d) = self.agents.discard_session(&session_id).await {
                    crate::log_warn!("Fanout", "could not end {session_id} after its row failed to save: {d}");
                }
                return Err(format!("{}: could not save its thread: {e}", label(m)));
            }
        }
        Ok(())
    }

    /// Keeps one copy: its branch, worktree and thread stay, and it leaves the comparison.
    /// With `discard_others` the rest of the fan-out is removed. Nothing is merged. `None`
    /// once no copy is left to decide on.
    pub async fn keep(&self, member_id: &str, discard_others: bool) -> Result<Option<FanoutGroup>, String> {
        let member = self.member(member_id).await?;
        let _busy = BusyGuard::new(&self.busy, &member.group_id)?;
        let state = FanoutMemberState::parse(&member.state);
        match state {
            FanoutMemberState::Starting => return Err("this copy is still being made".into()),
            // Its thread may be gone already: finish the discard, or leave it, but do not keep it.
            FanoutMemberState::Discarding => return Err("this copy is being discarded; retry the discard".into()),
            FanoutMemberState::Active | FanoutMemberState::Kept => {}
        }
        let mut am: fanout_member::ActiveModel = member.clone().into();
        am.state = Set(FanoutMemberState::Kept.as_str().to_string());
        am.error = Set(None);
        am.update(self.db.get_connection()).await.map_err(|e| format!("fanout: keep failed: {e}"))?;
        let mut discarded = Ok(());
        if discard_others {
            let others: Vec<_> = self
                .members_of(&member.group_id)
                .await?
                .into_iter()
                .filter(|m| m.id != member.id && FanoutMemberState::parse(&m.state) != FanoutMemberState::Kept)
                .collect();
            discarded = self.discard_members(&member.group_id, others).await;
        }
        let group = self.dissolve_if_decided(&member.group_id).await?;
        discarded.map(|()| group)
    }

    /// Removes copies: their thread, worktree and branch. One member, or with `None` every
    /// copy the user has not kept. `None` once no copy is left to decide on.
    pub async fn discard(&self, group_id: &str, member_id: Option<&str>) -> Result<Option<FanoutGroup>, String> {
        let _busy = BusyGuard::new(&self.busy, group_id)?;
        let all = self.members_of(group_id).await?;
        let targets: Vec<_> = match member_id {
            Some(id) => {
                let one = all.into_iter().find(|m| m.id == id).ok_or("copy not found")?;
                if FanoutMemberState::parse(&one.state) == FanoutMemberState::Kept {
                    return Err("this copy was kept; remove its branch and folder yourself if you no longer want it".into());
                }
                vec![one]
            }
            None => all
                .into_iter()
                .filter(|m| FanoutMemberState::parse(&m.state) != FanoutMemberState::Kept)
                .collect(),
        };
        let result = self.discard_members(group_id, targets).await;
        let group = self.dissolve_if_decided(group_id).await?;
        result.map(|()| group)
    }

    async fn member(&self, member_id: &str) -> Result<fanout_member::Model, String> {
        fanout_member::Entity::find_by_id(member_id.to_string())
            .one(self.db.get_connection())
            .await
            .map_err(|e| format!("fanout: load copy failed: {e}"))?
            .ok_or_else(|| "copy not found".to_string())
    }

    /// The group's row goes once every copy is kept or gone: what is left is plain threads
    /// and branches. Until then the group stays, so the comparison does too.
    async fn dissolve_if_decided(&self, group_id: &str) -> Result<Option<FanoutGroup>, String> {
        let members = self.members_of(group_id).await?;
        if members.iter().any(|m| FanoutMemberState::parse(&m.state) != FanoutMemberState::Kept) {
            return self.get(group_id).await.map(Some);
        }
        let conn = self.db.get_connection();
        let txn = conn.begin().await.map_err(|e| format!("fanout: finish failed: {e}"))?;
        fanout_member::Entity::delete_many()
            .filter(fanout_member::Column::GroupId.eq(group_id))
            .exec(&txn)
            .await
            .map_err(|e| format!("fanout: finish failed: {e}"))?;
        fanout_group::Entity::delete_by_id(group_id.to_string())
            .exec(&txn)
            .await
            .map_err(|e| format!("fanout: finish failed: {e}"))?;
        txn.commit().await.map_err(|e| format!("fanout: finish failed: {e}"))?;
        Ok(None)
    }

    /// Removes each member, one after the other; one that fails stays (`discarding`, with
    /// the reason) and the rest go on. The error lists what failed.
    async fn discard_members(&self, group_id: &str, members: Vec<fanout_member::Model>) -> Result<(), String> {
        let Some(group) = fanout_group::Entity::find_by_id(group_id.to_string())
            .one(self.db.get_connection())
            .await
            .map_err(|e| format!("fanout: load group failed: {e}"))?
        else {
            return Ok(());
        };
        let mut failed = Vec::new();
        for m in members {
            if let Err(e) = self.discard_one(&group, &m).await {
                crate::log_warn!("Fanout", "could not discard {}: {e}", label(&m));
                self.note_failure(&m, &e).await;
                failed.push(format!("{}: {e}", label(&m)));
            }
        }
        if failed.is_empty() {
            Ok(())
        } else {
            Err(failed.join("; "))
        }
    }

    async fn note_failure(&self, m: &fanout_member::Model, error: &str) {
        let mut am: fanout_member::ActiveModel = m.clone().into();
        am.state = Set(FanoutMemberState::Discarding.as_str().to_string());
        am.error = Set(Some(error.to_string()));
        if let Err(e) = am.update(self.db.get_connection()).await {
            crate::log_warn!("Fanout", "could not record why {} was not discarded: {e}", label(m));
        }
    }

    /// Thread first, then the worktree, then the branch, then the row: a step that fails
    /// leaves the later ones (and the row) for a retry, and every step is a no-op for what
    /// is already gone.
    async fn discard_one(&self, group: &fanout_group::Model, m: &fanout_member::Model) -> Result<(), String> {
        let mut am: fanout_member::ActiveModel = m.clone().into();
        am.state = Set(FanoutMemberState::Discarding.as_str().to_string());
        am.error = Set(None);
        am.update(self.db.get_connection()).await.map_err(|e| format!("could not mark it: {e}"))?;

        if let Some(session_id) = &m.session_id {
            self.agents.discard_session(session_id).await?;
        }

        let repo = PathBuf::from(&group.repo_root);
        let path = PathBuf::from(&m.worktree_path);
        let fence = repo.join(".portal-worktrees");
        // The path came out of the database; only ever remove one this app made.
        let climbs = path.components().any(|c| matches!(c, std::path::Component::ParentDir));
        if climbs
            || !move_lock::is_within(&m.worktree_path, &fence.to_string_lossy())
            || m.worktree_path == fence.to_string_lossy()
        {
            return Err(format!("{} is not inside {}", m.worktree_path, fence.display()));
        }
        if !m.branch.starts_with("portal/fanout-") {
            return Err(format!("{} is not a branch a fan-out made", m.branch));
        }
        let branch = m.branch.clone();
        blocking(move || remove_copy(&repo, &path, &branch)).await??;

        fanout_member::Entity::delete_by_id(m.id.clone())
            .exec(self.db.get_connection())
            .await
            .map_err(|e| format!("could not forget it: {e}"))?;
        Ok(())
    }
}

/// Removes a worktree and its branch; what is not there is not an error. A worktree is
/// removed with `--force` (a model's unsaved work in it is exactly what is being thrown
/// away). It is retried because another process can have the folder open for a moment: the
/// thread's own end-of-turn checkpoint runs git in it as the run ends, and Windows holds a
/// folder open a while after the process in it. A first try that gets as far as unregistering
/// the worktree leaves its folder behind (git then calls it "not a working tree"); that
/// leftover, inside `.portal-worktrees`, is deleted on the next try.
fn remove_copy(repo: &Path, path: &Path, branch: &str) -> Result<(), String> {
    let fence = repo.join(".portal-worktrees");
    if path.exists() {
        let mut first = String::new();
        let mut removed = false;
        for attempt in 0..8 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(750));
            }
            let tried = match worktree::remove_worktree(repo, path, true) {
                Err(e) if (e.contains("is not a working tree") || !path.join(".git").exists()) && path.starts_with(&fence) => {
                    std::fs::remove_dir_all(path).map_err(|d| format!("{e}; deleting the folder: {d}"))
                }
                other => other,
            };
            match tried {
                Ok(()) => {
                    removed = true;
                    break;
                }
                // The first error is the real one: a later try only reports what the first left.
                Err(e) if first.is_empty() => first = e,
                Err(_) => {}
            }
        }
        if !removed {
            return Err(format!("could not remove the worktree: {first}"));
        }
    }
    // The fan-out's own folder goes with its last copy; `remove_dir` leaves one that is not empty.
    if let Some(group_dir) = path.parent() {
        if group_dir != fence && group_dir.starts_with(&fence) {
            let _ = std::fs::remove_dir(group_dir);
        }
    }
    let _ = std::fs::remove_dir(&fence);
    if worktree::branch_exists(repo, branch) && worktree::delete_branch(repo, branch).is_err() {
        // A worktree whose folder is gone still has an entry that keeps its branch checked
        // out. Pruning drops every such entry of the repository, so only when it is needed.
        worktree::prune_worktrees(repo)?;
        worktree::delete_branch(repo, branch).map_err(|e| format!("could not delete the branch {branch}: {e}"))?;
    }
    Ok(())
}

/// How a copy is named in an error: its model.
fn label(m: &fanout_member::Model) -> String {
    format!("{} {}", m.backend_id, m.model.as_deref().unwrap_or("(default model)"))
}

/// The folder and branch name of a copy: the provider and model, and a number when the
/// same model is picked twice.
pub(super) fn unique_slug(backend_id: &str, model: Option<&str>, taken: &[String]) -> String {
    let mut base = worktree::sanitize_slug(&format!("{backend_id}-{}", model.unwrap_or("default")));
    base.truncate(MAX_SLUG);
    let base = base.trim_matches('-').to_string();
    let base = if base.is_empty() { "model".to_string() } else { base };
    if !taken.contains(&base) {
        return base;
    }
    (2..)
        .map(|n| format!("{base}-{n}"))
        .find(|s| !taken.contains(s))
        .unwrap_or(base)
}

