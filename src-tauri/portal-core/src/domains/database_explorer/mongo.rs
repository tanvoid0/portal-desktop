//! MongoDB engine (P3). A concrete driver, not a `DbDriver`: that trait is
//! table/column/SQL/PK-shaped, Mongo is database -> collection -> document.
//!
//! Documents cross IPC as extended-JSON *text*. Going through `serde_json::Value`
//! (no `preserve_order` here) would sort keys and break compound/embedded `_id`
//! equality, and JS numbers would lose Int64 precision. Input is parsed straight
//! into `Bson` (typed, ordered); output is written by the small ordered `Ejson`.
//!
//! Safety: server-side JS operators are rejected in filters, the connection
//! string is never echoed or logged (no `Debug` on `MongoDriver`), and writes
//! are gated by the command layer's `require_editable`.
//!
//! ponytail: a fresh `Client` per call, like the SQL pool-per-call. Cache it in
//! `DbExplorerState` if remote TLS handshakes measurably hurt.

use futures_util::TryStreamExt;
use mongodb::bson::{doc, Bson, Document};
use mongodb::error::{Error, ErrorKind, WriteFailure};
use mongodb::options::{ClientOptions, Credential, ServerAddress, Tls, TlsOptions};
use mongodb::Client;
use serde::ser::{Serialize, SerializeMap, Serializer};
use std::io;
use std::time::Duration;

use crate::domains::database_explorer::sql_server::CONNECT_TIMEOUT_SECS;
use crate::domains::database_explorer::sqlite::ROW_CAP;
use crate::domains::database_explorer::types::{MongoDoc, MongoPage};

/// Server-side cap on one find / count.
const QUERY_TIMEOUT: Duration = Duration::from_secs(30);
/// Operators that run JS on the server — never allowed in a filter.
const FORBIDDEN: [&str; 3] = ["$where", "$function", "$accumulator"];

pub struct MongoDriver {
    client: Client,
    /// TLS is on for this connection (see `build_options`).
    tls: bool,
    /// First host, for messages. Never carries credentials.
    addr: String,
    /// The user the connection authenticates as (empty: none), for messages. Not the password.
    user: String,
}

/// Server error codes whose messages are worded for the owner (see `describe`).
const CODE_UNAUTHORIZED: i32 = 13;
const CODE_AUTH_FAILED: i32 = 18;
const CODE_MAX_TIME_MS_EXPIRED: i32 = 50;
const CODE_DOCUMENT_VALIDATION: i32 = 121;
const CODE_DUPLICATE_KEY: i32 = 11000;

/// Longest stretch of server-supplied text put on screen.
const MAX_SERVER_TEXT: usize = 240;

/// One line, whitespace collapsed, cut at `MAX_SERVER_TEXT` characters.
fn short(s: &str) -> String {
    let one_line = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() <= MAX_SERVER_TEXT {
        return one_line;
    }
    let cut: String = one_line.chars().take(MAX_SERVER_TEXT).collect();
    format!("{cut}...")
}

fn auth_failed_message(user: &str, addr: &str) -> String {
    let who = if user.is_empty() { format!("at {addr}") } else { format!("for user {user}") };
    format!(
        "Authentication failed {who}. Check the username, password and authentication \
         database of this credential."
    )
}

fn cannot_reach_message(addr: &str, reason: &str) -> String {
    format!("Cannot reach {addr} ({reason})")
}

/// Why a connection could not be made, from the driver's text (the topology dump of a
/// server-selection failure quotes the underlying I/O error). `None`: nothing recognisable.
fn unreachable_reason(raw: &str) -> Option<&'static str> {
    let t = raw.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|n| t.contains(n));
    if has(&["actively refused", "connection refused", "os error 10061", "os error 111"]) {
        Some("connection refused")
    } else if has(&["failed to lookup", "no such host", "name or service not known", "os error 11001"])
    {
        Some("host name not found")
    } else if has(&["timed out", "os error 10060", "os error 110"]) {
        Some("timed out")
    } else if has(&["connection reset", "forcibly closed", "os error 10054"]) {
        Some("connection closed by the server")
    } else {
        None
    }
}

/// The driver's text for a selection that failed although servers answered.
const NO_SUITABLE_SERVER: &str = "None of the available servers suitable";

/// A failed server selection, from the driver's text, where servers answered and none fits
/// (see `selection_failure_message`).
fn is_no_suitable_server(raw: &str) -> bool {
    raw.contains(NO_SUITABLE_SERVER)
}

/// A failed server selection, from the driver's text. It says "No available servers" when no
/// server could be reached, but "None of the available servers suitable ..." when servers
/// answered and none fits the request (a replica set with no primary, a wrong member type):
/// that is not an unreachable host, so it must not be reported as one.
fn selection_failure_message(addr: &str, raw: &str) -> String {
    if is_no_suitable_server(raw) {
        return format!(
            "No suitable server at {addr}: the servers answered, but none can take this \
             request (for example a replica set with no primary)"
        );
    }
    let reason = unreachable_reason(raw)
        .map_or_else(|| format!("no server answered within {CONNECT_TIMEOUT_SECS} s"), String::from);
    cannot_reach_message(addr, &reason)
}

