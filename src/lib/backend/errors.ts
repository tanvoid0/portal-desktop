/**
 * What a failed call throws, on either transport.
 *
 * ADR-0001 Part 3 §1: `/rpc` keeps `error` as a sentence, because the Portal MCP
 * and the scripts read it, and adds a machine-readable `code`. The names here
 * are the same strings `rpc::ErrorCode::as_str` writes in Rust
 * (`src-tauri/src/rpc.rs`) — one list for both transports, so a browser and the
 * desktop window see the same name for the same failure.
 *
 * `message` is left exactly as the backend wrote it: callers that match on text
 * (`isVaultLockedError`, the GitHub token errors) keep working, and so does a
 * `getErrorMessage(error)` that was written for Tauri's plain-string rejections.
 */

/** The backend's own codes, plus the two the client raises by itself. */
export type BackendErrorCode =
  // Written by Rust (rpc::ErrorCode).
  | 'unknown_command'
  | 'desktop_only'
  | 'bad_arguments'
  | 'unauthenticated'
  | 'capability_denied'
  | 'payload_too_large'
  | 'vault_locked'
  | 'starting'
  | 'command_failed'
  // The client's own: no answer at all, and "the dev server says the backend
  // isn't running". Only the second is proof the call never arrived.
  | 'unreachable'
  | 'backend_down';

/**
 * The text `VaultSession::require_key` fails with (`rpc::VAULT_LOCKED_MESSAGE`).
 * The UI matches on it to offer an unlock button, so an IPC rejection carrying
 * it is `vault_locked` rather than `command_failed`.
 */
export const VAULT_LOCKED_MESSAGE = 'Vault is locked';

export class BackendError extends Error {
  readonly code: BackendErrorCode;
  /** The command that failed, for the log line and for a caller that re-reports. */
  readonly command: string;

  constructor(code: BackendErrorCode, message: string, command: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BackendError';
    this.code = code;
    this.command = command;
  }
}

export function isBackendError(error: unknown): error is BackendError {
  return error instanceof BackendError;
}

/** Whether the backend has promised this call never ran, so sending it again is safe. */
export function neverArrived(error: unknown): boolean {
  return isBackendError(error) && (error.code === 'backend_down' || error.code === 'starting');
}

/**
 * The code for an HTTP status, for a reply with no `code` of its own — an older
 * build, or a proxy's own answer. The status is all there is to go on.
 */
export function codeForStatus(status: number): BackendErrorCode {
  switch (status) {
    case 400:
      return 'bad_arguments';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'capability_denied';
    case 404:
      return 'unknown_command';
    case 413:
      return 'payload_too_large';
    case 503:
      return 'starting';
    default:
      return 'command_failed';
  }
}

/** A `code` from a `/rpc` body, if it is one this build knows. */
export function knownCode(value: unknown): BackendErrorCode | null {
  const codes: readonly string[] = [
    'unknown_command',
    'desktop_only',
    'bad_arguments',
    'unauthenticated',
    'capability_denied',
    'payload_too_large',
    'vault_locked',
    'starting',
    'command_failed',
  ];
  return typeof value === 'string' && codes.includes(value) ? (value as BackendErrorCode) : null;
}

/**
 * A transport-level rejection turned into a `BackendError`.
 *
 * Tauri IPC rejects with whatever the command's `Err` held — a plain string for
 * `Result<_, String>`, which is most of them — and has no code to give, so
 * everything is `command_failed` unless the text is the vault one (ADR-0001
 * Part 3 §1: "IPC errors, which are strings today, get `command_failed` unless
 * the text is the vault one").
 */
export function asBackendError(error: unknown, command: string): BackendError {
  if (isBackendError(error)) return error;
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : `${command} failed`;
  const code: BackendErrorCode = message.includes(VAULT_LOCKED_MESSAGE)
    ? 'vault_locked'
    : 'command_failed';
  return new BackendError(code, message, command, { cause: error });
}
