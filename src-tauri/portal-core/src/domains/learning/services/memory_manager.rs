use crate::domains::learning::repositories::{
    LearnedPatternRepository, LearningEventRepository, UserPreferenceRepository,
};
use crate::domains::learning::services::learning_settings::SETTING_PREFERENCES;
use sea_orm::DatabaseConnection;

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
    /// Only cleans non-important data by default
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
            Err(e) => {
                log_warn!("Learning", "Failed to clean old events: {}", e);
            }
        }

        // Limit total events
        if let Err(e) = self.limit_events(db, self.max_events).await {
            log_warn!("Learning", "Failed to limit events: {}", e);
        }

        // Clean up low-quality patterns
        match self.cleanup_low_quality_patterns(db).await {
            Ok(count) => stats.patterns_deleted = count,
            Err(e) => log_warn!("Learning", "Failed to clean low-quality patterns: {}", e),
        }

        // Consolidate similar patterns
        match self.consolidate_patterns(db).await {
            Ok(count) => stats.patterns_consolidated = count,
            Err(e) => log_warn!("Learning", "Failed to consolidate patterns: {}", e),
        }

        Ok(stats)
    }

    /// Forget one learned item, because the user asked: protected or not. Activity entries
    /// holding exactly the same data (a Terminal command, say) go with it, or the text the
    /// user wanted gone would still be stored. An id that no longer exists is not an error.
    pub async fn forget_pattern(
        &self,
        db: &DatabaseConnection,
        pattern_id: i32,
    ) -> Result<(), String> {
        let pattern = LearnedPatternRepository::get_by_id(db, pattern_id)
            .await
            .map_err(|e| format!("Failed to read the learned item: {}", e))?;
        let Some(pattern) = pattern else {
            return Ok(());
        };
        // Events first: if this fails the item is still listed, so it can be retried.
        LearningEventRepository::delete_with_data(db, &pattern.pattern_data)
            .await
            .map_err(|e| format!("Failed to delete its activity entries: {}", e))?;
        LearnedPatternRepository::delete(db, pattern_id)
            .await
            .map_err(|e| format!("Failed to delete the learned item: {}", e))
    }

    /// Forget everything Portal learned: patterns, activity and learned preferences. The
    /// user's own settings stay. Future sync backups are copies of this database, so what
    /// is deleted here is not in them.
    pub async fn forget_everything(&self, db: &DatabaseConnection) -> Result<ForgetStats, String> {
        let stats = ForgetStats {
            events_deleted: LearningEventRepository::delete_all(db)
                .await
                .map_err(|e| format!("Failed to delete the activity history: {}", e))?,
            patterns_deleted: LearnedPatternRepository::delete_all(db)
                .await
                .map_err(|e| format!("Failed to delete learned items: {}", e))?,
            preferences_deleted: UserPreferenceRepository::delete_all_except(
                db,
                SETTING_PREFERENCES,
            )
            .await
            .map_err(|e| format!("Failed to delete learned preferences: {}", e))?,
        };
        log_info!(
            "Learning",
            "Forgot everything: {} patterns, {} events, {} preferences",
            stats.patterns_deleted,
            stats.events_deleted,
            stats.preferences_deleted
        );
        Ok(stats)
    }

    /// Limit total number of events, keeping most recent
    async fn limit_events(&self, db: &DatabaseConnection, max: usize) -> Result<(), String> {
        let recent = LearningEventRepository::get_recent(db, max as u64)
            .await
            .map_err(|e| format!("Failed to get recent events: {}", e))?;

        if recent.len() < max {
            return Ok(()); // Not at limit yet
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

        Ok(())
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
                    // Note: merged_success_rate will be recalculated when increment_frequency is called

                    // Delete duplicate
                    LearnedPatternRepository::delete(db, pattern.id)
                        .await
                        .map_err(|e| format!("Failed to delete duplicate pattern: {}", e))?;

                    // Update best pattern
                    if total_frequency != best.frequency {
                        LearnedPatternRepository::increment_frequency(db, best.id, true)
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
        let db = DatabaseManager::new(dir.path().to_path_buf()).await.unwrap();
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

        MemoryManager::new().forget_pattern(db, secret).await.unwrap();

        let kept = vec![r#"{"command":"ls"}"#.to_string()];
        assert_eq!(left(db).await, (kept.clone(), kept));
        // Already gone is not an error.
        MemoryManager::new().forget_pattern(db, secret).await.unwrap();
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
        let row = LearnedPatternRepository::get_by_id(db, id).await.unwrap().unwrap();
        let mut weak: crate::entities::learned_pattern::ActiveModel = row.into();
        weak.success_rate = sea_orm::Set(0.1);
        sea_orm::ActiveModelTrait::update(weak, db).await.unwrap();

        let manager = MemoryManager::new();
        let preview = manager.get_cleanup_preview(db).await.unwrap();
        assert_eq!(preview.patterns_to_delete, 1);
        assert_eq!(manager.cleanup(db).await.unwrap().patterns_deleted, 1);
        assert_eq!(left(db).await.0, vec![r#"{"command":"kept"}"#.to_string()]);
    }
}
