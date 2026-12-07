//! Instinct lifecycle on `learned_patterns`: a status, a derived confidence, the
//! three counters that make a ratio mean something (observed / applied /
//! accepted), a project scope, and a `pattern_hash` so the same instinct can be
//! recognised across projects.
//!
//! Spec: `docs/development/INSTINCT_LIFECYCLE_PLAN.md` §3. It calls this
//! migration `000058`; that number was taken on 2026-12-06 by
//! `add_project_package_manager_override`, so this is `000059`.
//!
//! No behaviour change. `frequency` and `success_rate` stay on the row and keep
//! their meaning, so `get_all_patterns`, `get_suggestions` and
//! `LearningDashboard.svelte` go on working untouched while the new fields are
//! wired up in later steps.
//!
//! Backfill: existing rows are already trusted by the project-create prefill
//! path, so they become `active`, not `pending` — demoting them would visibly
//! regress project creation. They take `scope = 'project'` with
//! `project_id = NULL`, which reads as "project-scoped, origin unknown": they
//! predate scoping, and claiming they are global would leak one project's
//! conventions into every other one.
//!
//! Two SQLite limits worth knowing, both deliberate:
//!
//! - `pattern_hash` is `NOT NULL DEFAULT ''` rather than bare `NOT NULL`:
//!   `ALTER TABLE ADD COLUMN` needs a default to fill existing rows. The empty
//!   string is also the backfill's own marker — a row still at `''` has not been
//!   hashed — which is what makes re-running this migration a no-op.
//! - the unique index spans `(pattern_type, context, project_id, pattern_hash)`,
//!   and SQLite counts NULLs as distinct from each other. So it does not
//!   constrain the rows that matter least (context and project unknown) and
//!   cannot fail on existing duplicates. Lookup must stay find-then-insert; it
//!   cannot lean on this index as an upsert target.
//!
//! `project_id` carries no `REFERENCES` clause: SQLite cannot add a foreign key
//! to an existing table without rebuilding it, and a rebuild of a table the
//! daemon reads is a worse trade than enforcing the link in the repository.

use sea_orm_migration::prelude::*;
use sea_orm_migration::sea_orm::{DbBackend, Statement, Value};
use sha2::{Digest, Sha256};

#[derive(DeriveMigrationName)]
pub struct Migration;

/// Rows per page of the hash backfill. 200 ids per `WHERE id IN (...)` stays far
/// under SQLite's bound-variable limit even with the hash values alongside.
const PAGE: u64 = 200;

/// SHA-256 of the pattern's JSON, hex. The same instinct in two projects hashes
/// the same, which is what promotion matches on.
pub fn pattern_hash(pattern_data: &str) -> String {
    hex::encode(Sha256::digest(pattern_data.as_bytes()))
}

fn sql(s: &str) -> Statement {
    Statement::from_string(DbBackend::Sqlite, s.to_string())
}

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        add_columns(manager).await?;

        let db = manager.get_connection();

        // Scalar backfill, scoped to rows the hash backfill has not reached yet,
        // so a re-run touches nothing. accepted_count is derived from the old
        // success_rate, which defaulted to a flattering 1.0 — §4's Laplace prior
        // is what stops that reading as certainty once confidence is computed.
        db.execute(sql(
            "UPDATE learned_patterns \
             SET status = 'active', \
                 confidence = 0.5, \
                 scope = 'project', \
                 project_id = NULL, \
                 observed_count = frequency, \
                 applied_count = frequency, \
                 accepted_count = CAST(ROUND(success_rate * frequency) AS INTEGER), \
                 last_observed_at = last_used \
             WHERE pattern_hash = ''",
        ))
        .await?;

        backfill_hashes(db).await?;

        manager
            .create_index(
                Index::create()
                    .name("idx_learned_patterns_identity")
                    .table(LearnedPatterns::Table)
                    .col(Alias::new("pattern_type"))
                    .col(Alias::new("context"))
                    .col(Alias::new(PROJECT_ID))
                    .col(Alias::new(PATTERN_HASH))
                    .unique()
                    .if_not_exists()
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .name("idx_learned_patterns_status_scope")
                    .table(LearnedPatterns::Table)
                    .col(Alias::new("status"))
                    .col(Alias::new("scope"))
                    .if_not_exists()
                    .to_owned(),
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for index in [
            "idx_learned_patterns_identity",
            "idx_learned_patterns_status_scope",
        ] {
            manager
                .drop_index(
                    Index::drop()
                        .name(index)
                        .table(LearnedPatterns::Table)
                        .to_owned(),
                )
                .await
                .ok();
        }

        for name in COLUMNS.iter().map(|c| c.0) {
            if manager.has_column("learned_patterns", name).await? {
                manager
                    .alter_table(
                        Table::alter()
                            .table(LearnedPatterns::Table)
                            .drop_column(Alias::new(name))
                            .to_owned(),
                    )
                    .await?;
            }
        }

        Ok(())
    }
}

