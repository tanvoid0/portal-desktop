/**
 * Terminal Service - Domain-Specific Backend Integration
 * High-level API for terminal operations with full Tauri backend integration
 */

import { invoke } from '$lib/backend';
import type { TerminalProcess, TerminalOutput, CreateProcessRequest } from '../types';
import { commandHistoryStore, type CommandResult } from '../stores/commandHistoryStore';
import { commandBlockStore } from '../stores/commandBlockStore';
import { patternCollector } from '$lib/domains/learning';
import { subscribeTerminalOutput, ensureTerminalOutputListener } from './terminalOutputBus';
import { cleanTerminalOutput, dropCommandEcho } from '../utils/textUtils';

export interface SendInputOptions {
  /**
   * The input is typed in the terminal (xterm's `onData`). While an earlier send to the process
   * is still on its way, such inputs queued next to each other are glued, in order, into one
   * write. Left off the input is a write of its own: the command bar, Ctrl+C and scripts send
   * whole lines or control codes that are not mixed with keys.
   */
  coalesce?: boolean;
}

/** The caller of one `sendInput`, told how the write that carried its input went. */
interface InputWaiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** One `send_terminal_input` call: the input of one caller, or of several glued together. */
interface InputBatch {
  input: string;
  coalesce: boolean;
  waiters: InputWaiter[];
}

/** The writes still to go to a process, oldest first; the one on its way is not in it. */
interface InputQueue {
  waiting: InputBatch[];
}

export class TerminalService {
  private static currentCommand: {
    command: string;
    startTime: number;
    output: string;
    exitCode?: number;
    /** The shell process it was sent to, when known. */
    processId?: string;
    /** The shell already reported this command ended and history has it. */
    recorded?: boolean;
    /** Learning already has it (a shell without integration learns at submit). */
    learned?: boolean;
  } | null = null;

  /** A process has a queue for as long as a send to it is on its way; the next waits for it (QA-336). */
  private static inputQueues = new Map<string, InputQueue>();

  /**
   * Processes being killed on purpose, from the moment the kill is asked for until they are
   * settled. Their exit event can be handled before the kill call returns, and what they were
   * running was cut short: it has no outcome to record or learn (QA-337).
   */
  private static killing = new Set<string>();

  /**
   * Create a new terminal process with full control
   */
  static async createProcess(
    tabId: string,
    config: Partial<CreateProcessRequest> = {}
  ): Promise<TerminalProcess> {
    // The Rust backend fills in the real environment (HOME/USER/PATH/TERM/…)
    // from the actual process. We only forward caller-supplied overrides — no
    // fake hardcoded values that would clobber the user's real environment.
    const defaultConfig: CreateProcessRequest = {
      tab_id: tabId,
      shell: navigator.userAgent.includes('Windows') ? 'powershell.exe' : 'zsh',
      // Empty → backend falls back to the app's current working directory.
      working_directory: '',
      environment: {},
      cols: 80,
      rows: 24,
      ...config,
    };

    try {
      // The listener goes in before the shell exists. Tauri does not queue an event for a
      // listener that is not registered yet, so one registered after the spawn missed the
      // shell's first output. On Windows that was ConPTY's cursor query, which the shell waits
      // on (QA-309); the Rust reader answers it itself now (QA-321), the first prompt and the
      // `133;` markers still need the listener in place.
      await ensureTerminalOutputListener();

      return await invoke<TerminalProcess>('create_terminal_process', {
        request: defaultConfig,
      });
    } catch (error) {
      console.error('Failed to create terminal process:', error);
      throw error;
    }
  }

