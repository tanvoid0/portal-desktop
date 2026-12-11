//! `fanout_groups` and `fanout_members`: one prompt sent to several models, each in a git
//! worktree of its own (`domains::fanout`). A group is the prompt and the commit every copy
//! started from; a member is one model's worktree, branch and thread. Both are removed
//! when the user keeps or discards the last member, so nothing here outlives the comparison.

use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub struct Migration;

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let db = manager.get_connection();
        db.execute_unprepared(
            "CREATE TABLE IF NOT EXISTS fanout_groups (
                id text NOT NULL PRIMARY KEY,
                repo_root text NOT NULL,
                prompt text NOT NULL,
                base_ref text NOT NULL,
                base_sha text NOT NULL,
                dirty_files integer NOT NULL DEFAULT 0,
                created_at text NOT NULL
            )",
        )
        .await?;
        db.execute_unprepared(
            "CREATE TABLE IF NOT EXISTS fanout_members (
                id text NOT NULL PRIMARY KEY,
                group_id text NOT NULL,
                position integer NOT NULL,
                backend_id text NOT NULL,
                model text,
                branch text NOT NULL,
                worktree_path text NOT NULL,
                session_id text,
                state text NOT NULL,
                error text
            )",
        )
        .await?;
        db.execute_unprepared("CREATE INDEX IF NOT EXISTS idx_fanout_members_group ON fanout_members (group_id, position)")
            .await?;
        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let db = manager.get_connection();
        db.execute_unprepared("DROP TABLE IF EXISTS fanout_members").await?;
        db.execute_unprepared("DROP TABLE IF EXISTS fanout_groups").await?;
        Ok(())
    }
}
