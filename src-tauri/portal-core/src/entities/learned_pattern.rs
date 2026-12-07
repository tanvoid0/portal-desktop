use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "learned_patterns")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub pattern_type: String, // 'command', 'workflow', 'config', 'framework', 'code'
    pub pattern_data: String, // JSON string containing pattern data
    pub context: Option<String>, // Project type, framework, etc.
    #[sea_orm(default_value = 1)]
    pub frequency: i32,
    pub last_used: Option<DateTimeWithTimeZone>,
    #[sea_orm(default_value = 1.0)]
    pub success_rate: f64,
    #[sea_orm(default_value = false)]
    pub is_important: bool, // User-marked important patterns are never auto-deleted
    pub created_at: Option<DateTimeWithTimeZone>,

    // Instinct lifecycle (migration 000059, spec docs/development/INSTINCT_LIFECYCLE_PLAN.md).
    // `frequency` and `success_rate` above stay as derived mirrors of `observed_count` and
    // `accepted_count / applied_count`, so the existing prefill and dashboard reads keep working.
    /// `pending` | `active` | `retired`.
    #[sea_orm(default_value = "pending")]
    pub status: String,
    /// Derived, never set by hand: `confidence::confidence()` recomputes it on every write.
    #[sea_orm(default_value = 0.5)]
    pub confidence: f64,
    /// Times the pattern was seen.
    #[sea_orm(default_value = 0)]
    pub observed_count: i32,
    /// Times it was offered to the user.
    #[sea_orm(default_value = 0)]
    pub applied_count: i32,
    /// Times the user kept what was offered.
    #[sea_orm(default_value = 0)]
    pub accepted_count: i32,
    /// `project` | `global`.
    #[sea_orm(default_value = "project")]
    pub scope: String,
    /// `projects.id`; NULL when `scope = 'global'`, and also on rows that predate
    /// scoping, where it reads as "project-scoped, origin unknown".
    pub project_id: Option<i32>,
    /// SHA-256 of `pattern_data`, hex. Matches the same instinct across projects.
    pub pattern_hash: String,
    /// Drives decay. Distinct from `last_used`, which an outcome also moves.
    pub last_observed_at: Option<DateTimeWithTimeZone>,
    /// Set when project -> global.
    pub promoted_at: Option<DateTimeWithTimeZone>,
    /// Pending rows only: the prune deadline.
    pub expires_at: Option<DateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
