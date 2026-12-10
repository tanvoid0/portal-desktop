<!--
  Settings › AI › Agent CLIs — the model ids the user adds to one provider by hand: a pinned
  snapshot, a variant the CLI's own list leaves out, a model newer than Portal. They join the
  provider's list in the launcher and in an open thread's model picker. Portal does not ask the CLI
  whether an id exists (that costs a model call): the CLI reports an unknown one when a thread starts.
-->
<script lang="ts">
  import { createMutation, createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { logger } from '$lib/domains/shared/services/logger';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { toast } from '$lib/utils/toast';
  import XMark from '~icons/fa6-solid/xmark';
  import { agentsApi } from '../api/agentsApi.js';
  import type { CustomModel } from '../generated';
  import { agentBackendsQuery, agentCustomModelsQuery } from '../queries/agentsQueries.js';
  import {
    addCustomModel,
    listedIds,
    MAX_CUSTOM_LABEL,
    removeCustomModel,
  } from '../utils/customModels.js';

  interface Props {
    backendId: string;
  }

  let { backendId }: Props = $props();

  const client = useQueryClient();
  const customQuery = createQuery(agentCustomModelsQuery);
  const backendsQuery = createQuery(agentBackendsQuery);

  const mine = $derived(customQuery.data?.[backendId] ?? []);
  const listed = $derived(listedIds(backendsQuery.data?.find((b) => b.id === backendId)?.models));
  const loadError = $derived(
    customQuery.error instanceof Error
      ? customQuery.error.message
      : customQuery.error
        ? String(customQuery.error)
        : null
  );

  let idInput = $state('');
  let labelInput = $state('');
  let problem = $state<string | null>(null);

  const save = createMutation(() => ({
    mutationFn: (models: CustomModel[]) => agentsApi.setCustomModels(backendId, models),
    onSuccess: (saved: CustomModel[]) => {
      client.setQueryData<Record<string, CustomModel[]>>(queryKeys.agents.customModels, (old) => {
        const rest = Object.fromEntries(
          Object.entries(old ?? {}).filter(([id]) => id !== backendId)
        );
        return saved.length ? { ...rest, [backendId]: saved } : rest;
      });
      // The pickers read the merged list from the backends query.
      client.invalidateQueries({ queryKey: queryKeys.agents.backends });
    },
    onError: (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      logger.warn('Saving the model ids failed', { error: e, backendId });
      toast.error('Could not save the model ids', message);
    },
  }));

  function add(event: SubmitEvent) {
    event.preventDefault();
    const result = addCustomModel(mine, listed, idInput, labelInput);
    if ('error' in result) {
      problem = result.error;
      return;
    }
    problem = null;
    save.mutate(result.models, {
      onSuccess: () => {
        idInput = '';
        labelInput = '';
      },
    });
  }
</script>

<div class="space-y-2 border-t pt-3" data-testid="agent-model-ids-{backendId}">
  <h4 class="text-xs font-medium text-muted-foreground">Your model ids</h4>

  {#if loadError}
    <p class="text-xs text-destructive" role="alert">{loadError}</p>
  {:else}
    {#if customQuery.isPending}
      <p class="text-xs text-muted-foreground">Loading…</p>
    {:else if mine.length === 0}
      <p class="text-xs text-muted-foreground">
        None yet. An id added here shows in the model picker.
      </p>
    {:else}
      <ul class="space-y-1">
        {#each mine as model (model.id)}
          <li class="flex min-w-0 items-center gap-2 text-sm">
            <span class="min-w-0 shrink truncate font-medium" title={model.label}
              >{model.label}</span
            >
            {#if model.label !== model.id}
              <code
                class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                title={model.id}
              >
                {model.id}
              </code>
            {:else}
              <span class="flex-1"></span>
            {/if}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="size-6 shrink-0"
              aria-label="Remove {model.id}"
              title="Remove {model.id}"
              disabled={save.isPending}
              onclick={() => save.mutate(removeCustomModel(mine, model.id))}
            >
              <XMark class="size-3" />
            </Button>
          </li>
        {/each}
      </ul>
    {/if}

    <form class="flex flex-wrap items-start gap-2" onsubmit={add}>
      <Input
        bind:value={idInput}
        aria-label="Model id"
        placeholder="Model id, e.g. claude-opus-5-5[1m]"
        autocomplete="off"
        spellcheck={false}
        class="h-8 min-w-0 flex-[2_1_11rem] font-mono text-xs"
        oninput={() => (problem = null)}
      />
      <Input
        bind:value={labelInput}
        aria-label="Name in the picker (optional)"
        placeholder="Name (optional)"
        maxlength={MAX_CUSTOM_LABEL}
        autocomplete="off"
        class="h-8 min-w-0 flex-[1_1_7rem] text-xs"
      />
      <Button type="submit" size="sm" variant="outline" class="h-8" disabled={save.isPending}>
        Add
      </Button>
    </form>

    {#if problem}
      <p class="text-xs text-destructive" role="alert">{problem}</p>
    {/if}
  {/if}
</div>
