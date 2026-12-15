<script lang="ts">
  import { onMount, type Snippet, untrack } from 'svelte';
  import type { TerminalConfig, TerminalProcess } from '../../types';
  import Terminal from './Terminal.svelte';
  import BlocksView from './BlocksView.svelte';
  import CommandInputBar from '../widgets/CommandInputBar.svelte';
  import { TerminalService } from '../../services/terminalService';
  import { patternCollector } from '$lib/domains/learning';
  import { commandBlockStore, type CapturedCommand } from '../../stores/commandBlockStore';
  import { commandHistoryStore } from '../../stores/commandHistoryStore';
  import { aiChatService } from '$lib/domains/ai/services/aiChatService';
  import { buildTerminalContext, buildExplainPrompt } from '../../services/terminalAiContext';
  import { inputBarAddsBlock, shellSupportsIntegration } from '../../utils/resolveSessionSettings';
  import { describeExitedShell, describeSendFailure } from '../../utils/sendFailure';
  import { toast } from '$lib/utils/toast';

  export type SessionView = 'blocks' | 'terminal';

  interface Props {
    tabId: string;
    settings: TerminalConfig;
    showCommandInput?: boolean;
    initialCommand?: string;
    /** Initial view. Defaults to Warp-style blocks when the shell supports
     *  OSC 133 hooks (powershell/pwsh/zsh/bash), raw terminal otherwise. */
    defaultView?: SessionView;
    widgets?: Snippet<[{ tabId: string; process: TerminalProcess | null }]>;
  }

  let {
    tabId,
    settings,
    showCommandInput = true,
    initialCommand,
    defaultView,
    widgets,
  }: Props = $props();

  let view = $state<SessionView>(
    untrack(
      () => defaultView ?? (shellSupportsIntegration(settings.defaultShell) ? 'blocks' : 'terminal')
    )
  );

  let terminal = $state<ReturnType<typeof Terminal> | null>(null);
  let currentProcess = $state<TerminalProcess | null>(null);
  /** Set when this tab's shell exited, with its exit code (`null` when there is none). */
  let shellExit = $state<{ code: number | null } | null>(null);

  onMount(() => {
    // The tab's earlier commands, stored by an earlier run: the History panel and the
    // command bar's suggestions read them from the store.
    void commandHistoryStore.loadFromBackend(tabId);
    // Each command's end is reported by the shell (OSC 133), not only the process exit.
    const stopListening = commandBlockStore.onCommandCompleted((done) => {
      if (done.tabId !== tabId) return;
      // PowerShell and zsh report a leading space as typed, which keeps it from learning.
      patternCollector.noteTyped(done.command);
      TerminalService.recordCompletedCommand(tabId, done);
    });
    return () => {
      stopListening();
      void commandHistoryStore.flush(tabId);
    };
  });

  async function handleCommandSubmit(command: string, isAIMode = false) {
    if (isAIMode) {
      await handleAIQuery(command);
      return;
    }

    if (!currentProcess) return;

    // Nothing reaches a shell that has exited: say so, and record nothing. A row or block made
    // for it would be listed as running for good (QA-318).
    if (shellExit) {
      toast.error('The shell has exited', describeExitedShell(shellExit.code));
      return;
    }

    // With shell integration (OSC 133) active, blocks are created/completed
    // by the shell hooks — creating one here would duplicate it. A shell with
    // hooks that has not reported yet still gets a manual block. A shell without
    // hooks (cmd.exe, WSL) gets none: it never reports the end, so the block would
    // spin forever. It only loses the blocks view; the input bar still sends.
    const blockId = inputBarAddsBlock(
      settings.defaultShell,
      commandBlockStore.hasIntegration(currentProcess.id)
    )
      ? commandBlockStore.addBlock(tabId, {
          command,
          output: '',
          source: 'pty',
          status: 'running',
          processId: currentProcess.id,
        })
      : null;

    // Multi-line commands (AI-suggested scripts) via bracketed paste, so the
    // shell (PSReadLine, zsh, …) takes the block as one unit instead of
    // stalling at continuation prompts line by line.
    const lineEnding = navigator.userAgent.includes('Windows') ? '\r\n' : '\n';
    const payload = command.includes('\n')
      ? `\x1b[200~${command}\x1b[201~\r`
      : `${command}${lineEnding}`;

    try {
      // Listed as running, then completed (output, exit code, duration) when the shell reports
      // its end (see onMount) or settled when this shell goes away without having reported it.
      await TerminalService.submitCommand(tabId, currentProcess.id, command, payload);
    } catch (error) {
      if (blockId) commandBlockStore.completeBlock(tabId, blockId, 1);
      // The service has taken the command back out of history; the user is told, and the
      // failed send is already in the app log.
      toast.error('Could not send the command', describeSendFailure(error));
    }
  }

  async function handleAIQuery(query: string, blockLabel?: string) {
    const blockId = commandBlockStore.addBlock(tabId, {
      command: blockLabel ?? `/ai ${query}`,
      output: '',
      source: 'ai',
      status: 'running',
    });

    const context = buildTerminalContext(tabId, {
      shell: settings.defaultShell,
      workingDirectory: currentProcess?.working_directory || settings.workingDirectory,
    });
    const message = `${context}\n\n---\nUser request: ${query}`;

    // streamMessage both invokes onError AND rejects — guard so the error
    // isn't appended to the block twice.
    let failed = false;
    const fail = (msg: string) => {
      if (failed) return;
      failed = true;
      commandBlockStore.appendOutput(tabId, blockId, `\n\nError: ${msg}`);
      commandBlockStore.completeBlock(tabId, blockId, 1);
    };

    try {
      await aiChatService.streamMessage(message, [], {
        onChunk: (chunk) => {
          commandBlockStore.appendOutput(tabId, blockId, chunk);
        },
        onComplete: () => {
          commandBlockStore.completeBlock(tabId, blockId, 0);
        },
        onError: (error) => fail(error.message),
      });
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  function handleExplain(block: CapturedCommand) {
    handleAIQuery(
      buildExplainPrompt(block, tabId, {
        shell: settings.defaultShell,
        workingDirectory:
          block.workingDirectory || currentProcess?.working_directory || settings.workingDirectory,
      }),
      `/ai explain: ${block.command}`.slice(0, 120)
    );
  }

  function handleRerun(command: string) {
    handleCommandSubmit(command, false);
  }

  function handleStop() {
    if (currentProcess) {
      TerminalService.sendInput(currentProcess.id, '\x03', tabId).catch((e) =>
        toast.error('Could not send Ctrl+C', describeSendFailure(e))
      );
    }
  }

  export function rerunCommand(command: string) {
    handleCommandSubmit(command, false);
  }

  export function askAI(query: string) {
    return handleAIQuery(query);
  }

  export function explainError(block: CapturedCommand) {
    handleExplain(block);
  }
</script>

<div class="flex h-full w-full">
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="relative min-h-0 flex-1">
      <!-- xterm stays mounted in both views so the PTY keeps streaming and
           interactive apps survive view switches. visibility (not display):
           the element must keep its real size or FitAddon reports garbage
           cols/rows and the PTY wraps output at a few characters. -->
      <div
        class="absolute inset-0 bg-[var(--terminal-background)] p-2"
        style:visibility={view === 'terminal' ? 'visible' : 'hidden'}
      >
        <Terminal
          bind:this={terminal}
          {tabId}
          {settings}
          onReady={(p) => {
            currentProcess = p;
            if (initialCommand && p) {
              handleCommandSubmit(initialCommand, false);
            }
          }}
          onExit={(code) => (shellExit = { code })}
        />
      </div>
      {#if view === 'blocks'}
        <div class="absolute inset-0 z-10">
          <BlocksView {tabId} onRerun={handleRerun} onExplain={handleExplain} />
        </div>
      {/if}
    </div>

    {#if showCommandInput}
      <CommandInputBar
        {tabId}
        {view}
        onViewChange={(v) => (view = v)}
        onSubmit={handleCommandSubmit}
        onStop={handleStop}
      />
    {/if}
  </div>

  {#if widgets}
    <aside class="divider-edge-l flex w-96 min-w-0 flex-col bg-card">
      {@render widgets({ tabId, process: currentProcess })}
    </aside>
  {/if}
</div>
