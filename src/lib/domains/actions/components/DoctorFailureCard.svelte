<!-- "Run failed" card: the failure kind/hint, the preflight output, and the Diagnose & fix action with its live status. -->
<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import * as Collapsible from '$lib/components/ui/collapsible';
  import Stethoscope from '~icons/fa6-solid/stethoscope';
  import RightLeft from '~icons/fa6-solid/right-left';
  import ChevronRight from '~icons/fa6-solid/chevron-right';
  import SectionCard from '$lib/components/shared/SectionCard.svelte';
  import type { ActionFailure, ActionSource } from '../types';
  import type { DoctorRun } from '../state/doctor.svelte';
  import { preflightExcerpt, suggestPackageManagerSwitch } from '../failure';
  import AgentRunFollowUp from './AgentRunFollowUp.svelte';

  interface Props {
    failure: ActionFailure;
    run: DoctorRun;
    /** Package manager this project's Actions run with right now. */
    packageManager: string;
    /** Where the failed action is defined; unknown means no switch is offered. */
    actionSource?: ActionSource;
    /** The failed default action as npm would build it. */
    npmCommand?: string;
    /** Doctor or generator is already working, so Diagnose is blocked. */
    busy: boolean;
    /** Changing the project's package manager is in flight. */
    switching?: boolean;
    onDiagnose: () => void;
    onOpenThread: (id: string) => void;
    onSwitchPackageManager?: (pm: string) => void;
  }

  let {
    failure: f,
    run,
    packageManager,
    actionSource,
    npmCommand,
    busy,
    switching = false,
    onDiagnose,
    onOpenThread,
    onSwitchPackageManager,
  }: Props = $props();

  const excerpt = $derived(preflightExcerpt(f));
  const switchTo = $derived(
    suggestPackageManagerSwitch(f, packageManager, actionSource, npmCommand)
  );

  const statusLabel = $derived(
    run.status === 'diagnosing'
      ? 'Diagnosing…'
      : run.status === 'verifying'
        ? 'Verifying…'
        : run.status === 'fixed'
          ? 'Fixed'
          : run.status === 'awaiting-verify'
            ? 'Fix proposed'
            : run.unavailable
              ? 'Could not start'
              : 'Gave up'
  );
</script>

<SectionCard
  title="Run failed"
  description={f.hint}
  titleClass="text-base text-destructive"
  headerClass="pb-2"
  class="border-destructive/40"
  contentClass="flex flex-wrap items-center gap-2"
>
  {#snippet actions()}
    <Badge variant="outline" class="capitalize">{f.kind}</Badge>
  {/snippet}
  {#if switchTo && onSwitchPackageManager}
    <Button
      type="button"
      size="sm"
      class="gap-1"
      title={switchTo.reason}
      disabled={switching || busy}
      onclick={() => onSwitchPackageManager?.(switchTo.to)}
    >
      <RightLeft class="h-3.5 w-3.5" />
      Switch to {switchTo.to}
    </Button>
  {/if}
  <Button
    type="button"
    size="sm"
    variant="outline"
    class="gap-1"
    disabled={busy || run.status === 'awaiting-verify'}
    onclick={onDiagnose}
  >
    <Stethoscope class="h-3.5 w-3.5" />
    Diagnose & fix
  </Button>
  {#if run.status !== 'idle'}
    <span class="text-xs text-muted-foreground">
      {statusLabel}
      {#if run.message}· {run.message}{/if}
    </span>
  {/if}
  <AgentRunFollowUp
    waiting={run.waiting}
    unavailable={run.unavailable}
    threadId={run.threadId}
    busy={run.status === 'diagnosing'}
    {onOpenThread}
  />
  {#if excerpt}
    <Collapsible.Root class="w-full basis-full">
      <Collapsible.Trigger
        class="group/out flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none"
      >
        <ChevronRight class="h-3 w-3 transition-transform group-data-[state=open]/out:rotate-90" />
        Show output
      </Collapsible.Trigger>
      <Collapsible.Content>
        <pre
          class="mt-1.5 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs break-words whitespace-pre-wrap">{excerpt}</pre>
      </Collapsible.Content>
    </Collapsible.Root>
  {/if}
</SectionCard>
