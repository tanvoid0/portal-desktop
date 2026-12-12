import { invoke } from '$lib/backend';
import type {
  ApprovalType,
  ApproveDeviceResponse,
  CapabilityInfo,
  DaemonStatus,
  DeviceSummary,
  PairingQrResponse,
  RemoteConnectivityStatus,
} from '../types';

export function fetchDevices(): Promise<DeviceSummary[]> {
  return invoke<DeviceSummary[]>('list_devices');
}

export function fetchRemoteCapabilities(): Promise<CapabilityInfo[]> {
  return invoke<CapabilityInfo[]>('remote_list_capabilities');
}

export function fetchLanEnabled(): Promise<boolean> {
  return invoke<boolean>('get_remote_lan_enabled');
}

export function setLanEnabled(enabled: boolean): Promise<void> {
  return invoke('set_remote_lan_enabled', { enabled });
}

export function approveDevice(
  deviceId: string,
  approvalType: ApprovalType,
  capabilities: string[]
): Promise<ApproveDeviceResponse> {
  return invoke<ApproveDeviceResponse>('approve_device', {
    request: { device_id: deviceId, approval_type: approvalType, capabilities },
  });
}

export function rejectDevice(deviceId: string): Promise<void> {
  return invoke('reject_device', { deviceId });
}

export function revokeDevice(deviceId: string): Promise<void> {
  return invoke('revoke_device', { deviceId });
}

export function updateDeviceCapabilities(deviceId: string, capabilities: string[]): Promise<void> {
  return invoke('update_device_capabilities', { deviceId, capabilities });
}

/** Move an approved grant onto a different lifetime and restart its window.
 * Returns the new expiry, or null for `until_revoked`. */
export function setDeviceLifetime(
  deviceId: string,
  approvalType: ApprovalType
): Promise<string | null> {
  return invoke<string | null>('set_device_lifetime', {
    deviceId,
    approvalType,
  });
}

export function extendDeviceExpiry(deviceId: string): Promise<string | null> {
  return invoke<string | null>('extend_device_expiry', { deviceId });
}

export function generatePairingQr(capabilities: string[]): Promise<PairingQrResponse> {
  return invoke<PairingQrResponse>('generate_pairing_qr', { capabilities });
}

export function fetchConnectivityStatus(): Promise<RemoteConnectivityStatus> {
  return invoke<RemoteConnectivityStatus>('get_remote_connectivity_status');
}

export function fetchDaemonStatus(): Promise<DaemonStatus> {
  return invoke<DaemonStatus>('get_daemon_status');
}
