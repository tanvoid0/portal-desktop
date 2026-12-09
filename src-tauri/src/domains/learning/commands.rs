use crate::database::DatabaseManager;
use crate::domains::learning::services::learning_settings::ML_INTENSITY;
use crate::domains::learning::services::{
    LearningService, LearningSettings, MLIntensity, MemoryManager,
};
use serde_json::{json, Value};
use std::sync::Arc;

#[portal_rpc_macro::rpc]
pub async fn record_learning_event(
    event_type: String,
    event_data: Value,
    outcome: Option<String>,
    context: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<i32, String> {
    let db = db_manager.get_connection();
    let service = LearningService::with_default();
    service
        .record_event(db, event_type, event_data, outcome, context)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn learn_pattern(
    pattern_type: String,
    pattern_data: Value,
    context: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<i32, String> {
    let db = db_manager.get_connection();
    let service = LearningService::with_saved_intensity(db).await;
    service
        .learn_pattern(db, pattern_type, pattern_data, context)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn record_pattern_outcome(
    pattern_id: i32,
    success: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();
    // Outcome votes are not gated by intensity: no saved-intensity read needed.
    let service = LearningService::with_default();
    service
        .record_pattern_outcome(db, pattern_id, success)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn get_suggestions(
    pattern_type: String,
    context: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<Value>, String> {
    let db = db_manager.get_connection();
    // Reads are deliberately not intensity-scoped: the saved intensity would only
    // shrink the candidate cap (10/25 vs 50) and silently drop existing suggestions.
    // Intensity limits new learning only (learn_pattern).
    let service = LearningService::with_default();
    service
        .get_suggestions(db, &pattern_type, context.as_deref())
        .await
}

#[portal_rpc_macro::rpc]
pub async fn learn_preference(
    preference_type: String,
    context: Option<String>,
    preference_value: Value,
    learned_from: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<i32, String> {
    let db = db_manager.get_connection();
    let service = LearningService::with_default();
    service
        .learn_preference(db, preference_type, context, preference_value, learned_from)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn get_preference(
    preference_type: String,
    context: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<Value>, String> {
    let db = db_manager.get_connection();
    let service = LearningService::with_default();
    service
        .get_preference(db, &preference_type, context.as_deref())
        .await
}

#[portal_rpc_macro::rpc]
pub async fn get_ml_intensity(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<String, String> {
    let db = db_manager.get_connection();
    let service = LearningService::with_default();

    // Try to get saved intensity from preferences
    match service
        .get_preference(db, "ml_intensity", Some("global"))
        .await
    {
        Ok(Some(value)) => {
            if let Some(intensity_str) = value.get("intensity").and_then(|v| v.as_str()) {
                return Ok(intensity_str.to_string());
            }
        }
        Ok(None) => {}
        Err(_) => {} // Log error but continue to default
    }

    // Return default
    Ok(MLIntensity::default().to_string().to_string())
}

#[portal_rpc_macro::rpc]
pub async fn set_ml_intensity(
    intensity: String,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();
    let ml_intensity = MLIntensity::from_name(&intensity);

    // A setting, not something learned: saved even while learning is off.
    LearningSettings::save(
        db,
        ML_INTENSITY,
        serde_json::json!({ "intensity": ml_intensity.to_string() }),
    )
    .await
    .map_err(|e| format!("Failed to save ML intensity: {}", e))
}

#[portal_rpc_macro::rpc]
pub async fn get_ml_enabled(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<bool, String> {
    let db = db_manager.get_connection();
    // The same read the write gate uses, so the switch and the gate cannot disagree.
    LearningSettings::is_enabled(db)
        .await
        .map_err(|e| format!("Failed to get ML enabled state: {}", e))
}

#[portal_rpc_macro::rpc]
pub async fn set_ml_enabled(
    enabled: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();
    // A setting, not something learned: saved even while learning is off.
    LearningSettings::set_enabled(db, enabled)
        .await
        .map_err(|e| format!("Failed to save ML enabled state: {}", e))
}

#[portal_rpc_macro::rpc]
pub async fn get_all_patterns(
    limit: Option<u64>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<Value>, String> {
    use crate::domains::learning::repositories::LearnedPatternRepository;

    let db = db_manager.get_connection();
    let patterns = LearnedPatternRepository::get_all(db)
        .await
        .map_err(|e| format!("Failed to get patterns: {}", e))?;

    let patterns = if let Some(lim) = limit {
        patterns.into_iter().take(lim as usize).collect()
    } else {
        patterns
    };

    let mut result = Vec::new();
    for pattern in patterns {
        let pattern_data: Value =
            serde_json::from_str(&pattern.pattern_data).unwrap_or_else(|_| json!(null));

        result.push(json!({
            "id": pattern.id,
            "pattern_type": pattern.pattern_type,
            "pattern_data": pattern_data,
            "context": pattern.context,
            "frequency": pattern.frequency,
            "last_used": pattern.last_used.map(|d| d.to_string()),
            "success_rate": pattern.success_rate,
            "is_important": pattern.is_important,
            "created_at": pattern.created_at.map(|d| d.to_string()),
        }));
    }

    Ok(result)
}

#[portal_rpc_macro::rpc]
pub async fn get_recent_events(
    // None: every stored event, newest first (the Activity tab pages them itself).
    limit: Option<u64>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<Value>, String> {
    use crate::domains::learning::repositories::LearningEventRepository;

    let db = db_manager.get_connection();
    let events = LearningEventRepository::get_recent(db, limit.unwrap_or(u64::MAX))
        .await
        .map_err(|e| format!("Failed to get events: {}", e))?;

    let mut result = Vec::new();
    for event in events {
        let event_data: Value =
            serde_json::from_str(&event.event_data).unwrap_or_else(|_| json!(null));

        result.push(json!({
            "id": event.id,
            "event_type": event.event_type,
            "event_data": event_data,
            "outcome": event.outcome,
            "context": event.context,
            "created_at": event.created_at.map(|d| d.to_string()),
        }));
    }

    Ok(result)
}

#[portal_rpc_macro::rpc]
pub async fn get_all_preferences(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<Value>, String> {
    use crate::domains::learning::repositories::UserPreferenceRepository;

    let db = db_manager.get_connection();
    let preferences = UserPreferenceRepository::get_all(db)
        .await
        .map_err(|e| format!("Failed to get preferences: {}", e))?;

    let mut result = Vec::new();
    for pref in preferences {
        let preference_value: Value =
            serde_json::from_str(&pref.preference_value).unwrap_or_else(|_| json!(null));

        result.push(json!({
            "id": pref.id,
            "preference_type": pref.preference_type,
            "context": pref.context,
            "preference_value": preference_value,
            "confidence": pref.confidence,
            "learned_from": pref.learned_from,
            "is_important": pref.is_important,
            "created_at": pref.created_at.map(|d| d.to_string()),
            "updated_at": pref.updated_at.map(|d| d.to_string()),
        }));
    }

    Ok(result)
}

#[portal_rpc_macro::rpc]
pub async fn cleanup_learning_data(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Value, String> {
    let db = db_manager.get_connection();
    let memory_manager = MemoryManager::new();

    let stats = memory_manager
        .cleanup(db)
        .await
        .map_err(|e| format!("Failed to cleanup learning data: {}", e))?;

    Ok(serde_json::json!({
        "events_deleted": stats.events_deleted,
        "patterns_deleted": stats.patterns_deleted,
        "patterns_consolidated": stats.patterns_consolidated,
        "errors": stats.errors,
    }))
}

#[portal_rpc_macro::rpc]
pub async fn get_memory_stats(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Value, String> {
    let db = db_manager.get_connection();
    let memory_manager = MemoryManager::new();

    let stats = memory_manager
        .get_stats(db)
        .await
        .map_err(|e| format!("Failed to get memory stats: {}", e))?;

    Ok(serde_json::json!({
        "total_events": stats.total_events,
        "total_patterns": stats.total_patterns,
        "total_preferences": stats.total_preferences,
        "events_retention_days": stats.events_retention_days,
        "patterns_retention_days": stats.patterns_retention_days,
        "max_events": stats.max_events,
        "max_patterns_per_type": stats.max_patterns_per_type,
    }))
}

#[portal_rpc_macro::rpc]
pub async fn get_cleanup_preview(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Value, String> {
    let db = db_manager.get_connection();
    let memory_manager = MemoryManager::new();

    let preview = memory_manager
        .get_cleanup_preview(db)
        .await
        .map_err(|e| format!("Failed to get cleanup preview: {}", e))?;

    Ok(serde_json::json!({
        "events_to_delete": preview.events_to_delete,
        "patterns_to_delete": preview.patterns_to_delete,
        "events_over_limit": preview.events_over_limit,
    }))
}

/// Delete one learned item ("Forget this"). Returns how many activity entries went with it.
#[portal_rpc_macro::rpc]
pub async fn forget_learned_pattern(
    pattern_id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<u64, String> {
    let db = db_manager.get_connection();
    MemoryManager::new().forget_pattern(db, pattern_id).await
}

/// Delete everything Portal learned; the user's learning settings stay.
#[portal_rpc_macro::rpc]
pub async fn forget_all_learning(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Value, String> {
    let db = db_manager.get_connection();
    let stats = MemoryManager::new().forget_everything(db).await?;
    Ok(json!({
        "events_deleted": stats.events_deleted,
        "patterns_deleted": stats.patterns_deleted,
        "preferences_deleted": stats.preferences_deleted,
    }))
}

#[portal_rpc_macro::rpc]
pub async fn get_sync_learned_patterns(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<bool, String> {
    let db = db_manager.get_connection();
    LearningSettings::sync_includes_patterns(db).await
}

#[portal_rpc_macro::rpc]
pub async fn set_sync_learned_patterns(
    enabled: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();
    LearningSettings::set_sync_includes_patterns(db, enabled).await
}

#[portal_rpc_macro::rpc]
pub async fn mark_pattern_important(
    pattern_id: i32,
    is_important: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    use crate::domains::learning::repositories::LearnedPatternRepository;

    let db = db_manager.get_connection();
    LearnedPatternRepository::mark_important(db, pattern_id, is_important)
        .await
        .map_err(|e| format!("Failed to mark pattern as important: {}", e))?;

    Ok(())
}
