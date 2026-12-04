//! IPC commands for the database explorer.
//!
//! Connect commands resolve a source to a `DbDriver`; vault passwords are
//! decrypted here (lazily, at connect) so listing never needs the vault unlocked.
//! The edit commands (P2) are gated by `require_editable` (per-source toggle,
//! read-only by default) and, for update/delete, `require_pk` (the given
//! column must really be the table's primary key) before anything executes.
//! The `db_mongo_*` commands (P3) go to `open_mongo` instead; writes there are
//! gated per database by `require_mongo_write` (admin / config / local and
//! `system.*` stay off until switched on separately). So are the `db_redis_*`
//! commands (P4), which go to `open_redis`, by `require_redis_write` per logical db.
//! Preview commands never open a connection — they just build the SQL text.

use std::sync::Arc;
use tauri::State;

use crate::database::DatabaseManager;
use portal_core::domains::credentials::services::{CredentialService, VaultSession};
use portal_core::domains::credentials::CredentialError;
use portal_core::domains::database_explorer as dbx;

/// Resolve a source to a live driver, decrypting a vault password if needed.
async fn open_driver(
    src: dbx::Source,
    db: &Arc<DatabaseManager>,
    session: &Arc<VaultSession>,
) -> Result<Box<dyn dbx::DbDriver>, String> {
    match src {
        dbx::Source::Sqlite { path, .. } => Ok(Box::new(dbx::SqliteDriver { path })),
        dbx::Source::Server(s) => {
            let password = password_of(s.password, db, session).await?;
            let driver = dbx::SqlServerDriver::new(
                &s.engine, s.host, s.port, s.user, password, s.database, s.tls,
            )?;
            Ok(Box::new(driver))
        }
    }
}

async fn password_of(
    p: dbx::PasswordRef,
    db: &Arc<DatabaseManager>,
    session: &Arc<VaultSession>,
) -> Result<String, String> {
    match p {
        dbx::PasswordRef::Plain(p) => Ok(p),
        dbx::PasswordRef::Vault(cid) => resolve_vault_password(&cid, db, session).await,
    }
}

/// Resolve a source to a live Mongo driver (the SQL `open_driver` rejects
/// engine "mongodb" via `Engine::parse`; Mongo is not behind `DbDriver`).
async fn open_mongo(
    state: &dbx::DbExplorerState,
    source_id: &str,
    db: &Arc<DatabaseManager>,
    session: &Arc<VaultSession>,
) -> Result<dbx::MongoDriver, String> {
    match source_or_err(state, source_id)? {
        dbx::Source::Server(s) if s.engine == "mongodb" => {
            let secret = password_of(s.password, db, session).await?;
            dbx::MongoDriver::connect(&s.host, s.port, &s.user, &secret, &s.database, s.tls).await
        }
        _ => Err("not a MongoDB source".to_string()),
    }
}

/// Resolve a source to a live Redis driver on logical database `db_index`.
async fn open_redis(
    state: &dbx::DbExplorerState,
    source_id: &str,
    db_index: u32,
    db: &Arc<DatabaseManager>,
    session: &Arc<VaultSession>,
) -> Result<dbx::RedisDriver, String> {
    match source_or_err(state, source_id)? {
        dbx::Source::Server(s) if s.engine == "redis" => {
            // Where the credentials come from decides what an auth failure tells the user.
            let origin = match s.password {
                dbx::PasswordRef::Plain(_) => dbx::CredOrigin::Discovered,
                dbx::PasswordRef::Vault(_) => dbx::CredOrigin::Vault,
            };
            let secret = password_of(s.password, db, session).await?;
            dbx::RedisDriver::connect(&s.host, s.port, &s.user, &secret, db_index, s.tls, origin)
                .await
        }
        _ => Err("not a Redis source".to_string()),
    }
}

async fn resolve_vault_password(
    credential_id: &str,
    db: &Arc<DatabaseManager>,
    session: &Arc<VaultSession>,
) -> Result<String, String> {
    let service = CredentialService::new(db.get_connection_clone(), session.clone());
    service
        .decrypt_credential(credential_id)
        .await
        .map_err(|e| match e {
            CredentialError::VaultLocked => {
                "Vault is locked — unlock it to connect to this database.".to_string()
            }
            other => other.to_string(),
        })
}

