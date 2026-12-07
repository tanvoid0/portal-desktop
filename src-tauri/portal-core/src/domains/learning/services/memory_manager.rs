use crate::domains::learning::repositories::{
    LearnedPatternRepository, LearningEventRepository, UserPreferenceRepository,
};
use crate::domains::learning::services::learning_settings::SETTING_PREFERENCES;
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend, Statement,
    TransactionTrait,
};
use serde_json::Value;

// Import logger macros
use crate::{log_info, log_warn};

/// Memory and retention policies for learning data
pub struct MemoryManager {
    // Retention days
    event_retention_days: i64,
    pattern_retention_days: i64,
    // Limits
    max_events: usize,
    max_patterns_per_type: usize,
    #[allow(dead_code)]
    max_preferences_per_type: usize,
}

impl MemoryManager {
    pub fn new() -> Self {
        Self {
            // Default retention: keep events for 90 days, patterns forever
            event_retention_days: 90,
            pattern_retention_days: 365, // Archive old patterns after 1 year
            // Limits
            max_events: 10_000,
            max_patterns_per_type: 500,
            max_preferences_per_type: 50,
        }
    }

    pub fn with_custom_retention(event_days: i64, pattern_days: i64) -> Self {
        Self {
            event_retention_days: event_days,
            pattern_retention_days: pattern_days,
            max_events: 10_000,
            max_patterns_per_type: 500,
            max_preferences_per_type: 50,
        }
    }

    /// Get preview of what would be cleaned (for user authorization)
    pub async fn get_cleanup_preview(
        &self,
        db: &DatabaseConnection,
    ) -> Result<CleanupPreview, String> {
        let mut preview = CleanupPreview::default();

        // Count old events
        let events = LearningEventRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get events: {}", e))?;

        let cutoff = chrono::Utc::now() - chrono::Duration::days(self.event_retention_days);
        preview.events_to_delete = events
            .iter()
            .filter(|e| {
                if let Some(created_at) = &e.created_at {
                    // Compare timestamps
                    created_at.naive_utc() < cutoff.naive_utc()
                } else {
                    false
                }
            })
            .count() as u64;

        // Count low-quality patterns (excluding important ones)
        let patterns = LearnedPatternRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get patterns: {}", e))?;

        preview.patterns_to_delete = patterns
            .iter()
            .filter(|p| {
                !p.is_important
                    && ((p.success_rate < 0.2 && p.frequency < 3)
                        || (p.frequency == 1 && p.success_rate < 0.5))
            })
            .count() as u64;

        // Count events over limit
        if events.len() > self.max_events {
            preview.events_over_limit = (events.len() - self.max_events) as u64;
        }

        Ok(preview)
    }

    /// Perform automatic cleanup of old data
    /// Only cleans non-important data by default. A step that fails is listed in
    /// `errors` and the other steps still run.
    pub async fn cleanup(&self, db: &DatabaseConnection) -> Result<CleanupStats, String> {
        let mut stats = CleanupStats::default();

        // Clean old events
        match LearningEventRepository::delete_older_than(db, self.event_retention_days).await {
            Ok(count) => {
                stats.events_deleted = count;
                log_info!(
                    "Learning",
                    "Cleaned {} old events (older than {} days)",
                    count,
                    self.event_retention_days
                );
            }
            Err(e) => stats.errors.push(step_failed("Removing old activity", e)),
        }

        // Limit total events
        match self.limit_events(db, self.max_events).await {
            Ok(count) => stats.events_deleted += count,
            Err(e) => stats
                .errors
                .push(step_failed("Capping the activity history", e)),
        }

        // Clean up low-quality patterns
        match self.cleanup_low_quality_patterns(db).await {
            Ok(count) => stats.patterns_deleted = count,
            Err(e) => stats
                .errors
                .push(step_failed("Removing weak learned items", e)),
        }

        // Consolidate similar patterns
        match self.consolidate_patterns(db).await {
            Ok(count) => stats.patterns_consolidated = count,
            Err(e) => stats.errors.push(step_failed("Merging duplicates", e)),
        }

        Ok(stats)
    }

