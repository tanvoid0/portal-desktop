import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createProcess: vi.fn(),
  subscribeToOutput: vi.fn(),
  startCommandTracking: vi.fn(),
  sendInput: vi.fn(),
  killProcess: vi.fn(),
}));

vi.mock('svelte', () => ({ onDestroy: () => {} }));
vi.mock('$lib/domains/custom_scripts/services/customScriptService', () => ({
  CustomScriptService: {
    parseParameters: () => [],
    buildCommand: (command: string) => command,
    recordScriptRun: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('$lib/domains/custom_scripts/hooks/useRunningScripts', () => ({
  useRunningScripts: () => ({
    add: () => 'run-1',
    getById: () => null,
    remove: () => {},
    appendOutput: () => {},
  }),
}));
vi.mock('$lib/domains/terminal', () => ({
  TerminalService: { ...mocks, getProcess: vi.fn() },
}));

import { ScriptRunnerState } from './scriptRunner.svelte';

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.createProcess.mockResolvedValue({ id: 'p1' });
  mocks.subscribeToOutput.mockResolvedValue(() => {});
  mocks.sendInput.mockResolvedValue(undefined);
  mocks.killProcess.mockResolvedValue(undefined);
});

/**
 * QA-337. The command is tracked for its own process, so that stopping the script drops it
 * instead of the kill's exit event recording and learning it.
 */
describe('running a script', () => {
  it('tracks its command for the process it started', async () => {
    const script = { id: 7, command: 'npm run dev', parameters_json: '[]' };
    const runner = new ScriptRunnerState(() => ({ script }) as never);

    await runner.handleRun();

    expect(mocks.startCommandTracking).toHaveBeenCalledWith(
      'npm run dev',
      expect.stringMatching(/^script-7-/),
      'p1'
    );
    expect(mocks.sendInput).toHaveBeenCalledWith('p1', 'npm run dev\n');
  });
});
