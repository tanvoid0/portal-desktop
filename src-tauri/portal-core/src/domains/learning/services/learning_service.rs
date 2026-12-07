use crate::domains::learning::repositories::{
    LearnedPatternRepository, LearningEventRepository, UserPreferenceRepository,
};
use crate::domains::learning::services::{LearningSettings, MLIntensity, MLIntensityManager};
use crate::utils::logger::redact_credentials;
use sea_orm::DatabaseConnection;
use serde_json::{json, Value};
// FUTURE: PreferenceEngine is imported directly for now, will be re-exported when advanced learning features are fully implemented
use crate::domains::learning::services::preference_engine::PreferenceEngine;

/// The UI matches on "looks like it holds a password or token" to tell this deliberate
/// skip from a real failure. Do not reword it.
const CREDENTIAL_MESSAGE: &str = "Not recorded: it looks like it holds a password or token";

/// Refuse data that looks like it holds a credential: nothing of it is stored, not even a
/// masked copy. Best effort, by the log's redaction rules. Each string is checked on its own
/// and again behind its key, since `{"password": …}` only shows with it. Not the serialized
/// JSON: its escaping hides quoted values and its punctuation reads as one.
fn ensure_no_credential(data: &Value) -> Result<(), String> {
    fn found(text: &str) -> bool {
        redact_credentials(text) != text
    }
    fn in_value(key: Option<&str>, value: &Value) -> bool {
        match value {
            Value::String(text) => {
                found(text) || key.is_some_and(|key| found(&format!("{key}={text}")))
            }
            Value::Array(items) => items.iter().any(|item| in_value(key, item)),
            Value::Object(fields) => fields.iter().any(|(k, v)| in_value(Some(k), v)),
            _ => false,
        }
    }
    if in_value(None, data) {
        return Err(CREDENTIAL_MESSAGE.to_string());
    }
    Ok(())
}

/// Core learning orchestrator
pub struct LearningService {
    intensity_manager: MLIntensityManager,
}

impl LearningService {
    pub fn new(intensity: MLIntensity) -> Self {
        Self {
            intensity_manager: MLIntensityManager::new(intensity),
        }
    }

    pub fn with_default() -> Self {
        Self {
            intensity_manager: MLIntensityManager::with_default(),
        }
    }

    /// Intensity encoded in the saved `ml_intensity` preference (`{"intensity": "light"}`).
    /// Missing or malformed values fall back to the default.
    pub fn intensity_from_preference(value: Option<&Value>) -> MLIntensity {
        value
            .and_then(|v| v.get("intensity"))
            .and_then(|v| v.as_str())
            .map(MLIntensity::from_str)
            .unwrap_or_else(MLIntensity::default)
    }

    /// Build a service using the intensity the user saved in settings.
    /// A read failure falls back to the default rather than blocking learning.
    pub async fn with_saved_intensity(db: &DatabaseConnection) -> Self {
        let saved = match UserPreferenceRepository::get_by_type_and_context(
            db,
            "ml_intensity",
            Some("global"),
        )
        .await
        {
            Ok(Some(pref)) => serde_json::from_str::<Value>(&pref.preference_value).ok(),
            _ => None,
        };
        Self::new(Self::intensity_from_preference(saved.as_ref()))
    }

    fn should_analyze_pattern(&self, pattern_type: &str) -> bool {
        self.intensity_manager.should_analyze_pattern(pattern_type)
    }

    fn max_patterns_per_context(&self) -> usize {
        self.intensity_manager
            .get_intensity()
            .max_patterns_per_context()
    }

    /// Record a learning event
    pub async fn record_event(
        &self,
        db: &DatabaseConnection,
        event_type: String,
        event_data: Value,
        outcome: Option<String>,
        context: Option<String>,
    ) -> Result<i32, String> {
        LearningSettings::ensure_enabled(db).await?;
        ensure_no_credential(&event_data)?;
        let event = LearningEventRepository::create(
            db,
            event_type,
            serde_json::to_string(&event_data)
                .map_err(|e| format!("Failed to serialize event data: {}", e))?,
            outcome,
            context,
        )
        .await
        .map_err(|e| format!("Failed to create learning event: {}", e))?;

        Ok(event.id)
    }

