use crate::domains::tasks::entities::task::{
    ActiveModel, Column, Entity as TaskEntity, Model as TaskModel,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, DatabaseConnection, EntityTrait, PaginatorTrait,
    QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTaskRequest {
    pub title: String,
    pub description: Option<String>,
    pub status: String,
    pub priority: String,
    pub type_: Option<String>,
    pub parent_id: Option<i32>,
    pub resource_id: Option<String>,
    pub resource_type: Option<String>,
    pub due_date: Option<chrono::DateTime<chrono::Utc>>,
    // New advanced fields
    pub estimated_time: Option<i32>,
    pub actual_time: Option<i32>,
    pub tags: Option<String>, // JSON array of strings
    pub assignee: Option<String>,
    pub recurring_pattern: Option<String>,
    pub recurring_interval: Option<i32>,
    pub recurring_end_date: Option<chrono::DateTime<chrono::Utc>>,
    pub recurring_last_generated: Option<chrono::DateTime<chrono::Utc>>,
    pub blocked_by: Option<String>, // JSON array of task IDs
    pub blocks: Option<String>,     // JSON array of task IDs
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateTaskRequest {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub type_: Option<String>,
    pub parent_id: Option<i32>,
    pub resource_id: Option<String>,
    pub resource_type: Option<String>,
    /// Detaches the task from whatever `resource_*` points at. `None` on
    /// `resource_*` means "leave unchanged", so they can only set a link;
    /// this is how a project or document link is removed.
    #[serde(default)]
    pub clear_resource: bool,
    pub due_date: Option<chrono::DateTime<chrono::Utc>>,
    // New advanced fields
    pub estimated_time: Option<i32>,
    pub actual_time: Option<i32>,
    pub tags: Option<String>, // JSON array of strings
    pub assignee: Option<String>,
    pub recurring_pattern: Option<String>,
    pub recurring_interval: Option<i32>,
    pub recurring_end_date: Option<chrono::DateTime<chrono::Utc>>,
    pub recurring_last_generated: Option<chrono::DateTime<chrono::Utc>>,
    pub blocked_by: Option<String>, // JSON array of task IDs
    pub blocks: Option<String>,     // JSON array of task IDs
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskFilters {
    pub status: Option<Vec<String>>,
    pub priority: Option<Vec<String>>,
    pub type_: Option<Vec<String>>,
    pub parent_id: Option<i32>,
    pub resource_id: Option<String>,
    pub resource_type: Option<String>,
}

pub struct TaskRepository {
    db: DatabaseConnection,
}

impl TaskRepository {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }

    pub async fn create(&self, request: CreateTaskRequest) -> Result<TaskModel, sea_orm::DbErr> {
        let active_model = ActiveModel {
            title: Set(request.title),
            description: Set(request.description),
            status: Set(request.status),
            priority: Set(request.priority),
            type_: Set(request.type_),
            parent_id: Set(request.parent_id),
            resource_id: Set(request.resource_id),
            resource_type: Set(request.resource_type),
            due_date: Set(request.due_date.map(|dt| dt.into())),
            // New advanced fields
            estimated_time: Set(request.estimated_time),
            actual_time: Set(request.actual_time),
            tags: Set(request.tags),
            assignee: Set(request.assignee),
            recurring_pattern: Set(request.recurring_pattern),
            recurring_interval: Set(request.recurring_interval),
            recurring_end_date: Set(request.recurring_end_date.map(|dt| dt.into())),
            recurring_last_generated: Set(request.recurring_last_generated.map(|dt| dt.into())),
            blocked_by: Set(request.blocked_by),
            blocks: Set(request.blocks),
            ..Default::default()
        };

        active_model.insert(&self.db).await
    }

    pub async fn update(
        &self,
        id: i32,
        request: UpdateTaskRequest,
    ) -> Result<TaskModel, sea_orm::DbErr> {
        let existing = TaskEntity::find_by_id(id)
            .one(&self.db)
            .await?
            .ok_or_else(|| sea_orm::DbErr::RecordNotFound("Task not found".to_string()))?;
        let was_completed = existing.status == "completed";
        let mut active_model: ActiveModel = existing.into();

        if let Some(title) = request.title {
            active_model.title = Set(title);
        }
        if let Some(description) = request.description {
            active_model.description = Set(Some(description));
        }
        // Set completed_at if status is completed (check before moving the value)
        let status_changed = request.status.is_some();
        let is_completed = if let Some(ref status) = request.status {
            status == "completed"
        } else {
            false
        };

        if let Some(status) = request.status {
            active_model.status = Set(status);
        }
        if let Some(priority) = request.priority {
            active_model.priority = Set(priority);
        }
        if let Some(type_) = request.type_ {
            active_model.type_ = Set(Some(type_));
        }
        if let Some(parent_id) = request.parent_id {
            active_model.parent_id = Set(Some(parent_id));
        }
        // Clear first, so a request that also names a new link replaces the old one.
        if request.clear_resource {
            active_model.resource_id = Set(None);
            active_model.resource_type = Set(None);
        }
        if let Some(resource_id) = request.resource_id {
            active_model.resource_id = Set(Some(resource_id));
        }
        if let Some(resource_type) = request.resource_type {
            active_model.resource_type = Set(Some(resource_type));
        }
        if let Some(due_date) = request.due_date {
            active_model.due_date = Set(Some(due_date.into()));
        }
        // Handle new advanced fields
        if let Some(estimated_time) = request.estimated_time {
            active_model.estimated_time = Set(Some(estimated_time));
        }
        if let Some(actual_time) = request.actual_time {
            active_model.actual_time = Set(Some(actual_time));
        }
        if let Some(tags) = request.tags {
            active_model.tags = Set(Some(tags));
        }
        if let Some(assignee) = request.assignee {
            active_model.assignee = Set(Some(assignee));
        }
        if let Some(recurring_pattern) = request.recurring_pattern {
            active_model.recurring_pattern = Set(Some(recurring_pattern));
        }
        if let Some(recurring_interval) = request.recurring_interval {
            active_model.recurring_interval = Set(Some(recurring_interval));
        }
        if let Some(recurring_end_date) = request.recurring_end_date {
            active_model.recurring_end_date = Set(Some(recurring_end_date.into()));
        }
        if let Some(recurring_last_generated) = request.recurring_last_generated {
            active_model.recurring_last_generated = Set(Some(recurring_last_generated.into()));
        }
        if let Some(blocked_by) = request.blocked_by {
            active_model.blocked_by = Set(Some(blocked_by));
        }
        if let Some(blocks) = request.blocks {
            active_model.blocks = Set(Some(blocks));
        }

        // Stamp completed_at only on the transition INTO completed, and clear it
        // on the way out. Re-stamping on every update that merely carries
        // status="completed" (the edit form sends the whole task) pushed the
        // 7-day archive window back each time the task was touched, so an
        // edited task never aged into the Archive. Leaving a stale timestamp
        // behind on the way out is the same bug from the other side.
        if is_completed && !was_completed {
            active_model.completed_at = Set(Some(chrono::Utc::now().into()));
        } else if was_completed && status_changed && !is_completed {
            active_model.completed_at = Set(None);
        }

        active_model.updated_at = Set(Some(chrono::Utc::now().into()));

        active_model.update(&self.db).await
    }

    /// Deletes the task and its direct subtasks in one transaction (QA-040: no orphans).
    // ponytail: one level only, which is all the UI creates; recurse if nested subtasks appear.
    pub async fn delete(&self, id: i32) -> Result<(), sea_orm::DbErr> {
        let txn = self.db.begin().await?;
        TaskEntity::delete_many()
            .filter(Column::ParentId.eq(id))
            .exec(&txn)
            .await?;
        TaskEntity::delete_by_id(id).exec(&txn).await?;
        txn.commit().await
    }

    pub async fn find_by_id(&self, id: i32) -> Result<Option<TaskModel>, sea_orm::DbErr> {
        TaskEntity::find_by_id(id).one(&self.db).await
    }

    pub async fn find_all(
        &self,
        filters: Option<TaskFilters>,
    ) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        let mut query = TaskEntity::find();

        if let Some(filters) = filters {
            if let Some(status) = filters.status {
                query = query.filter(Column::Status.is_in(status));
            }
            if let Some(priority) = filters.priority {
                query = query.filter(Column::Priority.is_in(priority));
            }
            if let Some(type_) = filters.type_ {
                query = query.filter(Column::Type.is_in(type_));
            }
            if let Some(parent_id) = filters.parent_id {
                query = query.filter(Column::ParentId.eq(parent_id));
            }
            if let Some(resource_id) = filters.resource_id {
                query = query.filter(Column::ResourceId.eq(resource_id));
            }
            if let Some(resource_type) = filters.resource_type {
                query = query.filter(Column::ResourceType.eq(resource_type));
            }
        }

        query.order_by_desc(Column::CreatedAt).all(&self.db).await
    }

    pub async fn find_subtasks(&self, parent_id: i32) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::ParentId.eq(parent_id))
            .order_by_desc(Column::CreatedAt)
            .all(&self.db)
            .await
    }

    pub async fn find_main_tasks(&self) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::ParentId.is_null())
            .order_by_desc(Column::CreatedAt)
            .all(&self.db)
            .await
    }

    /// Count all "main tasks" (tasks without a parent).
    pub async fn count_main_tasks(&self) -> Result<u64, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::ParentId.is_null())
            .count(&self.db)
            .await
    }

    /// Count main tasks by a specific status (e.g. pending, in-progress).
    pub async fn count_main_tasks_by_status(&self, status: &str) -> Result<u64, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::ParentId.is_null())
            .filter(Column::Status.eq(status))
            .count(&self.db)
            .await
    }

    /// Count main tasks the Tasks page files under Archive: cancelled, or completed
    /// before `completed_before` (or with no completion time at all). Keep this in step
    /// with `isArchived` in `src/lib/domains/tasks/state/taskUi.svelte.ts`, which draws
    /// the same line on the page, so the sidebar badge and Overview agree with it.
    pub async fn count_archived_main_tasks(
        &self,
        completed_before: chrono::DateTime<chrono::Utc>,
    ) -> Result<u64, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::ParentId.is_null())
            .filter(
                Condition::any().add(Column::Status.eq("cancelled")).add(
                    Condition::all().add(Column::Status.eq("completed")).add(
                        Condition::any()
                            .add(Column::CompletedAt.is_null())
                            .add(Column::CompletedAt.lt(completed_before)),
                    ),
                ),
            )
            .count(&self.db)
            .await
    }

    pub async fn count(&self) -> Result<u64, sea_orm::DbErr> {
        TaskEntity::find().count(&self.db).await
    }

    // New advanced methods
    pub async fn find_by_tags(&self, _tags: Vec<String>) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        // This would need JSON query support - simplified for now
        // TODO: Implement proper JSON tag filtering when SeaORM supports it
        TaskEntity::find()
            .filter(Column::Tags.is_not_null())
            .all(&self.db)
            .await
    }

    pub async fn find_overdue(&self) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        let now = chrono::Utc::now();
        TaskEntity::find()
            .filter(Column::DueDate.lt(now))
            .filter(Column::Status.ne("completed"))
            .filter(Column::Status.ne("cancelled"))
            .all(&self.db)
            .await
    }

    pub async fn find_due_today(&self) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        let today = chrono::Utc::now().date_naive();
        let start_of_day = today.and_hms_opt(0, 0, 0).unwrap().and_utc();
        let end_of_day = today.and_hms_opt(23, 59, 59).unwrap().and_utc();

        TaskEntity::find()
            .filter(Column::DueDate.gte(start_of_day))
            .filter(Column::DueDate.lte(end_of_day))
            .filter(Column::Status.ne("completed"))
            .filter(Column::Status.ne("cancelled"))
            .all(&self.db)
            .await
    }

    pub async fn find_recurring(&self) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::RecurringPattern.is_not_null())
            .all(&self.db)
            .await
    }

    pub async fn find_unestimated(&self) -> Result<Vec<TaskModel>, sea_orm::DbErr> {
        TaskEntity::find()
            .filter(Column::EstimatedTime.is_null())
            .filter(Column::Status.ne("completed"))
            .filter(Column::Status.ne("cancelled"))
            .all(&self.db)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations::runner::run_migrations;
    use sea_orm::Database;
    use tempfile::tempdir;

    async fn repo() -> (TaskRepository, tempfile::TempDir) {
        let dir = tempdir().expect("temp dir");
        let url = format!("sqlite://{}?mode=rwc", dir.path().join("t.db").display());
        let conn = Database::connect(&url).await.expect("connect");
        run_migrations(&conn).await.expect("migrate");
        (TaskRepository::new(conn), dir)
    }

    fn new_task(status: &str) -> CreateTaskRequest {
        CreateTaskRequest {
            title: "t".into(),
            description: None,
            status: status.into(),
            priority: "medium".into(),
            type_: None,
            parent_id: None,
            resource_id: None,
            resource_type: None,
            due_date: None,
            estimated_time: None,
            actual_time: None,
            tags: None,
            assignee: None,
            recurring_pattern: None,
            recurring_interval: None,
            recurring_end_date: None,
            recurring_last_generated: None,
            blocked_by: None,
            blocks: None,
        }
    }

    /// completed_at marks WHEN a task was completed, and the 7-day Archive
    /// window is measured from it. Re-stamping it on an unrelated edit kept
    /// edited tasks out of the Archive forever (QA-080).
    #[tokio::test]
    async fn completed_at_tracks_the_transition_not_every_update() {
        let (repo, _dir) = repo().await;
        let task = repo.create(new_task("pending")).await.expect("create");
        assert!(
            task.completed_at.is_none(),
            "pending task has no completed_at"
        );

        // Into completed: stamped.
        let done = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    status: Some("completed".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("complete");
        let stamped = done.completed_at.expect("completing stamps completed_at");

        // Edited while still completed (the edit form resends status): unchanged.
        let edited = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    title: Some("renamed".into()),
                    status: Some("completed".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("edit");
        assert_eq!(
            edited.completed_at,
            Some(stamped),
            "editing a completed task must not restamp completed_at"
        );

        // Back out of completed: cleared, so no stale timestamp is left behind.
        let reopened = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    status: Some("pending".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("reopen");
        assert!(
            reopened.completed_at.is_none(),
            "leaving completed must clear completed_at"
        );
    }

    /// `None` means "leave unchanged", so the edit form clears the last tag or
    /// dependency by sending `Some("[]")`, which must be written, not skipped.
    #[tokio::test]
    async fn an_empty_list_is_written_and_none_leaves_the_list_alone() {
        let (repo, _dir) = repo().await;
        let mut request = new_task("pending");
        request.tags = Some(r#"["a"]"#.into());
        request.blocked_by = Some(r#"["1"]"#.into());
        request.blocks = Some(r#"["2"]"#.into());
        let task = repo.create(request).await.expect("create");

        let renamed = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    title: Some("renamed".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("rename");
        assert_eq!(renamed.tags.as_deref(), Some(r#"["a"]"#));
        assert_eq!(renamed.blocked_by.as_deref(), Some(r#"["1"]"#));
        assert_eq!(renamed.blocks.as_deref(), Some(r#"["2"]"#));

        let cleared = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    tags: Some("[]".into()),
                    blocked_by: Some("[]".into()),
                    blocks: Some("[]".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("clear");
        assert_eq!(cleared.tags.as_deref(), Some("[]"));
        assert_eq!(cleared.blocked_by.as_deref(), Some("[]"));
        assert_eq!(cleared.blocks.as_deref(), Some("[]"));
    }

    /// `None` on resource_* means "leave unchanged", so a project link could be
    /// set but never removed; `clear_resource` is how the edit forms remove it (QA-224).
    #[tokio::test]
    async fn clear_resource_detaches_the_link_and_nothing_else_does() {
        let (repo, _dir) = repo().await;
        let mut request = new_task("pending");
        request.resource_type = Some("project".into());
        request.resource_id = Some("7".into());
        let task = repo.create(request).await.expect("create");
        assert_eq!(task.resource_id.as_deref(), Some("7"));

        let renamed = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    title: Some("renamed".into()),
                    ..Default::default()
                },
            )
            .await
            .expect("rename");
        assert_eq!(
            renamed.resource_type.as_deref(),
            Some("project"),
            "an edit that does not mention the link must keep it"
        );

        let cleared = repo
            .update(
                task.id,
                UpdateTaskRequest {
                    clear_resource: true,
                    ..Default::default()
                },
            )
            .await
            .expect("clear");
        assert!(cleared.resource_id.is_none() && cleared.resource_type.is_none());
    }

    /// The sidebar badge and Overview count what the Tasks page calls "open", so
    /// "archived" here must be the page's rule: cancelled, or completed a week ago
    /// or with no completion time. Subtasks never count (QA-291).
    #[tokio::test]
    async fn archived_main_tasks_follow_the_archive_rule() {
        let (repo, _dir) = repo().await;
        let now = chrono::Utc::now();
        let week_ago = now - chrono::Duration::days(7);

        let parent = repo.create(new_task("pending")).await.expect("pending");
        repo.create(new_task("in-progress")).await.expect("working");
        repo.create(new_task("cancelled")).await.expect("cancelled");

        // Completed just now: still on the board.
        let fresh = repo.create(new_task("pending")).await.expect("fresh");
        repo.update(
            fresh.id,
            UpdateTaskRequest {
                status: Some("completed".into()),
                ..Default::default()
            },
        )
        .await
        .expect("complete fresh");

        // Completed eight days ago: archived.
        let old = repo.create(new_task("pending")).await.expect("old");
        repo.update(
            old.id,
            UpdateTaskRequest {
                status: Some("completed".into()),
                ..Default::default()
            },
        )
        .await
        .expect("complete old");
        let mut backdated: ActiveModel = TaskEntity::find_by_id(old.id)
            .one(&repo.db)
            .await
            .expect("find old")
            .expect("old exists")
            .into();
        backdated.completed_at = Set(Some((now - chrono::Duration::days(8)).into()));
        backdated.update(&repo.db).await.expect("backdate");

        // Created already completed, so it has no completion time: archived.
        repo.create(new_task("completed")).await.expect("no stamp");

        // A cancelled subtask is not a main task.
        let mut sub = new_task("cancelled");
        sub.parent_id = Some(parent.id);
        repo.create(sub).await.expect("subtask");

        assert_eq!(
            repo.count_archived_main_tasks(week_ago)
                .await
                .expect("count"),
            3,
            "cancelled + completed eight days ago + completed without a time"
        );
        assert_eq!(repo.count_main_tasks().await.expect("total"), 6);
    }
}
