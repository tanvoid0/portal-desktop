export type { CapabilityInfo, DeviceSummary } from '../generated';

/** `approve_device`'s three grant lifetimes. */
export type ApprovalType = 'temporary' | 'long_term' | 'until_revoked';

/** `approve_device`'s response — untyped on the wire (request-layer struct, no ts-rs). */
export interface ApproveDeviceResponse {
  success: boolean;
  expires_at: string | null;
  message: string;
}

/** `generate_pairing_qr`'s response — untyped on the wire (request-layer struct, no ts-rs). */
export interface PairingQrResponse {
  qr_url: string;
  device_id: string;
}

/** `get_remote_connectivity_status`'s response — untyped on the wire (request-layer struct, no ts-rs). */
export interface RemoteConnectivityStatus {
  lan_enabled: boolean;
  firewall_rule_present: boolean;
  port: number;
  vpn_adapter: string | null;
}

/**
 * `get_daemon_status`'s response — untyped on the wire, same as
 * `RemoteConnectivityStatus`. `port` is null when the local HTTP/WS listener
 * could not bind, which means phones and paired browsers cannot reach this
 * Portal at all until the port is free again.
 */
export interface DaemonStatus {
  requested_port: number;
  port: number | null;
  error: string | null;
}