    /// Learn a pattern from user behavior
    pub async fn learn_pattern(
        &self,
        db: &DatabaseConnection,
        pattern_type: String,
        pattern_data: Value,
        context: Option<String>,
    ) -> Result<i32, String> {
        LearningSettings::ensure_enabled(db).await?;
        if !self.should_analyze_pattern(&pattern_type) {
            // The UI matches on this exact text to tell a deliberate skip from a
            // real failure (like "Vault is locked"). Do not reword it.
            return Err("Pattern type not analyzed at current intensity level".to_string());
        }
        ensure_no_credential(&pattern_data)?;

        let pattern_str = serde_json::to_string(&pattern_data)
            .map_err(|e| format!("Failed to serialize pattern data: {}", e))?;

        let (pattern, created) =
            LearnedPatternRepository::find_or_create(db, pattern_type, pattern_str, context)
                .await
                .map_err(|e| format!("Failed to create pattern: {}", e))?;

        // A freshly created row already counts its first observation. Anything
        // else is a repeat sighting and must count.
        //
        // This used to branch on `frequency == 1`, which is what a brand-new row
        // looks like — and also what every row looked like on its second,
        // third and hundredth observation, because the branch that would have
        // moved the counter was the one being skipped. Frequency never left 1
        // through this path.
        if created {
            return Ok(pattern.id);
        }

        let updated = LearnedPatternRepository::record_observation(db, pattern.id)
            .await
            .map_err(|e| format!("Failed to record pattern observation: {}", e))?;
        Ok(updated.id)
    }

    /// Record pattern success/failure
    pub async fn record_pattern_outcome(
        &self,
        db: &DatabaseConnection,
        pattern_id: i32,
        success: bool,
    ) -> Result<(), String> {
        LearningSettings::ensure_enabled(db).await?;
        // The outcome of an offer: it was put to the user (applied), and they
        // either kept it or did not (accepted). Observation counts are a
        // separate tally, so this no longer moves the ratio's denominator twice.
        LearnedPatternRepository::record_feedback(db, pattern_id, true, success)
            .await
            .map_err(|e| format!("Failed to update pattern outcome: {}", e))?;
        Ok(())
    }

    /// Get suggestions based on context
    /// Uses pattern matching to rank and filter suggestions
    pub async fn get_suggestions(
        &self,
        db: &DatabaseConnection,
        pattern_type: &str,
        context: Option<&str>,
    ) -> Result<Vec<Value>, String> {
        let patterns = LearnedPatternRepository::get_by_type_and_context(db, pattern_type, context)
            .await
            .map_err(|e| format!("Failed to get patterns: {}", e))?;

        // Use pattern matcher to score and rank patterns
        let mut scored_patterns: Vec<(f64, _)> = patterns
            .iter()
            .map(|pattern| {
                // Calculate score: frequency * success_rate with context matching bonus
                let base_score = pattern.frequency as f64 * pattern.success_rate;

                // Context matching bonus (higher score for exact context match)
                let context_bonus = if let (Some(ctx), Some(pattern_ctx)) =
                    (context, &pattern.context)
                {
                    if ctx == pattern_ctx.as_str() {
                        1.5 // Exact match
                    } else if pattern_ctx.starts_with(ctx) || ctx.starts_with(pattern_ctx.as_str())
                    {
                        1.2 // Partial match
                    } else {
                        1.0
                    }
                } else {
                    1.0
                };

                let final_score = base_score * context_bonus;
                (final_score, pattern)
            })
            .collect();

        // Sort by score (highest first)
        scored_patterns.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        let max_patterns = self.max_patterns_per_context();
        let top_patterns: Vec<_> = scored_patterns
            .into_iter()
            .take(max_patterns)
            .map(|(_, pattern)| pattern.clone())
            .collect();

        let mut suggestions = Vec::new();
        for pattern in top_patterns {
            if let Ok(data) = serde_json::from_str::<Value>(&pattern.pattern_data) {
                suggestions.push(json!({
                    "pattern_id": pattern.id,
                    "pattern_data": data,
                    "frequency": pattern.frequency,
                    "success_rate": pattern.success_rate,
                    "context": pattern.context,
                }));
            }
        }

        Ok(suggestions)
    }