fn io_reason(e: &io::Error) -> String {
    match e.kind() {
        io::ErrorKind::ConnectionRefused => "connection refused".into(),
        io::ErrorKind::TimedOut => "timed out".into(),
        io::ErrorKind::ConnectionReset
        | io::ErrorKind::ConnectionAborted
        | io::ErrorKind::BrokenPipe
        | io::ErrorKind::UnexpectedEof => "connection closed by the server".into(),
        _ => short(&e.to_string()),
    }
}

/// A command the server refused, as one sentence.
fn describe_command(code: i32, code_name: &str, message: &str, user: &str, addr: &str) -> String {
    match code {
        CODE_AUTH_FAILED => auth_failed_message(user, addr),
        CODE_UNAUTHORIZED => format!(
            "Not authorized: this user may not do that on the server. Server said: {}",
            short(message)
        ),
        CODE_MAX_TIME_MS_EXPIRED => format!(
            "The query took longer than {} s and was stopped",
            QUERY_TIMEOUT.as_secs()
        ),
        _ => {
            if let Some(op) = message.strip_prefix("unknown operator: ") {
                return format!("Unknown filter operator {}", short(op));
            }
            let tag = if code_name.is_empty() { format!("code {code}") } else { code_name.into() };
            if message.trim().is_empty() {
                format!("The server rejected the request ({tag})")
            } else {
                format!("The server rejected the request: {} ({tag})", short(message))
            }
        }
    }
}

/// A write the server refused, as one sentence.
fn describe_write_error(code: i32, message: &str) -> String {
    match code {
        CODE_DUPLICATE_KEY if message.contains("index: _id_") => {
            "A document with this _id already exists".into()
        }
        CODE_DUPLICATE_KEY => {
            format!("A unique index rejects this document: {}", short(message))
        }
        CODE_DOCUMENT_VALIDATION => {
            format!("The collection's validation rules reject this document ({})", short(message))
        }
        _ => format!("The server rejected the write: {}", short(message)),
    }
}

/// A driver error as one readable sentence. `mongodb::error::Error`'s own text is a Debug
/// tree (topology, labels, the server reply as hex): never show that. `fail` puts the raw
/// error in the app log.
fn describe(e: &Error, addr: &str, user: &str) -> String {
    match &*e.kind {
        ErrorKind::Authentication { .. } => auth_failed_message(user, addr),
        ErrorKind::Command(c) => describe_command(c.code, &c.code_name, &c.message, user, addr),
        ErrorKind::Write(WriteFailure::WriteError(w)) => describe_write_error(w.code, &w.message),
        ErrorKind::Write(WriteFailure::WriteConcernError(w)) => {
            format!("The write was not acknowledged as requested: {}", short(&w.message))
        }
        ErrorKind::Write(_) => "The server rejected the write".into(),
        ErrorKind::ServerSelection { .. } => selection_failure_message(addr, &e.to_string()),
        ErrorKind::ConnectionPoolCleared { .. } => cannot_reach_message(
            addr,
            unreachable_reason(&e.to_string()).unwrap_or("the connection was lost, try again"),
        ),
        ErrorKind::Io(cause) => cannot_reach_message(addr, &io_reason(cause)),
        ErrorKind::InvalidTlsConfig { message, .. } => {
            format!("TLS problem with {addr}: {}", short(message))
        }
        ErrorKind::InvalidArgument { message, .. } => {
            format!("Invalid MongoDB setting: {}", short(message))
        }
        other => short(&other.to_string()),
    }
}

/// Connection options for a source. `tls` is the vault credential's `ssl` flag:
/// it turns TLS on for host/port sources and for a `mongodb://` URI that does not
/// already enable it. It only ever turns TLS *on*: a URI saying `tls=true` (with
/// its own options) is left as written, and `ssl: true` over a URI that says
/// `tls=false` still connects with TLS, so a flagged credential never goes plaintext.
async fn build_options(
    host: &str,
    port: u16,
    user: &str,
    secret: &str,
    auth_db: &str,
    tls: bool,
) -> Result<ClientOptions, String> {
    if secret.starts_with("mongodb+srv://") {
        return Err("mongodb+srv:// is not supported — use a mongodb:// host list".into());
    }
    let mut o = if secret.starts_with("mongodb://") {
        // Generic message: the parse error can quote the URI (with its password).
        ClientOptions::parse(secret)
            .await
            .map_err(|_| "invalid MongoDB connection string".to_string())?
    } else {
        let mut o = ClientOptions::default();
        o.hosts = vec![ServerAddress::Tcp { host: host.to_string(), port: Some(port) }];
        o.direct_connection = Some(true);
        if !user.is_empty() {
            // `auth_db` is the vault entry's database; empty = server default (admin).
            let mut c = Credential::builder()
                .username(user.to_string())
                .password(secret.to_string())
                .build();
            if !auth_db.is_empty() {
                c.source = Some(auth_db.to_string());
            }
            o.credential = Some(c);
        }
        o
    };
    if tls && !matches!(o.tls, Some(Tls::Enabled(_))) {
        o.tls = Some(Tls::Enabled(TlsOptions::default()));
    }
    let t = Duration::from_secs(CONNECT_TIMEOUT_SECS);
    o.connect_timeout = Some(t);
    o.server_selection_timeout = Some(t);
    o.app_name = Some("portal-desktop".to_string());
    Ok(o)
}

