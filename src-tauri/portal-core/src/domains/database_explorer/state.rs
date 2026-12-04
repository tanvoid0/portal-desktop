//! In-memory registry of known database sources, held as Tauri managed state.
//!
//! Two maps: `manual` (persistent — Portal's own DB + ad-hoc SQLite opens) and
//! `discovered` (recomputed fresh on every `db_list_sources` from the vault / SDK
//! services / Docker). A source carries everything needed to connect except the
//! password, which for vault entries is resolved lazily at connect time so that
//! listing never requires the vault to be unlocked. A third set (`editable`,
//! P2) tracks which source ids the user has opted into editing for — read-only
//! is the default, and it resets every launch like everything else here.
//!
//! ponytail: no connection pool cache yet — a fresh pool is opened per call. Add
//! one when latency measurably hurts.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

use crate::domains::database_explorer::types::DbSource;

/// How a server source's password is obtained at connect time.
#[derive(Clone)]
pub enum PasswordRef {
    /// A literal password (possibly empty, e.g. a local SDK/Docker service).
    Plain(String),
    /// Decrypt this vault credential id at connect time. Keeps `db_list_sources`
    /// working while the vault is locked; the unlock error surfaces on connect.
    Vault(String),
}

/// Connection details for a Postgres/MySQL/MongoDB source.
#[derive(Clone)]
pub struct ServerConn {
    /// "postgres" | "mysql" | "mongodb".
    pub engine: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// Default database to connect to (may be empty for MySQL; unused for MongoDB).
    pub database: String,
    pub password: PasswordRef,
    /// Connect over TLS: the vault credential's `ssl` flag, or (Redis) a `rediss://`
    /// connection string. Read by every driver. For Postgres and MySQL it means
    /// "require TLS" (fails against a server without it; the certificate is not
    /// verified). Without it sqlx's opportunistic default applies.
    pub tls: bool,
    pub label: String,
    /// Human detail shown in the UI — never includes the password.
    pub detail: String,
}

/// A connectable source. SQLite is a file; Postgres/MySQL are servers.
#[derive(Clone)]
pub enum Source {
    Sqlite { path: PathBuf, label: String },
    Server(ServerConn),
}

impl Source {
    fn descriptor(&self, id: &str, editable: bool, editable_scopes: Vec<String>) -> DbSource {
        match self {
            Source::Sqlite { path, label } => DbSource {
                id: id.to_string(),
                label: label.clone(),
                engine: "sqlite".to_string(),
                detail: path.display().to_string(),
                editable,
                editable_scopes,
            },
            Source::Server(s) => DbSource {
                id: id.to_string(),
                label: s.label.clone(),
                engine: s.engine.clone(),
                detail: s.detail.clone(),
                editable,
                editable_scopes,
            },
        }
    }
}

pub struct DbExplorerState {
    manual: Mutex<HashMap<String, Source>>,
    discovered: Mutex<HashMap<String, Source>>,
    editable: Mutex<HashSet<String>>,
    /// MongoDB / Redis: (source id, scope) pairs editing is switched on for.
    scopes: Mutex<HashSet<(String, String)>>,
}

impl DbExplorerState {
    /// Seeds the registry with Portal's own database as a built-in source.
    pub fn new(portal_db_path: PathBuf) -> Self {
        let mut manual = HashMap::new();
        manual.insert(
            "portal-self".to_string(),
            Source::Sqlite {
                path: portal_db_path,
                label: "Portal (this app)".to_string(),
            },
        );
        Self {
            manual: Mutex::new(manual),
            discovered: Mutex::new(HashMap::new()),
            editable: Mutex::new(HashSet::new()),
            scopes: Mutex::new(HashSet::new()),
        }
    }

    /// Registers an ad-hoc SQLite file and returns its source descriptor.
    pub fn register_sqlite(&self, path: PathBuf, label: String) -> DbSource {
        let id = uuid::Uuid::new_v4().to_string();
        let src = Source::Sqlite { path, label };
        let descriptor = src.descriptor(&id, false, Vec::new());
        self.manual.lock().unwrap().insert(id, src);
        descriptor
    }

    /// Replaces the discovered set (recomputed fresh on each list call).
    pub fn set_discovered(&self, sources: Vec<(String, Source)>) {
        let mut guard = self.discovered.lock().unwrap();
        guard.clear();
        for (id, src) in sources {
            guard.insert(id, src);
        }
    }