    /// Learn user preference. Not for the user's own settings: those go through
    /// [`LearningSettings`], which is never refused while Learning is off.
    /// Uses preference engine to calculate confidence based on context and frequency
    pub async fn learn_preference(
        &self,
        db: &DatabaseConnection,
        preference_type: String,
        context: Option<String>,
        preference_value: Value,
        learned_from: Option<String>,
    ) -> Result<i32, String> {
        LearningSettings::ensure_enabled(db).await?;
        ensure_no_credential(&preference_value)?;
        let value_str = serde_json::to_string(&preference_value)
            .map_err(|e| format!("Failed to serialize preference value: {}", e))?;

        // Calculate initial confidence using preference engine
        // Check if preference already exists to aggregate
        let existing_pref = UserPreferenceRepository::get_by_type_and_context(
            db,
            &preference_type,
            context.as_deref(),
        )
        .await
        .map_err(|e| format!("Failed to check existing preference: {}", e))?;

        let confidence = if let Some(existing) = existing_pref {
            // Check if the values match - if they do, increase confidence; if not, decrease
            let existing_value: Value =
                serde_json::from_str(&existing.preference_value).unwrap_or_else(|_| json!(null));

            let values_match = existing_value == preference_value;

            if values_match {
                // Same value: increase confidence (capped at 1.0)
                PreferenceEngine::update_confidence_from_feedback(existing.confidence, true)
            } else {
                // Different value: decrease confidence
                // This means user preference changed, so lower confidence
                (existing.confidence * 0.8).max(0.3)
            }
        } else {
            // New preference: start with base confidence based on source
            match learned_from.as_deref() {
                Some("user_selection") => 0.8, // High confidence for explicit user choices
                Some("pattern_analysis") => 0.6, // Medium for inferred patterns
                Some("user_setting") => 0.9,   // Very high for explicit settings
                _ => 0.5,                      // Default for unknown sources
            }
        };

        let preference = UserPreferenceRepository::find_or_create(
            db,
            preference_type,
            context,
            value_str,
            confidence,
            learned_from,
        )
        .await
        .map_err(|e| format!("Failed to create preference: {}", e))?;

        Ok(preference.id)
    }