    /// Forget one learned item, because the user asked: protected or not. The activity
    /// entries that hold it go too, or the text the user wanted gone would still be stored.
    /// Returns how many of those went. An id that no longer exists is not an error.
    pub async fn forget_pattern(
        &self,
        db: &DatabaseConnection,
        pattern_id: i32,
    ) -> Result<u64, String> {
        let pattern = LearnedPatternRepository::get_by_id(db, pattern_id)
            .await
            .map_err(|e| format!("Failed to read the learned item: {}", e))?;
        let Some(pattern) = pattern else {
            return Ok(0);
        };
        let failed = |e: sea_orm::DbErr| format!("Failed to forget the learned item: {}", e);

        let txn = begin_forgetting(db).await?;
        LearnedPatternRepository::delete(&txn, pattern_id)
            .await
            .map_err(failed)?;
        let mut events = LearningEventRepository::delete_with_data(&txn, &pattern.pattern_data)
            .await
            .map_err(failed)?;
        let fields = setup_fields(&pattern.pattern_type, &pattern.pattern_data);
        if !fields.is_empty() {
            let setups = LearningEventRepository::get_by_type(&txn, "project_created")
                .await
                .map_err(failed)?;
            for event in setups {
                if event.context == pattern.context && holds_fields(&event.event_data, &fields) {
                    LearningEventRepository::delete(&txn, event.id)
                        .await
                        .map_err(failed)?;
                    events += 1;
                }
            }
        }
        finish_forgetting(db, txn).await?;
        Ok(events)
    }

    /// Forget everything Portal learned: patterns, activity and learned preferences, all or
    /// nothing. The user's own settings stay. Future sync backups are copies of this
    /// database, so what is deleted here is not in them.
    pub async fn forget_everything(&self, db: &DatabaseConnection) -> Result<ForgetStats, String> {
        let txn = begin_forgetting(db).await?;
        let stats = ForgetStats {
            events_deleted: LearningEventRepository::delete_all(&txn)
                .await
                .map_err(|e| format!("Failed to delete the activity history: {}", e))?,
            patterns_deleted: LearnedPatternRepository::delete_all(&txn)
                .await
                .map_err(|e| format!("Failed to delete learned items: {}", e))?,
            preferences_deleted: UserPreferenceRepository::delete_all_except(
                &txn,
                SETTING_PREFERENCES,
            )
            .await
            .map_err(|e| format!("Failed to delete learned preferences: {}", e))?,
        };
        finish_forgetting(db, txn).await?;
        log_info!(
            "Learning",
            "Forgot everything: {} patterns, {} events, {} preferences",
            stats.patterns_deleted,
            stats.events_deleted,
            stats.preferences_deleted
        );
        Ok(stats)
    }

    /// Limit total number of events, keeping most recent. Returns how many went.
    async fn limit_events(&self, db: &DatabaseConnection, max: usize) -> Result<u64, String> {
        let recent = LearningEventRepository::get_recent(db, max as u64)
            .await
            .map_err(|e| format!("Failed to get recent events: {}", e))?;

        if recent.len() < max {
            return Ok(0); // Not at limit yet
        }

        // Get all events and find IDs to delete
        let all_events = LearningEventRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get all events: {}", e))?;

        let recent_ids: std::collections::HashSet<i32> = recent.iter().map(|e| e.id).collect();

        // Delete events not in recent set
        let mut deleted = 0;
        for event in all_events {
            if !recent_ids.contains(&event.id) {
                LearningEventRepository::delete(db, event.id)
                    .await
                    .map_err(|e| format!("Failed to delete event: {}", e))?;
                deleted += 1;
            }
        }

        if deleted > 0 {
            log_info!(
                "Learning",
                "Limited events to {} most recent, deleted {} old events",
                max,
                deleted
            );
        }

        Ok(deleted)
    }

    /// Clean up patterns with low success rate or low frequency
    /// Never deletes patterns marked as important
    async fn cleanup_low_quality_patterns(&self, db: &DatabaseConnection) -> Result<u64, String> {
        // Get all patterns
        let patterns = LearnedPatternRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get patterns: {}", e))?;

        let mut deleted = 0;
        for pattern in patterns {
            // NEVER delete important patterns
            if pattern.is_important {
                continue;
            }

            // Delete patterns that are:
            // - Very low success rate (< 0.2) AND low frequency (< 3)
            // - Or patterns older than retention period with very low frequency
            let should_delete = (pattern.success_rate < 0.2 && pattern.frequency < 3)
                || (pattern.frequency == 1 && pattern.success_rate < 0.5);

            if should_delete {
                LearnedPatternRepository::delete(db, pattern.id)
                    .await
                    .map_err(|e| format!("Failed to delete pattern: {}", e))?;
                deleted += 1;
            }
        }

        if deleted > 0 {
            log_info!("Learning", "Cleaned {} low-quality patterns", deleted);
        }

        Ok(deleted)
    }