/// Each column added on its own and only when absent: one `ALTER TABLE` per
/// column is what SQLite supports, and the guard is what makes the migration
/// re-runnable over a database that already has some of them.
async fn add_columns(manager: &SchemaManager<'_>) -> Result<(), DbErr> {
    for (name, kind) in COLUMNS {
        if manager.has_column("learned_patterns", name).await? {
            continue;
        }

        let mut col = ColumnDef::new(Alias::new(name));
        match kind {
            Kind::Text(default) => {
                col.string().not_null().default(default);
            }
            Kind::Counter => {
                col.integer().not_null().default(0);
            }
            Kind::Confidence => {
                col.double().not_null().default(0.5);
            }
            Kind::NullableInt => {
                col.integer().null();
            }
            Kind::NullableStamp => {
                col.timestamp_with_time_zone().null();
            }
        }

        manager
            .alter_table(
                Table::alter()
                    .table(LearnedPatterns::Table)
                    .add_column(col)
                    .to_owned(),
            )
            .await?;
    }

    Ok(())
}

/// SQLite has no SHA-256, so the hash is computed here, a page at a time.
/// Paged by id rather than by `LIMIT`, because every page updates the rows it
/// just read out of the predicate.
async fn backfill_hashes<C: ConnectionTrait>(db: &C) -> Result<(), DbErr> {
    let mut after: i32 = 0;

    loop {
        let page = db
            .query_all(Statement::from_sql_and_values(
                DbBackend::Sqlite,
                "SELECT id, pattern_data FROM learned_patterns \
                 WHERE pattern_hash = '' AND id > ? ORDER BY id LIMIT ?",
                [after.into(), Value::from(PAGE as i64)],
            ))
            .await?;

        if page.is_empty() {
            return Ok(());
        }

        for row in &page {
            let id: i32 = row.try_get("", "id")?;
            let data: String = row.try_get("", "pattern_data")?;
            after = after.max(id);

            db.execute(Statement::from_sql_and_values(
                DbBackend::Sqlite,
                "UPDATE learned_patterns SET pattern_hash = ? WHERE id = ?",
                [pattern_hash(&data).into(), id.into()],
            ))
            .await?;
        }
    }
}

const PROJECT_ID: &str = "project_id";
const PATTERN_HASH: &str = "pattern_hash";

/// What kind of column to add, since SQLite takes them one at a time and each
/// needs a default to fill the rows already there.
enum Kind {
    /// NOT NULL text with this default.
    Text(&'static str),
    /// NOT NULL integer, default 0.
    Counter,
    /// NOT NULL real, default 0.5 — "no evidence either way", per spec §4.
    Confidence,
    NullableInt,
    NullableStamp,
}

/// Added by `up`, dropped by `down`, in this order.
const COLUMNS: [(&str, Kind); 11] = [
    ("status", Kind::Text("pending")),
    ("confidence", Kind::Confidence),
    ("observed_count", Kind::Counter),
    ("applied_count", Kind::Counter),
    ("accepted_count", Kind::Counter),
    ("scope", Kind::Text("project")),
    (PROJECT_ID, Kind::NullableInt),
    // Empty string doubles as the backfill's "not hashed yet" marker.
    (PATTERN_HASH, Kind::Text("")),
    ("last_observed_at", Kind::NullableStamp),
    ("promoted_at", Kind::NullableStamp),
    ("expires_at", Kind::NullableStamp),
];

#[derive(DeriveIden)]
enum LearnedPatterns {
    Table,
}

#[cfg(test)]
mod tests {
    use super::{pattern_hash, Migration};
    use crate::migrations::Migrator;
    use sea_orm::{ConnectionTrait, Database, DatabaseConnection, DbBackend, Statement};
    use sea_orm_migration::{MigrationTrait, MigratorTrait, SchemaManager};