    /// Get user preference
    pub async fn get_preference(
        &self,
        db: &DatabaseConnection,
        preference_type: &str,
        context: Option<&str>,
    ) -> Result<Option<Value>, String> {
        let preference =
            UserPreferenceRepository::get_by_type_and_context(db, preference_type, context)
                .await
                .map_err(|e| format!("Failed to get preference: {}", e))?;

        if let Some(pref) = preference {
            let value: Value = serde_json::from_str(&pref.preference_value)
                .map_err(|e| format!("Failed to parse preference value: {}", e))?;
            Ok(Some(value))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn analyzes(pref: Option<Value>, kind: &str) -> bool {
        let svc = LearningService::new(LearningService::intensity_from_preference(pref.as_ref()));
        svc.should_analyze_pattern(kind)
    }

    #[test]
    fn saved_intensity_gates_patterns() {
        assert!(!analyzes(Some(json!({"intensity": "light"})), "config"));
        assert!(analyzes(Some(json!({"intensity": "light"})), "workflow"));
        assert!(!analyzes(Some(json!({"intensity": "fast"})), "workflow"));
        assert!(analyzes(Some(json!({"intensity": "deep"})), "code"));
    }

    #[test]
    fn missing_or_bad_preference_is_medium() {
        assert!(analyzes(None, "config"));
        assert!(analyzes(Some(json!({"intensity": 5})), "config"));
        assert!(!analyzes(None, "code"));
    }

    // The gate: Off means off for every caller of the service, not only the frontend.

    use crate::database::DatabaseManager;
    use crate::domains::learning::services::learning_settings::{
        LEARNING_OFF_MESSAGE, ML_ENABLED, ML_INTENSITY,
    };
    use crate::domains::learning::services::LearningSettings;

    async fn temp_db() -> (DatabaseManager, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = DatabaseManager::new(dir.path().to_path_buf())
            .await
            .unwrap();
        (db, dir)
    }

    async fn learn(svc: &LearningService, db: &DatabaseConnection) -> Result<i32, String> {
        svc.learn_pattern(db, "command".into(), json!({"command": "ls"}), None)
            .await
    }

    async fn stored(db: &DatabaseConnection) -> (usize, usize, usize) {
        (
            LearnedPatternRepository::get_all(db).await.unwrap().len(),
            LearningEventRepository::get_all(db).await.unwrap().len(),
            UserPreferenceRepository::get_by_type(db, "sdk_version")
                .await
                .unwrap()
                .len(),
        )
    }

    #[tokio::test]
    async fn learning_is_on_until_the_user_turns_it_off() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        assert!(LearningSettings::is_enabled(db).await.unwrap());
        assert!(learn(&LearningService::with_default(), db).await.is_ok());
        assert_eq!(stored(db).await.0, 1);
    }

    #[tokio::test]
    async fn off_refuses_every_learning_write_and_stores_nothing() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let svc = LearningService::with_default();
        LearningSettings::set_enabled(db, false).await.unwrap();

        let refused = |r: Result<_, String>| {
            assert_eq!(r.map(|_: i32| ()), Err(LEARNING_OFF_MESSAGE.to_string()))
        };
        refused(learn(&svc, db).await);
        refused(
            svc.record_event(
                db,
                "command_executed".into(),
                json!({"command": "ls"}),
                None,
                None,
            )
            .await,
        );
        refused(
            svc.learn_preference(
                db,
                "sdk_version".into(),
                None,
                json!({"version": "1"}),
                Some("user_selection".into()),
            )
            .await,
        );
        assert_eq!(
            svc.record_pattern_outcome(db, 1, true).await,
            Err(LEARNING_OFF_MESSAGE.to_string())
        );
        assert_eq!(stored(db).await, (0, 0, 0));
    }

    #[tokio::test]
    async fn repeat_observations_of_one_pattern_count() {
        // The bug: learn_pattern branched on `frequency == 1` to mean "just
        // created". A row created on its first sighting sits at 1, so the
        // second, third and hundredth sighting all took the early return and
        // frequency never moved. Spec §1.1.
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let svc = LearningService::with_default();

        let first = learn(&svc, db).await.unwrap();
        for _ in 0..4 {
            assert_eq!(learn(&svc, db).await.unwrap(), first, "same row every time");
        }

        // One row, five sightings.
        assert_eq!(stored(db).await.0, 1);
        let row = LearnedPatternRepository::get_by_id(db, first)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((row.observed_count, row.frequency), (5, 5));

        // Sightings alone were never offered to anyone, so the acceptance ratio
        // has no evidence in it either way.
        assert_eq!((row.applied_count, row.accepted_count), (0, 0));

        // Three sightings take it out of pending without anyone clicking
        // anything, and then there is no prune deadline left to carry.
        assert_eq!(row.status, "active");
        assert!(row.expires_at.is_none());
        assert!(row.last_observed_at.is_some());
        assert!(!row.pattern_hash.is_empty());
    }

    #[tokio::test]
    async fn a_first_sighting_is_pending_and_not_yet_trusted() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let id = learn(&LearningService::with_default(), db).await.unwrap();