/// "Could not reach / talk to a server": the shapes a TLS mismatch (handshake
/// closed by the server, certificate rejected) comes back as.
///
/// A selection failure only counts when no server could be reached: with servers answering
/// over TLS (a replica set with no primary), blaming TLS would be the wrong diagnosis.
fn is_connect_failure(e: &Error) -> bool {
    match &*e.kind {
        ErrorKind::ServerSelection { message, .. } => !is_no_suitable_server(message),
        ErrorKind::Io(_)
        | ErrorKind::InvalidTlsConfig { .. }
        | ErrorKind::ConnectionPoolCleared { .. } => true,
        _ => false,
    }
}

/// The connection died after it was made: the write may or may not have reached the server.
fn is_dropped_mid_write(e: &Error) -> bool {
    matches!(*e.kind, ErrorKind::Io(_) | ErrorKind::ConnectionPoolCleared { .. })
}

fn write_outcome_unknown_message(addr: &str) -> String {
    format!(
        "The connection to {addr} failed during the write, so it may or may not have been \
         applied. Check the document before trying again."
    )
}

fn tls_failure_message(addr: &str) -> String {
    format!(
        "Could not connect to {addr} over TLS. The server may not accept TLS (this \
         credential has SSL turned on), it may be unreachable, or its certificate was \
         rejected."
    )
}

impl MongoDriver {
    /// `secret` is the stored password; if it is a `mongodb://` URI it is used
    /// as the whole connection string instead. `tls`: see `build_options`.
    pub async fn connect(
        host: &str,
        port: u16,
        user: &str,
        secret: &str,
        auth_db: &str,
        tls: bool,
    ) -> Result<Self, String> {
        let o = build_options(host, port, user, secret, auth_db, tls).await?;
        let addr = o.hosts.first().map_or_else(|| format!("{host}:{port}"), |h| h.to_string());
        // The URI form carries its own user; the credential's `user` is empty then.
        let user = o.credential.as_ref().and_then(|c| c.username.clone()).unwrap_or_default();
        let tls = matches!(o.tls, Some(Tls::Enabled(_)));
        let client = Client::with_options(o).map_err(|e| {
            crate::log_warn!("DbExplorer", "MongoDB client setup for {addr} failed: {e}");
            describe(&e, &addr, &user)
        })?;
        Ok(Self { client, tls, addr, user })
    }

    /// A driver error as text. Over TLS a connect-class failure is nearly always a
    /// TLS mismatch, and says nothing about that by itself: show a plain message.
    /// Anything else goes through `describe`. The raw error always goes to the app log.
    fn fail(&self, e: Error) -> String {
        crate::log_warn!("DbExplorer", "MongoDB error from {}: {e}", self.addr);
        if self.tls && is_connect_failure(&e) {
            return tls_failure_message(&self.addr);
        }
        describe(&e, &self.addr, &self.user)
    }

    /// `fail` for insert / replace / delete. A connection that drops while a write is
    /// in flight (an I/O error, after a server was selected) may have applied it, so
    /// that is not reported as "could not connect": say the outcome is unknown. A
    /// failure to select a server at all (the TLS-mismatch shape) sent nothing.
    fn fail_write(&self, e: Error) -> String {
        if is_dropped_mid_write(&e) {
            crate::log_warn!("DbExplorer", "MongoDB write to {} lost its connection: {e}", self.addr);
            return write_outcome_unknown_message(&self.addr);
        }
        self.fail(e)
    }

    fn coll(&self, db: &str, coll: &str) -> mongodb::Collection<Document> {
        self.client.database(db).collection(coll)
    }

    pub async fn list_databases(&self) -> Result<Vec<String>, String> {
        let err = |e: Error| self.fail(e); // TLS-aware, readable message, raw error logged
        let mut v = self
            .client
            .list_database_names()
            .authorized_databases(true)
            .await
            .map_err(err)?;
        v.sort();
        Ok(v)
    }

    pub async fn list_collections(&self, db: &str) -> Result<Vec<String>, String> {
        let err = |e: Error| self.fail(e);
        let mut v = self.client.database(db).list_collection_names().await.map_err(err)?;
        v.sort();
        Ok(v)
    }

    pub async fn find(
        &self,
        db: &str,
        coll: &str,
        filter_text: &str,
        limit: usize,
        skip: u64,
    ) -> Result<MongoPage, String> {
        let err = |e: Error| self.fail(e);
        let filter = parse_filter(filter_text)?;
        let c = self.coll(db, coll);
        let cap = limit.clamp(1, ROW_CAP);
        let docs: Vec<Document> = c
            .find(filter.clone())
            .sort(doc! { "_id": 1 }) // stable paging
            .limit(cap as i64)
            .skip(skip)
            .max_time(QUERY_TIMEOUT)
            .await
            .map_err(err)?
            .try_collect()
            .await
            .map_err(err)?;
        // Empty filter: O(1) metadata count. Filtered: a real scan; if it fails or
        // times out the page still returns, with a lower-bound total (a full page
        // counts one extra so Next stays enabled).
        let total = if filter.is_empty() {
            c.estimated_document_count().max_time(QUERY_TIMEOUT).await.map_err(err)?
        } else {
            c.count_documents(filter).max_time(QUERY_TIMEOUT).await.unwrap_or(
                skip + docs.len() as u64 + u64::from(docs.len() == cap),
            )
        };
        Ok(MongoPage { docs: docs.into_iter().map(to_mongo_doc).collect(), total })
    }

