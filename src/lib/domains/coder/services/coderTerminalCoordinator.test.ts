import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalOutput } from '$lib/domains/terminal/types';

const mocks = vi.hoisted(() => ({
  createTerminalProcess: vi.fn(),
  getProcessExitCode: vi.fn(),
  subscribeProcessOutput: vi.fn(),
  tab: { tabId: 'tab-1', kind: 'oneshot' as 'oneshot' | 'interactive' },
}));

vi.mock('$lib/domains/terminal', () => ({
  Terminal: () => null,
  defaultTerminalConfig: { defaultShell: 'powershell.exe', workingDirectory: '' },
  createTerminalProcess: mocks.createTerminalProcess,
  getProcessExitCode: mocks.getProcessExitCode,
  subscribeProcessOutput: mocks.subscribeProcessOutput,
}));
vi.mock('../state/coderTerminalStore.svelte.js', () => ({
  coderTerminalStore: {
    getTab: () => mocks.tab,
    setRunning: () => {},
    setActive: () => {},
    activeId: () => 'term-1',
  },
}));

import {
  executeAgentCommand,
  mirrorCommandOutput,
  registerCoderTerminal,
} from './coderTerminalCoordinator';

// What ConPTY sends for `echo qa309-hello`, cut where a chunk boundary can land mid-sequence.
const CHUNKS = [
  '\x1b[?9001h\x1b[?1004h\x1b[m\x1b]0;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\power',
  'shell.exe\x07\x1b[?25hqa309-hello\r\n\nProcess exited with',
  ' code: 0\n\x1b[?9001l\x1b[?1004l',
];

const chunk = (content: string, output_type: string): TerminalOutput =>
  ({ content, output_type }) as TerminalOutput;

describe('executeAgentCommand, oneshot', () => {
  const written: string[] = [];

  beforeEach(() => {
    written.length = 0;
    mocks.createTerminalProcess.mockResolvedValue({ id: 'proc-1' });
    mocks.getProcessExitCode.mockResolvedValue(0);
    mocks.subscribeProcessOutput.mockImplementation(
      async (_id: string, handler: (o: TerminalOutput) => void) => {
        queueMicrotask(() => {
          for (const c of CHUNKS) handler(chunk(c, 'stdout'));
          handler(chunk('', 'exit'));
        });
        return () => {};
      }
    );
    registerCoderTerminal('thread-1', 'term-1', {
      write: (data: string) => void written.push(data),
      fit: () => {},
      getSession: () => null,
    } as unknown as Parameters<typeof registerCoderTerminal>[2]);
  });

  it('hands the agent the output as text and the xterm the raw bytes', async () => {
    const result = await executeAgentCommand({
      threadId: 'thread-1',
      callId: 'call-1',
      command: 'echo qa309-hello',
      workspaceRoot: '',
      terminalId: 'term-1',
    });

    expect(result).toBe('qa309-hello\n\nProcess exited with code: 0');
    // The raw chunks reach the xterm first, in order; the mirror writes after them.
    expect(written.slice(0, CHUNKS.length)).toEqual(CHUNKS);
    const mirrored = written.slice(CHUNKS.length).join('');
    expect(mirrored).toContain('qa309-hello');
    expect(mirrored).not.toMatch(/\x1b\[\?9001|\x1b\]0;|\x07/);
  });

  it('reports a failure with the exit code and clean text', async () => {
    mocks.getProcessExitCode.mockResolvedValue(2);
    const result = await executeAgentCommand({
      threadId: 'thread-1',
      callId: 'call-2',
      command: 'nope',
      workspaceRoot: '',
      terminalId: 'term-1',
    });
    expect(result).toBe('exit 2\nqa309-hello\n\nProcess exited with code: 0');
  });
});

describe('executeAgentCommand, oneshot with a lost exit event (QA-394)', () => {
  const run = () =>
    executeAgentCommand({
      threadId: 'thread-3',
      callId: 'call-3',
      command: 'echo hi',
      workspaceRoot: '',
      terminalId: 'term-1',
    });

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.createTerminalProcess.mockResolvedValue({ id: 'proc-3' });
    // The output arrives, the exit event never does.
    mocks.subscribeProcessOutput.mockImplementation(
      async (_id: string, handler: (o: TerminalOutput) => void) => {
        queueMicrotask(() => handler(chunk('hi\r\n', 'stdout')));
        return () => {};
      }
    );
  });

  it('resolves from the exit code the backend kept', async () => {
    mocks.getProcessExitCode.mockResolvedValue(0);
    const pending = run();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toBe('hi');
    vi.useRealTimers();
  });

  it('fails with a shown error instead of waiting for ever', async () => {
    mocks.getProcessExitCode.mockResolvedValue(null);
    const pending = run();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(await pending).toMatch(/no result after 600s/);
    vi.useRealTimers();
  });
});

describe('mirrorCommandOutput', () => {
  it('writes the command and its output to the mounted terminal', () => {
    const write = vi.fn();
    registerCoderTerminal('thread-2', 'term-1', {
      write,
      fit: () => {},
    } as unknown as Parameters<typeof registerCoderTerminal>[2]);
    mirrorCommandOutput('thread-2', 'term-1', 'ls', 'a\nb');
    expect(write).toHaveBeenCalledWith(expect.stringContaining('a\r\nb'));
  });
});
