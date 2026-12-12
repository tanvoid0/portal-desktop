<script lang="ts">
  import { onMount } from 'svelte';
  import { Textarea } from '$lib/components/ui/textarea';
  import { terminalNotesStore } from '../../stores/terminalNotesStore';
  import { logger } from '$lib/domains/shared';

  const log = logger.createScoped('NotesPanel');

  interface Props {
    tabId: string;
  }

  let { tabId }: Props = $props();

  let noteMarkdown = $state('');
  let notesSaveTimer = $state<ReturnType<typeof setTimeout> | null>(null);

  onMount(async () => {
    await terminalNotesStore.loadNote(tabId);
    noteMarkdown = terminalNotesStore.getNote(tabId);
  });

  function scheduleNotesSave(markdown: string) {
    if (notesSaveTimer) clearTimeout(notesSaveTimer);
    notesSaveTimer = setTimeout(async () => {
      try {
        await terminalNotesStore.saveNote(tabId, markdown);
      } catch (e) {
        log.warn('Failed to save notes', { e });
      }
    }, 800);
  }
</script>

<div class="flex h-full min-h-0 flex-col overflow-hidden">
  <div class="divider-edge-b divider-edge-full p-2">
    <div class="text-sm font-medium text-foreground">Notes</div>
    <div class="text-xs text-muted-foreground">
      Tab: <span class="font-mono">{tabId.slice(0, 8)}...</span>
    </div>
  </div>
  <div class="min-h-0 flex-1 overflow-y-auto p-3">
    <Textarea
      class="h-full min-h-48 resize-none bg-background font-mono text-xs"
      bind:value={noteMarkdown}
      placeholder="Add notes for this terminal tab (markdown supported)..."
      oninput={(e) => {
        const value = (e.target as HTMLTextAreaElement).value;
        noteMarkdown = value;
        scheduleNotesSave(value);
      }}
    />
    <div class="mt-2 text-xs text-muted-foreground">Saved automatically (debounced).</div>
  </div>
</div>
