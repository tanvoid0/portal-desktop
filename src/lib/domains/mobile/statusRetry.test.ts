import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '$lib/backend';
import { retryWhileStarting } from './statusRetry';

const err = (code: ConstructorParameters<typeof BackendError>[0]) =>
  new BackendError(code, 'x', 'mobile_status');
const noSleep = () => Promise.resolve();

describe('retryWhileStarting', () => {
  it('retries a starting backend and returns the first good answer', async () => {
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(err('starting'))
      .mockRejectedValueOnce(err('unreachable'))
      .mockResolvedValue('ok');
    await expect(retryWhileStarting(attempt, [1, 1, 1], noSleep)).resolves.toBe('ok');
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('throws the last error when it stays down past the window', async () => {
    const attempt = vi.fn<() => Promise<string>>().mockRejectedValue(err('starting'));
    await expect(retryWhileStarting(attempt, [1, 1], noSleep)).rejects.toMatchObject({
      code: 'starting',
    });
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('does not wait on an absent backend or a real failure', async () => {
    for (const code of ['backend_down', 'command_failed'] as const) {
      const attempt = vi.fn<() => Promise<string>>().mockRejectedValue(err(code));
      await expect(retryWhileStarting(attempt, [1, 1], noSleep)).rejects.toMatchObject({ code });
      expect(attempt).toHaveBeenCalledTimes(1);
    }
  });
});
