use crate::domains::learning::services::confidence::{
    confidence, mirrored_success_rate, OBSERVATIONS_TO_ACTIVATE, PENDING_TTL_DAYS, RETIRE_BELOW,
};
use crate::entities::learned_pattern;
use crate::entities::learned_pattern::{ActiveModel, Entity, Model};
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait, QueryFilter,
    QueryOrder, Set,
};
use sha2::{Digest, Sha256};

/// Lifecycle statuses, as stored. Spec §5.
pub const STATUS_PENDING: &str = "pending";
pub const STATUS_ACTIVE: &str = "active";
pub const STATUS_RETIRED: &str = "retired";

/// Scopes, as stored.
pub const SCOPE_PROJECT: &str = "project";
pub const SCOPE_GLOBAL: &str = "global";

/// SHA-256 of the pattern's JSON, hex: the identity the same instinct shares
/// across projects, and what promotion matches on.
pub fn pattern_hash(pattern_data: &str) -> String {
    hex::encode(Sha256::digest(pattern_data.as_bytes()))
}

/// Whole days between `then` and now, floored at 0 — a restored database can
/// carry timestamps ahead of the local clock.
fn days_since(then: Option<DateTime<FixedOffset>>) -> f64 {
    let Some(then) = then else {
        return 0.0;
    };
    let seconds = (Utc::now() - then.with_timezone(&Utc)).num_seconds();
    (seconds as f64 / 86_400.0).max(0.0)
}

pub struct LearnedPatternRepository;

impl LearnedPatternRepository {
    /// Get all learned patterns
    pub async fn get_all(db: &DatabaseConnection) -> Result<Vec<Model>, sea_orm::DbErr> {
        Entity::find()
            .order_by_desc(learned_pattern::Column::Frequency)
            .all(db)
            .await
    }

    /// Get pattern by ID
    pub async fn get_by_id(
        db: &DatabaseConnection,
        id: i32,
    ) -> Result<Option<Model>, sea_orm::DbErr> {
        Entity::find_by_id(id).one(db).await
    }

    /// Get patterns by type
    pub async fn get_by_type(
        db: &DatabaseConnection,
        pattern_type: &str,
    ) -> Result<Vec<Model>, sea_orm::DbErr> {
        Entity::find()
            .filter(learned_pattern::Column::PatternType.eq(pattern_type))
            .order_by_desc(learned_pattern::Column::Frequency)
            .all(db)
            .await
    }

    /// Get patterns by type and context
    pub async fn get_by_type_and_context(
        db: &DatabaseConnection,
        pattern_type: &str,
        context: Option<&str>,
    ) -> Result<Vec<Model>, sea_orm::DbErr> {
        let mut query =
            Entity::find().filter(learned_pattern::Column::PatternType.eq(pattern_type));

        if let Some(ctx) = context {
            query = query.filter(learned_pattern::Column::Context.eq(ctx));
        }

        query
            .order_by_desc(learned_pattern::Column::Frequency)
            .all(db)
            .await
    }

    /// Create a new learned pattern. A first sighting is `pending`, not active:
    /// it has one observation and no feedback, so it is stored but never
    /// prefilled until it recurs or the user accepts it.
    pub async fn create(
        db: &DatabaseConnection,
        pattern_type: String,
        pattern_data: String,
        context: Option<String>,
    ) -> Result<Model, sea_orm::DbErr> {
        Self::create_scoped(db, pattern_type, pattern_data, context, None).await
    }

    /// As `create`, with the project the pattern was observed in. `None` means
    /// origin unknown, which is what rows predating scoping carry.
    pub async fn create_scoped(
        db: &DatabaseConnection,
        pattern_type: String,
        pattern_data: String,
        context: Option<String>,
        project_id: Option<i32>,
    ) -> Result<Model, sea_orm::DbErr> {
        let now = Utc::now();
        let hash = pattern_hash(&pattern_data);

        let active_model = ActiveModel {
            pattern_type: Set(pattern_type),
            pattern_data: Set(pattern_data),
            context: Set(context),
            // `frequency` and `success_rate` are derived mirrors from here on.
            frequency: Set(1),
            last_used: Set(Some(now.into())),
            success_rate: Set(mirrored_success_rate(0, 0)),
            created_at: Set(Some(now.into())),
            status: Set(STATUS_PENDING.to_string()),
            confidence: Set(confidence(1, 0, 0, 0.0)),
            observed_count: Set(1),
            applied_count: Set(0),
            accepted_count: Set(0),
            scope: Set(SCOPE_PROJECT.to_string()),
            project_id: Set(project_id),
            pattern_hash: Set(hash),
            last_observed_at: Set(Some(now.into())),
            promoted_at: Set(None),
            expires_at: Set(Some((now + chrono::Duration::days(PENDING_TTL_DAYS)).into())),
            ..Default::default()
        };

        active_model.insert(db).await
    }

    /// One more sighting of a pattern already on the row. This moves
    /// `observed_count` only: it is evidence that the situation recurs, not
    /// evidence that the suggestion was any good, and keeping the two apart is
    /// what makes `accepted / applied` mean something.
    pub async fn record_observation(
        db: &DatabaseConnection,
        id: i32,
    ) -> Result<Model, sea_orm::DbErr> {
        let model = Self::require(db, id).await?;
        let observed = model.observed_count + 1;
        let (applied, accepted) = (model.applied_count, model.accepted_count);

        // Enough sightings promotes it out of pending on its own, and then there
        // is no prune deadline left to carry.
        let activate = model.status == STATUS_PENDING && observed >= OBSERVATIONS_TO_ACTIVATE;

        let now = Utc::now();
        let mut active: ActiveModel = model.into();
        active.observed_count = Set(observed);
        active.last_observed_at = Set(Some(now.into()));
        active.frequency = Set(observed);
        active.confidence = Set(confidence(
            observed as i64,
            applied as i64,
            accepted as i64,
            0.0,
        ));
        if activate {
            active.status = Set(STATUS_ACTIVE.to_string());
            active.expires_at = Set(None);
        }

        active.update(db).await
    }

