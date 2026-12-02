export interface SyncRecord {
  version: number;
  deviceId: string;
  clientUpdatedAt: string;
  size: number;
  contentHash: string;
  createdAt: string;
}

export interface SyncConfig {
  serverUrl: string;
  hasToken: boolean;
}

export interface SyncStatus {
  configured: boolean;
  deviceId: string;
  baseVersion: number;
  lastSyncedAt: string | null;
  localDbModifiedAt: string | null;
  localDbSize: number;
  cloud: SyncRecord | null;
  cloudError: string | null;
  /** A downloaded restore is waiting for the next launch. */
  restorePending: boolean;
}

/** Payload of `sync-restore://progress`; `done` / `total` are bytes while downloading. */
export interface RestoreProgress {
  stage: 'connecting' | 'downloading' | 'preparing';
  done: number;
  total: number;
}

/** What this launch did with a staged restore. */
export interface BootRestore {
  applied: boolean;
  version: number | null;
  problem: string | null;
}

export interface LocalInfo {
  baseVersion: number;
  localDbModifiedAt: string | null;
  localDbSize: number;
}

export type PushResult =
  | { status: 'ok'; record: SyncRecord }
  | { status: 'conflict'; current: SyncRecord; local: LocalInfo };

export interface PullResult {
  status: 'restored' | 'restart_required';
  record: SyncRecord;
  unresolvedCount: number;
}

export interface UnresolvedProject {
  projectId: number;
  name: string;
  gitRemote: string | null;
  lastKnownPath: string | null;
  lastKnownDeviceId: string | null;
}

export type SyncVerdict =
  'in-sync' | 'cloud-newer' | 'local-newer' | 'diverged' | 'never' | 'unknown';
