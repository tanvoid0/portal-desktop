<!--
  Settings › AI › Agent CLIs — agents that speak the Agent Client Protocol, registered by the
  command that starts them (`agy acp`). They join the other agents in the launcher once saved.
  Check starts the saved agent for a moment and shows what it offers (no model call).
-->
<script lang="ts">
  import { createMutation, createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { logger } from '$lib/domains/shared/services/logger';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { toast } from '$lib/utils/toast';
  import Plus from '~icons/fa6-solid/plus';
  import Spinner from '~icons/fa6-solid/rotate';
  import Trash from '~icons/fa6-solid/trash';
  import { agentsApi } from '../api/agentsApi.js';
  import type { AcpAgent, AcpCheck } from '../generated';
  import { agentAcpAgentsQuery } from '../queries/agentsQueries.js';
  import {
    ANTIGRAVITY_PRESET,
    argsToText,
    hasAcpAgent,
    isSavedAsShown,
    MAX_ACP_AGENTS,
    MAX_ACP_NAME,
    MAX_ACP_WORD,
    textToArgs,
    validateAcpAgents,
  } from '../utils/acpAgents.js';

  /** A row as typed: the arguments stay one text field until it is saved. */
  interface Draft {
    key: number;
    id: string;
    name: string;
    command: string;
    argsText: string;
  }

  type CheckView = { result: AcpCheck } | { error: string };

  const client = useQueryClient();
  const query = createQuery(agentAcpAgentsQuery);

  let nextKey = 0;
  function toDraft(agent: AcpAgent): Draft {
    return {
      key: nextKey++,
      id: agent.id,
      name: agent.name,
      command: agent.command,
      argsText: argsToText(agent.args),
    };
  }
  const toAgent = (d: Draft): AcpAgent => ({
    id: d.id,
    name: d.name,
    command: d.command,
    args: textToArgs(d.argsText),
  });

  let drafts = $state<Draft[]>([]);
  /** Rows the user changed and has not saved: a refetch must not overwrite them. */
  let touched = $state(false);
  let problem = $state<string | null>(null);
  let checks = $state<Record<string, CheckView>>({});

  $effect(() => {
    const loaded = query.data;
    if (loaded && !untrack(() => touched)) drafts = loaded.map(toDraft);
  });

  const saved = $derived(query.data ?? []);
  const agents = $derived(drafts.map(toAgent));
  const canOfferPreset = $derived(
    !hasAcpAgent(agents, ANTIGRAVITY_PRESET.command, ANTIGRAVITY_PRESET.args)
  );
  const full = $derived(drafts.length >= MAX_ACP_AGENTS);
  const loadError = $derived(
    query.error instanceof Error ? query.error.message : query.error ? String(query.error) : null
  );

  function edited() {
    touched = true;
    problem = null;
  }

  function addBlank() {
    drafts.push(toDraft({ id: '', name: '', command: '', args: [] }));
    edited();
  }

  function addPreset() {
    drafts.push(toDraft(ANTIGRAVITY_PRESET));
    edited();
  }

  function remove(key: number) {
    drafts = drafts.filter((d) => d.key !== key);
    edited();
  }

  const save = createMutation(() => ({
    mutationFn: (list: AcpAgent[]) => agentsApi.setAcpAgents(list),
    onSuccess: (savedList: AcpAgent[]) => {
      client.setQueryData<AcpAgent[]>(queryKeys.agents.acpAgents, savedList);
      drafts = savedList.map(toDraft);
      touched = false;
      problem = null;
      checks = {};
      // The launcher and the pickers read the agents from the backends query.
      client.invalidateQueries({ queryKey: queryKeys.agents.backends });
      client.invalidateQueries({ queryKey: queryKeys.agents.backendStatus });
    },
    onError: (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      logger.warn('Saving the ACP agents failed', { error: e });
      problem = message;
      toast.error('Could not save the agents', message);
    },
  }));

  const check = createMutation(() => ({
    mutationFn: (id: string) => agentsApi.checkAcpAgent(id),
    onSuccess: (result: AcpCheck, id: string) => {
      checks[id] = { result };
      // What the agent offered now fills its mode, model and effort pickers.
      client.invalidateQueries({ queryKey: queryKeys.agents.backends });
      client.invalidateQueries({ queryKey: queryKeys.coder.capabilities(id) });
    },
    onError: (e: unknown, id: string) => {
      const message = e instanceof Error ? e.message : String(e);
      logger.warn('Checking an ACP agent failed', { error: e, id });
      checks[id] = { error: message };
    },
  }));

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const toSave = agents;
    const found = validateAcpAgents(toSave);
    if (found) {
      problem = found;
      return;
    }
    problem = null;
    save.mutate(toSave);
  }

  const names = (items: readonly string[]) => (items.length ? items.join(', ') : 'None reported');
</script>

