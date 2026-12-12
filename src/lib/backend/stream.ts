/**
 * A command that reports through per-call events rather than a return value.
 *
 * Moved from `invokeClient.live` with one caller: `GCPProvider`'s pod-log
 * follow, which the Rust side has never implemented ("Backend should emit
 * events: k8s_get_pod_logs:stream:{streamId}" is still a TODO there). It is kept
 * because deleting a feature is not this step's job, not because anything works.
 *
 * Dropped in the move: the `${command}:stop` call the old cleanup made. No build
 * registers such a command, so it always failed and the failure was swallowed —
 * and with `invoke` typed on the generated command list it can no longer even be
 * spelled.
 */
import { invoke, listen, type BackendCommand, type UnlistenFn } from './index';

export interface LiveOptions<T> {
  /** Arguments for the command, as `invoke` takes them. */
  data?: Record<string, unknown>;
  onData?: (data: T) => void;
  onError?: (error: Error) => void;
  onClose?: () => void;
  /** Names this call's event triple. One is made up when it is left out. */
  streamId?: string;
}

/** Starts the command and returns the function that stops listening. */
export async function liveStream<T>(
  command: BackendCommand,
  options: LiveOptions<T> = {}
): Promise<() => void> {
  const { data, onData, onError, onClose } = options;
  const streamId =
    options.streamId ?? `stream-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

  const unsubscribers: UnlistenFn[] = [];
  try {
    if (onData) {
      unsubscribers.push(
        await listen<T>(`${command}:stream:${streamId}`, (event) => onData(event.payload))
      );
    }
    if (onError) {
      unsubscribers.push(
        await listen<{ message: string }>(`${command}:stream:${streamId}:error`, (event) =>
          onError(new Error(event.payload.message))
        )
      );
    }
    if (onClose) {
      unsubscribers.push(await listen(`${command}:stream:${streamId}:close`, () => onClose()));
    }

    await invoke(command, { ...(data ?? {}), streamId }).catch((error: unknown) => {
      onError?.(error instanceof Error ? error : new Error(String(error)));
    });

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  } catch (error) {
    onError?.(error instanceof Error ? error : new Error(String(error)));
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    return () => {};
  }
}