        let row = LearnedPatternRepository::get_by_id(db, id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((row.status.as_str(), row.observed_count), ("pending", 1));
        assert_eq!(row.scope, "project");
        // Unknown origin until a caller passes one in.
        assert_eq!(row.project_id, None);
        // A prune deadline, since nothing has recurred yet.
        assert!(row.expires_at.is_some());
        // Not prefill-worthy off one sighting: that is the whole point of the
        // prior replacing the old success_rate default of 1.0.
        assert!(!crate::domains::learning::services::band(row.confidence).may_prefill());
    }

    #[tokio::test]
    async fn off_leaves_what_was_already_learned_untouched_and_on_resumes() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let svc = LearningService::with_default();
        let id = learn(&svc, db).await.unwrap();

        LearningSettings::set_enabled(db, false).await.unwrap();
        assert!(svc.record_pattern_outcome(db, id, false).await.is_err());
        assert!(learn(&svc, db).await.is_err());
        let row = LearnedPatternRepository::get_by_id(db, id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((row.frequency, row.success_rate), (1, 1.0));

        // Switching it back on has to work while it is off: settings are not learning writes.
        LearningSettings::set_enabled(db, true).await.unwrap();
        assert!(svc.record_pattern_outcome(db, id, true).await.is_ok());

        // An outcome moves the acceptance counters, not the sighting count. This
        // assertion used to read `frequency == 2` off one observation and one
        // outcome, which is the conflation migration 000059 unpicks: `frequency`
        // now mirrors `observed_count` alone, so a ratio built on it means
        // something.
        let row = LearnedPatternRepository::get_by_id(db, id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            (row.frequency, row.observed_count),
            (1, 1),
            "an offer the user kept is not another sighting"
        );
        assert_eq!((row.applied_count, row.accepted_count), (1, 1));
        assert_eq!(row.success_rate, 1.0);
    }

    #[tokio::test]
    async fn a_setting_that_cannot_be_read_fails_closed() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        UserPreferenceRepository::create(
            db,
            ML_ENABLED.into(),
            Some("global".into()),
            "not json".into(),
            0.9,
            None,
        )
        .await
        .unwrap();