    async fn run(db: &DatabaseConnection, sql: &str) {
        db.execute(Statement::from_string(DbBackend::Sqlite, sql.to_string()))
            .await
            .unwrap();
    }

    async fn rows(db: &DatabaseConnection, sql: &str) -> Vec<sea_orm::QueryResult> {
        db.query_all(Statement::from_string(DbBackend::Sqlite, sql.to_string()))
            .await
            .unwrap()
    }

    /// A database migrated to just before this migration, with three legacy
    /// patterns seeded: a well-liked one, a half-rejected one, and a duplicate
    /// of the first under a different context.
    async fn legacy_db() -> (DatabaseConnection, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite://{}?mode=rwc", dir.path().join("t.db").display());
        let db = Database::connect(&url).await.unwrap();

        let before = Migrator::migrations()
            .iter()
            .position(|m| m.name().ends_with("_add_pattern_instinct_lifecycle"))
            .unwrap() as u32;
        Migrator::up(&db, Some(before)).await.unwrap();

        run(
            &db,
            "INSERT INTO learned_patterns (pattern_type, pattern_data, context, frequency, last_used, success_rate, is_important, created_at)
             VALUES ('config', '{\"port\":5173}', 'fw_svelte', 4, '2026-01-02T00:00:00+00:00', 1.0, 0, '2026-01-01T00:00:00+00:00')",
        )
        .await;
        run(
            &db,
            "INSERT INTO learned_patterns (pattern_type, pattern_data, context, frequency, last_used, success_rate, is_important, created_at)
             VALUES ('config', '{\"port\":3000}', 'fw_next', 5, '2026-01-03T00:00:00+00:00', 0.6, 1, '2026-01-01T00:00:00+00:00')",
        )
        .await;
        // Same pattern_data as the first row, different context: the hash is the
        // instinct's identity, so these two must agree on it.
        run(
            &db,
            "INSERT INTO learned_patterns (pattern_type, pattern_data, context, frequency, last_used, success_rate, is_important, created_at)
             VALUES ('config', '{\"port\":5173}', 'fw_vite', 1, NULL, 1.0, 0, '2026-01-01T00:00:00+00:00')",
        )
        .await;

        (db, dir)
    }

    #[tokio::test]
    async fn backfill_keeps_existing_patterns_trusted_and_scoped_to_unknown_origin() {
        let (db, _dir) = legacy_db().await;
        Migrator::up(&db, None).await.unwrap();

        let all = rows(
            &db,
            "SELECT id, status, confidence, observed_count, applied_count, accepted_count, \
                    scope, project_id, pattern_hash, last_observed_at, frequency, success_rate, \
                    expires_at, promoted_at \
             FROM learned_patterns ORDER BY id",
        )
        .await;
        assert_eq!(all.len(), 3);

        for row in &all {
            // Active, not pending: the prefill path already trusts these rows,
            // and demoting them would visibly regress project creation.
            assert_eq!(row.try_get::<String>("", "status").unwrap(), "active");
            assert_eq!(row.try_get::<f64>("", "confidence").unwrap(), 0.5);
            assert_eq!(row.try_get::<String>("", "scope").unwrap(), "project");
            // Origin unknown — these rows predate scoping.
            assert_eq!(row.try_get::<Option<i32>>("", "project_id").unwrap(), None);
            assert_eq!(row.try_get::<Option<String>>("", "promoted_at").unwrap(), None);
            assert_eq!(row.try_get::<Option<String>>("", "expires_at").unwrap(), None);
            assert!(!row.try_get::<String>("", "pattern_hash").unwrap().is_empty());
        }

        // frequency -> observed/applied, success_rate * frequency -> accepted.
        let first = &all[0];
        assert_eq!(first.try_get::<i32>("", "observed_count").unwrap(), 4);
        assert_eq!(first.try_get::<i32>("", "applied_count").unwrap(), 4);
        assert_eq!(first.try_get::<i32>("", "accepted_count").unwrap(), 4);

        // 0.6 * 5 = 3 kept of 5 offered.
        let second = &all[1];
        assert_eq!(second.try_get::<i32>("", "observed_count").unwrap(), 5);
        assert_eq!(second.try_get::<i32>("", "applied_count").unwrap(), 5);
        assert_eq!(second.try_get::<i32>("", "accepted_count").unwrap(), 3);

        // The old mirrors are untouched, so every existing reader still works.
        assert_eq!(second.try_get::<i32>("", "frequency").unwrap(), 5);
        assert_eq!(second.try_get::<f64>("", "success_rate").unwrap(), 0.6);

        // last_observed_at comes from last_used, and a NULL stays NULL rather
        // than becoming "seen just now".
        assert!(first
            .try_get::<Option<String>>("", "last_observed_at")
            .unwrap()
            .is_some());
        assert_eq!(
            all[2]
                .try_get::<Option<String>>("", "last_observed_at")
                .unwrap(),
            None
        );

        // Same pattern_data hashes the same across rows: that is what lets
        // promotion recognise one instinct in two projects.
        assert_eq!(
            first.try_get::<String>("", "pattern_hash").unwrap(),
            all[2].try_get::<String>("", "pattern_hash").unwrap()
        );
        assert_eq!(
            first.try_get::<String>("", "pattern_hash").unwrap(),
            pattern_hash("{\"port\":5173}")
        );
    }