fn source_or_err(
    state: &dbx::DbExplorerState,
    source_id: &str,
) -> Result<dbx::Source, String> {
    state
        .source_of(source_id)
        .ok_or_else(|| format!("unknown source: {source_id}"))
}

/// `label (id)` for a log line. Never includes the host's credentials.
fn source_name(state: &dbx::DbExplorerState, source_id: &str) -> String {
    match state.source_of(source_id) {
        Some(dbx::Source::Server(s)) => format!("{} ({source_id})", s.label),
        Some(dbx::Source::Sqlite { label, .. }) => format!("{label} ({source_id})"),
        None => source_id.to_string(),
    }
}

/// True the first time `(source_id, note)` is seen in this process.
fn first_time(source_id: &str, note: &str) -> bool {
    static SEEN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::LazyLock::new(Default::default);
    SEEN.lock()
        .map(|mut s| s.insert(format!("{source_id}\u{0}{note}")))
        .unwrap_or(true)
}

/// Records a failed Redis call in the app log with the source's name and id.
/// `invokeClient` already logs every rejected invoke, but only as
/// "<command> failed: <message>" - with no way to tell which source it was.
fn log_redis<T>(
    state: &dbx::DbExplorerState,
    source_id: &str,
    op: &str,
    r: Result<T, String>,
) -> Result<T, String> {
    if let Err(e) = &r {
        crate::log_warn!("DbExplorer", "Redis {op} failed for {}: {e}", source_name(state, source_id));
    }
    r
}

/// Edit gate #1: read-only is the default, so every edit/preview command
/// checks the per-source toggle before doing anything else.
fn require_editable(state: &dbx::DbExplorerState, source_id: &str) -> Result<(), String> {
    if state.is_editable(source_id) {
        Ok(())
    } else {
        Err("editing is disabled for this source — enable it first".to_string())
    }
}

/// Edit gate #2: update/delete need a real, single-column primary key —
/// re-describe the table and check it has exactly one `pk` column and that
/// it's the one the frontend sent, rather than trusting the client. A table
/// with a composite PK is rejected outright: a WHERE clause on only one of
/// its key columns would match every row sharing that value, not one row.
async fn require_pk(driver: &dyn dbx::DbDriver, table: &str, pk_column: &str) -> Result<(), String> {
    let cols = driver.describe_table(table).await?;
    let pk_cols: Vec<&dbx::ColumnInfo> = cols.iter().filter(|c| c.pk).collect();
    match pk_cols.as_slice() {
        [only] if only.name == pk_column => Ok(()),
        [only] => Err(format!(
            "'{pk_column}' is not '{table}''s primary key — '{}' is",
            only.name
        )),
        [] => Err(format!("'{table}' has no detectable primary key — editing needs one")),
        _ => Err(format!(
            "'{table}' has a composite primary key — editing isn't supported for multi-column keys"
        )),
    }
}

