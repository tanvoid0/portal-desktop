//! `GET /control` — the thin clients' live socket (Android's, and a browser's,
//! whose token rides the first frame or, until Android has shipped that change,
//! `?token=`): a `hello` frame on connect, then ping/pong, and this
//! app's existing event fanout, filtered by capability exactly like `/events`.
//! Any other client frame gets an explicit "not implemented yet" rather than
//! silently hanging.
//!
//! A remote socket closes when its device is revoked, its capabilities change,
//! or its grant expires ([`pairing::drop_device`], plus the 60 s expiry
//! sweep); a local peer is never dropped.

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Extension, State};
use axum::http::HeaderMap;
use axum::response::Response;
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::domains::network::services::pairing_service;

use super::pairing::{until_cut_off, Cutoff};
use super::{forward_one, AppState, Shared, Trust};

/// The device name a client may send once over `X-Portal-Device`, e.g. to
/// replace a QR grant's "Unnamed device" placeholder with its real name on
/// first connect.
fn device_header(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get("X-Portal-Device")?.to_str().ok()?;
    let name: String = raw.chars().filter(|c| !c.is_control() && !matches!(*c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')).take(64).collect();
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_string())
}

pub async fn control(
    upgrade: WebSocketUpgrade,
    Extension(trust): Extension<Trust>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    // The guard has already refused anyone with neither a loopback pass nor a
    // live token, except a bare handshake: that arrives as `Anon` and has one
    // frame to name its token (`super::authenticate_socket`, ADR-0001 L2). A
    // browser's `WebSocket` gets in as a Remote like any paired device, scoped
    // by `caps`, whether its token came in that frame or in `?token=`.
    let device_name = device_header(&headers);
    let host_name = super::host_name();
    upgrade.on_upgrade(move |mut socket| async move {
        let Some(trust) = super::authenticate_socket(&mut socket, trust, &state).await else {
            return;
        };
        // After the frame, not before it: an `Anon` handshake has no device to
        // name yet.
        if let (Some(name), Trust::Remote { device_id, .. }) = (device_name, &trust) {
            if let Some(db) = state.db() {
                let _ = pairing_service::rename_device(db.get_connection(), device_id, &name).await;
            }
        }
        let cutoff = Cutoff::new(&trust, &state);
        let caps = super::stream_caps(&trust);
        run(socket, state.tx.subscribe(), caps, cutoff, host_name).await;
    })
}

/// `hello`'s fixed shape. `screen`/`id`/`mac` are placeholders — mirroring and
/// device identity are later phases; Android only needs these keys present.
fn hello(host_name: &str) -> Message {
    Message::Text(
        json!({
            "t": "hello",
            "name": host_name,
            "version": env!("CARGO_PKG_VERSION"),
            "screen": { "width": 0, "height": 0 },
            "id": null,
            "mac": null,
        })
        .to_string()
        .into(),
    )
}

/// One client-sent frame, as the reply text to send back (if any). `ping` is
/// answered unconditionally. Every other frame gets an explicit "not
/// implemented yet" so nothing on the client waits forever for a reply that
/// will never come. `None` for a frame with no `t` at all, or that isn't
/// JSON — dropped rather than answered.
fn handle_client_frame(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    let t = value.get("t")?.as_str()?;

    // An auth frame reaching the loop means the socket was already
    // authenticated when it arrived — a client that sends it unconditionally
    // (ours does) over a handshake that carried `?token=` or the instance
    // secret. It is not an error, and it is not "not implemented": drop it.
    if t == "auth" {
        return None;
    }

    let reply = if t == "ping" {
        json!({ "t": "pong", "seq": value.get("seq") })
    } else {
        json!({ "t": "error", "message": format!("not implemented yet: {t}") })
    };
    Some(reply.to_string())
}

/// `hello` first, unprompted, then both directions at once: the broadcast
/// fanout forwarded like `pump` (via the shared `forward_one`), and the
/// client's own frames answered in place.
async fn run(
    mut socket: WebSocket,
    mut rx: broadcast::Receiver<Shared>,
    caps: Option<Vec<String>>,
    cutoff: Option<Cutoff>,
    host_name: String,
) {
    if socket.send(hello(&host_name)).await.is_err() {
        return;
    }
    pump_control(&mut socket, &mut rx, &caps, cutoff).await;
}

/// The read/forward loop itself, split out from [`run`] so every exit path
/// runs through one `return`.
async fn pump_control(
    socket: &mut WebSocket,
    rx: &mut broadcast::Receiver<Shared>,
    caps: &Option<Vec<String>>,
    cutoff: Option<Cutoff>,
) {
    // Inside the select the first re-check races the first frame, so a revoked
    // device's first frame could be dispatched before it lands. Settle it first.
    if let Some(c) = &cutoff {
        if !c.still_granted().await {
            return;
        }
    }
    let cut_off = until_cut_off(cutoff);
    tokio::pin!(cut_off);
    loop {
        tokio::select! {
            _ = &mut cut_off => return,
            frame = rx.recv() => {
                if !forward_one(socket, frame, caps).await {
                    return;
                }
            }
            msg = socket.recv() => {
                let Some(Ok(msg)) = msg else { return };
                let Message::Text(text) = msg else { continue };
                let Some(reply) = handle_client_frame(&text) else { continue };
                if socket.send(Message::Text(reply.into())).await.is_err() {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use axum::Router;
    use futures_util::{SinkExt, StreamExt};
    use std::net::{Ipv4Addr, SocketAddr};
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::MaybeTlsStream;

    /// A bare router that skips `guard` and `AppState::db` entirely, handing
    /// every request a fixed `Trust` via an `Extension` layer — the same
    /// workaround `daemon::mod`'s own tests lean on for routes that need more
    /// than a bare listener can give (no real database, no real bearer).
    async fn spawn_control(trust: Trust) -> SocketAddr {
        let (tx, _rx) = broadcast::channel(8);
        let state = AppState::new(tx, None, 0);
        let app = Router::new()
            .route("/control", get(control))
            .layer(axum::Extension(trust))
            .with_state(state);

        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app.into_make_service()).await;
        });
        addr
    }

    async fn next_json(
        ws: &mut tokio_tungstenite::WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>,
    ) -> Value {
        match ws.next().await.unwrap().unwrap() {
            WsMessage::Text(text) => serde_json::from_str(&text).unwrap(),
            other => panic!("expected a text frame, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn control_sends_hello_on_upgrade() {
        let addr = spawn_control(Trust::Local).await;
        let (mut ws, _resp) = tokio_tungstenite::connect_async(format!("ws://{addr}/control"))
            .await
            .unwrap();

        let frame = next_json(&mut ws).await;
        assert_eq!(frame["t"], "hello");
        assert!(frame.get("name").is_some());
        assert_eq!(frame["version"], env!("CARGO_PKG_VERSION"));
        assert!(frame.get("screen").is_some());
    }

    #[tokio::test]
    async fn control_answers_ping_with_pong() {
        let addr = spawn_control(Trust::Remote {
            device_id: "dev-1".to_string(),
            caps: vec!["coder".to_string()],
        })
        .await;
        let (mut ws, _resp) = tokio_tungstenite::connect_async(format!("ws://{addr}/control"))
            .await
            .unwrap();
        next_json(&mut ws).await; // the hello frame, not under test here

        ws.send(WsMessage::Text(
            json!({ "t": "ping", "seq": 42 }).to_string(),
        ))
        .await
        .unwrap();
        assert_eq!(next_json(&mut ws).await, json!({ "t": "pong", "seq": 42 }));
    }

    /// An auth frame on an already-authenticated socket is the one frame that
    /// is neither answered nor an error: a client sends it whenever it holds a
    /// token, and the handshake may have proved the same token already.
    #[test]
    fn a_late_auth_frame_is_dropped_rather_than_answered() {
        assert_eq!(
            handle_client_frame(&json!({ "t": "auth", "token": "tok" }).to_string()),
            None
        );
    }

    /// An unrecognized frame type gets the explicit "not implemented yet"
    /// reply rather than being silently dropped or hanging the client.
    #[tokio::test]
    async fn control_answers_unknown_frames_with_not_implemented() {
        let addr = spawn_control(Trust::Remote {
            device_id: "dev-1".to_string(),
            caps: vec!["coder".to_string()],
        })
        .await;
        let (mut ws, _resp) = tokio_tungstenite::connect_async(format!("ws://{addr}/control"))
            .await
            .unwrap();
        next_json(&mut ws).await; // hello

        ws.send(WsMessage::Text(
            json!({ "t": "mouse_move", "dx": 10, "dy": 10 }).to_string(),
        ))
        .await
        .unwrap();
        let reply = next_json(&mut ws).await;
        assert_eq!(reply["t"], "error");
        assert!(reply["message"]
            .as_str()
            .unwrap()
            .contains("not implemented yet"));
    }
}
