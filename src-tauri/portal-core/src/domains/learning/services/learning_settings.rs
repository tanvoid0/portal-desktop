//! The user's own Learning settings. They live in `user_preferences` next to what Portal
//! learned, so everything that lists "learned preferences" must skip [`SETTING_PREFERENCES`].
//!
//! Every write to the learning store reads [`LearningSettings::ensure_enabled`] first, so
//! "Learning is off" holds for any caller (the UI, a script on the rpc surface, an agent),
//! not only for the frontend collector that checks the same flag before it calls in.

use crate::domains::learning::repositories::UserPreferenceRepository;
use crate::log_warn;
use sea_orm::DatabaseConnection;
use serde_json::{json, Value};

/// Context every setting row is saved under.
pub const GLOBAL: &str = "global";
pub const ML_ENABLED: &str = "ml_enabled";
pub const ML_INTENSITY: &str = "ml_intensity";
/// Whether the Online sync backup carries `learned_patterns` (default: it does not).
pub const SYNC_LEARNED_PATTERNS: &str = "sync_learned_patterns";

/// `user_preferences` rows that are the user's own settings, not something Portal learned.
pub const SETTING_PREFERENCES: &[&str] = &[ML_ENABLED, ML_INTENSITY, SYNC_LEARNED_PATTERNS];

/// What a write is refused with while Learning is off. Callers match on this text to tell
/// the setting working from a real failure (like "Vault is locked"). Do not reword it.
pub const LEARNING_OFF_MESSAGE: &str = "Learning is turned off, so nothing was recorded";

pub struct LearningSettings;

impl LearningSettings {
    /// The saved boolean under `{"enabled": bool}` for `preference_type`, or `None` when the
    /// row is missing or holds no boolean. A row that cannot be read or parsed is an error.
    async fn read_flag(
        db: &DatabaseConnection,
        preference_type: &str,
    ) -> Result<Option<bool>, String> {
        let row =
            UserPreferenceRepository::get_by_type_and_context(db, preference_type, Some(GLOBAL))
                .await
                .map_err(|e| format!("Failed to read the {preference_type} setting: {e}"))?;
        let Some(row) = row else { return Ok(None) };
        let value: Value = serde_json::from_str(&row.preference_value)
            .map_err(|e| format!("Failed to parse the {preference_type} setting: {e}"))?;
        Ok(value.get("enabled").and_then(Value::as_bool))
    }

    async fn write_flag(
        db: &DatabaseConnection,
        preference_type: &str,
        enabled: bool,
    ) -> Result<(), String> {
        Self::save(db, preference_type, json!({ "enabled": enabled })).await
    }

    /// Save one of the user's settings. Not a learning write, so it is never refused
    /// while Learning is off (switching it back on has to work).
    pub async fn save(
        db: &DatabaseConnection,
        preference_type: &str,
        value: Value,
    ) -> Result<(), String> {
        let value = serde_json::to_string(&value)
            .map_err(|e| format!("Failed to serialize the {preference_type} setting: {e}"))?;
        UserPreferenceRepository::find_or_create(
            db,
            preference_type.to_string(),
            Some(GLOBAL.to_string()),
            value,
            0.9,
            Some("user_setting".to_string()),
        )
        .await
        .map_err(|e| format!("Failed to save the {preference_type} setting: {e}"))?;
        Ok(())
    }

    /// Whether Portal may record. On until the user turns it off.
    pub async fn is_enabled(db: &DatabaseConnection) -> Result<bool, String> {
        Ok(Self::read_flag(db, ML_ENABLED).await?.unwrap_or(true))
    }

    pub async fn set_enabled(db: &DatabaseConnection, enabled: bool) -> Result<(), String> {
        Self::write_flag(db, ML_ENABLED, enabled).await
    }

    /// The gate for every write to the learning store. Fails closed like the frontend
    /// collector: Off, or a setting that cannot be read, both refuse (the second is logged).
    pub async fn ensure_enabled(db: &DatabaseConnection) -> Result<(), String> {
        match Self::is_enabled(db).await {
            Ok(true) => Ok(()),
            Ok(false) => Err(LEARNING_OFF_MESSAGE.to_string()),
            Err(e) => {
                log_warn!("Learning", "Could not read the learning setting: {}", e);
                Err(format!(
                    "Could not read the learning setting, so nothing was recorded: {e}"
                ))
            }
        }
    }

    /// Whether the Online sync backup includes what Portal learned. Off until the user
    /// turns it on.
    pub async fn sync_includes_patterns(db: &DatabaseConnection) -> Result<bool, String> {
        Ok(Self::read_flag(db, SYNC_LEARNED_PATTERNS)
            .await?
            .unwrap_or(false))
    }

    pub async fn set_sync_includes_patterns(
        db: &DatabaseConnection,
        enabled: bool,
    ) -> Result<(), String> {
        Self::write_flag(db, SYNC_LEARNED_PATTERNS, enabled).await
    }
}