#[portal_rpc_macro::rpc]
pub async fn db_list_sources(
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<dbx::DbSource>, String> {
    let discovered =
        dbx::discovery::discover(db.get_connection_clone(), session.inner().clone()).await;
    state.set_discovered(discovered);
    Ok(state.sources())
}

/// Register an ad-hoc SQLite file after confirming it opens read-only.
#[portal_rpc_macro::rpc]
pub async fn db_open_sqlite(
    path: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<dbx::DbSource, String> {
    let p = std::path::PathBuf::from(&path);
    let probe = p.clone();
    tokio::task::spawn_blocking(move || dbx::sqlite::open_ro(&probe).map(|_| ()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let label = p
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    Ok(state.register_sqlite(p, label))
}

#[portal_rpc_macro::rpc]
pub async fn db_list_tables(
    source_id: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<dbx::TableInfo>, String> {
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    driver.list_tables().await
}

#[portal_rpc_macro::rpc]
pub async fn db_describe_table(
    source_id: String,
    table: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<dbx::ColumnInfo>, String> {
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    driver.describe_table(&table).await
}

#[portal_rpc_macro::rpc]
pub async fn db_fetch_rows(
    source_id: String,
    table: String,
    limit: usize,
    offset: usize,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::QueryResult, String> {
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    driver.fetch_rows(&table, limit, offset).await
}

#[portal_rpc_macro::rpc]
pub async fn db_run_query(
    source_id: String,
    sql: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::QueryResult, String> {
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    driver.run_query(&sql).await
}

// ---- Editing (P2) — read-only is the default, toggled per source. ----

/// Enable/disable editing for a source.
#[portal_rpc_macro::rpc]
pub async fn db_set_editable(
    source_id: String,
    editable: bool,
    scope: Option<String>,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<(), String> {
    let src = source_or_err(&state, &source_id)?;
    let scoped = matches!(&src, dbx::Source::Server(s) if s.engine == "mongodb" || s.engine == "redis");
    match scope {
        // MongoDB / Redis are switched on per database (QA-249).
        Some(scope) if scoped => state.set_scope_editable(&source_id, &scope, editable),
        None if !scoped => state.set_editable(&source_id, editable),
        Some(_) => return Err("this source has no per-database editing".to_string()),
        None => return Err("choose a database to enable editing for".to_string()),
    }
    Ok(())
}

/// Preview the SQL for a single-cell UPDATE, for the confirm dialog. No DB call.
#[portal_rpc_macro::rpc]
pub async fn db_preview_update(
    source_id: String,
    table: String,
    pk_column: String,
    pk_value: serde_json::Value,
    column: String,
    new_value: serde_json::Value,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<dbx::EditPreview, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    dbx::preview_update(&src, &table, &pk_column, &pk_value, &column, &new_value)
}

/// Execute a single-cell UPDATE by primary key, in a transaction.
#[portal_rpc_macro::rpc]
#[allow(clippy::too_many_arguments)]
pub async fn db_apply_update(
    source_id: String,
    table: String,
    pk_column: String,
    pk_value: serde_json::Value,
    column: String,
    new_value: serde_json::Value,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::QueryResult, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    require_pk(driver.as_ref(), &table, &pk_column).await?;
    driver.update_cell(&table, &pk_column, pk_value, &column, new_value).await
}

/// Preview the SQL for an INSERT, for the confirm dialog. No DB call.
#[portal_rpc_macro::rpc]
pub async fn db_preview_insert(
    source_id: String,
    table: String,
    values: Vec<(String, serde_json::Value)>,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<dbx::EditPreview, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    dbx::preview_insert(&src, &table, &values)
}

/// Execute an INSERT, in a transaction.
#[portal_rpc_macro::rpc]
pub async fn db_apply_insert(
    source_id: String,
    table: String,
    values: Vec<(String, serde_json::Value)>,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::QueryResult, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    driver.insert_row(&table, values).await
}

/// Preview the SQL for a DELETE by primary key, for the confirm dialog. No DB call.
#[portal_rpc_macro::rpc]
pub async fn db_preview_delete(
    source_id: String,
    table: String,
    pk_column: String,
    pk_value: serde_json::Value,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<dbx::EditPreview, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    dbx::preview_delete(&src, &table, &pk_column, &pk_value)
}

/// Execute a DELETE by primary key, in a transaction.
#[portal_rpc_macro::rpc]
pub async fn db_apply_delete(
    source_id: String,
    table: String,
    pk_column: String,
    pk_value: serde_json::Value,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::QueryResult, String> {
    require_editable(&state, &source_id)?;
    let src = source_or_err(&state, &source_id)?;
    let driver = open_driver(src, db.inner(), session.inner()).await?;
    require_pk(driver.as_ref(), &table, &pk_column).await?;
    driver.delete_row(&table, &pk_column, pk_value).await
}

#[portal_rpc_macro::rpc]
pub async fn db_mongo_list_databases(
    source_id: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<String>, String> {
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .list_databases()
        .await
}

#[portal_rpc_macro::rpc]
pub async fn db_mongo_list_collections(
    source_id: String,
    database: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<String>, String> {
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .list_collections(&database)
        .await
}

#[portal_rpc_macro::rpc]
#[allow(clippy::too_many_arguments)]
pub async fn db_mongo_find(
    source_id: String,
    database: String,
    collection: String,
    filter: String,
    limit: usize,
    skip: u64,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::MongoPage, String> {
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .find(&database, &collection, &filter, limit, skip)
        .await
}

/// Returns the new document's `_id` as text.
#[portal_rpc_macro::rpc]
pub async fn db_mongo_insert(
    source_id: String,
    database: String,
    collection: String,
    doc: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<String, String> {
    state.require_mongo_write(&source_id, &database, &collection)?;
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .insert(&database, &collection, &doc)
        .await
}

#[portal_rpc_macro::rpc]
#[allow(clippy::too_many_arguments)]
pub async fn db_mongo_replace(
    source_id: String,
    database: String,
    collection: String,
    id: String,
    doc: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<(), String> {
    state.require_mongo_write(&source_id, &database, &collection)?;
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .replace(&database, &collection, &id, &doc)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn db_mongo_delete(
    source_id: String,
    database: String,
    collection: String,
    id: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<(), String> {
    state.require_mongo_write(&source_id, &database, &collection)?;
    open_mongo(&state, &source_id, db.inner(), session.inner())
        .await?
        .delete(&database, &collection, &id)
        .await
}

#[portal_rpc_macro::rpc]
pub async fn db_redis_list_databases(
    source_id: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<Vec<dbx::RedisDb>, String> {
    let r = async {
        open_redis(&state, &source_id, 0, db.inner(), session.inner())
            .await?
            .list_databases()
            .await
    }
    .await;
    // Auth / network failures are errors (the source shows them); a user that may
    // not run INFO / CONFIG still gets its databases, which is logged once per
    // source (the sidebar refetches the listing).
    if let Ok(listing) = &r {
        for note in &listing.degraded {
            if first_time(&source_id, note) {
                crate::log_warn!(
                    "DbExplorer",
                    "Redis source {}: {note}",
                    source_name(&state, &source_id)
                );
            }
        }
    }
    log_redis(&state, &source_id, "list databases", r).map(|l| l.dbs)
}

#[portal_rpc_macro::rpc]
pub async fn db_redis_scan(
    source_id: String,
    db_index: u32,
    pattern: String,
    cursor: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::RedisScan, String> {
    let r = async {
        open_redis(&state, &source_id, db_index, db.inner(), session.inner())
            .await?
            .scan(&pattern, &cursor)
            .await
    }
    .await;
    log_redis(&state, &source_id, "scan", r)
}

#[portal_rpc_macro::rpc]
pub async fn db_redis_get(
    source_id: String,
    db_index: u32,
    key: String,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<dbx::RedisValue, String> {
    let r = async {
        open_redis(&state, &source_id, db_index, db.inner(), session.inner())
            .await?
            .get(&key)
            .await
    }
    .await;
    log_redis(&state, &source_id, "get key", r)
}

/// The exact command a write would run. No connection, so it works with the
/// vault locked.
#[portal_rpc_macro::rpc]
pub async fn db_redis_preview(
    source_id: String,
    db_index: u32,
    write: dbx::RedisWrite,
    state: State<'_, Arc<dbx::DbExplorerState>>,
) -> Result<String, String> {
    state.require_redis_write(&source_id, db_index)?;
    Ok(dbx::redis::command_text(&write.args()?))
}

#[portal_rpc_macro::rpc]
pub async fn db_redis_write(
    source_id: String,
    db_index: u32,
    write: dbx::RedisWrite,
    state: State<'_, Arc<dbx::DbExplorerState>>,
    db: State<'_, Arc<DatabaseManager>>,
    session: State<'_, Arc<VaultSession>>,
) -> Result<(), String> {
    state.require_redis_write(&source_id, db_index)?;
    let r = async {
        open_redis(&state, &source_id, db_index, db.inner(), session.inner())
            .await?
            .write(&write)
            .await
    }
    .await;
    log_redis(&state, &source_id, "write", r)
}
