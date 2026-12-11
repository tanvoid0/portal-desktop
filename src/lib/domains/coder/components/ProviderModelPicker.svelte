<!-- New thread: who runs it and on what model, as two controls. The provider is a button each (the
     open one named); the model is a dropdown of that provider's own models: the Agent Platform's grouped by the
     Agent Platform engine that serves them, a backend's with a typed id as a last resort. The
     provider is fixed at the first send; another provider's button hands the draft to that
     provider's launcher. On an open thread the buttons are the switch to another provider, and the
     model dropdown follows the open one. Where only one provider is on offer only the dropdown shows. -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import * as Popover from '$lib/components/ui/popover';
  import * as Command from '$lib/components/ui/command';
  import { Button } from '$lib/components/ui/button';
  import ProviderLogo from '$lib/components/ui/provider-logo.svelte';
  import Check from '~icons/fa6-solid/check';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import Microchip from '~icons/fa6-solid/microchip';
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
    filterModelGroups,
    modelLabel,
    type ModelChoice,
  } from '../utils/modelChoices.js';

  interface Props {
    /** This launcher's provider and the model it would start on. */
    value: ModelChoice;
    /** Every provider a new thread can start on. */
    providers: ProviderOption[];
    onPick: (choice: ModelChoice) => void;
    disabled?: boolean;
    /** Only the provider buttons are off (an open thread can change its model mid-turn, not its provider). */
    providersDisabled?: boolean;
    /** False where the provider takes no model change on an open thread: its buttons show alone. */
    showModel?: boolean;
  }

  let {
    value,
    providers,
    onPick,
    disabled = false,
    providersDisabled = false,
    showModel = true,
  }: Props = $props();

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

  const showProviders = $derived(offered.length > 1);
  const buttonsOff = $derived(disabled || providersDisabled);
  const isPortal = $derived(value.provider === PORTAL_PROVIDER);
  const catalogQuery = createQuery(() => ({
    queryKey: queryKeys.ai.catalogLive,
    queryFn: () => aiProviderService.getCatalogLive(),
    enabled: isPortal,
    staleTime: 5 * 60_000,
  }));

  // Only the open provider's models: another provider is a button, not a list to scroll past.
  const groups = $derived.by(() => {
    const own = offered.find((p) => p.id === value.provider);
    return own
      ? buildModelGroups(
          [own],
          catalogQuery.data?.providers ?? null,
          backendsQuery.data ?? [],
          value
        )
      : [];
  });
  const shown = $derived(filterModelGroups(groups, search));
  const current = $derived(choiceKey(value));
  const typesId = $derived(groups.some((g) => g.freeText));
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

  /** The provider's own default model: what a provider's button asks for. */
  function pickProvider(id: string) {
    if (id === value.provider) return;
    onPick({ provider: id, llmProvider: null, model: null });
  }
</script>

<div class="flex items-center gap-1.5">
  {#if showProviders}
    <div
      role="group"
      aria-label="Provider"
      class={cn(
        'flex h-7 items-center gap-0.5 rounded-full border border-border/80 bg-muted/40 p-0.5',
        buttonsOff && 'opacity-40'
      )}
    >
      {#each offered as p (p.id)}
        {@const selected = p.id === value.provider}
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={selected}
          aria-label={p.label}
          title={p.label}
          disabled={buttonsOff}
          class={cn(
            'h-6 gap-1.5 rounded-full px-2 text-xs transition-colors',
            selected
              ? 'bg-background font-medium text-foreground shadow-xs hover:bg-background'
              : 'font-normal text-muted-foreground hover:text-foreground'
          )}
          onclick={() => pickProvider(p.id)}
        >
          <ProviderLogo id={p.id} class="size-3.5" />
          {#if selected}<span class="max-w-[9rem] truncate">{p.label}</span>{/if}
        </Button>
      {/each}
    </div>
  {/if}

  {#if showModel}
    <Popover.Root bind:open>
      <!-- The same chip as Ask and Effort beside it. -->
      <Popover.Trigger
        role="combobox"
        aria-label="Model"
        title={withShortcut('Model', 'model')}
        {disabled}
        class={cn(
          'inline-flex h-7 max-w-[min(12rem,50vw)] items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground',
          open && 'border-ring text-foreground',
          disabled && 'pointer-events-none opacity-40'
        )}
      >
        {#if showProviders}
          <Microchip class="h-3 w-3 shrink-0" />
        {:else}
          <ProviderLogo id={value.llmProvider ?? value.provider} class="size-3.5" />
        {/if}
        <span class="truncate">{modelLabel(value, backendsQuery.data ?? [])}</span>
        <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
      </Popover.Trigger>

      <Popover.Content class="w-[min(100vw-2rem,20rem)] p-0 shadow-md" align="start" sideOffset={4}>
        <Command.Root shouldFilter={false} class="rounded-lg">
          <Command.Input
            placeholder={typesId ? 'Search or type a model id…' : 'Search models…'}
            bind:value={search}
            class="h-9"
          />
          {#if isPortal && catalogQuery.isPending}
            <p class="px-3 pt-2 text-xs text-muted-foreground">
              Loading the Agent Platform's models…
            </p>
          {:else if isPortal && catalogError}
            <p class="px-3 pt-2 text-xs text-destructive" title={catalogError}>
              The Agent Platform's model list is unavailable; it runs on the model in use.
            </p>
          {:else if isPortal && noEngine}
            <p class="px-3 pt-2 text-xs text-muted-foreground">
              No Agent Platform engine is reachable with models, so none can be listed.
              <a href={AI_PROVIDER_SETTINGS_PATH} class="underline">Settings &gt; AI</a>
            </p>
          {/if}
          <Command.Empty class="py-6 text-center text-sm text-muted-foreground">
            No models match.
          </Command.Empty>
          <Command.List class="max-h-80 overflow-y-auto p-1">
            {#each shown as group (group.key)}
              <!-- The Agent Platform's engines are told apart by a heading; a backend's one list needs none. -->
              <Command.Group heading={groups.length > 1 ? group.heading : undefined}>
                {#snippet headingIcon()}
                  <ProviderLogo id={group.llmProvider ?? group.provider} />
                {/snippet}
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
  {/if}
</div>