    /// Returns the new document's `_id` as text.
    pub async fn insert(&self, db: &str, coll: &str, text: &str) -> Result<String, String> {
        let err = |e: Error| self.fail_write(e);
        let d = parse_doc(text)?;
        let r = self.coll(db, coll).insert_one(d).await.map_err(err)?;
        Ok(id_text(r.inserted_id))
    }

    pub async fn replace(&self, db: &str, coll: &str, id: &str, text: &str) -> Result<(), String> {
        let err = |e: Error| self.fail_write(e);
        let id = parse_id(id)?;
        let new = replacement(&id, text)?;
        let r = self.coll(db, coll).replace_one(id_filter(id), new).await.map_err(err)?;
        if r.matched_count == 0 {
            return Err("no document with that _id — nothing replaced".into());
        }
        Ok(())
    }

    pub async fn delete(&self, db: &str, coll: &str, id: &str) -> Result<(), String> {
        let err = |e: Error| self.fail_write(e);
        let id = parse_id(id)?;
        let r = self.coll(db, coll).delete_one(id_filter(id)).await.map_err(err)?;
        if r.deleted_count == 0 {
            return Err("no document with that _id — nothing deleted".into());
        }
        Ok(())
    }
}

/// Ordered extended-JSON tree (see module doc for why not `serde_json::Value`).
enum Ejson {
    Doc(Vec<(String, Ejson)>),
    Arr(Vec<Ejson>),
    Leaf(serde_json::Value),
}

impl Serialize for Ejson {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Ejson::Doc(v) => {
                let mut m = s.serialize_map(Some(v.len()))?;
                for (k, x) in v {
                    m.serialize_entry(k, x)?;
                }
                m.end()
            }
            Ejson::Arr(v) => s.collect_seq(v),
            Ejson::Leaf(v) => v.serialize(s),
        }
    }
}

/// `canonical` keeps numeric widths (`$numberLong`) — used for `_id`, which is
/// sent back verbatim. Document bodies use relaxed (readable) output.
fn ejson(b: Bson, canonical: bool) -> Ejson {
    match b {
        Bson::Document(d) => {
            Ejson::Doc(d.into_iter().map(|(k, v)| (k, ejson(v, canonical))).collect())
        }
        Bson::Array(a) => Ejson::Arr(a.into_iter().map(|v| ejson(v, canonical)).collect()),
        // Int widths survive the text round trip: plain JSON ints re-parse as
        // Int32 when they fit (and negatives as Int64), so only these are tagged.
        leaf @ (Bson::Int64(_) | Bson::Int32(..0)) => Ejson::Leaf(leaf.into_canonical_extjson()),
        leaf if canonical => Ejson::Leaf(leaf.into_canonical_extjson()),
        leaf => Ejson::Leaf(leaf.into_relaxed_extjson()),
    }
}

fn id_text(id: Bson) -> String {
    serde_json::to_string(&ejson(id, true)).unwrap_or_default()
}

fn to_mongo_doc(d: Document) -> MongoDoc {
    let id = d.get("_id").cloned().map(id_text);
    let json = serde_json::to_string_pretty(&ejson(Bson::Document(d), false)).unwrap_or_default();
    MongoDoc { id, json }
}

fn parse_doc(text: &str) -> Result<Document, String> {
    match serde_json::from_str::<Bson>(text).map_err(|e| format!("invalid JSON: {e}"))? {
        Bson::Document(d) => Ok(d),
        _ => Err("expected a JSON object".into()),
    }
}

/// `_id` is caller-supplied text, so it must be a plain value: null, regex and
/// operator documents (`{"$gt": ...}`) are rejected, and `id_filter` wraps it
/// in `$eq` so nothing that slips through can act as an operator.
fn parse_id(text: &str) -> Result<Bson, String> {
    let id = serde_json::from_str::<Bson>(text).map_err(|e| format!("invalid _id: {e}"))?;
    let why = match &id {
        Bson::Null => Some("is null"),
        Bson::RegularExpression(_) => Some("is a regular expression"),
        Bson::Document(d) if d.keys().next().is_some_and(|k| k.starts_with('$')) => {
            Some("starts with $")
        }
        _ => None,
    };
    match why {
        Some(why) => Err(format!("A document whose _id {why} cannot be edited or deleted here")),
        None => Ok(id),
    }
}

fn id_filter(id: Bson) -> Document {
    doc! { "_id": { "$eq": id } }
}

fn parse_filter(text: &str) -> Result<Document, String> {
    if text.trim().is_empty() {
        return Ok(Document::new());
    }
    let d = parse_doc(text)?;
    check_filter(&Bson::Document(d.clone()))?;
    Ok(d)
}

