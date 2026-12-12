<!--
	A section whose commands are `#[rpc(local_only)]`: the desktop window can run
	them and nothing else can.

	ADR-0001 Part 3 §2 — the UI knows what exists before it asks, so a browser is
	told plainly instead of being shown a button that answers `desktop_only`.
	Name the command the section's main action calls; `backend.can()` is the one
	rule, so a command that stops being desktop-only lights the section up with
	no further edit here.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { backend, type BackendCommand } from '$lib/backend';
  import Desktop from '~icons/fa6-solid/desktop';

  interface Props {
    /** The command this section needs. */
    command: BackendCommand;
    /** What the section is, for the notice: "Project credentials", "Releases". */
    what: string;
    /** One line on why it is desktop-only, where that is not obvious. */
    why?: string;
    children: Snippet<[]>;
  }

  let { command, what, why, children }: Props = $props();
  const allowed = $derived(backend.can(command));
</script>

{#if allowed}
  {@render children()}
{:else}
  <div class="flex items-start gap-3 rounded-md border bg-muted/40 p-4 text-sm">
    <Desktop class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
    <div class="space-y-1">
      <p class="font-medium">{what} is only in the Portal window</p>
      <p class="text-muted-foreground">
        {why ?? 'Open Portal on this computer to use it.'}
      </p>
    </div>
  </div>
{/if}