    /// The user was offered this pattern, and either kept it or did not.
    /// `applied` false records a sighting that was never put in front of anyone,
    /// which leaves the ratio alone.
    pub async fn record_feedback(
        db: &DatabaseConnection,
        id: i32,
        applied: bool,
        accepted: bool,
    ) -> Result<Model, sea_orm::DbErr> {
        let model = Self::require(db, id).await?;

        let observed = model.observed_count;
        let applied_count = model.applied_count + i32::from(applied);
        let accepted_count = model.accepted_count + i32::from(accepted);
        let age = days_since(model.last_observed_at);

        let new_confidence = confidence(
            observed as i64,
            applied_count as i64,
            accepted_count as i64,
            age,
        );

        // An explicit accept settles a pending pattern immediately — the user has
        // said more with one click than three sightings do. A rejection that
        // takes an active pattern below the floor retires it, but the row stays:
        // it is evidence *against* the pattern, and re-learning it from scratch
        // would throw that away.
        let status = if model.status == STATUS_PENDING && accepted {
            STATUS_ACTIVE.to_string()
        } else if model.status == STATUS_ACTIVE && !accepted && new_confidence < RETIRE_BELOW {
            STATUS_RETIRED.to_string()
        } else {
            model.status.clone()
        };
        let clear_deadline = status == STATUS_ACTIVE;

        let mut active: ActiveModel = model.into();
        active.applied_count = Set(applied_count);
        active.accepted_count = Set(accepted_count);
        active.confidence = Set(new_confidence);
        active.success_rate = Set(mirrored_success_rate(
            applied_count as i64,
            accepted_count as i64,
        ));
        active.last_used = Set(Some(Utc::now().into()));
        active.status = Set(status);
        if clear_deadline {
            active.expires_at = Set(None);
        }

        active.update(db).await
    }

    /// Set the lifecycle status by hand (the dashboard's retire / reinstate).
    pub async fn set_status(
        db: &DatabaseConnection,
        id: i32,
        status: &str,
    ) -> Result<Model, sea_orm::DbErr> {
        if ![STATUS_PENDING, STATUS_ACTIVE, STATUS_RETIRED].contains(&status) {
            return Err(sea_orm::DbErr::Custom(format!(
                "Unknown pattern status {status:?}"
            )));
        }

        let mut active: ActiveModel = Self::require(db, id).await?.into();
        active.status = Set(status.to_string());
        if status == STATUS_ACTIVE {
            active.expires_at = Set(None);
        }
        active.update(db).await
    }

    async fn require(db: &DatabaseConnection, id: i32) -> Result<Model, sea_orm::DbErr> {
        Entity::find_by_id(id)
            .one(db)
            .await?
            .ok_or_else(|| sea_orm::DbErr::Custom(format!("Pattern with id {} not found", id)))
    }

    /// Delete a pattern
    pub async fn delete<C: ConnectionTrait>(db: &C, id: i32) -> Result<(), sea_orm::DbErr> {
        Entity::delete_by_id(id).exec(db).await?;
        Ok(())
    }

    /// Delete every pattern, protected ones included. Returns how many went.
    pub async fn delete_all<C: ConnectionTrait>(db: &C) -> Result<u64, sea_orm::DbErr> {
        Ok(Entity::delete_many().exec(db).await?.rows_affected)
    }

    /// Find or create pattern by matching pattern_data.
    ///
    /// The bool is true when the row was just created. Callers need it:
    /// a fresh row already counts its first observation, and the old code read
    /// `frequency == 1` to mean "just created", which is also what a row looked
    /// like on its second, third and hundredth sighting.
    pub async fn find_or_create(
        db: &DatabaseConnection,
        pattern_type: String,
        pattern_data: String,
        context: Option<String>,
    ) -> Result<(Model, bool), sea_orm::DbErr> {
        // Try to find existing pattern
        let mut query = Entity::find()
            .filter(learned_pattern::Column::PatternType.eq(&pattern_type))
            .filter(learned_pattern::Column::PatternData.eq(&pattern_data));

        if let Some(ctx) = context.as_ref() {
            query = query.filter(learned_pattern::Column::Context.eq(ctx));
        }

        let existing = query.one(db).await?;

        if let Some(pattern) = existing {
            Ok((pattern, false))
        } else {
            Self::create(db, pattern_type, pattern_data, context)
                .await
                .map(|created| (created, true))
        }
    }

    /// Mark pattern as important (never auto-delete)
    pub async fn mark_important(
        db: &DatabaseConnection,
        id: i32,
        is_important: bool,
    ) -> Result<Model, sea_orm::DbErr> {
        let mut active_model: ActiveModel = Entity::find_by_id(id)
            .one(db)
            .await?
            .ok_or_else(|| sea_orm::DbErr::Custom(format!("Pattern with id {} not found", id)))?
            .into();

        active_model.is_important = Set(is_important);
        active_model.update(db).await
    }
}
