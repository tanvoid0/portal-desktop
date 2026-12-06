import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createProcess: vi.fn() }));

vi.mock('../services/terminalService', () => ({
  TerminalService: { createProcess: mocks.createProcess },
}));
vi.mock('$lib/utils/tauri', () => ({ isTauriEnvironment: () => true }));

import { createTerminalProcess } from './useTerminalProcess';

beforeEach(() => {
  mocks.createProcess.mockReset();
  mocks.createProcess.mockResolvedValue({ id: 'p1' });
});

/** QA-321: the creator's cursor position goes to the backend, which answers ConPTY's startup query with it. */
describe('createTerminalProcess', () => {
  it('forwards the terminal cursor as 1-based cursor_row / cursor_col', async () => {
    await createTerminalProcess({
      tabId: 't1',
      shell: 'bash',
      workingDirectory: '',
      cursorRow: 3,
      cursorCol: 1,
    });

    expect(mocks.createProcess).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ cursor_row: 3, cursor_col: 1 })
    );
  });

  it('sends no cursor at all when the caller has no terminal to ask', async () => {
    await createTerminalProcess({ tabId: 't1', shell: 'bash', workingDirectory: '' });

    const sent = mocks.createProcess.mock.calls[0][1];
    expect(sent).not.toHaveProperty('cursor_row');
    expect(sent).not.toHaveProperty('cursor_col');
  });
});