    /// All sources (manual + discovered), sorted by label.
    pub fn sources(&self) -> Vec<DbSource> {
        let editable = self.editable.lock().unwrap();
        let scopes = self.scopes.lock().unwrap();
        let scopes_of = |id: &str| {
            let mut v: Vec<String> = scopes
                .iter()
                .filter(|(sid, _)| sid == id)
                .map(|(_, s)| s.clone())
                .collect();
            v.sort();
            v
        };
        let mut out: Vec<DbSource> = Vec::new();
        for (id, s) in self.manual.lock().unwrap().iter() {
            out.push(s.descriptor(id, editable.contains(id), scopes_of(id)));
        }
        for (id, s) in self.discovered.lock().unwrap().iter() {
            out.push(s.descriptor(id, editable.contains(id), scopes_of(id)));
        }
        out.sort_by(|a, b| a.label.cmp(&b.label));
        out
    }

    /// Resolves a source by id across both maps.
    pub fn source_of(&self, id: &str) -> Option<Source> {
        if let Some(s) = self.manual.lock().unwrap().get(id) {
            return Some(s.clone());
        }
        self.discovered.lock().unwrap().get(id).cloned()
    }

    /// Enables/disables editing for a source id (P2). Read-only is the default
    /// and this resets every launch, same as the rest of this registry.
    pub fn set_editable(&self, id: &str, editable: bool) {
        let mut guard = self.editable.lock().unwrap();
        if editable {
            guard.insert(id.to_string());
        } else {
            guard.remove(id);
        }
    }

    pub fn is_editable(&self, id: &str) -> bool {
        self.editable.lock().unwrap().contains(id)
    }

    /// Enables/disables editing for one database of a MongoDB / Redis source.
    /// `scope` is a Mongo database name, a Redis index, or `<db>/system.*`.
    pub fn set_scope_editable(&self, id: &str, scope: &str, editable: bool) {
        let mut guard = self.scopes.lock().unwrap();
        let key = (id.to_string(), scope.to_string());
        if editable {
            guard.insert(key);
        } else {
            guard.remove(&key);
        }
    }

    pub fn is_scope_editable(&self, id: &str, scope: &str) -> bool {
        self.scopes
            .lock()
            .unwrap()
            .contains(&(id.to_string(), scope.to_string()))
    }

    /// Edit gate for a MongoDB write: the database must be switched on, and a
    /// `system.*` collection also needs that database's separate system switch.
    pub fn require_mongo_write(&self, id: &str, db: &str, collection: &str) -> Result<(), String> {
        if !self.is_scope_editable(id, db) {
            return Err(format!(
                "editing is disabled for database '{db}' — enable it first"
            ));
        }
        if collection.starts_with("system.") && !self.is_scope_editable(id, &format!("{db}/system.*")) {
            return Err(format!(
                "editing is disabled for system collections in '{db}' — enable them first"
            ));
        }
        Ok(())
    }

    /// Edit gate for a Redis write: the logical database must be switched on.
    pub fn require_redis_write(&self, id: &str, db_index: u32) -> Result<(), String> {
        if self.is_scope_editable(id, &db_index.to_string()) {
            Ok(())
        } else {
            Err(format!("editing is disabled for db{db_index} — enable it first"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> DbExplorerState {
        DbExplorerState::new(PathBuf::from("x.db"))
    }

    #[test]
    fn mongo_user_db_allowed_system_db_refused() {
        let st = state();
        st.set_scope_editable("s", "app", true);
        assert!(st.require_mongo_write("s", "app", "users").is_ok());
        for sys in ["admin", "config", "local"] {
            assert!(st.require_mongo_write("s", sys, "startup_log").is_err());
        }
        // Another source is unaffected.
        assert!(st.require_mongo_write("other", "app", "users").is_err());
    }

    #[test]
    fn mongo_system_collections_need_their_own_switch() {
        let st = state();
        st.set_scope_editable("s", "app", true);
        assert!(st.require_mongo_write("s", "app", "system.views").is_err());
        st.set_scope_editable("s", "app/system.*", true);
        assert!(st.require_mongo_write("s", "app", "system.views").is_ok());
        st.set_scope_editable("s", "app", false);
        assert!(st.require_mongo_write("s", "app", "users").is_err());
    }

    #[test]
    fn redis_only_enabled_db_is_writable() {
        let st = state();
        st.set_scope_editable("r", "4", true);
        assert!(st.require_redis_write("r", 4).is_ok());
        assert!(st.require_redis_write("r", 0).is_err());
        assert!(st.require_redis_write("r", 14).is_err());
    }

    #[test]
    fn sources_start_with_no_scopes() {
        let st = state();
        st.register_sqlite(PathBuf::from("y.db"), "y".into());
        assert!(st.sources().iter().all(|s| s.editable_scopes.is_empty()));
    }
}
