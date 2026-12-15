//! Redis engine (P4). A concrete driver, not a `DbDriver`: keys / typed values /
//! TTLs, not tables and SQL.
//!
//! Safety: never `KEYS` (cursor `SCAN` only, bounded per call), values are
//! size-capped, the connection string / password is never echoed or logged (no
//! `Debug` on `RedisDriver`, connect errors are generic), and writes are gated
//! by the command layer's `require_editable`. A write is one command built by
//! `RedisWrite::args`, the same text the confirm dialog shows.
//!
//! Compare-and-set: every edit / delete is `WATCH key` -> re-read -> compare the
//! version token -> `MULTI <the command> EXEC`, on the one connection of the call.
//! A token mismatch, a key that vanished, or an `EXEC` aborted by a concurrent
//! change is a conflict, never a silent overwrite. No `EVAL` / Lua.
//!
//! Version token: `RedisValue::version` is a hash (SHA-256, first 16 bytes, hex)
//! over the type, the length and the raw bytes that were read. The read hands it
//! out, the frontend echoes it on write / delete, and the write recomputes it from
//! a fresh read under `WATCH` with the same code (`load`), so a large value never
//! crosses IPC just to be compared. A string is read up to `MAX_STRING` bytes, so
//! its token covers the whole value when it fits (a longer one is hashed by its
//! length and prefix, and is never editable, only deletable). A collection's token
//! covers the type, the length and the rows read (order-independent for hash and
//! set): anything past the cap is not covered. A kind the viewer does not read
//! (stream, ReJSON) is covered by its type only.
//!
//! ponytail: a fresh connection per call, like the SQL pool-per-call. Cache it
//! in `DbExplorerState` if remote handshakes measurably hurt.

use ::redis::aio::MultiplexedConnection;
use ::redis::{
    AsyncConnectionConfig, ConnectionAddr, ConnectionInfo, ErrorKind, IntoConnectionInfo,
    RedisError, ServerErrorKind, Value,
};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use crate::domains::database_explorer::sql_server::{CONNECT_TIMEOUT_SECS, DEFAULT_CREDS_HINT};
use crate::domains::database_explorer::sqlite::ROW_CAP;
use crate::domains::database_explorer::types::{RedisDb, RedisScan, RedisValue, RedisWrite};

/// The UI matches on these phrases to offer a reload (like "Vault is locked"):
/// keep "changed since you opened it" and "no longer exists" in them.
pub const CHANGED: &str =
    "This key changed since you opened it — reload it to see the current value.";
pub const VANISHED: &str = "This key no longer exists — it was deleted or expired since you opened it.";
const NO_VERSION: &str =
    "This edit has no version of the key it was based on — reload the key and try again.";
/// Redis's default `databases` setting, assumed when CONFIG cannot say.
const DEFAULT_DATABASES: u32 = 16;
/// Longest TTL a write takes (seconds): the largest whole number a JS number holds
/// exactly, so the UI's check (`MAX_TTL_SECONDS`) and this one agree. Redis itself
/// stops a little under `i64::MAX / 1000`, minus the clock.
const MAX_TTL_SECS: u64 = (1 << 53) - 1;

const RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);
/// Largest string body read (bytes).
const MAX_STRING: usize = 1 << 20;
/// Most SCAN rounds per call: bounds a sparse pattern on a huge db.
const MAX_ROUNDS: usize = 20;
/// Largest single list / set / hash / zset cell (bytes).
const MAX_CELL: usize = 64 << 10;
/// Stop reading a list / set / hash / zset once this many bytes are in hand.
const BYTE_BUDGET: usize = 8 << 20;
/// Elements per LRANGE / ZRANGE round (and HSCAN / SSCAN COUNT), so the budget is checked often.
// ponytail: one chunk can still overshoot by CHUNK x 512MB; lower CHUNK if that ever matters.
const CHUNK: usize = 10;

fn over_budget(bytes: usize) -> bool {
    bytes >= BYTE_BUDGET
}

pub struct RedisDriver {
    con: MultiplexedConnection,
    creds: Creds,
}

/// Where a connection's credentials came from: decides what an auth failure means.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CredOrigin {
    /// An SDK / Docker service: Portal guessed (no user, no password).
    Discovered,
    /// A vault credential, or the `redis://` URL held in its secret.
    Vault,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Creds {
    origin: CredOrigin,
    /// A password was sent (or is in the URL).
    has_password: bool,
}

/// What a failed Redis call means for the user.
#[derive(Debug, PartialEq, Eq)]
enum Failure {
    /// Not (or wrongly) authenticated: NOAUTH, WRONGPASS, a rejected AUTH.
    Auth,
    /// The server answered but will not run this command: ACL NOPERM, or a
    /// disabled / renamed command (`ERR unknown command`).
    Refused,
    /// The server could not be asked: network, timeout, loading, protocol...
    Other,
}

/// A failed pipeline (`TYPE` + `TTL` in `load`) reaches us as one error that has
/// lost the server's code (`kind()` is `Extension` for NOAUTH, `code()` is `None`).
/// The first server error inside it is what to classify and word; any other
/// error is returned as is.
fn unpack(e: &RedisError) -> RedisError {
    match e.clone().into_server_errors().and_then(|items| items.first().map(|(_, s)| s.clone())) {
        Some(first) => RedisError::from(first),
        None => e.clone(),
    }
}

fn classify(e: &RedisError) -> Failure {
    let e = &unpack(e);
    match (e.code(), e.kind()) {
        (Some("NOAUTH" | "WRONGPASS"), _) | (_, ErrorKind::AuthenticationFailed) => Failure::Auth,
        (_, ErrorKind::Server(ServerErrorKind::NoPerm | ServerErrorKind::ResponseError)) => {
            Failure::Refused
        }
        _ => Failure::Other,
    }
}

/// A server error as redis-cli would print it (`ERR invalid expire time in 'set'
/// command`), not the driver's `ResponseError: ...` / `"WRONGTYPE": ...`. `None` for
/// an error the server did not send (network, parse, ...).
fn server_text(e: &RedisError) -> Option<String> {
    let code = e.code()?;
    Some(match e.detail() {
        Some(d) => format!("{code} {d}"),
        None => code.to_string(),
    })
}

/// A failed call as text. Auth and ACL failures get a sentence saying what to
/// do instead of the driver's `"NOAUTH": Authentication required.`; any other
/// server reply is shown as the server said it, and what is left keeps the
/// driver's text.
fn describe(e: &RedisError, creds: Creds) -> String {
    let e = &unpack(e);
    match classify(e) {
        Failure::Auth => auth_message(creds),
        Failure::Refused if e.code() == Some("NOPERM") => format!(
            "The Redis user is not allowed to run this command: {}",
            e.detail().unwrap_or("ACL permission denied (NOPERM)")
        ),
        _ => match server_text(e) {
            Some(t) => format!("Redis refused the command: {t}"),
            None => e.to_string(),
        },
    }
}

/// Where a connect went: `host:port` and whether TLS is on. Built from the address
/// only, never from the URL, which holds the password.
#[derive(Debug, PartialEq, Eq)]
struct Endpoint {
    addr: String,
    tls: bool,
}

impl Endpoint {
    fn of(info: &ConnectionInfo) -> Self {
        // `ConnectionAddr`'s own text is `host:port`, which cannot be told from an IPv6 address.
        let (addr, tls) = match info.addr() {
            ConnectionAddr::Tcp(host, port) => (host_port(host, *port), false),
            ConnectionAddr::TcpTls { host, port, .. } => (host_port(host, *port), true),
            other => (other.to_string(), false),
        };
        Self { addr, tls }
    }
}