  /**
   * Send input directly to backend
   */
  static async sendInput(
    processId: string,
    input: string,
    _tabId?: string,
    options: SendInputOptions = {}
  ): Promise<void> {
    try {
      // Track command line for history (but don't intercept)
      if (input === '\r\n' || input === '\n' || input === '\r') {
        patternCollector.noteTyped(this.lastCommandLine);
        const commandLine = this.lastCommandLine.trim();

        if (commandLine) {
          // Start tracking this command for history
          this.currentCommand = {
            command: commandLine,
            startTime: Date.now(),
            output: '',
            processId,
          };
        }

        // Clear the command line after execution
        this.lastCommandLine = '';
      } else if (
        input === '\u007f' ||
        input === '\b' ||
        input === '\x7f' ||
        input.charCodeAt(0) === 127 ||
        input.charCodeAt(0) === 8
      ) {
        // Backspace - remove last character
        this.lastCommandLine = this.lastCommandLine.slice(0, -1);
      } else if (input.length === 1 && input >= ' ' && input.charCodeAt(0) < 127) {
        // Regular printable character input - append to command line
        this.lastCommandLine += input;
      }

      await this.queueInput(processId, input, options.coalesce === true);
    } catch (error) {
      console.error('Failed to send input:', error);
      throw error;
    }
  }

