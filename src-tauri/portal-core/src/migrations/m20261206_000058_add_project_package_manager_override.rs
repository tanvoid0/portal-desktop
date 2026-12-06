//! Adds `package_manager_override` to `projects` — the package manager the
//! user pinned for running Actions (`npm | pnpm | yarn | bun`). Null means
//! "auto": use whatever detection found. Written only by
//! `set_project_package_manager_override`; detection and re-detect never touch
//! it, which is why it is not stored in `project_package_managers`.

use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub struct Migration;

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        if !manager
            .has_column("projects", "package_manager_override")
            .await?
        {
            manager
                .alter_table(
                    Table::alter()
                        .table(Projects::Table)
                        .add_column(
                            ColumnDef::new(Projects::PackageManagerOverride)
                                .string()
                                .null(),
                        )
                        .to_owned(),
                )
                .await?;
        }

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        if manager
            .has_column("projects", "package_manager_override")
            .await?
        {
            manager
                .alter_table(
                    Table::alter()
                        .table(Projects::Table)
                        .drop_column(Projects::PackageManagerOverride)
                        .to_owned(),
                )
                .await?;
        }
        Ok(())
    }
}

#[derive(DeriveIden)]
enum Projects {
    Table,
    PackageManagerOverride,
}