    /// Consolidate similar patterns (merge duplicates)
    async fn consolidate_patterns(&self, db: &DatabaseConnection) -> Result<u64, String> {
        // Group patterns by type and context
        let patterns = LearnedPatternRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get patterns: {}", e))?;

        use std::collections::HashMap;
        let mut pattern_groups: HashMap<(String, Option<String>), Vec<_>> = HashMap::new();

        for pattern in &patterns {
            let key = (pattern.pattern_type.clone(), pattern.context.clone());
            pattern_groups
                .entry(key)
                .or_insert_with(Vec::new)
                .push(pattern);
        }

        let mut consolidated = 0;
        for (_, group) in pattern_groups {
            if group.len() <= 1 {
                continue; // No duplicates to merge
            }

            // Find patterns with identical pattern_data
            let mut by_data: HashMap<&str, Vec<_>> = HashMap::new();
            for pattern in &group {
                by_data
                    .entry(&pattern.pattern_data)
                    .or_insert_with(Vec::new)
                    .push(pattern);
            }

            // Merge duplicates (keep the one with highest frequency/success rate)
            for (_, duplicates) in by_data {
                if duplicates.len() <= 1 {
                    continue;
                }

                // Find the best pattern to keep (prefer important ones)
                let best = duplicates.iter().max_by(|a, b| {
                    // Important patterns always win
                    match (a.is_important, b.is_important) {
                        (true, false) => return std::cmp::Ordering::Greater,
                        (false, true) => return std::cmp::Ordering::Less,
                        _ => {}
                    }
                    // Compare by frequency, then success rate
                    a.frequency.cmp(&b.frequency).then_with(|| {
                        a.success_rate
                            .partial_cmp(&b.success_rate)
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                });

                let best = if let Some(best_pattern) = best {
                    best_pattern
                } else {
                    // No duplicates found, skip this group
                    continue;
                };

                // Merge others into best (but never delete important patterns)
                for pattern in &duplicates {
                    if pattern.id == best.id {
                        continue;
                    }

                    // Don't delete important patterns, even if they're duplicates
                    if pattern.is_important {
                        continue;
                    }

                    // Update best pattern with merged stats
                    let total_frequency = best.frequency + pattern.frequency;
                    // Calculate weighted average success rate for merged pattern
                    let _merged_success_rate = if total_frequency > 0 {
                        ((best.success_rate * best.frequency as f64)
                            + (pattern.success_rate * pattern.frequency as f64))
                            / total_frequency as f64
                    } else {
                        best.success_rate
                    };
                    // Note: merged_success_rate is still unused. Consolidation
                    // credits the survivor with one extra sighting rather than
                    // the duplicate's whole history, which is lossy — it was
                    // lossy before the instinct counters too, and fixing the
                    // merge arithmetic is its own change, not this one.

                    // Delete duplicate
                    LearnedPatternRepository::delete(db, pattern.id)
                        .await
                        .map_err(|e| format!("Failed to delete duplicate pattern: {}", e))?;

                    // Update best pattern. A merge is evidence the situation
                    // recurred, not that an offer was accepted, so it counts as
                    // an observation and leaves the acceptance ratio alone.
                    if total_frequency != best.frequency {
                        LearnedPatternRepository::record_observation(db, best.id)
                            .await
                            .map_err(|e| format!("Failed to update merged pattern: {}", e))?;
                    }

                    consolidated += 1;
                }
            }
        }

        if consolidated > 0 {
            log_info!(
                "Learning",
                "Consolidated {} duplicate patterns",
                consolidated
            );
        }

        Ok(consolidated)
    }

    /// Get memory usage statistics
    pub async fn get_stats(&self, db: &DatabaseConnection) -> Result<MemoryStats, String> {
        let events = LearningEventRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get events: {}", e))?;

        let patterns = LearnedPatternRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get patterns: {}", e))?;

        let preferences = UserPreferenceRepository::get_all(db)
            .await
            .map_err(|e| format!("Failed to get preferences: {}", e))?;

        Ok(MemoryStats {
            total_events: events.len(),
            total_patterns: patterns.len(),
            total_preferences: preferences.len(),
            events_retention_days: self.event_retention_days,
            patterns_retention_days: self.pattern_retention_days,
            max_events: self.max_events,
            max_patterns_per_type: self.max_patterns_per_type,
        })
    }
}

/// How much "Forget everything" removed.
#[derive(Default, Debug)]
pub struct ForgetStats {
    pub events_deleted: u64,
    pub patterns_deleted: u64,
    pub preferences_deleted: u64,
}

#[derive(Default, Debug)]
pub struct CleanupStats {
    pub events_deleted: u64,
    pub patterns_deleted: u64,
    pub patterns_consolidated: u64,
    /// Steps that failed, in words, so the user is not told it all went well.
    pub errors: Vec<String>,
}

fn step_failed(step: &str, error: impl std::fmt::Display) -> String {
    let message = format!("{step} failed: {error}");
    log_warn!("Learning", "{}", message);
    message
}

/// One transaction for a "forget", on a connection that overwrites what it deletes with
/// zeros instead of leaving it readable in the database's free space. The pragma is per
/// connection, so it runs on the transaction, which holds the one doing the deletes.
async fn begin_forgetting(db: &DatabaseConnection) -> Result<DatabaseTransaction, String> {
    let failed = |e: sea_orm::DbErr| format!("Could not start deleting: {}", e);
    let txn = db.begin().await.map_err(failed)?;
    txn.execute_unprepared("PRAGMA secure_delete=ON")
        .await
        .map_err(failed)?;
    Ok(txn)
}

/// Commit, then empty the write-ahead log, which still holds the pages as they were. A log
/// that cannot be emptied does not undo the delete, so that is logged, not returned.
async fn finish_forgetting(
    db: &DatabaseConnection,
    txn: DatabaseTransaction,
) -> Result<(), String> {
    txn.commit()
        .await
        .map_err(|e| format!("Failed to delete: {}", e))?;
    let checkpoint = db
        .query_one(Statement::from_string(
            DbBackend::Sqlite,
            "PRAGMA wal_checkpoint(TRUNCATE)",
        ))
        .await;
    match checkpoint {
        Ok(Some(row)) if row.try_get::<i32>("", "busy").is_ok_and(|busy| busy == 0) => {}
        Ok(_) => log_warn!(
            "Learning",
            "The database was busy: deleted text stays in its write-ahead log for now"
        ),
        Err(e) => log_warn!("Learning", "Could not empty the write-ahead log: {}", e),
    }
    Ok(())
}

/// What a project-setup item says, as fields of the `project_created` activity entry. That
/// entry records the whole setup at once, so it never equals the item's data as text.
/// Empty for items that did not come from a project.
fn setup_fields(kind: &str, pattern_data: &str) -> Vec<(String, Value)> {
    let Ok(data) = serde_json::from_str::<Value>(pattern_data) else {
        return Vec::new();
    };
    // Added on a Settings page: no activity entry was recorded for it.
    if data.get("category").is_some() {
        return Vec::new();
    }
    let field = |name: &str, from: &str| data.get(from).map(|v| (name.to_string(), v.clone()));
    match kind {
        "config" => data
            .get("field")
            .and_then(Value::as_str)
            .and_then(|name| field(name, "value"))
            .into_iter()
            .collect(),
        "framework" => ["framework", "package_manager"]
            .into_iter()
            .filter_map(|key| field(key, key))
            .collect(),
        _ => Vec::new(),
    }
}

fn holds_fields(event_data: &str, fields: &[(String, Value)]) -> bool {
    serde_json::from_str::<Value>(event_data).is_ok_and(|data| {
        fields
            .iter()
            .all(|(key, value)| data.get(key) == Some(value))
    })
}

#[derive(Default, Debug)]
pub struct CleanupPreview {
    pub events_to_delete: u64,
    pub patterns_to_delete: u64,
    pub events_over_limit: u64,
}

#[derive(Debug)]
pub struct MemoryStats {
    pub total_events: usize,
    pub total_patterns: usize,
    pub total_preferences: usize,
    pub events_retention_days: i64,
    pub patterns_retention_days: i64,
    pub max_events: usize,
    pub max_patterns_per_type: usize,
}

impl Default for MemoryManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::DatabaseManager;
    use crate::domains::learning::services::{LearningService, LearningSettings};
    use serde_json::json;

    async fn temp_db() -> (DatabaseManager, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(dir.path().to_path_buf())
            .await
            .unwrap();
        (db, dir)
    }

    /// What the collector writes for one Terminal command.
    async fn ran(db: &DatabaseConnection, command: &str) -> i32 {
        let svc = LearningService::with_default();
        let data = json!({ "command": command });
        let id = svc
            .learn_pattern(db, "command".into(), data.clone(), None)
            .await
            .unwrap();
        svc.record_event(db, "command_executed".into(), data, None, None)
            .await
            .unwrap();
        id
    }

    async fn left(db: &DatabaseConnection) -> (Vec<String>, Vec<String>) {
        let patterns = LearnedPatternRepository::get_all(db).await.unwrap();
        let events = LearningEventRepository::get_all(db).await.unwrap();
        (
            patterns.into_iter().map(|p| p.pattern_data).collect(),
            events.into_iter().map(|e| e.event_data).collect(),
        )
    }

    #[tokio::test]
    async fn forgetting_one_item_removes_it_and_its_activity_only() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let secret = ran(db, "secret").await;
        ran(db, "ls").await;
        // Protected from cleanup is not protected from the user.
        LearnedPatternRepository::mark_important(db, secret, true)
            .await
            .unwrap();
        // Forgetting works while learning is off.
        LearningSettings::set_enabled(db, false).await.unwrap();

        MemoryManager::new()
            .forget_pattern(db, secret)
            .await
            .unwrap();

        let kept = vec![r#"{"command":"ls"}"#.to_string()];
        assert_eq!(left(db).await, (kept.clone(), kept));
        // Already gone is not an error.
        MemoryManager::new()
            .forget_pattern(db, secret)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn forgetting_everything_keeps_the_users_settings() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        ran(db, "secret").await;
        ran(db, "ls").await;
        LearningService::with_default()
            .learn_preference(db, "sdk_version".into(), None, json!({"v": 1}), None)
            .await
            .unwrap();
        LearningSettings::set_enabled(db, false).await.unwrap();
        LearningSettings::set_sync_includes_patterns(db, true)
            .await
            .unwrap();

        let stats = MemoryManager::new().forget_everything(db).await.unwrap();

        assert_eq!(
            (
                stats.patterns_deleted,
                stats.events_deleted,
                stats.preferences_deleted
            ),
            (2, 2, 1)
        );
        assert_eq!(left(db).await, (vec![], vec![]));
        assert!(!LearningSettings::is_enabled(db).await.unwrap());
        assert!(LearningSettings::sync_includes_patterns(db).await.unwrap());
    }

    #[tokio::test]
    async fn cleanup_reports_the_learned_items_it_removed() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let id = ran(db, "rejected").await;
        ran(db, "kept").await;
        // Kept once in ten uses: under the bar the preview and the cleanup share.
        let row = LearnedPatternRepository::get_by_id(db, id)
            .await
            .unwrap()
            .unwrap();
        let mut weak: crate::entities::learned_pattern::ActiveModel = row.into();
        weak.success_rate = sea_orm::Set(0.1);
        sea_orm::ActiveModelTrait::update(weak, db).await.unwrap();

        let manager = MemoryManager::new();
        let preview = manager.get_cleanup_preview(db).await.unwrap();
        assert_eq!(preview.patterns_to_delete, 1);
        assert_eq!(manager.cleanup(db).await.unwrap().patterns_deleted, 1);
        assert_eq!(left(db).await.0, vec![r#"{"command":"kept"}"#.to_string()]);
    }

    /// What the collector writes for one saved project: one item per field, and one
    /// activity entry holding the whole setup. Returns the build command's item.
    async fn saved_project(db: &DatabaseConnection, context: &str, build: &str) -> i32 {
        let svc = LearningService::with_default();
        let context = Some(context.to_string());
        let id = svc
            .learn_pattern(
                db,
                "config".into(),
                json!({ "field": "build_command", "value": build }),
                context.clone(),
            )
            .await
            .unwrap();
        svc.record_event(
            db,
            "project_created".into(),
            json!({ "framework": "Vite", "package_manager": "pnpm", "build_command": build,
                    "start_command": "pnpm dev", "dev_port": 5173 }),
            None,
            context,
        )
        .await
        .unwrap();
        id
    }

    #[tokio::test]
    async fn forgetting_a_project_setup_item_removes_the_activity_that_holds_its_value() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let id = saved_project(db, "fw_vite_pm_pnpm", "make everything").await;
        saved_project(db, "fw_vite_pm_pnpm", "pnpm build").await;
        // The same value for another stack is its own item, and stays.
        saved_project(db, "fw_other", "make everything").await;

        assert_eq!(MemoryManager::new().forget_pattern(db, id).await, Ok(1));

        let events = LearningEventRepository::get_all(db).await.unwrap();
        let mut kept: Vec<(String, bool)> = events
            .iter()
            .map(|e| {
                (
                    e.context.clone().unwrap(),
                    e.event_data.contains("make everything"),
                )
            })
            .collect();
        kept.sort();
        assert_eq!(
            kept,
            vec![
                ("fw_other".to_string(), true),
                ("fw_vite_pm_pnpm".to_string(), false)
            ]
        );
    }

    #[tokio::test]
    async fn a_forget_that_fails_part_way_removes_nothing() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        ran(db, "ls").await;
        LearningService::with_default()
            .learn_preference(db, "sdk_version".into(), None, json!({"v": 1}), None)
            .await
            .unwrap();
        // The last of the three deletes fails.
        db.execute_unprepared(
            "CREATE TRIGGER keep_preferences BEFORE DELETE ON user_preferences \
             BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .await
        .unwrap();

        assert!(MemoryManager::new().forget_everything(db).await.is_err());

        let (patterns, events) = left(db).await;
        assert_eq!((patterns.len(), events.len()), (1, 1));
    }

    #[tokio::test]
    async fn forgotten_text_is_not_left_in_the_database_files() {
        let (mgr, dir) = temp_db().await;
        let db = mgr.get_connection();
        db.execute_unprepared("PRAGMA journal_mode=WAL")
            .await
            .unwrap();
        let on_disk = |needle: &str| {
            ["portal_desktop.db", "portal_desktop.db-wal"]
                .iter()
                .any(|name| {
                    std::fs::read(dir.path().join(name))
                        .unwrap_or_default()
                        .windows(needle.len())
                        .any(|bytes| bytes == needle.as_bytes())
                })
        };

        // The control: an ordinary delete leaves the text readable, so the checks below
        // can tell the difference.
        let control = ran(db, "marker-control-5518").await;
        LearnedPatternRepository::delete(db, control).await.unwrap();
        LearningEventRepository::delete_all(db).await.unwrap();
        db.execute_unprepared("PRAGMA wal_checkpoint(TRUNCATE)")
            .await
            .unwrap();
        assert!(on_disk("marker-control-5518"));

        let one = ran(db, "marker-one-4821").await;
        ran(db, "marker-two-9137").await;
        assert!(on_disk("marker-one-4821"));

        MemoryManager::new().forget_pattern(db, one).await.unwrap();
        assert!(!on_disk("marker-one-4821"));

        MemoryManager::new().forget_everything(db).await.unwrap();
        assert!(!on_disk("marker-two-9137"));
    }

    #[tokio::test]
    async fn cleanup_counts_the_activity_over_the_limit() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        for command in ["a", "b", "c"] {
            ran(db, command).await;
        }
        let manager = MemoryManager {
            max_events: 1,
            ..MemoryManager::new()
        };

        let done = manager.cleanup(db).await.unwrap();

        assert_eq!(
            (done.events_deleted, done.errors),
            (2, Vec::<String>::new())
        );
    }

    #[tokio::test]
    async fn cleanup_says_which_steps_failed() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        ran(db, "ls").await;
        db.execute_unprepared("DROP TABLE learning_events")
            .await
            .unwrap();

        let done = MemoryManager::new().cleanup(db).await.unwrap();

        assert_eq!(done.errors.len(), 2, "{:?}", done.errors);
        assert!(done.errors[0].starts_with("Removing old activity failed"));
    }
}
