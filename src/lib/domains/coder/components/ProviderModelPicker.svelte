<!-- New thread: one control for who runs it and on what model. Portal's models are grouped by the
     Agent Platform engine that serves them, then each agent backend's (a backend that can't list
     its models takes a typed id). The provider is fixed at the first send; a model of another
     provider hands the draft to that provider's launcher. -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import * as Popover from '$lib/components/ui/popover';
  import * as Command from '$lib/components/ui/command';
  import { Button } from '$lib/components/ui/button';
  import Check from '~icons/fa6-solid/check';
  import ChevronsUpDown from '~icons/fa6-solid/up-down';
  import { cn } from '$lib/utils';
  import {
    PORTAL_PROVIDER,
    PORTAL_PROVIDER_OPTION,
    type ProviderOption,
  } from '$lib/config/agents-tabs';
  import { agentBackendsQuery } from '$lib/domains/agents/queries/agentsQueries.js';
  import { aiProviderService } from '$lib/domains/ai/services/aiProviderService.js';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { selectableCatalogProviders } from '$lib/domains/ai/utils/catalog.js';
  import { AI_PROVIDER_SETTINGS_PATH } from '$lib/config/ai-nav';
  import { toast } from '$lib/utils/toast';
  import { useShortcutRequests } from '../state/shortcutBus.svelte.js';
  import { withShortcut } from '../utils/coderShortcuts.js';
  import {
    buildModelGroups,
    choiceKey,
    choiceLabel,
    filterModelGroups,
    type ModelChoice,
  } from '../utils/modelChoices.js';

  interface Props {
    /** This launcher's provider and the model it would start on. */
    value: ModelChoice;
    /** Every provider a new thread can start on. */
    providers: ProviderOption[];
    onPick: (choice: ModelChoice) => void;
    disabled?: boolean;
  }

  let { value, providers, onPick, disabled = false }: Props = $props();

  let open = $state(false);
  let search = $state('');

  useShortcutRequests('model', () => {
    if (disabled) toast.info('The model cannot be changed right now.');
    else open = true;
  });

  const backendsQuery = createQuery(agentBackendsQuery);

  // The launcher's own provider is always offered, even where the list leaves it out.
  const offered = $derived.by((): ProviderOption[] => {
    if (providers.some((p) => p.id === value.provider)) return providers;
    const own =
      value.provider === PORTAL_PROVIDER
        ? PORTAL_PROVIDER_OPTION
        : {
            id: value.provider,
            label:
              backendsQuery.data?.find((b) => b.id === value.provider)?.display_name ??
              value.provider,
          };
    return [own, ...providers];
  });

  const hasPortal = $derived(offered.some((p) => p.id === PORTAL_PROVIDER));
  const catalogQuery = createQuery(() => ({
    queryKey: queryKeys.ai.catalogLive,
    queryFn: () => aiProviderService.getCatalogLive(),
    enabled: hasPortal,
    staleTime: 5 * 60_000,
  }));

  const groups = $derived(
    buildModelGroups(offered, catalogQuery.data?.providers ?? null, backendsQuery.data ?? [], value)
  );
  const shown = $derived(filterModelGroups(groups, search));
  const current = $derived(choiceKey(value));
  const catalogError = $derived(
    catalogQuery.error instanceof Error
      ? catalogQuery.error.message
      : catalogQuery.error
        ? String(catalogQuery.error)
        : null
  );

  // The catalog answered, but no engine has a model to offer (none set up, or all unreachable).
  const noEngine = $derived(
    !!catalogQuery.data && selectableCatalogProviders(catalogQuery.data.providers).length === 0
  );

  $effect(() => {
    if (!open) search = '';
  });

  function pick(choice: ModelChoice) {
    open = false;
    if (choiceKey(choice) === current) return;
    onPick({ provider: choice.provider, llmProvider: choice.llmProvider, model: choice.model });
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        size="sm"
        role="combobox"
        aria-expanded={open}
        aria-label="Provider and model"
        title={withShortcut('Provider and model', 'model')}
        {disabled}
        class={cn(
          'h-8 max-w-[min(16rem,60vw)] justify-between gap-1 px-2.5 text-xs font-normal',
          open && 'border-ring'
        )}
      >
        <span class="min-w-0 truncate">{choiceLabel(value, offered, backendsQuery.data ?? [])}</span>
        <ChevronsUpDown class="size-3 shrink-0 opacity-50" />
      </Button>
    {/snippet}
  </Popover.Trigger>

  <Popover.Content class="w-[min(100vw-2rem,22rem)] p-0 shadow-md" align="start" sideOffset={4}>
    <Command.Root shouldFilter={false} class="rounded-lg">
      <Command.Input placeholder="Search models or type an id…" bind:value={search} class="h-9" />
      {#if hasPortal && catalogQuery.isPending}
        <p class="px-3 pt-2 text-xs text-muted-foreground">Loading Portal's models…</p>
      {:else if hasPortal && catalogError}
        <p class="px-3 pt-2 text-xs text-destructive" title={catalogError}>
          Portal's model list is unavailable; it runs on the model in use.
        </p>
      {:else if hasPortal && noEngine}
        <p class="px-3 pt-2 text-xs text-muted-foreground">
          No Agent Platform engine is reachable with models, so Portal can't list any.
          <a href={AI_PROVIDER_SETTINGS_PATH} class="underline">Settings &gt; AI</a>
        </p>
      {/if}
      <Command.Empty class="py-6 text-center text-sm text-muted-foreground">
        No models match.
      </Command.Empty>
      <Command.List class="max-h-80 overflow-y-auto p-1">
        {#each shown as group (group.key)}
          <Command.Group heading={group.heading}>
            {#each group.items as entry (entry.key)}
              <Command.Item
                value={entry.key}
                onclick={() => pick(entry)}
                class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs"
              >
                <Check
                  class={cn(
                    'size-3 shrink-0',
                    entry.key === current ? 'text-primary opacity-100' : 'opacity-0'
                  )}
                />
                <span class="min-w-0 truncate">{entry.label}</span>
              </Command.Item>
            {/each}
          </Command.Group>
        {/each}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>
