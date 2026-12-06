use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::database::ProjectModel;

/// API response for projects including many-to-many relationship IDs.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/projects/generated/")]
pub struct ProjectResponse {
    pub id: i32,
    pub name: String,
    pub description: Option<String>,
    pub path: String,
    pub status: String,
    pub build_command: Option<String>,
    pub start_command: Option<String>,
    pub test_command: Option<String>,
    pub output_directory: Option<String>,
    pub dev_port: Option<i32>,
    pub prod_port: Option<i32>,
    pub starred: bool,
    pub open_count: i32,
    pub last_opened: Option<DateTime<Utc>>,
    #[ts(type = "number")]
    pub size: i64,
    pub file_count: i32,
    pub git_repository: Option<String>,
    pub git_branch: Option<String>,
    pub git_commit: Option<String>,
    pub has_uncommitted_changes: bool,
    pub last_commit: Option<DateTime<Utc>>,
    pub parent_id: Option<i32>,
    pub discovery_path: Option<String>,
    pub activity_status: Option<String>,
    pub last_activity: Option<DateTime<Utc>>,
    pub risk_level: Option<String>,
    pub unpushed_commits: i32,
    pub stash_count: i32,
    pub has_remote: bool,
    pub module_count: i32,
    pub duplicate_group: Option<String>,
    pub regenerable_dirs: Option<String>,
    pub discovered_at: Option<DateTime<Utc>>,
    pub triage_decision: Option<String>,
    pub triage_note: Option<String>,
    pub triage_successor: Option<String>,
    pub triage_updated_at: Option<DateTime<Utc>>,
    pub stage: Option<String>,
    pub stage_updated_at: Option<DateTime<Utc>>,
    pub archived: bool,
    pub push_ok: bool,
    pub package_manager_override: Option<String>,
    pub created_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
    pub framework_ids: Vec<i32>,
    pub package_manager_ids: Vec<i32>,
    pub language_ids: Vec<i32>,
}

impl ProjectResponse {
    /// Whether any framework, language or package manager is recorded.
    pub fn has_stack(&self) -> bool {
        !(self.framework_ids.is_empty()
            && self.language_ids.is_empty()
            && self.package_manager_ids.is_empty())
    }

    pub fn from_model(
        model: ProjectModel,
        framework_ids: Vec<i32>,
        package_manager_ids: Vec<i32>,
        language_ids: Vec<i32>,
    ) -> Self {
        Self {
            id: model.id,
            name: model.name,
            description: model.description,
            path: model.path,
            status: model.status,
            build_command: model.build_command,
            start_command: model.start_command,
            test_command: model.test_command,
            output_directory: model.output_directory,
            dev_port: model.dev_port,
            prod_port: model.prod_port,
            starred: model.starred,
            open_count: model.open_count,
            last_opened: model.last_opened.map(|dt| dt.into()),
            size: model.size,
            file_count: model.file_count,
            git_repository: model.git_repository,
            git_branch: model.git_branch,
            git_commit: model.git_commit,
            has_uncommitted_changes: model.has_uncommitted_changes,
            last_commit: model.last_commit.map(|dt| dt.into()),
            parent_id: model.parent_id,
            discovery_path: model.discovery_path,
            activity_status: model.activity_status,
            last_activity: model.last_activity.map(|dt| dt.into()),
            risk_level: model.risk_level,
            unpushed_commits: model.unpushed_commits,
            stash_count: model.stash_count,
            has_remote: model.has_remote,
            module_count: model.module_count,
            duplicate_group: model.duplicate_group,
            regenerable_dirs: model.regenerable_dirs,
            discovered_at: model.discovered_at.map(|dt| dt.into()),
            triage_decision: model.triage_decision,
            triage_note: model.triage_note,
            triage_successor: model.triage_successor,
            triage_updated_at: model.triage_updated_at.map(|dt| dt.into()),
            stage: model.stage,
            stage_updated_at: model.stage_updated_at.map(|dt| dt.into()),
            archived: model.archived,
            push_ok: model.push_ok,
            package_manager_override: model.package_manager_override,
            created_at: model.created_at.map(|dt| dt.into()),
            updated_at: model.updated_at.map(|dt| dt.into()),
            framework_ids,
            package_manager_ids,
            language_ids,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitInfo {
    pub repository: Option<String>,
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub has_uncommitted_changes: bool,
    pub last_commit: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectAnalysis {
    pub name: String,
    pub frameworks: Vec<String>,       // Multiple frameworks detected
    pub languages: Vec<String>,        // Multiple languages detected
    pub package_managers: Vec<String>, // Multiple package managers detected
    pub build_command: Option<String>,
    pub start_command: Option<String>,
    pub test_command: Option<String>,
    pub output_directory: Option<String>,
    pub dev_port: Option<i32>,
    pub prod_port: Option<i32>,
}