    #[tokio::test]
    async fn running_up_again_changes_nothing() {
        let (db, _dir) = legacy_db().await;
        Migrator::up(&db, None).await.unwrap();

        let before = rows(&db, "SELECT * FROM learned_patterns ORDER BY id").await;
        let snapshot: Vec<(String, i32, f64)> = before
            .iter()
            .map(|r| {
                (
                    r.try_get::<String>("", "pattern_hash").unwrap(),
                    r.try_get::<i32>("", "accepted_count").unwrap(),
                    r.try_get::<f64>("", "confidence").unwrap(),
                )
            })
            .collect();

        // A row that has since earned its own numbers must not be reset by a
        // second pass: the backfill is keyed on the empty-hash marker.
        run(
            &db,
            "UPDATE learned_patterns SET accepted_count = 9, confidence = 0.91, status = 'retired' WHERE id = 1",
        )
        .await;

        Migration.up(&SchemaManager::new(&db)).await.unwrap();

        let after = rows(&db, "SELECT * FROM learned_patterns ORDER BY id").await;
        assert_eq!(after.len(), 3);
        assert_eq!(after[0].try_get::<i32>("", "accepted_count").unwrap(), 9);
        assert_eq!(after[0].try_get::<f64>("", "confidence").unwrap(), 0.91);
        assert_eq!(after[0].try_get::<String>("", "status").unwrap(), "retired");
        for (i, row) in after.iter().enumerate().skip(1) {
            assert_eq!(
                row.try_get::<String>("", "pattern_hash").unwrap(),
                snapshot[i].0
            );
            assert_eq!(
                row.try_get::<i32>("", "accepted_count").unwrap(),
                snapshot[i].1
            );
            assert_eq!(
                row.try_get::<f64>("", "confidence").unwrap(),
                snapshot[i].2
            );
        }
    }

    #[tokio::test]
    async fn an_empty_table_migrates_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let url = format!("sqlite://{}?mode=rwc", dir.path().join("t.db").display());
        let db = Database::connect(&url).await.unwrap();
        Migrator::up(&db, None).await.unwrap();

        let n: i64 = rows(&db, "SELECT COUNT(*) AS n FROM learned_patterns").await[0]
            .try_get("", "n")
            .unwrap();
        assert_eq!(n, 0);

        // New rows take the column defaults, not the backfill's values.
        run(
            &db,
            "INSERT INTO learned_patterns (pattern_type, pattern_data, pattern_hash) \
             VALUES ('config', '{}', 'abc')",
        )
        .await;
        let row = &rows(&db, "SELECT * FROM learned_patterns").await[0];
        assert_eq!(row.try_get::<String>("", "status").unwrap(), "pending");
        assert_eq!(row.try_get::<String>("", "scope").unwrap(), "project");
        assert_eq!(row.try_get::<f64>("", "confidence").unwrap(), 0.5);
        assert_eq!(row.try_get::<i32>("", "observed_count").unwrap(), 0);
    }
}
