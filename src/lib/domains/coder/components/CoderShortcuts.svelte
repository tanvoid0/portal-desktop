<!-- Keyboard shortcuts of a coder page (Ctrl+K, Ctrl+Shift+O / A / M / P, and the panes on
     Ctrl+Shift+D / B / F and Ctrl+`; Cmd on a Mac). One window handler for all of them, so the
     guards live in one place; the panel that mounts it says what "new thread" and "open a thread"
     mean there, the same as it does for the thread palette, and which session a pane opens on. -->
<script lang="ts">
  import { toast } from '$lib/utils/toast';
  import { shortcutBus, useShortcutRunner } from '../state/shortcutBus.svelte.js';
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import { openPane } from '../services/openPane.js';
  import { nextWorkingThread, shortcutFor, type ShortcutAction } from '../utils/coderShortcuts.js';
  import { paneForAction, type PaneTarget } from '../utils/panes.js';
  import type { CoderThread } from '../types.js';

  interface Props {
    rows: CoderThread[];
    /** The thread on screen: "jump to Working" moves on from it. */
    selectedId?: string | null;
    /** The session and folder a pane opens on (the terminal needs both). */
    paneTarget: PaneTarget;
    onNewThread: () => void;
    onOpen: (thread: CoderThread) => void;
  }

  let { rows, selectedId = null, paneTarget, onNewThread, onOpen }: Props = $props();
  const workspace = useCoderWorkspace();

  function run(action: ShortcutAction) {
    const pane = paneForAction(action);
    if (pane) {
      // Its key is a toggle: a second press gives the room back to the chat.
      openPane(workspace, pane, paneTarget, { toggle: true });
      return;
    }
    switch (action) {
      case 'palette':
        shortcutBus.request('palette');
        return;
      case 'newThread':
        onNewThread();
        return;
      case 'model':
        if (!shortcutBus.request('model')) toast.info('There is no model picker on this page.');
        return;
      case 'permission':
        if (!shortcutBus.request('permission'))
          toast.info('There is no permission picker on this page.');
        return;
      case 'working': {
        const next = nextWorkingThread(rows, selectedId);
        if (!next) toast.info('No thread is working right now.');
        else if (next.id === selectedId) toast.info('This is the only thread that is working.');
        else onOpen(next);
        return;
      }
    }
  }

  // The composer's `/` commands run the same actions as the keys.
  useShortcutRunner(run);

  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    const action = shortcutFor(e);
    if (!action) return;
    // A terminal keeps its keys: Ctrl+K is the shell's kill-line there.
    if (e.target instanceof Element && e.target.closest('.xterm')) return;
    // The thread palette is modal, and Ctrl+K is the one key that still reaches it (to close it).
    if (action !== 'palette' && document.querySelector('[data-thread-palette][data-state="open"]'))
      return;
    // Another dialog, popover or menu (a confirm, the commit dialog, an open picker) owns the
    // keyboard until it closes. Not the palette: it stays in the DOM for its exit animation, and
    // Esc then Ctrl+K must still reopen it.
    if (
      document.querySelector(
        '[role="dialog"]:not([data-thread-palette]), [role="alertdialog"], [role="menu"]'
      )
    )
      return;
    e.preventDefault();
    run(action);
  }
</script>

<svelte:window onkeydown={onKeydown} />