<Card data-testid="agent-acp-agents">
  <CardContent class="space-y-3 py-4">
    <div class="space-y-1">
      <h3 class="text-sm font-semibold">Other agents (ACP)</h3>
      <p class="text-xs text-muted-foreground">
        Agents that speak the Agent Client Protocol, started by a command. The command is run on
        this PC as you. The agent signs in with its own command, not here. Its mode, model and
        effort pickers fill in after its first run or after Check.
      </p>
    </div>

    {#if loadError}
      <p class="text-xs text-destructive" role="alert">{loadError}</p>
    {:else if query.isPending}
      <p class="text-xs text-muted-foreground">Loading…</p>
    {:else}
      <form class="space-y-3" onsubmit={submit}>
        {#if drafts.length === 0}
          <p class="text-xs text-muted-foreground">None yet.</p>
        {:else}
          <ul class="space-y-3">
            {#each drafts as draft (draft.key)}
              {@const view = draft.id ? checks[draft.id] : undefined}
              {@const checking = check.isPending && check.variables === draft.id}
              {@const ready = isSavedAsShown(toAgent(draft), saved)}
              <li class="space-y-2 rounded-md border p-3">
                <div class="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
                  <div class="space-y-1">
                    <Label for="acp-name-{draft.key}" class="text-xs text-muted-foreground">
                      Name
                    </Label>
                    <Input
                      id="acp-name-{draft.key}"
                      bind:value={draft.name}
                      placeholder="Antigravity (ACP)"
                      maxlength={MAX_ACP_NAME}
                      autocomplete="off"
                      class="h-8 text-xs"
                      oninput={edited}
                    />
                  </div>
                  <div class="space-y-1">
                    <Label for="acp-command-{draft.key}" class="text-xs text-muted-foreground">
                      Command
                    </Label>
                    <Input
                      id="acp-command-{draft.key}"
                      bind:value={draft.command}
                      placeholder="agy, or a full path"
                      maxlength={MAX_ACP_WORD}
                      autocomplete="off"
                      spellcheck={false}
                      class="h-8 font-mono text-xs"
                      oninput={edited}
                    />
                  </div>
                  <div class="space-y-1">
                    <Label for="acp-args-{draft.key}" class="text-xs text-muted-foreground">
                      Arguments
                    </Label>
                    <Input
                      id="acp-args-{draft.key}"
                      bind:value={draft.argsText}
                      placeholder="acp"
                      autocomplete="off"
                      spellcheck={false}
                      class="h-8 font-mono text-xs"
                      oninput={edited}
                    />
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    class="h-8 gap-2"
                    disabled={!ready || check.isPending}
                    title={ready ? undefined : 'Save first: Check runs the saved agent.'}
                    onclick={() => check.mutate(draft.id)}
                  >
                    {#if checking}
                      <Spinner class="size-3 animate-spin" />
                      Checking…
                    {:else}
                      Check
                    {/if}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    class="h-8 gap-2"
                    aria-label="Remove {draft.name || 'this agent'}"
                    disabled={save.isPending}
                    onclick={() => remove(draft.key)}
                  >
                    <Trash class="size-3" />
                    Remove
                  </Button>
                </div>

                {#if view && 'error' in view}
                  <p class="text-xs break-words text-destructive" role="alert">{view.error}</p>
                {:else if view}
                  <dl
                    class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs"
                    data-testid="acp-check-result"
                  >
                    <dt class="text-muted-foreground">Agent</dt>
                    <dd class="min-w-0 break-words">
                      {view.result.agent_name || 'Unnamed'}{view.result.version
                        ? ` ${view.result.version}`
                        : ''}
                    </dd>
                    <dt class="text-muted-foreground">Models</dt>
                    <dd class="min-w-0 break-words">{names(view.result.models)}</dd>
                    <dt class="text-muted-foreground">Modes</dt>
                    <dd class="min-w-0 break-words">{names(view.result.modes)}</dd>
                    <dt class="text-muted-foreground">Efforts</dt>
                    <dd class="min-w-0 break-words">{names(view.result.efforts)}</dd>
                    <dt class="text-muted-foreground">Sign-in</dt>
                    <dd class="min-w-0 break-words">{names(view.result.sign_in_methods)}</dd>
                    <dt class="text-muted-foreground">Resume</dt>
                    <dd class="min-w-0">
                      {view.result.can_resume ? 'Can resume a thread' : 'Cannot resume a thread'}
                    </dd>
                  </dl>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            class="h-8 gap-2"
            disabled={full}
            onclick={addBlank}
          >
            <Plus class="size-3" />
            Add agent
          </Button>
          {#if canOfferPreset}
            <Button
              type="button"
              size="sm"
              variant="outline"
              class="h-8"
              disabled={full}
              onclick={addPreset}
            >
              Add Antigravity (ACP)
            </Button>
          {/if}
          <Button
            type="submit"
            size="sm"
            class="h-8 sm:ml-auto"
            disabled={!touched || save.isPending}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>

        {#if full}
          <p class="text-xs text-muted-foreground">At most {MAX_ACP_AGENTS} agents.</p>
        {/if}
        {#if problem}
          <p class="text-xs break-words text-destructive" role="alert">{problem}</p>
        {/if}
      </form>
    {/if}
  </CardContent>
</Card>
