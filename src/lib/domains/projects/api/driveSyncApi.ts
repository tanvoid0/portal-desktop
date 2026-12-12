import { invoke } from '$lib/backend';
import type { DriveProjectStatus } from '../generated/DriveProjectStatus';
import type { DriveSyncDirection } from '../generated/DriveSyncDirection';
import type { DriveSyncResult } from '../generated/DriveSyncResult';
import type { SyncDrive } from '../generated/SyncDrive';

export async function fetchSyncDrives(): Promise<SyncDrive[]> {
  return (await invoke<SyncDrive[]>('drive_sync_drives')) ?? [];
}

export function fetchDriveStatus(drive: string, projectId: number): Promise<DriveProjectStatus> {
  return invoke<DriveProjectStatus>('drive_sync_status', { drive, projectId });
}

export function applyDriveSync(
  drive: string,
  projectId: number,
  direction: DriveSyncDirection,
  force: boolean,
  confirmRemoval = false
): Promise<DriveSyncResult> {
  return invoke<DriveSyncResult>('drive_sync_apply', {
    drive,
    projectId,
    direction,
    force,
    confirmRemoval,
  });
}
