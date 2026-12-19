//! Adds `env_names_json` to `pipeline_executions`: the NAMES (never the values)
//! of the environment an action run was started with, as a JSON array, so a
//! History Rerun knows which variables of the action's `.portal/pipeline.yml`
//! entry to resolve again. Values stay in the pipeline file, never in the
//! database (they may hold tokens). Null = the run had none.

use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub struct Migration;

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        if !manager
            .has_column("pipeline_executions", "env_names_json")
            .await?
        {
            manager
                .get_connection()
                .execute_unprepared("ALTER TABLE pipeline_executions ADD COLUMN env_names_json text NULL")
                .await?;
        }
        Ok(())
    }

    async fn down(&self, _manager: &SchemaManager) -> Result<(), DbErr> {
        Ok(())
    }
}