/// Rejects server-side JS operators at any depth (`$expr`, `$or`, arrays...).
fn check_filter(b: &Bson) -> Result<(), String> {
    match b {
        Bson::Document(d) => d.iter().try_for_each(|(k, v)| {
            if FORBIDDEN.contains(&k.as_str()) {
                Err(format!("{k} is not allowed in a filter"))
            } else {
                check_filter(v)
            }
        }),
        Bson::Array(a) => a.iter().try_for_each(check_filter),
        _ => Ok(()),
    }
}

/// Ints compare by value so a displayed Int64 `_id` matches its re-parsed Int32.
fn same_id(a: &Bson, b: &Bson) -> bool {
    let n = |x: &Bson| match x {
        Bson::Int32(i) => Some(i64::from(*i)),
        Bson::Int64(i) => Some(*i),
        _ => None,
    };
    match (n(a), n(b)) {
        (Some(x), Some(y)) => x == y,
        _ => a == b,
    }
}

/// The replacement body for `replace_one({_id: orig}, ...)`: `_id` stripped
/// (it is immutable), and an `_id` that differs from the original is an error.
///
/// A hand-typed plain int still re-parses as Int32 when it fits;
/// `{"$numberLong": "5"}` forces the type.
fn replacement(orig: &Bson, text: &str) -> Result<Document, String> {
    if matches!(orig, Bson::Null) {
        return Err("document has a null _id — it cannot be replaced safely".into());
    }
    let mut d = parse_doc(text)?;
    if let Some(new) = d.remove("_id") {
        if !same_id(&new, orig) {
            return Err("_id cannot be changed — insert a new document instead".into());
        }
    }
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filter_ok(s: &str) -> bool {
        parse_filter(s).is_ok()
    }

    #[test]
    fn guard_rejects_js_at_any_depth() {
        assert!(!filter_ok(r#"{"$where": "1"}"#));
        assert!(!filter_ok(r#"{"$expr": {"$function": {"body": "x"}}}"#));
        assert!(!filter_ok(r#"{"$or": [{"a": 1}, {"$where": "1"}]}"#));
        assert!(!filter_ok(r#"{"a": {"$accumulator": {}}}"#));
        assert!(filter_ok(r#"{"a": {"$regex": "^x"}, "b": {"$gt": 3}}"#));
        assert!(filter_ok("  "));
    }

    #[test]
    fn ejson_round_trip_keeps_order_and_types() {
        let src = r#"{"z":1,"_id":{"$oid":"507f1f77bcf86cd799439011"},"a":{"y":2,"b":3},"d":{"$date":"2020-01-02T03:04:05Z"},"big":{"$numberLong":"9007199254740993"}}"#;
        let d = parse_doc(src).unwrap();
        let out = to_mongo_doc(d.clone());
        assert_eq!(out.id.as_deref(), Some(r#"{"$oid":"507f1f77bcf86cd799439011"}"#));
        let top: Vec<&str> = d.keys().map(String::as_str).collect();
        assert_eq!(top, ["z", "_id", "a", "d", "big"]);
        // pretty text lists top-level keys in the same order
        let pos: Vec<usize> = top.iter().map(|k| out.json.find(&format!("\"{k}\":")).unwrap()).collect();
        assert!(pos.windows(2).all(|w| w[0] < w[1]));
        assert!(out.json.contains("9007199254740993"));
        assert_eq!(parse_doc(&out.json).unwrap(), d);
        // canonical id keeps Int64
        assert_eq!(id_text(Bson::Int64(5)), r#"{"$numberLong":"5"}"#);
        assert_eq!(parse_id(&id_text(Bson::Int64(5))).unwrap(), Bson::Int64(5));
    }

    #[test]
    fn int_widths_and_compound_ids_survive_text_round_trip() {
        let d = doc! { "a": 5i64, "b": -3i32, "c": -3i64, "d": 7i32, "_id": doc! { "k": 5i64, "n": -1i32 } };
        let out = to_mongo_doc(d.clone());
        assert_eq!(parse_doc(&out.json).unwrap(), d);
        let id = parse_id(out.id.as_deref().unwrap()).unwrap();
        assert_eq!(id, d.get("_id").unwrap().clone());
        assert!(replacement(&id, &out.json).is_ok());
    }

    #[test]
    fn parse_id_rejects_null_and_operators() {
        assert!(parse_id("null").is_err());
        assert!(parse_id(r#"{"$gt": 1}"#).is_err());
        assert!(parse_id(r#"{"$gt": {"$minKey": 1}}"#).is_err());
        assert!(parse_id(r#"{"$regularExpression": {"pattern": ".*", "options": ""}}"#).is_err());
        assert!(parse_id(r#"{"$oid":"507f1f77bcf86cd799439011"}"#).is_ok());
        assert!(parse_id(r#"{"a": 1}"#).is_ok());
        assert_eq!(id_filter(Bson::Int32(1)), doc! { "_id": { "$eq": 1 } });
    }

    #[test]
    fn replacement_id_rules() {
        let oid = parse_id(r#"{"$oid":"507f1f77bcf86cd799439011"}"#).unwrap();
        let d = replacement(&oid, r#"{"_id":{"$oid":"507f1f77bcf86cd799439011"},"a":1}"#).unwrap();
        assert!(d.get("_id").is_none() && d.get_i32("a") == Ok(1));
        assert!(replacement(&oid, r#"{"_id":{"$oid":"507f1f77bcf86cd799439012"}}"#).is_err());
        assert!(replacement(&Bson::Null, r#"{"a":1}"#).is_err());
        assert!(replacement(&Bson::Int64(5), r#"{"_id":5}"#).is_ok());
        assert!(replacement(&oid, "[1]").is_err());
    }

    fn tls_on(o: &ClientOptions) -> bool {
        matches!(o.tls, Some(Tls::Enabled(_)))
    }

    #[tokio::test]
    async fn ssl_flag_turns_tls_on_and_never_off() {
        // host/port source: the flag is the only switch
        assert!(tls_on(&build_options("h", 27017, "u", "p", "", true).await.unwrap()));
        assert!(build_options("h", 27017, "u", "p", "", false).await.unwrap().tls.is_none());
        // URI without TLS options: the flag upgrades it, no flag leaves it plain
        let plain = "mongodb://h:27017/?directConnection=true";
        assert!(build_options("h", 1, "", plain, "", false).await.unwrap().tls.is_none());
        assert!(tls_on(&build_options("h", 1, "", plain, "", true).await.unwrap()));
        // URI that already enables TLS keeps its own options, flag or not
        for flag in [false, true] {
            for q in ["tls=true", "ssl=true"] {
                let uri = format!("mongodb://h:27017/?{q}&tlsAllowInvalidCertificates=true");
                let o = build_options("h", 1, "", &uri, "", flag).await.unwrap();
                match o.tls {
                    Some(Tls::Enabled(t)) => assert_eq!(t.allow_invalid_certificates, Some(true)),
                    other => panic!("{q} flag={flag}: {other:?}"),
                }
            }
        }
        // `ssl: true` over a URI that says tls=false must not stay plaintext;
        // without the flag the URI is honoured as written
        let off = "mongodb://h:27017/?tls=false";
        assert!(tls_on(&build_options("h", 1, "", off, "", true).await.unwrap()));
        assert!(!tls_on(&build_options("h", 1, "", off, "", false).await.unwrap()));
        // errors stay generic (no URI echo) and srv is still refused
        assert!(build_options("h", 1, "", "mongodb://", "", true).await.unwrap_err().contains("invalid"));
        assert!(build_options("h", 1, "", "mongodb+srv://h/db", "", true).await.is_err());
    }

    #[tokio::test]
    async fn tls_mismatch_gets_a_plain_message() {
        let io = || Error::from(std::io::ErrorKind::ConnectionReset);
        assert!(is_connect_failure(&io()));
        assert!(!is_connect_failure(&Error::from(ErrorKind::SessionsNotSupported)));
        // Client::with_options connects lazily, so no server is needed.
        let tls = MongoDriver::connect("127.0.0.1", 1, "", "", "", true).await.unwrap();
        let plain = MongoDriver::connect("127.0.0.1", 1, "", "", "", false).await.unwrap();
        let msg = tls.fail(io());
        assert_eq!(msg, tls_failure_message("127.0.0.1:1"));
        assert!(msg.contains("127.0.0.1:1") && msg.contains("TLS"));
        assert!(!msg.contains("Kind:"), "{msg}");
        // plain connections get the plain reason, not the driver dump (QA-242)
        assert_eq!(plain.fail(io()), "Cannot reach 127.0.0.1:1 (connection closed by the server)");
        // a non-connect error over TLS is not blamed on TLS
        assert!(!tls.fail(Error::from(ErrorKind::SessionsNotSupported)).contains("over TLS"));
    }

    #[tokio::test]
    async fn a_connection_lost_during_a_write_does_not_claim_it_failed_to_connect() {
        let io = || Error::from(std::io::ErrorKind::ConnectionReset);
        assert!(is_dropped_mid_write(&io()));
        assert!(!is_dropped_mid_write(&Error::from(ErrorKind::SessionsNotSupported)));
        let tls = MongoDriver::connect("127.0.0.1", 1, "", "", "", true).await.unwrap();
        let msg = tls.fail_write(io());
        assert_eq!(msg, write_outcome_unknown_message("127.0.0.1:1"));
        assert!(msg.contains("may or may not have been applied"), "{msg}");
        assert!(!msg.contains("Could not connect"), "{msg}");
        // reads on the same connection keep the TLS message
        assert_eq!(tls.fail(io()), tls_failure_message("127.0.0.1:1"));
        // other errors go through `describe`
        let other = Error::from(ErrorKind::SessionsNotSupported);
        assert_eq!(tls.fail_write(other), describe(&Error::from(ErrorKind::SessionsNotSupported), "127.0.0.1:1", ""));
        // a plain connection that drops mid-write is just as unknown
        let plain = MongoDriver::connect("127.0.0.1", 1, "", "", "", false).await.unwrap();
        assert_eq!(plain.fail_write(io()), write_outcome_unknown_message("127.0.0.1:1"));
    }

    fn command_err(d: Document) -> Error {
        Error::from(ErrorKind::Command(mongodb::bson::from_document(d).unwrap()))
    }

    fn write_err(d: Document) -> Error {
        Error::from(ErrorKind::Write(WriteFailure::WriteError(mongodb::bson::from_document(d).unwrap())))
    }

    /// The driver's own text is a Debug tree (QA-242): none of its markers may reach the screen.
    fn assert_plain(msg: &str) {
        for raw in ["Kind:", "labels:", "RawDocumentBuf", "Topology:", "server response"] {
            assert!(!msg.contains(raw), "{raw} in {msg}");
        }
    }

    #[test]
    fn server_errors_read_as_one_sentence() {
        let addr = "127.0.0.1:27017";
        let cmd = |code: i32, name: &str, msg: &str, user: &str| {
            let e = command_err(doc! { "code": code, "codeName": name, "errmsg": msg });
            let m = describe(&e, addr, user);
            assert_plain(&m);
            m
        };
        assert_eq!(cmd(2, "BadValue", "unknown operator: $bogus", ""), "Unknown filter operator $bogus");
        assert_eq!(
            cmd(50, "MaxTimeMSExpired", "operation exceeded time limit", ""),
            "The query took longer than 30 s and was stopped"
        );
        assert!(cmd(18, "AuthenticationFailed", "Authentication failed.", "qa_nouser")
            .starts_with("Authentication failed for user qa_nouser."));
        assert!(cmd(18, "AuthenticationFailed", "Authentication failed.", "")
            .starts_with("Authentication failed at 127.0.0.1:27017."));
        let denied = cmd(13, "Unauthorized", "not authorized on admin to execute command { listDatabases: 1 }", "u");
        assert!(denied.starts_with("Not authorized") && denied.contains("listDatabases"), "{denied}");
        assert_eq!(
            cmd(9999, "Weird", "some  thing\nwrong", ""),
            "The server rejected the request: some thing wrong (Weird)"
        );
        assert_eq!(cmd(9999, "", "", ""), "The server rejected the request (code 9999)");
    }

    #[test]
    fn write_errors_read_as_one_sentence() {
        let w = |code: i32, msg: &str| {
            let m = describe(&write_err(doc! { "code": code, "errmsg": msg }), "h:1", "");
            assert_plain(&m);
            m
        };
        let dup_id = "E11000 duplicate key error collection: db.c index: _id_ dup key: { _id: 1 }";
        assert_eq!(w(11000, dup_id), "A document with this _id already exists");
        let dup_other = "E11000 duplicate key error collection: db.c index: a_1 dup key: { a: 1 }";
        assert!(w(11000, dup_other).starts_with("A unique index rejects this document: E11000"));
        assert!(w(121, "Document failed validation").contains("validation rules"));
        assert_eq!(w(8, "boom"), "The server rejected the write: boom");
    }

    #[test]
    fn unreachable_servers_say_why() {
        // The driver's real server-selection text for a refused port (QA-242).
        let refused = "Kind: Server selection timeout: No available servers. Topology: { Type: Single, \
            Servers: [ { Address: 127.0.0.1:27999, Type: Unknown, Error: Kind: I/O error: No connection \
            could be made because the target machine actively refused it. (os error 10061), labels: {} } ] }";
        assert_eq!(unreachable_reason(refused), Some("connection refused"));
        assert_eq!(unreachable_reason("I/O error: Connection refused (os error 111)"), Some("connection refused"));
        assert_eq!(unreachable_reason("I/O error: failed to lookup address information"), Some("host name not found"));
        assert_eq!(unreachable_reason("I/O error: Connection timed out (os error 110)"), Some("timed out"));
        // "Server selection timeout" alone says nothing about the cause
        assert_eq!(unreachable_reason("Kind: Server selection timeout: No available servers."), None);

        let refused_io = Error::from(io::ErrorKind::ConnectionRefused);
        assert_eq!(describe(&refused_io, "127.0.0.1:27999", ""), "Cannot reach 127.0.0.1:27999 (connection refused)");
        let timed_out = Error::from(io::ErrorKind::TimedOut);
        assert_eq!(describe(&timed_out, "h:1", ""), "Cannot reach h:1 (timed out)");
    }

    #[test]
    fn a_selection_failure_with_servers_answering_is_not_an_unreachable_host() {
        // Servers answered (a secondary is up) but none is selectable: the driver says "None of
        // the available servers suitable", not "No available servers".
        let no_primary = "Kind: Server selection timeout: None of the available servers suitable for \
            criteria ReadPreference(Primary). Topology: { Type: ReplicaSetNoPrimary, Set Name: rs0, \
            Servers: [ { Address: h:27017, Type: RsSecondary, Average RTT: 1.2ms } ] }, labels: {}";
        assert!(is_no_suitable_server(no_primary));
        let m = selection_failure_message("h:27017", no_primary);
        assert!(m.starts_with("No suitable server at h:27017"), "{m}");
        assert!(m.contains("no primary") && !m.contains("Cannot reach"), "{m}");
        assert_plain(&m);

        // No server answered: the reason comes from the I/O error inside the topology text
        let down = "Kind: Server selection timeout: No available servers. Topology: { Type: Single, \
            Servers: [ { Address: h:1, Type: Unknown, Error: Kind: I/O error: Connection refused (os error 111) } ] }";
        assert_eq!(selection_failure_message("h:1", down), "Cannot reach h:1 (connection refused)");
        // ... and with nothing recognisable, the wait is named
        assert!(!is_no_suitable_server(down));
        let silent = "Kind: Server selection timeout: No available servers. Topology: { Type: Single, Servers: [] }";
        assert_eq!(
            selection_failure_message("h:1", silent),
            format!("Cannot reach h:1 (no server answered within {CONNECT_TIMEOUT_SECS} s)")
        );
    }

    #[test]
    fn other_driver_errors_keep_only_their_own_sentence() {
        let m = describe(&Error::from(ErrorKind::SessionsNotSupported), "h:1", "");
        assert_eq!(m, "Attempted to start a session on a deployment that does not support sessions");
        assert_plain(&m);
    }

    #[test]
    fn long_server_text_is_one_short_line() {
        let s = short(&format!("a\n  b {}", "x".repeat(500)));
        assert!(s.starts_with("a b x") && !s.contains('\n'), "{s}");
        assert!(s.ends_with("...") && s.chars().count() == MAX_SERVER_TEXT + 3, "{s}");
        assert_eq!(short("  just  this "), "just this");
    }

    #[test]
    fn a_null_id_says_why_it_cannot_be_edited() {
        let e = parse_id("null").unwrap_err();
        assert!(e.contains("_id is null") && e.contains("cannot be edited or deleted"), "{e}");
        assert!(parse_id(r#"{"$gt": 1}"#).unwrap_err().contains("starts with $"));
        assert!(parse_id("{").unwrap_err().starts_with("invalid _id:"));
    }

    /// No server needed, but it waits out the server selection timeout. Over TLS an unreachable
    /// host keeps the TLS message: `is_connect_failure` still matches "No available servers".
    #[tokio::test]
    #[ignore = "waits out the 15 s server selection timeout"]
    async fn live_tls_unreachable_host_keeps_the_tls_message() {
        let d = MongoDriver::connect("127.0.0.1", 27999, "", "", "", true).await.unwrap();
        let e = d.list_databases().await.unwrap_err();
        assert_eq!(e, tls_failure_message("127.0.0.1:27999"), "{e}");
    }

    /// No server needed, but it waits out the server selection timeout.
    #[tokio::test]
    #[ignore = "waits out the 15 s server selection timeout"]
    async fn live_unreachable_host_is_a_plain_sentence() {
        let d = MongoDriver::connect("127.0.0.1", 27999, "", "", "", false).await.unwrap();
        let e = d.list_databases().await.unwrap_err();
        assert_eq!(e, "Cannot reach 127.0.0.1:27999 (connection refused)", "{e}");
    }

    /// READ-ONLY against the owner's local mongod: a wrong user, then an unknown filter operator.
    #[tokio::test]
    #[ignore = "needs a mongod on 127.0.0.1:27017"]
    async fn live_auth_and_bad_operator_errors_are_plain() {
        let bad = MongoDriver::connect("127.0.0.1", 27017, "qa_nouser", "wrong-pass", "admin", false).await.unwrap();
        let e = bad.list_databases().await.unwrap_err();
        assert!(e.starts_with("Authentication failed for user qa_nouser"), "{e}");
        assert_plain(&e);
        let d = MongoDriver::connect("127.0.0.1", 27017, "", "", "", false).await.unwrap();
        let e = d
            .find("portal_qa_scratch", "qa_docs", r#"{"a":{"$bogus":1}}"#, 1, 0)
            .await
            .err()
            .expect("an unknown operator must fail");
        assert_eq!(e, "Unknown filter operator $bogus", "{e}");
    }

    /// READ-ONLY connect to a mongod WITHOUT TLS: `ssl: true` must fail with the
    /// plain TLS message, never connect in plaintext.
    #[tokio::test]
    #[ignore = "needs a plaintext mongod on 127.0.0.1:27017"]
    async fn live_ssl_flag_fails_against_a_plaintext_server() {
        let d = MongoDriver::connect("127.0.0.1", 27017, "", "", "", true).await.unwrap();
        let e = d.list_databases().await.unwrap_err();
        assert_eq!(e, tls_failure_message("127.0.0.1:27017"), "{e}");
    }

    /// READ-ONLY against the owner's real local mongod: list + find only.
    #[tokio::test]
    #[ignore = "needs a mongod on 127.0.0.1:27017"]
    async fn live_list_and_find_read_only() {
        let d = MongoDriver::connect("127.0.0.1", 27017, "", "", "", false).await.unwrap();
        let dbs = d.list_databases().await.unwrap();
        assert!(!dbs.is_empty());
        for db in dbs.iter().filter(|n| n.as_str() != "local") {
            if let Some(c) = d.list_collections(db).await.unwrap().first() {
                let p = d.find(db, c, "", 2, 0).await.unwrap();
                assert!(p.docs.len() <= 2);
                return;
            }
        }
    }
}
