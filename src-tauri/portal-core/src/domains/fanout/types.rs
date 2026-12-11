use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::entities::{fanout_group, fanout_member};

/// A fan-out compares at least this many models, and at most `MAX_MEMBERS`.
pub const MIN_MEMBERS: usize = 2;
pub const MAX_MEMBERS: usize = 4;

/// One model to run the prompt on: a provider and, optionally, one of its model ids
/// (empty = the provider's default).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/fanout/generated/")]
pub struct FanoutMemberSpec {
    pub backend_id: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../src/lib/domains/fanout/generated/")]
pub enum FanoutMemberState {
    /// The worktree or the thread is being made.
    Starting,
    /// A thread runs (or ran) in the worktree; the user has not chosen yet.
    Active,
    /// The user kept it: its branch, worktree and thread stay.
    Kept,
    /// A discard started and did not finish (`error` says where it stopped), or is running.
    Discarding,
}

impl FanoutMemberState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Active => "active",
            Self::Kept => "kept",
            Self::Discarding => "discarding",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "active" => Self::Active,
            "kept" => Self::Kept,
            "discarding" => Self::Discarding,
            _ => Self::Starting,
        }
    }
}

/// One model's copy of the work.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/fanout/generated/")]
pub struct FanoutMember {
    pub id: String,
    pub group_id: String,
    pub position: i32,
    pub backend_id: String,
    pub model: Option<String>,
    /// The local branch the copy works on: what the user merges if they keep it.
    pub branch: String,
    pub worktree_path: String,
    /// The thread's id; its status and transcript come from the thread, not from here.
    pub session_id: Option<String>,
    pub state: FanoutMemberState,
    pub error: Option<String>,
}

impl From<fanout_member::Model> for FanoutMember {
    fn from(m: fanout_member::Model) -> Self {
        Self {
            state: FanoutMemberState::parse(&m.state),
            id: m.id,
            group_id: m.group_id,
            position: m.position,
            backend_id: m.backend_id,
            model: m.model,
            branch: m.branch,
            worktree_path: m.worktree_path,
            session_id: m.session_id,
            error: m.error,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/fanout/generated/")]
pub struct FanoutGroup {
    pub id: String,
    pub repo_root: String,
    pub prompt: String,
    pub base_ref: String,
    pub base_sha: String,
    /// Paths with uncommitted changes in the repository when the fan-out started. The copies
    /// are made from the commit, so none of them are in the copies.
    pub dirty_files: i32,
    pub created_at: String,
    pub members: Vec<FanoutMember>,
}

impl FanoutGroup {
    pub fn new(group: fanout_group::Model, members: Vec<FanoutMember>) -> Self {
        Self {
            id: group.id,
            repo_root: group.repo_root,
            prompt: group.prompt,
            base_ref: group.base_ref,
            base_sha: group.base_sha,
            dirty_files: group.dirty_files,
            created_at: group.created_at,
            members,
        }
    }
}

/// What the launcher shows about a folder before a fan-out starts there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/fanout/generated/")]
pub struct FanoutRepoInfo {
    /// The folder is the root of a git repository.
    pub is_repo: bool,
    /// It has at least one commit to copy from.
    pub has_commits: bool,
    pub branch: Option<String>,
    /// The first characters of the commit the copies would start from.
    pub head: Option<String>,
    /// Paths with uncommitted changes: they will not be in the copies.
    pub dirty_files: i32,
}