        let err = learn(&LearningService::with_default(), db)
            .await
            .unwrap_err();
        assert!(err.contains("Could not read the learning setting"), "{err}");
        assert_eq!(stored(db).await, (0, 0, 0));
    }

    // The credential filter. None of these values is real.

    #[tokio::test]
    async fn commands_holding_a_credential_are_not_stored() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let svc = LearningService::with_default();
        // Built here so no key-shaped literal sits in the source.
        let key = format!("ghp_{}", "b2".repeat(18));
        let shapes = [
            format!("export GITHUB_TOKEN={key}"),
            format!("echo {key} | gh auth login --with-token"),
            "export AWS_SECRET_ACCESS_KEY=notarealvalue0".into(),
            "DEPLOY_KEY=notarealvalue0 ./deploy.sh".into(),
            "$env:API_KEY = \"notarealvalue0\"".into(),
            "PGPASSWORD=hunter22 psql -h db".into(),
            "set DB_PWD=hunter22".into(),
            "mysql -uroot -pS3cret".into(),
            "mysqldump -u root -pS3cret shop".into(),
            "psql postgres://admin:hunter22@db:5432/shop".into(),
            "git clone https://me:hunter22@example.com/repo.git".into(),
            "curl -H \"Authorization: token abc123def456\" https://example.com".into(),
            "curl -H 'Authorization: Basic dXNlcjpwYXNz' https://example.com".into(),
            "curl -H 'Authorization: abc123def456abc123' https://example.com".into(),
            "curl -u admin:hunter22 https://example.com".into(),
            "docker login -u me -p hunter22".into(),
            "sshpass -p hunter22 ssh me@host".into(),
            "redis-cli -a hunter22 ping".into(),
            "deploy --password hunter22".into(),
            "deploy --api-key=notarealvalue0".into(),
            "Connect-Thing -Token notarealvalue0".into(),
            "npm config set //registry.npmjs.org/:_authToken notarealvalue0".into(),
            "aws configure set aws_secret_access_key notarealvalue0".into(),
            "ConvertTo-SecureString \"hunter22\" -AsPlainText -Force".into(),
            "export DB_PASS=hunter22".into(),
            "export db_pass=hunter22".into(),
            "PGPASS=hunter22".into(),
            "$env:DB_PASS = \"hunter22\"".into(),
            "docker run -e DB_PASS=hunter22 img".into(),
            "curl -su bob:hunter22".into(),
            "curl -sSu bob:hunter22".into(),
            "Connect-Thing -Pass hunter22".into(),
            "plink -pw hunter22".into(),
            "7z a -phunter22".into(),
            "zip -P hunter22".into(),
            "openssl rsa -passin pass:hunter22".into(),
            "smbclient -U bob%hunter22".into(),
            "ssh-keygen -N hunter22".into(),
        ];
        for command in shapes {
            let data = json!({ "command": command });
            assert_eq!(
                svc.learn_pattern(db, "command".into(), data.clone(), None)
                    .await,
                Err(CREDENTIAL_MESSAGE.to_string()),
                "learned: {command}"
            );
            assert_eq!(
                svc.record_event(db, "command_executed".into(), data, None, None)
                    .await,
                Err(CREDENTIAL_MESSAGE.to_string()),
                "recorded: {command}"
            );
        }
        // A secret under its own key, and a preference, are caught the same way.
        let by_key = json!({ "password": "hunter22" });
        assert!(svc
            .learn_preference(db, "sdk_version".into(), None, by_key, None)
            .await
            .is_err());
        assert_eq!(stored(db).await, (0, 0, 0));
    }

    #[tokio::test]
    async fn ordinary_commands_are_still_learned() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        let svc = LearningService::with_default();
        let commands = [
            "mkdir -p src",
            "git log -p",
            "ssh -p 22 host",
            "docker run -p 8080:80 nginx",
            "mysql -u root -p",
            "mysql -h db -P 3306 -u root -p shop",
            "cargo test -p portal-core",
            "cp -rp a b",
            "echo $GITHUB_TOKEN",
            "export PATH=$HOME/bin:$PATH",
            "curl -H \"Authorization: Bearer $TOKEN\" https://example.com",
            "curl -u admin https://example.com:8443/v1",
            "docker login --password-stdin registry.example.com",
            "gh auth login --with-token < token.txt",
            "git commit -m \"fix token refresh\"",
            "git config --global credential.helper store",
            "grep -rn password src",
            "kubectl get secrets -n prod",
            "redis-cli -n 1 ping",
            "grep -P 'a+' file",
            "docker run -e PASSTHROUGH=1 img",
            "unzip -p a.zip readme.txt",
            "ssh-keygen -t ed25519 -N \"\" -f key",
        ];
        for command in commands {
            let data = json!({ "command": command });
            let learned = svc
                .learn_pattern(db, "command".into(), data.clone(), None)
                .await;
            assert!(learned.is_ok(), "{command}: {learned:?}");
            svc.record_event(db, "command_executed".into(), data, None, None)
                .await
                .unwrap();
        }
        assert_eq!(stored(db).await, (commands.len(), commands.len(), 0));
    }

    #[tokio::test]
    async fn the_level_can_be_saved_while_learning_is_off() {
        let (mgr, _dir) = temp_db().await;
        let db = mgr.get_connection();
        LearningSettings::set_enabled(db, false).await.unwrap();
        LearningSettings::save(db, ML_INTENSITY, json!({"intensity": "deep"}))
            .await
            .unwrap();
        let saved = LearningService::with_saved_intensity(db).await;
        assert!(saved.should_analyze_pattern("code"));
    }
}
