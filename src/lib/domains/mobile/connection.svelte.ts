import { invoke, listen, setCapabilitySource, type UnlistenFn } from '$lib/backend';
import { logger } from '$lib/domains/shared/services/logger';
import { retryWhileStarting } from './statusRetry';

export interface MobileStatus {
  connected: boolean;
  host: string | null;
  port: number | null;
  name: string | null;
  caps: string[];
}

export interface DiscoveredDesktop {
  host: string;
  port: number;
  name: string;
  version: string;
  /** This desktop's stable id (null for an older daemon that predates it). */
  id: string | null;
  /** Whether this row's `id` matches the currently stored connection's — the
   * same PC previously paired, even if its host/port moved since (DHCP). */
  paired: boolean;
}

class MobileConnection {
  status = $state<MobileStatus | null>(null);
  readonly loaded = $derived(this.status !== null);
  readonly connected = $derived(this.status?.connected ?? false);
  private unlisten: UnlistenFn | undefined;

  /** Fetch current status and follow `mobile://connection`. Call once from the root layout. */
  async init(): Promise<void> {
    if (!this.unlisten) {
      this.unlisten = await listen<MobileStatus>('mobile://connection', (e) => {
        this.status = e.payload;
      });
    }
    try {
      // A backend still starting answers 503 or nothing for a moment: wait it out quietly.
      this.status = await retryWhileStarting(() => invoke<MobileStatus>('mobile_status'));
    } catch (error) {
      // Never hidden: the page shows the waiting screen and the log has the cause.
      logger.warn('mobile_status failed; treating the backend as not connected', error);
      this.status = { connected: false, host: null, port: null, name: null, caps: [] };
    }
  }

  pair(host: string, port: number, device: string, id: string | null = null) {
    return invoke<MobileStatus>('mobile_pair', { host, port, device, id });
  }

  connect(host: string, port: number, token: string) {
    return invoke<MobileStatus>('mobile_connect', { host, port, token });
  }

  disconnect() {
    return invoke<void>('mobile_disconnect');
  }

  discover() {
    return invoke<DiscoveredDesktop[]>('mobile_discover');
  }
}

export const mobileConnection = new MobileConnection();

/**
 * What `backend.can()` reads to decide whether a command is within this
 * caller's reach: the capabilities the paired desktop granted (its `/whoami`,
 * which `mobile_status` carries), or `null` while this is not a paired client —
 * the desktop window and the Android shell's own commands are unrestricted,
 * the convention Rust's `Caller::local()` uses.
 *
 * Registered rather than imported so `$lib/backend` depends on nothing of the
 * app's. Reads `$state`, so a `$derived` over `can()` stays reactive.
 */
setCapabilitySource(() => {
  const status = mobileConnection.status;
  return status?.connected ? status.caps : null;
});