  /**
   * Send `input` to the backend after whatever was sent to the process before it has arrived.
   * The backend takes every call on a task of its own, so calls made without waiting for one
   * another can reach the shell in any order (QA-336): `echo qa305` ran as `echo qa035`. Every
   * caller of `sendInput` (keys from xterm, the command bar, Ctrl+C, scripts) comes through here.
   *
   * One call is on its way at a time, and a round trip can take tens of milliseconds on a busy
   * machine, so typing faster than that builds a backlog that echoes seconds late. Typed input
   * (`coalesce`) that waits behind the call on its way is therefore sent as one call, its bytes
   * in the order they were typed, when that call returns. An idle process still sends at once.
   * A failed call rejects every caller whose input it carried, and the calls after it still go.
   */
  private static queueInput(processId: string, input: string, coalesce: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const waiter: InputWaiter = { resolve, reject };
      const queue = this.inputQueues.get(processId);
      if (!queue) {
        const started: InputQueue = { waiting: [{ input, coalesce, waiters: [waiter] }] };
        this.inputQueues.set(processId, started);
        void this.drainInput(processId, started);
        return;
      }
      const last = queue.waiting[queue.waiting.length - 1];
      if (coalesce && last?.coalesce) {
        last.input += input;
        last.waiters.push(waiter);
      } else {
        queue.waiting.push({ input, coalesce, waiters: [waiter] });
      }
    });
  }

  /** Sends what waits for `processId`, one call at a time, until nothing is left. Never rejects. */
  private static async drainInput(processId: string, queue: InputQueue): Promise<void> {
    for (let batch = queue.waiting.shift(); batch; batch = queue.waiting.shift()) {
      try {
        await invoke<void>('send_terminal_input', { processId, input: batch.input });
        for (const waiter of batch.waiters) waiter.resolve();
      } catch (error) {
        // The next call goes out all the same; each caller of this one gets the error.
        for (const waiter of batch.waiters) waiter.reject(error);
      }
    }
    // Nothing is waiting, and nothing ran since the loop looked: the next input starts a queue.
    this.inputQueues.delete(processId);
  }

  /**
   * Kill process with full cleanup
   */
  static async killProcess(processId: string): Promise<void> {
    this.killing.add(processId);
    try {
      await invoke('kill_terminal_process', { processId });
      this.endProcess(processId);
    } catch (error) {
      // Not killed, so whatever it was running may still end by itself and be recorded.
      this.killing.delete(processId);
      console.error('Failed to kill process:', error);
      throw error;
    }
  }

  /**
   * Get process information
   */
  static async getProcess(processId: string): Promise<TerminalProcess | null> {
    try {
      return await invoke<TerminalProcess | null>('get_terminal_process', { processId });
    } catch (error) {
      console.error('Failed to get process:', error);
      return null;
    }
  }

  /**
   * Get all processes
   */
  static async getAllProcesses(): Promise<TerminalProcess[]> {
    try {
      return await invoke<TerminalProcess[]>('get_terminal_processes');
    } catch (error) {
      console.error('Failed to get processes:', error);
      return [];
    }
  }

  /**
   * Subscribe to output with full control
   */
  static async subscribeToOutput(
    processId: string,
    callback: (output: TerminalOutput) => void
  ): Promise<() => void> {
    await ensureTerminalOutputListener();

    return subscribeTerminalOutput(processId, (output) => {
      // The exit event carries the app's own "Process exited" line, which the command did not print.
      if (this.currentCommand && output.output_type !== 'exit') {
        this.currentCommand.output += output.content;
      }

      if (output.output_type === 'exit') {
        this.handleProcessExit(processId).catch(console.error);
      }

      callback(output);
    });
  }

  /**
   * Get system information with native terminal profiles
   */
  static async getSystemInfo(): Promise<{
    platform: string;
    shell: string;
    workingDirectory: string;
    availableShells: string[];
    terminalProfiles: unknown;
  }> {
    try {
      return await invoke('get_system_info');
    } catch (error) {
      console.error('Failed to get system info:', error);
      return {
        platform: 'unknown',
        shell: 'bash',
        workingDirectory: '/',
        availableShells: ['bash'],
        terminalProfiles: {},
      };
    }
  }

  /**
   * Resize terminal
   */
  static async resizeTerminal(processId: string, cols: number, rows: number): Promise<void> {
    try {
      await invoke('resize_terminal', { processId, cols, rows });
    } catch (error) {
      console.error('Failed to resize terminal:', error);
      throw error;
    }
  }

  /**
   * Handle process exit and get the actual exit code
   */
  private static async handleProcessExit(processId: string): Promise<void> {
    // Looked at when the exit arrives and again before recording: the kill that caused it can
    // return, and settle the process, in between.
    let killed = this.killing.has(processId);
    try {
      // Get the process to extract tab_id
      const process = await this.getProcess(processId);
      const tabId = process?.tab_id;

      // Get the actual exit code from the backend
      const exitCode = await invoke<number | null>('get_process_exit_code', { processId });
      console.log(`Process ${processId} exited with code:`, exitCode);

      // Complete the current command with the real exit code
      killed ||= this.killing.has(processId);
      if (!killed) await this.completeCurrentCommand(exitCode ?? undefined, tabId, processId);
      this.endProcess(processId, exitCode ?? undefined);
    } catch (error) {
      console.error('Failed to get process exit code:', error);
      // Fallback to output-based detection
      const process = await this.getProcess(processId);
      const tabId = process?.tab_id;
      killed ||= this.killing.has(processId);
      if (!killed) await this.completeCurrentCommand(undefined, tabId, processId);
      this.endProcess(processId);
    }
  }

  /**
   * A process is gone (it exited, or was killed, as every session's is when its page is left),
   * so whatever it was still running will never report its end. Rows and blocks that waited for
   * that report stop waiting, and a command tracked for it is dropped. Left pending, the next
   * report from the tab's next shell completed the oldest pending row: the command typed there
   * was recorded nowhere, and the old one was learned as a success (QA-337).
   */
  private static endProcess(processId: string, exitCode?: number): void {
    this.killing.delete(processId);
    if (this.currentCommand?.processId === processId) this.currentCommand = null;
    commandHistoryStore.settleProcess(processId);
    commandBlockStore.endProcess(processId, exitCode);
  }

  private static lastCommandLine: string = '';

  /**
   * Send a command from the command bar: tracked and listed as running first, completed when
   * the shell reports its end. If it cannot be sent nothing will ever report it, so it is taken
   * back out rather than left waiting for (and being completed by) the shell's next report; the
   * error goes to the caller (QA-337).
   */
  static async submitCommand(
    tabId: string,
    processId: string,
    command: string,
    payload: string,
    options: { learnNow?: boolean } = {}
  ): Promise<void> {
    this.startCommandTracking(command, tabId, processId);
    const entryId = commandHistoryStore.addEntry(tabId, {
      command,
      output: '',
      duration: 0,
      running: true,
      processId,
    });
    try {
      await this.sendInput(processId, payload, tabId);
    } catch (error) {
      commandHistoryStore.removeEntry(tabId, entryId);
      if (
        this.currentCommand?.processId === processId &&
        this.currentCommand.command === command.trim()
      ) {
        this.currentCommand = null;
      }
      throw error;
    }
    // A shell without integration (cmd.exe) never reports a command's end, and only the
    // last one would be learned at exit: learn each as it is sent, outcome unknown (QA-360).
    if (options.learnNow && this.currentCommand?.command === command.trim()) {
      this.currentCommand.learned = true;
      await this.learnCommand(command.trim(), undefined);
    }
  }

  /**
   * Start tracking a command for history (used by quick commands)
   */
  static startCommandTracking(command: string, tabId?: string, processId?: string): void {
    // The text stays out of the console: it can be a command the user asked not to keep.
    console.log('Starting command tracking, tabId:', tabId);
    patternCollector.noteTyped(command);
    this.currentCommand = {
      command: command.trim(),
      startTime: Date.now(),
      output: '',
      processId,
    };
    this.lastCommandLine = command.trim();
  }

  /**
   * The shell reported that a command ended (OSC 133), so history has it, and learning
   * sees it, now rather than when the process exits.
   */
  static recordCompletedCommand(tabId: string, result: CommandResult): void {
    // The shell may word the command differently from what was submitted, so this completes
    // the oldest submitted entry, which keeps the submitted text. That text, not the shell's,
    // is what identifies the tracked command below.
    const entry = commandHistoryStore.recordCompleted(tabId, result, {
      anyPending: true,
      endedBy: 'shell-report',
    });
    if (!entry) return;
    if (this.currentCommand?.command === entry.command.trim()) {
      this.currentCommand.recorded = true;
    }
    void this.learnCommand(entry.command.trim(), result.exitCode);
  }

  private static async learnCommand(command: string, exitCode?: number): Promise<void> {
    try {
      const success = exitCode === 0 || exitCode === undefined;
      // Extract context from working directory if available
      const context = undefined; // Could be extracted from working directory
      await patternCollector.collectCommandPattern(command, success, context);
    } catch (error) {
      // Don't fail command completion if learning fails
      console.warn('Failed to collect command pattern', error);
    }
  }

  /**
   * Complete the current command and add it to history. `processId` names the process whose end
   * this is: a command tracked for another process stays as it is, since it did not end (the
   * slot is shared by every tab, and a script or one-shot process can exit while a shell has
   * a command typed into it).
   */
  static async completeCurrentCommand(
    exitCode?: number,
    tabId?: string,
    processId?: string
  ): Promise<void> {
    // console.log('Completing current command:', this.currentCommand?.command, 'tabId:', tabId);
    const current = this.currentCommand;
    if (current && processId && current.processId && current.processId !== processId) return;
    if (current) {
      // Taken off the shared slot before anything awaits: learning below can take a
      // while, and a command started in the meantime must not be wiped when it ends.
      this.currentCommand = null;
      const duration = Date.now() - current.startTime;

      // Exit code comes from the backend (get_process_exit_code / OSC 133).
      // The old "output contains the word error → exit 1" heuristic was removed:
      // it produced false failures for any command that merely printed "error".
      const detectedExitCode = exitCode;

      // A shell with integration already reported this command's end; recording it again
      // would list it twice and learn it twice. Otherwise the process exit is the only
      // end there is.
      if (!current.recorded) {
        if (tabId) {
          commandHistoryStore.recordCompleted(
            tabId,
            {
              command: current.command,
              output: dropCommandEcho(cleanTerminalOutput(current.output), current.command),
              exitCode: detectedExitCode,
              duration,
              processId: current.processId,
            },
            // The process ending is the only end this command gets: with no exit code, that is why.
            { endedBy: 'process-exit' }
          );
        }
        if (!current.learned) await this.learnCommand(current.command, detectedExitCode);
      }
    }
  }

  /**
   * Fetch the real exit code recorded by the backend for a process.
   */
  static async getProcessExitCode(processId: string): Promise<number | null> {
    try {
      return await invoke<number | null>('get_process_exit_code', { processId });
    } catch {
      return null;
    }
  }
}