/// `host:port`, with an IPv6 host in brackets (`[::1]:6379`).
fn host_port(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

/// Why the network side of a connect failed.
#[derive(Debug, PartialEq, Eq)]
enum Cause {
    /// Nothing listens on that host and port.
    Refused,
    /// No answer within `CONNECT_TIMEOUT_SECS`: a firewalled or dead host, or (a
    /// plaintext client against a TLS port, or the other way round) a handshake
    /// the server never completes.
    TimedOut,
    /// The host name did not resolve.
    NoHost,
    /// No route to the host or network.
    Unreachable,
    /// The server closed the connection before answering.
    Dropped,
    /// Anything else from the socket or the TLS layer.
    Other,
}

fn cause(e: &RedisError) -> Cause {
    if e.is_connection_refusal() {
        return Cause::Refused;
    }
    if e.is_timeout() {
        return Cause::TimedOut;
    }
    // The driver hides the `io::Error` behind its own type, so these two are read
    // from its text (the OS wording differs by platform).
    let t = e.to_string().to_lowercase();
    if ["no such host", "lookup address", "name or service not known", "name resolution"]
        .iter()
        .any(|p| t.contains(p))
    {
        Cause::NoHost
    } else if t.contains("unreachable") || t.contains("no route to host") {
        Cause::Unreachable
    } else if e.is_connection_dropped() {
        Cause::Dropped
    } else {
        Cause::Other
    }
}

/// One sentence for a connect that failed before the server could answer: what is
/// wrong, and which setting to look at. The host and port are the ones tried.
fn wire_message(e: &RedisError, at: &Endpoint) -> String {
    let addr = &at.addr;
    let secs = CONNECT_TIMEOUT_SECS;
    match (cause(e), at.tls) {
        (Cause::Refused, _) => format!(
            "Connection refused by {addr} — nothing is listening there. Is the Redis server \
             running, and are the host and port right?"
        ),
        (Cause::TimedOut, true) => format!(
            "No answer from {addr} within {secs} s — the host may be unreachable or blocked, or \
             the server does not speak TLS. TLS is on for this source: check the credential's \
             ssl setting (or use a plain redis:// address)."
        ),
        (Cause::TimedOut, false) => format!(
            "No answer from {addr} within {secs} s — the host may be unreachable or blocked by a \
             firewall, or the server may require TLS (turn on the credential's ssl setting, or \
             use a rediss:// address)."
        ),
        (Cause::NoHost, _) => {
            format!("Cannot find the host in {addr} — check the host name in the credential.")
        }
        (Cause::Unreachable, _) => format!(
            "{addr} is unreachable from this machine — check the network, VPN and firewall."
        ),
        (Cause::Dropped, true) => format!(
            "{addr} closed the connection during the TLS handshake — the server may not speak \
             TLS. TLS is on for this source: check the credential's ssl setting (or use a plain \
             redis:// address)."
        ),
        (Cause::Dropped, false) => format!(
            "{addr} closed the connection before answering — if the server requires TLS, turn on \
             the credential's ssl setting (or use a rediss:// address)."
        ),
        (Cause::Other, true) if e.is_io_error() => format!(
            "TLS handshake with {addr} failed ({e}) — the server may not speak TLS, or its \
             certificate is not trusted. Check the credential's ssl setting."
        ),
        _ => match server_text(e) {
            Some(t) => format!("{addr} refused the connection: {t}"),
            None => format!("Cannot connect to {addr}: {e}"),
        },
    }
}

/// An auth failure, worded by where the credentials came from.
fn auth_message(creds: Creds) -> String {
    match (creds.origin, creds.has_password) {
        (CredOrigin::Discovered, _) => {
            format!("Redis requires authentication — {DEFAULT_CREDS_HINT}")
        }
        (CredOrigin::Vault, true) => "Redis rejected the saved username/password — check the \
                                      credential saved in the vault for this connection."
            .to_string(),
        (CredOrigin::Vault, false) => "This vault credential has no password, but the Redis \
                                       server requires one — add the password to the credential \
                                       saved in the vault for this connection."
            .to_string(),
    }
}

/// A failed connect, as one sentence per cause (`wire_message`), with the host and
/// port tried. Never the URL or the password: the address comes from `at`, and what
/// the driver says is only used for network and TLS errors, which happen before any
/// credential is sent. An auth failure is one the user can act on.
///
/// `SELECT` is sent on connect for `db != 0`; redis-rs reports its refusal as a
/// plain "refused to switch database" response error with the server's text (the
/// error code is lost), so that text is what tells "needs a password" from "no such
/// database" / "this user may not SELECT".
fn connect_error(e: &RedisError, db: u32, creds: Creds, at: &Endpoint) -> String {
    if db != 0 && e.to_string().contains("refused to switch database") {
        let detail = e.detail().unwrap_or("refused");
        let lower = detail.to_lowercase();
        return if lower.contains("authentication required") || lower.contains("invalid username-password") {
            auth_message(creds)
        } else {
            format!(
                "Database {db} is not available on {} — it may have fewer databases, \
                 or this user may not run SELECT ({detail}).",
                at.addr
            )
        };
    }
    match classify(e) {
        Failure::Auth => auth_message(creds),
        _ => wire_message(e, at),
    }
}

/// `args` as a command.
fn command(args: &[String]) -> ::redis::Cmd {
    let mut cmd = ::redis::cmd(&args[0]);
    for a in &args[1..] {
        cmd.arg(a);
    }
    cmd
}

/// A connection string that does not parse. Generic on purpose: the parser's own
/// error can quote the URL (with its password).
fn bad<E>(_: E) -> String {
    "invalid Redis connection string".to_string()
}

/// The connection info for a `redis://` / `rediss://` secret. `tls` is the
/// credential's `ssl` flag, and it only ever turns TLS *on*: a plaintext `redis://`
/// address becomes TLS with certificate verification, and a `rediss://` one is left
/// as written. The flag never relaxes anything: `insecure` (skip verification) is set
/// only by the URL's own `rediss://...#insecure`, and a `#insecure` on a `redis://`
/// URL, which redis-rs ignores, does not become one when the flag upgrades the
/// address. Userinfo, db, query and everything else in the URL are untouched: only
/// the address changes. A TLS handshake that fails fails the connect (never a
/// plaintext retry).
fn url_info(url: &str, tls: bool) -> Result<ConnectionInfo, String> {
    let info = url.into_connection_info().map_err(bad)?;
    if tls { with_tls(info) } else { Ok(info) }
}

/// `info` with its address on TLS: see `url_info`.
fn with_tls(info: ConnectionInfo) -> Result<ConnectionInfo, String> {
    let upgraded = match info.addr() {
        ConnectionAddr::Tcp(host, port) => ConnectionAddr::TcpTls {
            host: host.clone(),
            port: *port,
            insecure: false,
            tls_params: None,
        },
        ConnectionAddr::TcpTls { .. } => return Ok(info),
        // Not reachable from a `redis://` / `rediss://` URL; if it ever is, refuse
        // rather than connect without the TLS the credential asked for.
        _ => {
            return Err("TLS is on for this credential, but its connection string is not a \
                        TCP address"
                .to_string())
        }
    };
    Ok(info.set_addr(upgraded))
}

fn lossy(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

/// Cell text capped at `MAX_CELL` bytes; flips `cut` when it truncated.
fn cell(b: &[u8], cut: &mut bool) -> String {
    *cut |= b.len() > MAX_CELL;
    lossy(&b[..b.len().min(MAX_CELL)])
}

impl RedisDriver {
    /// `secret` is the stored password; if it is a `redis://` / `rediss://` URL
    /// it is used as the whole connection string instead. `db` is the logical
    /// database, selected on connect. `tls` is the credential's `ssl` flag (or a
    /// `rediss://` connection string in its metadata): it uses TLS for a host/port
    /// source and upgrades a `redis://` URL secret to TLS (see `url_info`), so a
    /// flagged credential connects over TLS or fails, never in plaintext.
    /// `origin`: where the credentials came from.
    pub async fn connect(
        host: &str,
        port: u16,
        user: &str,
        secret: &str,
        db: u32,
        tls: bool,
        origin: CredOrigin,
    ) -> Result<Self, String> {
        let scheme = secret.get(..9).unwrap_or(secret).to_ascii_lowercase();
        let info = if scheme.starts_with("redis://") || scheme.starts_with("rediss://") {
            url_info(secret, tls)?
        } else {
            let mut r = ::redis::RedisConnectionInfo::default();
            if !user.is_empty() {
                r = r.set_username(user);
            }
            if !secret.is_empty() {
                r = r.set_password(secret);
            }
            let addr = if tls {
                ConnectionAddr::TcpTls {
                    host: host.to_string(),
                    port,
                    insecure: false,
                    tls_params: None,
                }
            } else {
                ConnectionAddr::Tcp(host.to_string(), port)
            };
            addr.into_connection_info()
                .map_err(bad)?
                .set_redis_settings(r)
        };
        let r = info.redis_settings().clone().set_db(i64::from(db));
        let creds = Creds { origin, has_password: r.password().is_some() };
        let info = info.set_redis_settings(r);
        let at = Endpoint::of(&info);
        let cfg = AsyncConnectionConfig::new()
            .set_connection_timeout(Some(Duration::from_secs(CONNECT_TIMEOUT_SECS)))
            .set_response_timeout(Some(RESPONSE_TIMEOUT));
        let con = ::redis::Client::open(info)
            .map_err(bad)?
            .get_multiplexed_async_connection_with_config(&cfg)
            .await
            .map_err(|e| connect_error(&e, db, creds, &at))?;
        Ok(Self { con, creds })
    }

    fn fail(&self, e: RedisError) -> String {
        describe(&e, self.creds)
    }

    /// The logical databases, with key counts where `INFO` allows them.
    /// Auth and network failures are errors (the source must not look healthy);
    /// a user that may not run `INFO` / `CONFIG` (ACL, managed Redis) still gets
    /// its databases, with unknown counts: see `DbListing::degraded`.
    pub async fn list_databases(&self) -> Result<DbListing, String> {
        let mut c = self.con.clone();
        let mut degraded = Vec::new();
        let counts = match ::redis::cmd("INFO")
            .arg("keyspace")
            .query_async::<String>(&mut c)
            .await
        {
            Ok(info) => Some(parse_keyspace(&info)),
            Err(e) if classify(&e) == Failure::Refused => {
                degraded.push(format!("INFO keyspace refused, key counts unavailable ({e})"));
                None
            }
            Err(e) => return Err(self.fail(e)),
        };
        let count = match ::redis::cmd("CONFIG")
            .arg("GET")
            .arg("databases")
            .query_async::<Vec<String>>(&mut c)
            .await
        {
            Ok(v) => v.get(1).and_then(|n| n.parse().ok()),
            Err(e) if classify(&e) == Failure::Refused => {
                degraded.push(format!("CONFIG GET databases refused, database count unknown ({e})"));
                None
            }
            Err(e) => return Err(self.fail(e)),
        };
        Ok(DbListing { dbs: db_list(count, counts), degraded })
    }

    pub async fn scan(&self, pattern: &str, cursor: &str) -> Result<RedisScan, String> {
        let err = |e: RedisError| self.fail(e);
        let mut cur: u64 = cursor.parse().map_err(|_| "invalid cursor".to_string())?;
        let pat = if pattern.is_empty() { "*" } else { pattern };
        let mut c = self.con.clone();
        let mut keys: Vec<String> = Vec::new();
        for _ in 0..MAX_ROUNDS {
            let (next, batch): (u64, Vec<Vec<u8>>) = ::redis::cmd("SCAN")
                .arg(cur)
                .arg("MATCH")
                .arg(pat)
                .arg("COUNT")
                .arg(500)
                .query_async(&mut c)
                .await
                .map_err(err)?;
            // ponytail: binary (non-UTF-8) keys are hidden; add a byte-safe key encoding if anyone has them.
            keys.extend(batch.into_iter().filter_map(|k| String::from_utf8(k).ok()));
            cur = next;
            if cur == 0 || keys.len() >= ROW_CAP {
                break;
            }
        }
        // SCAN may return a key more than once.
        keys.sort();
        keys.dedup();
        Ok(RedisScan { keys, cursor: cur.to_string() })
    }

    pub async fn get(&self, key: &str) -> Result<RedisValue, String> {
        let v = self.load(key).await?;
        if v.kind == "none" {
            return Err("key not found — it may have expired or been deleted".into());
        }
        Ok(v)
    }

    /// One bounded read of a key, version token included; `kind` is "none" when it
    /// is missing. Both `get` and the compare step of a write read through here.
    async fn load(&self, key: &str) -> Result<RedisValue, String> {
        let err = |e: RedisError| self.fail(e);
        let mut c = self.con.clone();
        let (kind, ttl): (String, i64) = ::redis::pipe()
            .cmd("TYPE")
            .arg(key)
            .cmd("TTL")
            .arg(key)
            .query_async(&mut c)
            .await
            .map_err(err)?;
        let mut v = RedisValue {
            kind: kind.clone(),
            ttl,
            len: 0,
            text: None,
            binary: false,
            items: Vec::new(),
            truncated: false,
            version: String::new(),
        };
        let last = ROW_CAP - 1;
        let mut cut = false;
        let mut h = Sha256::new();
        feed(&mut h, kind.as_bytes());
        // Whether the key expires (not when: the seconds change on every read). An
        // expiry added or removed elsewhere is a change: the editor showed "no
        // expiry", and a plain `SET` would silently clear the one added since.
        h.update([u8::from(ttl >= 0)]);
        match kind.as_str() {
            "none" => return Ok(v),
            "string" => {
                let (len, body): (u64, Vec<u8>) = ::redis::pipe()
                    .cmd("STRLEN")
                    .arg(key)
                    .cmd("GETRANGE")
                    .arg(key)
                    .arg(0)
                    .arg(MAX_STRING - 1)
                    .query_async(&mut c)
                    .await
                    .map_err(err)?;
                v.len = len;
                v.truncated = len > MAX_STRING as u64;
                h.update(len.to_le_bytes());
                feed(&mut h, &body);
                v.version = token(h);
                let (text, binary) = match String::from_utf8(body) {
                    Ok(s) => (s, false),
                    Err(e) => {
                        // Cut mid-char only by the size cap: keep the valid prefix.
                        let n = e.utf8_error().valid_up_to();
                        if v.truncated && e.utf8_error().error_len().is_none() {
                            (lossy(&e.as_bytes()[..n]), false)
                        } else {
                            (lossy(e.as_bytes()), true)
                        }
                    }
                };
                v.text = Some(text);
                v.binary = binary;
                return Ok(v);
            }
            "list" => {
                v.len = ::redis::cmd("LLEN").arg(key).query_async(&mut c).await.map_err(err)?;
                h.update(v.len.to_le_bytes());
                let mut bytes = 0;
                let mut start = 0;
                while start <= last && !over_budget(bytes) {
                    let xs: Vec<Vec<u8>> = ::redis::cmd("LRANGE")
                        .arg(key)
                        .arg(start)
                        .arg(start + CHUNK - 1)
                        .query_async(&mut c)
                        .await
                        .map_err(err)?;
                    bytes += xs.iter().map(Vec::len).sum::<usize>();
                    xs.iter().for_each(|x| feed(&mut h, x));
                    v.items.extend(xs.iter().map(|x| vec![cell(x, &mut cut)]));
                    if xs.len() < CHUNK {
                        break;
                    }
                    start += CHUNK;
                }
                v.items.truncate(ROW_CAP);
            }
            "zset" => {
                v.len = ::redis::cmd("ZCARD").arg(key).query_async(&mut c).await.map_err(err)?;
                h.update(v.len.to_le_bytes());
                let mut bytes = 0;
                let mut start = 0;
                while start <= last && !over_budget(bytes) {
                    let xs: Vec<Vec<u8>> = ::redis::cmd("ZRANGE")
                        .arg(key)
                        .arg(start)
                        .arg(start + CHUNK - 1)
                        .arg("WITHSCORES")
                        .query_async(&mut c)
                        .await
                        .map_err(err)?;
                    bytes += xs.iter().map(Vec::len).sum::<usize>();
                    xs.iter().for_each(|x| feed(&mut h, x));
                    // Score stays the reply's text (f64 would lose precision).
                    v.items.extend(
                        xs.chunks(2)
                            .map(|p| p.iter().map(|x| cell(x, &mut cut)).collect::<Vec<_>>()),
                    );
                    if xs.len() < CHUNK * 2 {
                        break;
                    }
                    start += CHUNK;
                }
                v.items.truncate(ROW_CAP);
            }
            "hash" | "set" => {
                let (lencmd, scan, width) =
                    if kind == "hash" { ("HLEN", "HSCAN", 2) } else { ("SCARD", "SSCAN", 1) };
                v.len = ::redis::cmd(lencmd).arg(key).query_async(&mut c).await.map_err(err)?;
                h.update(v.len.to_le_bytes());
                let mut cur = 0u64;
                let mut flat: Vec<Vec<u8>> = Vec::new();
                let mut bytes = 0;
                for _ in 0..ROW_CAP {
                    let (next, batch): (u64, Vec<Vec<u8>>) = ::redis::cmd(scan)
                        .arg(key)
                        .arg(cur)
                        .arg("COUNT")
                        .arg(CHUNK)
                        .query_async(&mut c)
                        .await
                        .map_err(err)?;
                    bytes += batch.iter().map(Vec::len).sum::<usize>();
                    flat.extend(batch);
                    cur = next;
                    if cur == 0 || flat.len() / width >= ROW_CAP || over_budget(bytes) {
                        break;
                    }
                }
                // HSCAN / SSCAN order and repeats are not guaranteed: hash the rows
                // sorted and de-duplicated so an untouched key keeps its token.
                let mut rows: Vec<&[Vec<u8>]> = flat.chunks(width).collect();
                rows.sort();
                rows.dedup();
                rows.iter().flat_map(|r| r.iter()).for_each(|x| feed(&mut h, x));
                v.items = flat
                    .chunks(width)
                    .take(ROW_CAP)
                    .map(|p| p.iter().map(|x| cell(x, &mut cut)).collect())
                    .collect();
            }
            _ => {} // stream, ReJSON…: the UI says "not supported for viewing"
        }
        v.truncated = cut || v.len > v.items.len() as u64;
        v.version = token(h);
        Ok(v)
    }

    pub async fn write(&self, w: &RedisWrite) -> Result<(), String> {
        let args = w.args()?;
        match w {
            RedisWrite::Set { create: true, .. } => {
                // NX is the whole guard: it replies nil when the key exists.
                let mut c = self.con.clone();
                let r: Option<String> =
                    command(&args).query_async(&mut c).await.map_err(|e| self.fail(e))?;
                r.map(|_| ()).ok_or_else(|| "key already exists".to_string())
            }
            RedisWrite::Set { key, version, .. } | RedisWrite::Del { key, version } => {
                let edit = matches!(w, RedisWrite::Set { .. });
                self.guarded(key, version.as_deref(), &args, edit).await
            }
        }
    }

    /// Compare-and-set: run `args` only if `key` still has the version the caller
    /// saw (see the module doc). `edit` = a string edit, which also needs a value
    /// the editor could show in full.
    async fn guarded(
        &self,
        key: &str,
        version: Option<&str>,
        args: &[String],
        edit: bool,
    ) -> Result<(), String> {
        let version = version.ok_or(NO_VERSION)?;
        let mut c = self.con.clone();
        // From here a change to `key` by anyone else makes EXEC fail instead of
        // overwriting. Early returns need no UNWATCH: the connection ends with the call.
        ::redis::cmd("WATCH").arg(key).query_async::<()>(&mut c).await.map_err(|e| self.fail(e))?;
        check_current(&self.load(key).await?, version, edit)?;
        let reply: Option<(Value,)> = ::redis::pipe()
            .atomic()
            .add_command(command(args))
            .query_async(&mut c)
            .await
            .map_err(|e| self.write_error(e, args))?;
        match reply {
            // EXEC aborted by WATCH: it changed after the compare.
            None => Err(CHANGED.into()),
            Some((Value::Nil | Value::Int(0),)) => Err(VANISHED.into()),
            Some(_) => Ok(()),
        }
    }

    fn write_error(&self, e: RedisError, args: &[String]) -> String {
        // KEEPTTL arrived in Redis 6.0; older servers reject it as a syntax error.
        if args.iter().any(|a| a == "KEEPTTL") && e.to_string().to_lowercase().contains("syntax") {
            return "This Redis server does not support KEEPTTL (it needs Redis 6.0 or newer) — \
                    set an explicit TTL instead."
                .to_string();
        }
        self.fail(e)
    }
}

/// Feeds one length-prefixed part into a version hash (no ambiguity between
/// `["ab", "c"]` and `["a", "bc"]`).
fn feed(h: &mut Sha256, part: &[u8]) {
    h.update((part.len() as u64).to_le_bytes());
    h.update(part);
}

fn token(h: Sha256) -> String {
    hex::encode(&h.finalize()[..16])
}

/// The compare step of a guarded write, on a fresh read: ok to run the command?
fn check_current(cur: &RedisValue, version: &str, edit: bool) -> Result<(), &'static str> {
    if cur.kind == "none" {
        return Err(VANISHED);
    }
    if cur.version != version {
        return Err(CHANGED);
    }
    if edit {
        // The token covers the type, so these only catch a caller that skipped the UI's checks.
        if cur.kind != "string" {
            return Err("This key is not a string — it can't be edited here.");
        }
        if cur.binary {
            return Err("This value is binary — it can't be edited here.");
        }
        if cur.truncated {
            return Err("This value is larger than 1 MiB — it can't be edited here, only deleted.");
        }
    }
    Ok(())
}

impl RedisWrite {
    /// The exact command: NX when creating (never overwrite or change another
    /// key's type), XX when editing (never resurrect a deleted key). TTL: `EX n`
    /// to set one, `KEEPTTL` to leave the current one alone (an edit that did not
    /// touch the TTL), neither to drop it. The confirm text is what runs; an edit /
    /// delete additionally runs under WATCH + a version compare, see `guarded`.
    pub fn args(&self) -> Result<Vec<String>, String> {
        match self {
            Self::Set { key, value, ttl, create, keep_ttl, .. } => {
                if key.is_empty() {
                    return Err("key is empty".into());
                }
                if *keep_ttl && (ttl.is_some() || *create) {
                    return Err("KEEPTTL cannot be combined with a new TTL or a new key".into());
                }
                let mut a = vec![
                    "SET".to_string(),
                    key.clone(),
                    value.clone(),
                    (if *create { "NX" } else { "XX" }).to_string(),
                ];
                match ttl {
                    Some(0) => return Err("TTL must be at least 1 second".into()),
                    Some(t) if *t > MAX_TTL_SECS => {
                        return Err(format!("TTL is too large — the longest is {MAX_TTL_SECS} seconds"))
                    }
                    Some(t) => a.extend(["EX".to_string(), t.to_string()]),
                    None if *keep_ttl => a.push("KEEPTTL".to_string()),
                    None => {}
                }
                Ok(a)
            }
            Self::Del { key, .. } if key.is_empty() => Err("key is empty".into()),
            Self::Del { key, .. } => Ok(vec!["DEL".into(), key.clone()]),
        }
    }
}

/// A character that prints as nothing, prints as a space, or moves the text around: control
/// characters, format characters (zero-width space and joiners, bidi marks and overrides, soft
/// hyphen, word joiner, BOM...), line / paragraph separators, every space but the plain one,
/// variation selectors, and the letters that print blank (combining grapheme joiner, Hangul
/// fillers). The set of `HIDDEN` in `redisPane.ts`, which the key list uses to write names out;
/// both tests check the same sample characters.
fn is_hidden(c: char) -> bool {
    c.is_control()
        || matches!(
            c as u32,
            0x00a0
                | 0x00ad
                | 0x034f
                | 0x0600..=0x0605
                | 0x061c
                | 0x06dd
                | 0x070f
                | 0x0890..=0x0891
                | 0x08e2
                | 0x1680
                | 0x180b..=0x180f
                | 0x2000..=0x200f
                | 0x2028..=0x202f
                | 0x205f..=0x2064
                | 0x2066..=0x206f
                | 0x3000
                | 0x3164
                | 0xfe00..=0xfe0f
                | 0xfeff
                | 0xffa0
                | 0xfff9..=0xfffb
                | 0x110bd
                | 0x110cd
                | 0x13430..=0x1343f
                | 0x1bca0..=0x1bca3
                | 0x1d173..=0x1d17a
                | 0xe0001
                | 0xe0020..=0xe007f
                | 0xe0100..=0xe01ef
        )
}

/// redis-cli style: bare when plainly safe, else double-quoted and escaped. Hidden characters
/// (`is_hidden`) are written `\u{hex}`, so the text shown is the command that runs.
pub fn command_text(args: &[String]) -> String {
    let safe = |a: &str| {
        !a.is_empty() && a.chars().all(|c| c.is_ascii_alphanumeric() || "_:.-/*".contains(c))
    };
    args.iter()
        .map(|a| {
            if safe(a) {
                return a.clone();
            }
            let mut s = String::from("\"");
            for c in a.chars() {
                match c {
                    '"' => s.push_str("\\\""),
                    '\\' => s.push_str("\\\\"),
                    '\n' => s.push_str("\\n"),
                    '\r' => s.push_str("\\r"),
                    '\t' => s.push_str("\\t"),
                    c if is_hidden(c) => s.push_str(&format!("\\u{{{:x}}}", c as u32)),
                    c => s.push(c),
                }
            }
            s.push('"');
            s
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// `INFO keyspace` lines: `db0:keys=5,expires=0,avg_ttl=0`.
fn parse_keyspace(info: &str) -> BTreeMap<u32, u64> {
    info.lines()
        .filter_map(|l| {
            let (db, rest) = l.trim().split_once(':')?;
            let idx = db.strip_prefix("db")?.parse().ok()?;
            let keys = rest.split(',').find_map(|kv| kv.strip_prefix("keys="))?.parse().ok()?;
            Some((idx, keys))
        })
        .collect()
}

/// The databases of a source, plus what it could not find out (for the app log;
/// the command layer adds the source's name).
pub struct DbListing {
    pub dbs: Vec<RedisDb>,
    pub degraded: Vec<String>,
}

/// `counts` is `INFO keyspace`, or `None` when the user may not run it.
/// Known counts: indices `0..min(count, 16)` plus every non-empty one, sorted, an
/// absent one is 0 keys. Unknown counts: `0..min(count, 16)` (Redis's default 16
/// when CONFIG will not say), each with an unknown count, so every db stays reachable.
fn db_list(count: Option<u32>, counts: Option<BTreeMap<u32, u64>>) -> Vec<RedisDb> {
    match counts {
        Some(counts) => {
            let mut idx: BTreeSet<u32> = (0..count.unwrap_or(1).min(16)).collect();
            idx.extend(counts.keys().copied());
            idx.into_iter()
                .map(|index| RedisDb { index, keys: Some(counts.get(&index).copied().unwrap_or(0)) })
                .collect()
        }
        None => (0..count.unwrap_or(DEFAULT_DATABASES).clamp(1, 16))
            .map(|index| RedisDb { index, keys: None })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(key: &str, value: &str, ttl: Option<u64>, create: bool) -> RedisWrite {
        RedisWrite::Set {
            key: key.into(),
            value: value.into(),
            ttl,
            create,
            keep_ttl: false,
            version: None,
        }
    }

    fn keep(key: &str, value: &str) -> RedisWrite {
        RedisWrite::Set {
            key: key.into(),
            value: value.into(),
            ttl: None,
            create: false,
            keep_ttl: true,
            version: None,
        }
    }

    fn value(kind: &str, version: &str) -> RedisValue {
        RedisValue {
            kind: kind.into(),
            ttl: -1,
            len: 1,
            text: Some("x".into()),
            binary: false,
            items: Vec::new(),
            truncated: false,
            version: version.into(),
        }
    }

    #[test]
    fn keyspace_and_db_list() {
        let m = parse_keyspace(
            "# Keyspace\r\ndb0:keys=5,expires=0,avg_ttl=0\r\ndb3:keys=2,expires=1,avg_ttl=9\r\n",
        );
        assert_eq!(m, BTreeMap::from([(0, 5), (3, 2)]));
        assert!(parse_keyspace("# Keyspace\r\n").is_empty());
        let l = db_list(Some(4), Some(m));
        let got: Vec<_> = l.iter().map(|d| (d.index, d.keys)).collect();
        assert_eq!(got, [(0, Some(5)), (1, Some(0)), (2, Some(0)), (3, Some(2))]);
        // CONFIG unavailable → db0 plus non-empty ones; count capped at 16
        assert_eq!(db_list(None, Some(BTreeMap::from([(7, 1)]))).len(), 2);
        assert_eq!(db_list(Some(1000), Some(BTreeMap::new())).len(), 16);
    }

    #[test]
    fn unknown_counts_are_not_zero_and_every_db_is_listed() {
        // INFO and CONFIG both refused: Redis's default 16 dbs, no counts
        let l = db_list(None, None);
        assert_eq!(l.len(), 16);
        assert!(l.iter().all(|d| d.keys.is_none()));
        assert_eq!((l[0].index, l[15].index), (0, 15));
        // CONFIG answers: its count (capped at 16, at least db0)
        assert_eq!(db_list(Some(4), None).len(), 4);
        assert_eq!(db_list(Some(1000), None).len(), 16);
        assert_eq!(db_list(Some(0), None).len(), 1);
        // a known count of 0 stays 0, unlike an unknown one
        assert_eq!(db_list(Some(1), Some(BTreeMap::new()))[0].keys, Some(0));
    }

    fn server_err(code: &str, detail: &str) -> RedisError {
        ::redis::make_extension_error(code.into(), Some(detail.into()))
    }

    #[test]
    fn failures_are_classified() {
        let auth = server_err("NOAUTH", "Authentication required.");
        assert_eq!(classify(&auth), Failure::Auth);
        assert_eq!(classify(&server_err("WRONGPASS", "invalid username-password pair")), Failure::Auth);
        assert_eq!(
            classify(&RedisError::from((ErrorKind::AuthenticationFailed, "Password authentication failed"))),
            Failure::Auth
        );
        let noperm = RedisError::from((
            ErrorKind::Server(ServerErrorKind::NoPerm),
            "denied",
            "User u has no permissions to run the 'info' command".to_string(),
        ));
        assert_eq!(classify(&noperm), Failure::Refused);
        assert_eq!(
            classify(&RedisError::from((
                ErrorKind::Server(ServerErrorKind::ResponseError),
                "unknown command"
            ))),
            Failure::Refused
        );
        // network / timeout / loading are not "refused": the source must show the error
        let io = RedisError::from(std::io::Error::from(std::io::ErrorKind::TimedOut));
        assert_eq!(classify(&io), Failure::Other);
        assert_eq!(
            classify(&RedisError::from((ErrorKind::Server(ServerErrorKind::BusyLoading), "loading"))),
            Failure::Other
        );
    }

    const DISCOVERED: Creds = Creds { origin: CredOrigin::Discovered, has_password: false };
    const VAULT: Creds = Creds { origin: CredOrigin::Vault, has_password: true };
    const VAULT_NO_PASSWORD: Creds = Creds { origin: CredOrigin::Vault, has_password: false };

    #[test]
    fn auth_failures_are_worded_by_where_the_credentials_came_from() {
        let noauth = server_err("NOAUTH", "Authentication required.");
        // an SDK / Docker guess: the Postgres wording, no raw error text
        let m = describe(&noauth, DISCOVERED);
        assert!(m.contains("not a down service") && m.contains("vault credential"), "{m}");
        assert!(!m.contains("NOAUTH") && !m.contains("\"NOAUTH\""), "{m}");
        // a vault credential with a password that is refused is not "default credentials"
        let m = describe(&server_err("WRONGPASS", "invalid"), VAULT);
        assert!(m.contains("rejected the saved username/password"), "{m}");
        assert!(!m.contains("default credentials") && !m.contains("no password"), "{m}");
        // a vault credential (or a `redis://host` URL) with no password at a server that wants one
        let m = describe(&noauth, VAULT_NO_PASSWORD);
        assert!(m.contains("has no password") && m.contains("requires one"), "{m}");
        assert!(!m.contains("default credentials") && !m.contains("rejected"), "{m}");
        let noperm = RedisError::from((
            ErrorKind::Server(ServerErrorKind::NoPerm),
            "denied",
            "User u has no permissions to run the 'scan' command".to_string(),
        ));
        let m = describe(&noperm, VAULT);
        assert!(m.contains("not allowed") && m.contains("'scan'"), "{m}");
        // anything else keeps the driver's text
        let io = RedisError::from(std::io::Error::from(std::io::ErrorKind::TimedOut));
        assert_eq!(describe(&io, DISCOVERED), io.to_string());
    }

    #[test]
    fn a_refused_select_is_not_reported_as_a_connect_failure() {
        // what redis-rs builds when the SELECT sent on connect is refused: the code is lost
        let select = |detail: &str| {
            RedisError::from((
                ErrorKind::Server(ServerErrorKind::ResponseError),
                "Redis server refused to switch database",
                detail.to_string(),
            ))
        };
        let at = plain_at();
        let m = connect_error(&select("DB index is out of range"), 5, VAULT, &at);
        assert!(m.starts_with("Database 5 is not available on 10.0.0.7:6379"), "{m}");
        assert!(m.contains("DB index is out of range") && !m.contains("cannot connect"), "{m}");
        let m = connect_error(&select("User u has no permissions to run the 'select' command"), 3, VAULT, &at);
        assert!(m.starts_with("Database 3 is not available") && m.contains("may not run SELECT"), "{m}");
        // a password-protected server refuses SELECT with NOAUTH: that is an auth failure
        let m = connect_error(&select("Authentication required."), 2, DISCOVERED, &at);
        assert!(m.contains("not a down service"), "{m}");
        let m = connect_error(&select("invalid username-password pair or user is disabled."), 2, VAULT, &at);
        assert!(m.contains("rejected the saved"), "{m}");
        // db0 sends no SELECT: the same error shape there is just a refused connect, with the server's words
        let m = connect_error(&select("x"), 0, VAULT, &at);
        assert!(m.starts_with("10.0.0.7:6379 refused the connection"), "{m}");
        // a failed AUTH at connect
        let auth = RedisError::from((ErrorKind::AuthenticationFailed, "Password authentication failed"));
        assert!(connect_error(&auth, 0, VAULT, &at).contains("rejected the saved"));
    }

    fn plain_at() -> Endpoint {
        Endpoint { addr: "10.0.0.7:6379".into(), tls: false }
    }

    fn tls_at() -> Endpoint {
        Endpoint { addr: "10.0.0.7:6380".into(), tls: true }
    }

    fn io_err(kind: std::io::ErrorKind) -> RedisError {
        RedisError::from(std::io::Error::from(kind))
    }

    /// QA-257: one sentence per cause, with the host and port, never a Rust `ErrorKind` name.
    #[test]
    fn connect_failures_read_as_a_sentence_per_cause() {
        use std::io::ErrorKind::{ConnectionRefused, ConnectionReset, TimedOut, UnexpectedEof};
        let say = |e: &RedisError, at: &Endpoint| connect_error(e, 0, VAULT, at);
        let m = say(&io_err(ConnectionRefused), &plain_at());
        assert!(m.starts_with("Connection refused by 10.0.0.7:6379") && m.contains("nothing is listening"), "{m}");
        // a timeout names the wait, and which way the TLS setting may be wrong
        let m = say(&io_err(TimedOut), &plain_at());
        assert!(m.contains("10.0.0.7:6379") && m.contains(&format!("{CONNECT_TIMEOUT_SECS} s")), "{m}");
        assert!(m.contains("may require TLS") && m.contains("turn on"), "{m}");
        let m = say(&io_err(TimedOut), &tls_at());
        assert!(m.contains("10.0.0.7:6380") && m.contains("does not speak TLS"), "{m}");
        assert!(m.contains("TLS is on for this source"), "{m}");
        // the server hanging up: a plaintext client at a TLS port, or a TLS client at a plain one
        for k in [UnexpectedEof, ConnectionReset] {
            let m = say(&io_err(k), &plain_at());
            assert!(m.contains("closed the connection before answering") && m.contains("requires TLS"), "{m}");
            let m = say(&io_err(k), &tls_at());
            assert!(m.contains("during the TLS handshake") && m.contains("ssl setting"), "{m}");
        }
        // a TLS error that is not a hang-up (rustls: corrupt message, bad certificate) keeps its detail
        let corrupt = RedisError::from(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "received corrupt message of type InvalidContentType",
        ));
        let m = say(&corrupt, &tls_at());
        assert!(m.starts_with("TLS handshake with 10.0.0.7:6380 failed"), "{m}");
        assert!(m.contains("InvalidContentType") && m.contains("certificate"), "{m}");
        // no resolution / no route
        let dns = RedisError::from(std::io::Error::other(
            "failed to lookup address information: Name or service not known",
        ));
        assert!(say(&dns, &plain_at()).starts_with("Cannot find the host in 10.0.0.7:6379"));
        let win_dns = RedisError::from(std::io::Error::other("No such host is known. (os error 11001)"));
        assert!(say(&win_dns, &plain_at()).starts_with("Cannot find the host"));
        for text in [
            "A socket operation was attempted to an unreachable host. (os error 10065)",
            "No route to host (os error 113)",
        ] {
            let route = RedisError::from(std::io::Error::other(text));
            let m = say(&route, &plain_at());
            assert!(m.starts_with("10.0.0.7:6379 is unreachable"), "{text}: {m}");
        }
        // an error with no network cause keeps the driver's words, after the address
        let m = say(&RedisError::from((ErrorKind::Parse, "bad reply")), &plain_at());
        assert!(m.starts_with("Cannot connect to 10.0.0.7:6379: bad reply"), "{m}");
        // none of them is a Rust ErrorKind name
        for k in [ConnectionRefused, TimedOut, UnexpectedEof, ConnectionReset] {
            for at in [plain_at(), tls_at()] {
                let m = say(&io_err(k), &at);
                assert!(!m.contains("(Io)") && !m.contains("ErrorKind") && !m.contains("cannot connect to Redis"), "{m}");
            }
        }
    }

    #[test]
    fn the_endpoint_is_the_address_never_the_url() {
        let at = |url: &str, tls| Endpoint::of(&url_info(url, tls).unwrap());
        let plain = at("redis://us%40er:s3cret@db.example:7000/3", false);
        assert_eq!(plain, Endpoint { addr: "db.example:7000".into(), tls: false });
        for e in [at("redis://us%40er:s3cret@db.example:7000/3", true), at("rediss://:s3cret@db.example:7000", false)] {
            assert_eq!(e, Endpoint { addr: "db.example:7000".into(), tls: true });
        }
        assert!(!format!("{plain:?}").contains("s3cret"));
        // an IPv6 host is bracketed, so the port is not read as part of the address
        assert_eq!(at("redis://[::1]:7000", false).addr, "[::1]:7000");
        assert_eq!(at("rediss://[2001:db8::5]", false).addr, "[2001:db8::5]:6379");
        assert_eq!(host_port("::1", 6379), "[::1]:6379");
        assert_eq!(host_port("[::1]", 6379), "[::1]:6379");
        assert_eq!(host_port("127.0.0.1", 6379), "127.0.0.1:6379");
    }

    #[test]
    fn server_replies_are_shown_as_the_server_said_them() {
        // what a SET with an out-of-range EX comes back as: no `ResponseError:` prefix
        let bad_ex = RedisError::from((
            ErrorKind::Server(ServerErrorKind::ResponseError),
            "response error",
            "invalid expire time in 'set' command".to_string(),
        ));
        let m = describe(&bad_ex, VAULT);
        assert_eq!(m, "Redis refused the command: ERR invalid expire time in 'set' command");
        let wrong = server_err("WRONGTYPE", "Operation against a key holding the wrong kind of value");
        assert!(describe(&wrong, VAULT).starts_with("Redis refused the command: WRONGTYPE Operation"));
        assert!(!describe(&wrong, VAULT).contains("\"WRONGTYPE\""));
    }

    #[test]
    fn compare_step_refuses_stale_vanished_and_unsafe_edits() {
        let cur = value("string", "v1");
        assert_eq!(check_current(&cur, "v1", true), Ok(()));
        assert_eq!(check_current(&cur, "v1", false), Ok(()));
        // changed since the read
        assert_eq!(check_current(&cur, "v0", true), Err(CHANGED));
        assert_eq!(check_current(&cur, "v0", false), Err(CHANGED));
        // gone: a different message from "changed"
        assert_eq!(check_current(&value("none", ""), "v1", false), Err(VANISHED));
        assert_ne!(CHANGED, VANISHED);
        // a truncated / binary / non-string value is never overwritten, only deleted
        let mut big = value("string", "v1");
        big.truncated = true;
        assert!(check_current(&big, "v1", true).unwrap_err().contains("larger than 1 MiB"));
        assert_eq!(check_current(&big, "v1", false), Ok(()));
        let mut bin = value("string", "v1");
        bin.binary = true;
        assert!(check_current(&bin, "v1", true).unwrap_err().contains("binary"));
        assert!(check_current(&value("hash", "v1"), "v1", true).is_err());
        assert_eq!(check_current(&value("hash", "v1"), "v1", false), Ok(()));
    }

    #[test]
    fn conflict_messages_keep_the_phrases_the_ui_matches() {
        // RedisPane / databaseApi.ts `isRedisConflict` match these.
        assert!(CHANGED.contains("changed since you opened it"));
        assert!(VANISHED.contains("no longer exists"));
        assert!(!CHANGED.contains("no longer exists"));
    }

    #[test]
    fn budget_and_invisible_escapes() {
        assert!(!over_budget(BYTE_BUDGET - 1));
        assert!(over_budget(BYTE_BUDGET));
        let t = command_text(&["SET".into(), "a\u{200b}b\u{202e}c\u{85}d\x01".into()]);
        assert_eq!(t, r#"SET "a\u{200b}b\u{202e}c\u{85}d\u{1}""#);
    }

    /// The same sample list as `HIDDEN_SAMPLES` in `redisPane.test.ts` (the key list writes
    /// these out; the confirm dialog's command text must too).
    #[test]
    fn hidden_characters_match_the_key_list() {
        let hidden = [
            0x1, 0xa, 0x7f, 0x85, 0xa0, 0xad, 0x34f, 0x600, 0x61c, 0x180b, 0x180e, 0x2000, 0x200b,
            0x200d, 0x200f, 0x2028, 0x2029, 0x202e, 0x202f, 0x2060, 0x2064, 0x2066, 0x2069, 0x3000,
            0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xe0001, 0xe0100, 0xe01ef,
        ];
        for cp in hidden {
            let c = char::from_u32(cp).unwrap();
            assert!(is_hidden(c), "U+{cp:x}");
            let t = command_text(&["SET".into(), format!("a{c}b")]);
            if cp == 0xa {
                assert_eq!(t, r#"SET "a\nb""#);
            } else {
                assert_eq!(t, format!(r#"SET "a\u{{{cp:x}}}b""#), "U+{cp:x}");
            }
        }
        for c in ['a', 'Z', '0', ':', '\\', ' ', 'é', '日', '😀', 'ß', '\u{2010}', '\u{b7}'] {
            assert!(!is_hidden(c), "{c:?}");
        }
    }

    #[test]
    fn cell_cap() {
        let mut cut = false;
        assert_eq!(cell(b"abc", &mut cut), "abc");
        assert!(!cut);
        assert_eq!(cell(&vec![b'a'; MAX_CELL + 1], &mut cut).len(), MAX_CELL);
        assert!(cut);
    }

    #[test]
    fn write_args_and_guards() {
        assert_eq!(set("k", "v", None, true).args().unwrap(), ["SET", "k", "v", "NX"]);
        assert_eq!(
            set("k", "v", Some(60), false).args().unwrap(),
            ["SET", "k", "v", "XX", "EX", "60"]
        );
        assert!(set("k", "v", Some(0), true).args().is_err());
        // QA-257: a TTL Redis would refuse is a readable message here, not `invalid expire time`
        assert_eq!(
            set("k", "v", Some(MAX_TTL_SECS), true).args().unwrap()[4..],
            ["EX", "9007199254740991"]
        );
        let e = set("k", "v", Some(MAX_TTL_SECS + 1), true).args().unwrap_err();
        assert!(e.contains("TTL is too large") && e.contains("9007199254740991"), "{e}");
        assert!(set("k", "v", Some(u64::MAX), false).args().is_err());
        assert!(set("", "v", None, true).args().is_err());
        let del = |key: &str| RedisWrite::Del { key: key.into(), version: Some("v".into()) };
        assert_eq!(del("k").args().unwrap(), ["DEL", "k"]);
        assert!(del("").args().is_err());
    }

    #[test]
    fn ttl_is_kept_set_or_dropped_never_rewritten_by_accident() {
        // untouched TTL box: KEEPTTL, no EX
        assert_eq!(keep("k", "v").args().unwrap(), ["SET", "k", "v", "XX", "KEEPTTL"]);
        // the user typed a TTL: EX n only
        assert_eq!(set("k", "v", Some(90), false).args().unwrap(), ["SET", "k", "v", "XX", "EX", "90"]);
        // the user cleared it: neither (the key loses its expiry)
        assert_eq!(set("k", "v", None, false).args().unwrap(), ["SET", "k", "v", "XX"]);
        // contradictory or meaningless combinations are refused
        let both = RedisWrite::Set {
            key: "k".into(),
            value: "v".into(),
            ttl: Some(5),
            create: false,
            keep_ttl: true,
            version: None,
        };
        assert!(both.args().is_err());
        let new_keep = RedisWrite::Set {
            key: "k".into(),
            value: "v".into(),
            ttl: None,
            create: true,
            keep_ttl: true,
            version: None,
        };
        assert!(new_keep.args().is_err());
        // the preview text is the executed command, KEEPTTL included
        assert_eq!(command_text(&keep("k", "a b").args().unwrap()), r#"SET k "a b" XX KEEPTTL"#);
    }

    #[test]
    fn command_text_quotes() {
        let t = |a: &[&str]| command_text(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(t(&["SET", "user:1", "x"]), "SET user:1 x");
        assert_eq!(t(&["SET", "k", ""]), r#"SET k """#);
        assert_eq!(t(&["SET", "a b", "q\"\\\n\r\t\u{1}"]), r#"SET "a b" "q\"\\\n\r\t\u{1}""#);
        assert_eq!(t(&["SET", "é"]), "SET \"é\"");
    }

    #[test]
    fn write_deserializes_from_wire_tags() {
        let w: RedisWrite =
            serde_json::from_str(r#"{"op":"set","key":"k","value":"v","ttl":null,"create":true}"#)
                .unwrap();
        // fields added later are optional on the wire
        assert!(matches!(w, RedisWrite::Set { create: true, keep_ttl: false, version: None, .. }));
        assert!(serde_json::from_str::<RedisWrite>(r#"{"op":"del","key":"k"}"#).is_ok());
        let w: RedisWrite = serde_json::from_str(
            r#"{"op":"set","key":"k","value":"v","ttl":null,"create":false,"keepTtl":true,"version":"abc"}"#,
        )
        .unwrap();
        match w {
            RedisWrite::Set { keep_ttl, version, .. } => {
                assert!(keep_ttl);
                assert_eq!(version.as_deref(), Some("abc"));
            }
            _ => panic!("not a set"),
        }
    }

    // ---- the ssl flag over a redis:// URL secret (QA-267) ----

    fn tcp(host: &str, port: u16) -> ConnectionAddr {
        ConnectionAddr::Tcp(host.into(), port)
    }

    fn tls_addr(host: &str, port: u16, insecure: bool) -> ConnectionAddr {
        ConnectionAddr::TcpTls { host: host.into(), port, insecure, tls_params: None }
    }

    fn addr_of(url: &str, tls: bool) -> ConnectionAddr {
        url_info(url, tls).unwrap().addr().clone()
    }

    #[test]
    fn ssl_flag_upgrades_a_redis_url_to_verified_tls_in_any_case() {
        for url in ["redis://h:7000", "REDIS://h:7000", "Redis://h:7000", "rEdIs://h:7000"] {
            assert_eq!(addr_of(url, true), tls_addr("h", 7000, false), "{url}");
            // no flag: no behaviour change, still plaintext
            assert_eq!(addr_of(url, false), tcp("h", 7000), "{url}");
        }
        // the default port is kept too
        assert_eq!(addr_of("redis://h", true), tls_addr("h", 6379, false));
    }

    #[test]
    fn a_rediss_url_is_left_as_written_flag_or_not() {
        for url in ["rediss://h:7000", "REDISS://h:7000", "Rediss://h:7000"] {
            for flag in [true, false] {
                assert_eq!(addr_of(url, flag), tls_addr("h", 7000, false), "{url} {flag}");
            }
        }
    }

    #[test]
    fn insecure_comes_only_from_a_rediss_url_that_says_so() {
        // the URL's own #insecure is kept, with the flag or without it
        for flag in [true, false] {
            assert_eq!(addr_of("rediss://h:7000#insecure", flag), tls_addr("h", 7000, true));
            assert_eq!(addr_of("rediss://h:7000/2#insecure", flag), tls_addr("h", 7000, true));
        }
        // the flag never adds it
        assert_eq!(addr_of("redis://h:7000", true), tls_addr("h", 7000, false));
        assert_eq!(addr_of("rediss://h:7000", true), tls_addr("h", 7000, false));
        // `#insecure` on a plaintext URL is ignored by redis-rs; upgrading the address
        // must not turn that ignored text into skipped certificate verification
        assert_eq!(addr_of("redis://h:7000#insecure", false), tcp("h", 7000));
        assert_eq!(addr_of("redis://h:7000#insecure", true), tls_addr("h", 7000, false));
        assert_eq!(addr_of("REDIS://h:7000/1#insecure", true), tls_addr("h", 7000, false));
    }

    #[test]
    fn the_upgrade_keeps_userinfo_db_and_query() {
        let url = "redis://us%40er:p%3Ass%2Fw@h:7000/3?protocol=resp3";
        let (plain, up) = (url_info(url, false).unwrap(), url_info(url, true).unwrap());
        assert_eq!(*plain.addr(), tcp("h", 7000));
        assert_eq!(*up.addr(), tls_addr("h", 7000, false));
        for i in [&plain, &up] {
            let r = i.redis_settings();
            assert_eq!(r.username(), Some("us@er"));
            assert_eq!(r.password(), Some("p:ss/w"));
            assert_eq!(r.db(), 3);
            assert_eq!(r.protocol(), ::redis::ProtocolVersion::RESP3);
        }
        // a password-only URL, an IPv6 host
        let up = url_info("redis://:secret@[::1]:7000/0", true).unwrap();
        assert_eq!(*up.addr(), tls_addr("::1", 7000, false));
        assert_eq!((up.redis_settings().username(), up.redis_settings().password()), (None, Some("secret")));
    }

    #[test]
    fn an_unparsable_url_is_a_generic_error_that_never_echoes_it() {
        for url in [
            "redis://user:s3cret@:notaport",
            "redis://user:s3cret@h/notadb",
            "rediss://user:s3cret@h#bogus",
            "redis://user:s3cret@0.0.0.0:6379",
            "redis://",
        ] {
            for flag in [true, false] {
                let e = url_info(url, flag).map(|_| ()).unwrap_err();
                assert_eq!(e, "invalid Redis connection string", "{url} {flag}");
                assert!(!e.contains("s3cret") && !e.contains(url), "{e}");
            }
        }
    }

    #[test]
    fn a_unix_socket_address_is_refused_when_tls_is_asked_for() {
        // Not reachable from a redis:// URL (connect() only sends those here); the
        // function still must not hand a socket path back for a flagged credential.
        let unix = ConnectionAddr::Unix("/tmp/redis.sock".into()).into_connection_info().unwrap();
        assert!(with_tls(unix).is_err());
    }

    // ---- a scripted RESP server, to run the real driver over a socket ----

    type Log = std::sync::Arc<std::sync::Mutex<Vec<String>>>;
    type Script = std::sync::Arc<dyn Fn(&str) -> String + Send + Sync>;

    /// One command off the front of `buf`: `*N` then N `$len` bulk strings.
    fn parse_command(buf: &[u8]) -> Option<(Vec<String>, usize)> {
        fn line(buf: &[u8], pos: usize) -> Option<(&str, usize)> {
            let end = buf[pos..].windows(2).position(|w| w == b"\r\n")?;
            Some((std::str::from_utf8(&buf[pos..pos + end]).ok()?, pos + end + 2))
        }
        let (head, mut pos) = line(buf, 0)?;
        let n: usize = head.strip_prefix('*')?.parse().ok()?;
        let mut args = Vec::new();
        for _ in 0..n {
            let (h, p) = line(buf, pos)?;
            let len: usize = h.strip_prefix('$')?.parse().ok()?;
            if buf.len() < p + len + 2 {
                return None;
            }
            args.push(String::from_utf8_lossy(&buf[p..p + len]).into_owned());
            pos = p + len + 2;
        }
        Some((args, pos))
    }

    /// Serves RESP2 on a loopback port. Every command line is appended to the log;
    /// `script(NAME)` answers it (MULTI / queued commands are handled here, EXEC is
    /// scripted). Anything the script does not know is answered `+OK`.
    async fn fake_redis(script: impl Fn(&str) -> String + Send + Sync + 'static) -> (u16, Log) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let log = Log::default();
        let (script, shared): (Script, Log) = (std::sync::Arc::new(script), log.clone());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let (script, log) = (script.clone(), shared.clone());
                tokio::spawn(async move {
                    use tokio::io::{AsyncReadExt, AsyncWriteExt};
                    let (mut buf, mut multi, mut chunk) = (Vec::new(), false, [0u8; 4096]);
                    loop {
                        while let Some((args, used)) = parse_command(&buf) {
                            buf.drain(..used);
                            let name = args[0].to_uppercase();
                            log.lock().unwrap().push(command_text(&args));
                            let out = match name.as_str() {
                                "MULTI" => {
                                    multi = true;
                                    "+OK\r\n".to_string()
                                }
                                "EXEC" => {
                                    multi = false;
                                    script("EXEC")
                                }
                                // queued: the script may refuse it (`QUEUE SET` -> `-ERR ..`), as a
                                // server does for a bad command inside MULTI
                                _ if multi => {
                                    let r = script(&format!("QUEUE {name}"));
                                    if r.starts_with('-') { r } else { "+QUEUED\r\n".to_string() }
                                }
                                _ => script(&name),
                            };
                            // "CLOSE" = hang up instead of answering
                            if out == "CLOSE" || s.write_all(out.as_bytes()).await.is_err() {
                                return;
                            }
                        }
                        match s.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => buf.extend_from_slice(&chunk[..n]),
                        }
                        // Not RESP (a TLS ClientHello opens with record type 0x16): log
                        // that, as the first byte it sent, and hang up.
                        if buf[0] != b'*' {
                            log.lock().unwrap().push(format!("<non-RESP {:02x}>", buf[0]));
                            return;
                        }
                    }
                });
            }
        });
        (port, log)
    }

    /// A string key `k` = "v1" with no expiry.
    fn string_k(name: &str) -> Option<&'static str> {
        Some(match name {
            "TYPE" => "+string\r\n",
            "TTL" => ":-1\r\n",
            "STRLEN" => ":2\r\n",
            "GETRANGE" => "$2\r\nv1\r\n",
            "WATCH" => "+OK\r\n",
            _ => return None,
        })
    }

    async fn driver(port: u16) -> RedisDriver {
        RedisDriver::connect("127.0.0.1", port, "", "", 0, false, CredOrigin::Discovered)
            .await
            .unwrap()
    }

    /// A string key `k`: `kind` and body shared with the test so it can change between reads.
    struct Store {
        kind: &'static str,
        body: Vec<u8>,
        /// set / hash members (hash: field, value pairs flattened), in the order SSCAN / HSCAN reply
        members: Vec<&'static str>,
    }

    fn bulk(b: &[u8]) -> Vec<u8> {
        let mut v = format!("${}\r\n", b.len()).into_bytes();
        v.extend_from_slice(b);
        v.extend_from_slice(b"\r\n");
        v
    }

    /// Answers the read side of a key from a shared `Store` (what `load` runs). The reply is
    /// lossy text, so keep test bodies ASCII.
    fn store_script(store: std::sync::Arc<std::sync::Mutex<Store>>) -> impl Fn(&str) -> String {
        move |n| {
            let s = store.lock().unwrap();
            let text = |b: &[u8]| String::from_utf8_lossy(&bulk(b)).into_owned();
            match n {
                "TYPE" => format!("+{}\r\n", s.kind),
                "TTL" => ":-1\r\n".into(),
                "STRLEN" => format!(":{}\r\n", s.body.len()),
                "GETRANGE" => text(&s.body[..s.body.len().min(MAX_STRING)]),
                "SCARD" => format!(":{}\r\n", s.members.len()),
                "HLEN" => format!(":{}\r\n", s.members.len() / 2),
                "SSCAN" | "HSCAN" => {
                    let rows: String = s.members.iter().map(|m| text(m.as_bytes())).collect();
                    format!("*2\r\n$1\r\n0\r\n*{}\r\n{rows}", s.members.len())
                }
                _ => "+OK\r\n".into(),
            }
        }
    }

    fn edit(version: &str) -> RedisWrite {
        RedisWrite::Set {
            key: "k".into(),
            value: "new".into(),
            ttl: None,
            create: false,
            keep_ttl: true,
            version: Some(version.into()),
        }
    }

    #[tokio::test]
    async fn edit_runs_under_watch_with_keepttl_when_the_version_matches() {
        let (port, log) = fake_redis(|n| match n {
            "EXEC" => "*1\r\n+OK\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        assert_eq!((v.kind.as_str(), v.text.as_deref()), ("string", Some("v1")));
        assert_eq!(v.version.len(), 32);
        log.lock().unwrap().clear();
        d.write(&edit(&v.version)).await.unwrap();
        // WATCH first, then the same bounded read as `get`, then the one command in MULTI/EXEC
        let got = log.lock().unwrap().clone();
        assert_eq!(
            got,
            ["WATCH k", "TYPE k", "TTL k", "STRLEN k", "GETRANGE k 0 1048575", "MULTI", "SET k new XX KEEPTTL", "EXEC"]
        );
    }

    #[tokio::test]
    async fn edit_after_an_outside_change_is_refused_without_writing() {
        let (port, log) = fake_redis(|n| string_k(n).unwrap_or("+OK\r\n").into()).await;
        let d = driver(port).await;
        // the editor loaded another value: its token no longer matches what is there now
        let e = d.write(&edit("0123456789abcdef0123456789abcdef")).await.unwrap_err();
        assert_eq!(e, CHANGED);
        let got = log.lock().unwrap().clone();
        assert!(got.iter().all(|c| !c.starts_with("SET") && c != "MULTI" && c != "EXEC"), "{got:?}");
        // a delete is guarded the same way
        let del = RedisWrite::Del { key: "k".into(), version: Some("stale".into()) };
        assert_eq!(d.write(&del).await.unwrap_err(), CHANGED);
        // and a write that never saw the key (no version) is refused
        let blind = RedisWrite::Del { key: "k".into(), version: None };
        assert_eq!(d.write(&blind).await.unwrap_err(), NO_VERSION);
    }

    #[tokio::test]
    async fn edit_that_loses_the_race_at_exec_is_a_conflict() {
        // the key is unchanged at the compare, but WATCH aborts EXEC (nil reply)
        let (port, _) = fake_redis(|n| match n {
            "EXEC" => "*-1\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        assert_eq!(d.write(&edit(&v.version)).await.unwrap_err(), CHANGED);
    }

    #[tokio::test]
    async fn deleting_a_vanished_key_says_it_is_gone() {
        let (port, _) = fake_redis(|n| match n {
            "TYPE" => "+none\r\n".into(),
            "TTL" => ":-2\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let d = driver(port).await;
        let del = RedisWrite::Del { key: "k".into(), version: Some("v".into()) };
        assert_eq!(d.write(&del).await.unwrap_err(), VANISHED);
        // reading a missing key is still an error for the viewer
        assert!(d.get("k").await.err().unwrap().contains("not found"));
    }

    #[tokio::test]
    async fn delete_runs_under_watch_and_a_zero_reply_means_gone() {
        let (port, log) = fake_redis(|n| match n {
            "EXEC" => "*1\r\n:0\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        let del = RedisWrite::Del { key: "k".into(), version: Some(v.version) };
        assert_eq!(d.write(&del).await.unwrap_err(), VANISHED);
        let got = log.lock().unwrap().clone();
        assert_eq!(&got[got.len() - 3..], ["MULTI", "DEL k", "EXEC"]);
    }

    #[tokio::test]
    async fn needing_a_password_fails_the_source_with_a_hint() {
        let (port, _) = fake_redis(|n| match n {
            "INFO" | "CONFIG" | "SCAN" => "-NOAUTH Authentication required.\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let e = driver(port).await.list_databases().await.map(|l| l.dbs.len()).unwrap_err();
        assert!(e.contains("not a down service") && e.contains("vault credential"), "{e}");
        assert!(!e.contains("NOAUTH"), "{e}");
        // the same mapping serves the scan path (no raw `"NOAUTH": Authentication required.`)
        let e = driver(port).await.scan("*", "0").await.map(|s| s.keys.len()).unwrap_err();
        assert!(e.contains("not a down service") && !e.contains("NOAUTH"), "{e}");
    }

    #[tokio::test]
    async fn acl_user_without_info_lists_every_db_with_unknown_counts() {
        let (port, _) = fake_redis(|n| match n {
            "INFO" | "CONFIG" => "-NOPERM User qa has no permissions to run the 'info' command\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let l = driver(port).await.list_databases().await.unwrap();
        assert_eq!(l.dbs.len(), 16);
        assert!(l.dbs.iter().all(|d| d.keys.is_none()));
        assert_eq!(l.degraded.len(), 2);
        assert!(l.degraded[0].contains("INFO") && l.degraded[1].contains("CONFIG"));
    }

    #[tokio::test]
    async fn disabled_config_keeps_the_counts_from_info() {
        let info = "# Keyspace\r\ndb0:keys=3,expires=0,avg_ttl=0\r\n";
        let (port, _) = fake_redis(move |n| match n {
            "INFO" => format!("${}\r\n{info}\r\n", info.len()),
            "CONFIG" => "-ERR unknown command 'CONFIG'\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let l = driver(port).await.list_databases().await.unwrap();
        assert_eq!(l.dbs.iter().map(|d| (d.index, d.keys)).collect::<Vec<_>>(), [(0, Some(3))]);
        assert_eq!(l.degraded.len(), 1);
    }

    #[tokio::test]
    async fn network_failure_is_an_error_not_an_empty_keyspace() {
        // the server hangs up on INFO: an I/O error, which is not "refused"
        let (port, _) = fake_redis(|n| match n {
            "INFO" => "CLOSE".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let e = driver(port).await.list_databases().await.map(|l| l.dbs.len());
        assert!(e.is_err(), "{e:?}");
    }

    fn shared(kind: &'static str, body: &[u8], members: &[&'static str]) -> std::sync::Arc<std::sync::Mutex<Store>> {
        std::sync::Arc::new(std::sync::Mutex::new(Store {
            kind,
            body: body.to_vec(),
            members: members.to_vec(),
        }))
    }

    #[tokio::test]
    async fn an_edit_whose_key_expired_inside_exec_is_vanished() {
        // `SET .. XX` replies nil inside the EXEC array when the key is gone
        let (port, _) = fake_redis(|n| match n {
            "EXEC" => "*1\r\n$-1\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        assert_eq!(d.write(&edit(&v.version)).await.unwrap_err(), VANISHED);
    }

    #[tokio::test]
    async fn keepttl_on_an_old_server_gets_a_readable_error() {
        let old = "does not support KEEPTTL";
        // Redis < 6 refuses the unknown option when SET is queued, then aborts EXEC
        let (port, _) = fake_redis(|n| match n {
            "QUEUE SET" => "-ERR syntax error\r\n".into(),
            "EXEC" => "-EXECABORT Transaction discarded because of previous errors.\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        let e = d.write(&edit(&v.version)).await.unwrap_err();
        assert!(e.contains(old) && e.contains("Redis 6.0"), "{e}");
        // the same error for a SET that does not use KEEPTTL is not blamed on it
        let ttl = RedisWrite::Set {
            key: "k".into(),
            value: "new".into(),
            ttl: Some(5),
            create: false,
            keep_ttl: false,
            version: Some(v.version.clone()),
        };
        assert!(!d.write(&ttl).await.unwrap_err().contains("KEEPTTL"));
        // and when the syntax error comes back inside the EXEC array
        let (port, _) = fake_redis(|n| match n {
            "EXEC" => "*1\r\n-ERR syntax error\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        assert!(d.write(&edit(&v.version)).await.unwrap_err().contains(old));
    }

    #[tokio::test]
    async fn a_value_over_1_mib_can_be_deleted_but_not_edited() {
        let store = shared("string", &vec![b'a'; MAX_STRING + 10], &[]);
        let base = store_script(store);
        let (port, log) = fake_redis(move |n| match n {
            "EXEC" => "*1\r\n:1\r\n".into(),
            n => base(n),
        })
        .await;
        let d = driver(port).await;
        let v = d.get("k").await.unwrap();
        assert!(v.truncated);
        assert_eq!(v.len, (MAX_STRING + 10) as u64);
        log.lock().unwrap().clear();
        // the backend refuses the edit even though the token is current
        let e = d.write(&edit(&v.version)).await.unwrap_err();
        assert!(e.contains("larger than 1 MiB"), "{e}");
        assert!(log.lock().unwrap().iter().all(|c| !c.starts_with("SET") && c != "MULTI"));
        // a delete with that token goes through, in MULTI / EXEC
        let del = RedisWrite::Del { key: "k".into(), version: Some(v.version) };
        d.write(&del).await.unwrap();
        let got = log.lock().unwrap().clone();
        assert_eq!(&got[got.len() - 3..], ["MULTI", "DEL k", "EXEC"]);
    }

    #[tokio::test]
    async fn an_unauthenticated_get_and_compare_read_are_worded_not_dumped() {
        // TYPE / TTL (the pipeline in `load`) both answer NOAUTH; WATCH is let through
        let (port, log) = fake_redis(|n| match n {
            "WATCH" => "+OK\r\n".into(),
            _ => "-NOAUTH Authentication required.\r\n".into(),
        })
        .await;
        let d = driver(port).await;
        let e = d.get("k").await.err().unwrap();
        assert!(e.starts_with("Redis requires authentication"), "{e}");
        assert!(!e.contains("Pipeline") && !e.contains("NOAUTH"), "{e}");
        // the compare read inside a guarded edit / delete goes through the same read
        let e = d.write(&edit("0123456789abcdef0123456789abcdef")).await.unwrap_err();
        assert!(e.starts_with("Redis requires authentication"), "{e}");
        let got = log.lock().unwrap().clone();
        assert!(got.iter().all(|c| !c.starts_with("SET") && c != "EXEC"), "{got:?}");
    }

    #[test]
    fn describe_leaves_errors_that_are_not_server_errors_alone() {
        let io = RedisError::from(std::io::Error::from(std::io::ErrorKind::TimedOut));
        assert_eq!(classify(&io), Failure::Other);
        assert_eq!(describe(&io, DISCOVERED), io.to_string());
    }

    #[tokio::test]
    async fn an_expiry_added_or_removed_elsewhere_is_a_conflict() {
        use std::sync::atomic::{AtomicI64, Ordering::SeqCst};
        let ttl = std::sync::Arc::new(AtomicI64::new(-1));
        let t = ttl.clone();
        let (port, log) = fake_redis(move |n| match n {
            "TTL" => format!(":{}\r\n", t.load(SeqCst)),
            "EXEC" => "*1\r\n+OK\r\n".into(),
            n => string_k(n).unwrap_or("+OK\r\n").into(),
        })
        .await;
        let d = driver(port).await;
        let none = token_of(&d).await;
        // the seconds counting down are not a change
        ttl.store(300, SeqCst);
        let with = token_of(&d).await;
        ttl.store(120, SeqCst);
        assert_eq!(with, token_of(&d).await);
        assert_ne!(none, with, "gaining an expiry changes the token");
        // the editor loaded "no expiry"; someone then set one: the save is refused, nothing written
        log.lock().unwrap().clear();
        assert_eq!(d.write(&edit(&none)).await.unwrap_err(), CHANGED);
        let got = log.lock().unwrap().clone();
        assert!(got.iter().all(|c| !c.starts_with("SET") && c != "MULTI" && c != "EXEC"), "{got:?}");
        // an editor that did see the expiry still saves (with KEEPTTL)
        d.write(&edit(&with)).await.unwrap();
        // and an expiry removed elsewhere is refused too
        ttl.store(-1, SeqCst);
        assert_eq!(d.write(&edit(&with)).await.unwrap_err(), CHANGED);
    }

    /// The token as `get` returns it, so these go through the real hashing in `load`.
    async fn token_of(d: &RedisDriver) -> String {
        d.get("k").await.unwrap().version
    }

    #[tokio::test]
    async fn string_token_follows_the_value_and_the_type() {
        let store = shared("string", b"original value", &[]);
        let (port, _) = fake_redis(store_script(store.clone())).await;
        let d = driver(port).await;
        let a = token_of(&d).await;
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(a, token_of(&d).await, "an untouched key keeps its token");
        store.lock().unwrap().body = b"NEWER value".to_vec();
        assert_ne!(a, token_of(&d).await);
        // the same bytes under another type are not the same version
        store.lock().unwrap().body = b"original value".to_vec();
        assert_eq!(a, token_of(&d).await);
        {
            let mut s = store.lock().unwrap();
            s.kind = "set";
            s.members = vec!["original value"];
        }
        assert_ne!(a, token_of(&d).await);
    }

    #[tokio::test]
    async fn set_token_ignores_row_order_but_not_content_or_part_boundaries() {
        let store = shared("set", b"", &["a", "b", "c"]);
        let (port, _) = fake_redis(store_script(store.clone())).await;
        let d = driver(port).await;
        let t = token_of(&d).await;
        // SSCAN may return the same rows in another order: still the same key
        store.lock().unwrap().members = vec!["c", "a", "b"];
        assert_eq!(t, token_of(&d).await);
        // ... and may repeat a row
        store.lock().unwrap().members = vec!["a", "b", "b", "c"];
        let dup = d.get("k").await.unwrap();
        assert_eq!(dup.items.len(), 4);
        store.lock().unwrap().members = vec!["a", "b", "c"];
        // a changed row, or a different length, is a different version
        store.lock().unwrap().members = vec!["a", "b", "d"];
        assert_ne!(t, token_of(&d).await);
        store.lock().unwrap().members = vec!["a", "b"];
        assert_ne!(t, token_of(&d).await);
        // where one row ends and the next begins counts: ["ab","c"] is not ["a","bc"]
        store.lock().unwrap().members = vec!["ab", "c"];
        let ab_c = token_of(&d).await;
        store.lock().unwrap().members = vec!["a", "bc"];
        assert_ne!(ab_c, token_of(&d).await);
    }

    #[tokio::test]
    async fn hash_token_ignores_pair_order_but_not_a_changed_value() {
        let store = shared("hash", b"", &["f1", "v1", "f2", "v2"]);
        let (port, _) = fake_redis(store_script(store.clone())).await;
        let d = driver(port).await;
        let t = token_of(&d).await;
        store.lock().unwrap().members = vec!["f2", "v2", "f1", "v1"];
        assert_eq!(t, token_of(&d).await);
        // a field keeps its name but gets another value
        store.lock().unwrap().members = vec!["f1", "vX", "f2", "v2"];
        assert_ne!(t, token_of(&d).await);
        // values are not mixed up between fields
        store.lock().unwrap().members = vec!["f1", "v2", "f2", "v1"];
        assert_ne!(t, token_of(&d).await);
    }

    #[tokio::test]
    async fn a_refused_select_reads_as_a_missing_database() {
        let (port, log) = fake_redis(|n| match n {
            "SELECT" => "-ERR DB index is out of range\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let e = RedisDriver::connect("127.0.0.1", port, "", "", 5, false, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap_err();
        assert!(e.starts_with(&format!("Database 5 is not available on 127.0.0.1:{port}")), "{e}");
        assert!(e.contains("DB index is out of range") && !e.contains("cannot connect"), "{e}");
        assert!(log.lock().unwrap().iter().any(|c| c == "SELECT 5"));
        // a protected server refuses SELECT for want of a password: that is an auth failure
        let (port, _) = fake_redis(|n| match n {
            "SELECT" => "-NOAUTH Authentication required.\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let e = RedisDriver::connect("127.0.0.1", port, "", "", 1, false, CredOrigin::Discovered)
            .await
            .map(|_| ())
            .unwrap_err();
        assert!(e.contains("not a down service") && !e.contains("not available"), "{e}");
    }

    /// QA-257: a closed port is "connection refused" with the host and port tried, for a
    /// host/port source and for a URL source, and the URL's password is not in the text.
    #[tokio::test]
    async fn a_closed_port_says_refused_with_the_address_and_no_password() {
        // bind, note the port, close: nothing listens there now
        let port = {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            l.local_addr().unwrap().port()
        };
        let by_host = RedisDriver::connect("127.0.0.1", port, "u", "hunter2-pw", 0, false, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap_err();
        let url = format!("redis://u:hunter2-pw@127.0.0.1:{port}/0");
        let by_url = RedisDriver::connect("ignored", 0, "", &url, 0, false, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap_err();
        for e in [by_host, by_url] {
            assert!(e.starts_with(&format!("Connection refused by 127.0.0.1:{port}")), "{e}");
            assert!(!e.contains("hunter2") && !e.contains("redis://") && !e.contains("(Io)"), "{e}");
        }
    }

    #[tokio::test]
    async fn auth_failures_over_the_socket_follow_the_credential_origin() {
        // a vault credential with no password, at a server that wants one
        let (port, _) = fake_redis(|n| match n {
            "INFO" | "CONFIG" => "-NOAUTH Authentication required.\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let vault = RedisDriver::connect("127.0.0.1", port, "", "", 0, false, CredOrigin::Vault)
            .await
            .unwrap();
        let e = vault.list_databases().await.map(|l| l.dbs.len()).unwrap_err();
        assert!(e.contains("has no password") && !e.contains("default credentials"), "{e}");
        // a `redis://host` URL secret carries no password either
        let url = format!("redis://127.0.0.1:{port}");
        let d = RedisDriver::connect("ignored", 0, "", &url, 0, false, CredOrigin::Vault)
            .await
            .unwrap();
        let e = d.list_databases().await.map(|l| l.dbs.len()).unwrap_err();
        assert!(e.contains("has no password"), "{e}");
        // a saved password that the server refuses at AUTH
        let (port, log) = fake_redis(|n| match n {
            "AUTH" => "-WRONGPASS invalid username-password pair or user is disabled.\r\n".into(),
            _ => "+OK\r\n".into(),
        })
        .await;
        let e = RedisDriver::connect("127.0.0.1", port, "u", "wrong", 0, false, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap_err();
        assert!(e.contains("rejected the saved username/password"), "{e}");
        assert!(log.lock().unwrap().iter().any(|c| c.starts_with("AUTH")));
    }

    /// QA-267: `ssl: true` over a `redis://` URL secret must negotiate TLS. The server
    /// here is plaintext RESP, so the connect fails, and what it received first proves
    /// the client started a TLS handshake (record type 0x16) instead of sending RESP.
    #[tokio::test]
    async fn ssl_flag_over_a_redis_url_attempts_tls_and_fails_against_a_plaintext_server() {
        let (port, log) = fake_redis(|_| "+OK\r\n".into()).await;
        let url = format!("redis://user:pw@127.0.0.1:{port}/2");
        let mut errs = Vec::new();
        for secret in [url.clone(), url.replace("redis://", "REDIS://")] {
            let e = RedisDriver::connect("ignored", 0, "", &secret, 0, true, CredOrigin::Vault)
                .await
                .map(|_| ())
                .unwrap_err();
            assert!(!e.contains("pw") && !e.contains(&secret), "{e}");
            // QA-257: it says where, and that TLS is what failed, not a Rust ErrorKind
            assert!(e.contains(&format!("127.0.0.1:{port}")) && e.contains("TLS"), "{e}");
            assert!(!e.contains("(Io)") && !e.contains("cannot connect to Redis"), "{e}");
            errs.push(e);
        }
        let seen = log.lock().unwrap().clone();
        assert!(!seen.is_empty(), "the server was never reached");
        assert!(
            seen.iter().all(|c| c == "<non-RESP 16>"),
            "expected only TLS handshakes (0x16), no RESP: {seen:?}"
        );
        // the host/port TLS branch reads the same way on the same server
        let by_host = RedisDriver::connect("127.0.0.1", port, "", "", 0, true, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap_err();
        assert_eq!(errs, [by_host.clone(), by_host]);
    }

    #[tokio::test]
    async fn a_redis_url_without_the_flag_still_connects_in_plaintext() {
        let (port, log) = fake_redis(|_| "+OK\r\n".into()).await;
        let url = format!("redis://127.0.0.1:{port}");
        RedisDriver::connect("ignored", 0, "", &url, 0, false, CredOrigin::Vault)
            .await
            .map(|_| ())
            .unwrap();
        let seen = log.lock().unwrap().clone();
        assert!(!seen.is_empty() && seen.iter().all(|c| !c.starts_with("<non-RESP")), "{seen:?}");
    }

    /// READ-ONLY against a local Redis: list dbs, scan db0, get the first key.
    #[tokio::test]
    #[ignore = "needs redis on 127.0.0.1:6379"]
    async fn live_list_scan_get_read_only() {
        let d = RedisDriver::connect("127.0.0.1", 6379, "", "", 0, false, CredOrigin::Discovered)
            .await
            .unwrap();
        assert!(!d.list_databases().await.unwrap().dbs.is_empty());
        let s = d.scan("", "0").await.unwrap();
        if let Some(k) = s.keys.first() {
            d.get(k).await.unwrap();
        }
    }

    /// READ-ONLY, QA-267. `PORTAL_TEST_REDIS_URL` is a `redis://` URL of a Redis WITHOUT
    /// TLS (e.g. `redis://127.0.0.1:6379`): `ssl: true` must fail to connect, never go
    /// plaintext. A flag-less connect to the same URL is the control (the server is up).
    #[tokio::test]
    #[ignore = "needs PORTAL_TEST_REDIS_URL=redis://... of a Redis without TLS"]
    async fn live_redis_url_with_ssl_flag_never_connects_in_plaintext() {
        let url = std::env::var("PORTAL_TEST_REDIS_URL").expect("set PORTAL_TEST_REDIS_URL");
        assert!(url.to_ascii_lowercase().starts_with("redis://"), "needs a redis:// URL");
        let plain = RedisDriver::connect("ignored", 0, "", &url, 0, false, CredOrigin::Vault)
            .await
            .expect("control: the connect without the flag must work");
        assert!(!plain.list_databases().await.unwrap().dbs.is_empty());
        let e = RedisDriver::connect("ignored", 0, "", &url, 0, true, CredOrigin::Vault)
            .await
            .map(|_| ())
            .expect_err("ssl: true over a plaintext server must not connect");
        assert!(e.contains("TLS"), "{e}");
    }
}
