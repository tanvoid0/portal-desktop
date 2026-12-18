<!--
  "How to run this": start / build / test commands with Run buttons and inline editing.
-->

<script lang="ts">
  import Check from '~icons/fa6-solid/check';
  import Edit from '~icons/fa6-solid/pen-to-square';
  import Loader2 from '~icons/fa6-solid/spinner';
  import Play from '~icons/fa6-solid/play';
  import Plus from '~icons/fa6-solid/plus';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import Terminal from '~icons/fa6-solid/terminal';
  import Stop from '~icons/fa6-solid/stop';
  import X from '~icons/fa6-solid/xmark';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Input } from '$lib/components/ui/input';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { confirmAction } from '$lib/utils/confirm';
  import { backgroundJobs } from '$lib/domains/shared/jobs/backgroundJobs.svelte';
  import { actions } from '$lib/domains/actions/actionsService';
  import { lastFinishedRun } from '$lib/domains/actions/lastRun';
  import { getRecentRuns } from '$lib/domains/actions/runsService';
  import { runStatusWord } from '$lib/domains/actions/runStatus';
  import type { RunSummary } from '$lib/domains/actions/types';
  import { formatExecutionDuration } from '$lib/domains/projects/pipelines/utils/executionDisplay';
  import { queryClient, queryKeys } from '$lib/domains/shared/query';
  import { projectService } from '$lib/domains/projects';
  import { logger } from '$lib/domains/shared/services/logger';
  import { formatDateTimeFull } from '$lib/domains/shared/utils/dateTime';
  import { toast } from '$lib/utils/toast';
  import type { Project } from '$lib/domains/projects/types';
  import {
    getProjectCommand,
    type FailedRun,
    type ProjectCommandKind,
  } from '$lib/domains/projects/utils/projectCommandRunner';

  type Field = 'start_command' | 'build_command' | 'test_command' | 'output_directory';

  interface Props {
    project: Project;
    runningCommand: ProjectCommandKind | null;
    /** Commands whose last Run failed: the row says so, and links to the output. */
    failedRuns?: Partial<Record<ProjectCommandKind, FailedRun>>;
    refreshing?: boolean;
    onRun: (kind: ProjectCommandKind) => void;
    onRedetect: () => void;
    onSaved: () => void | Promise<unknown>;
  }

  let {
    project,
    runningCommand,
    failedRuns = {},
    refreshing = false,
    onRun,
    onRedetect,
    onSaved,
  }: Props = $props();

  const log = logger.createScoped('ProjectCommands');

  const ROWS: {
    field: Field;
    kind?: ProjectCommandKind;
    label: string;
    help: string;
    placeholder: string;
  }[] = [
    {
      field: 'start_command',
      kind: 'start',
      label: 'Start',
      help: 'runs the app on your machine',
      placeholder: 'npm run dev',
    },
    {
      field: 'build_command',
      kind: 'build',
      label: 'Build',
      help: 'packages the app so it can be shipped',
      placeholder: 'npm run build',
    },
    {
      field: 'test_command',
      kind: 'test',
      label: 'Test',
      help: 'checks that the code still works',
      placeholder: 'npm test',
    },
    {
      field: 'output_directory',
      label: 'Build output folder',
      help: 'where the build puts its files',
      placeholder: 'dist',
    },
  ];

  let editingField = $state<Field | null>(null);
  let editValue = $state('');
  let saving = $state(false);

  // The backend's running runs outlive this page, so a dev server started here is still
  // found (with its Stop and output link) after navigating away and back (QA-211).
  // Windows paths are case-insensitive; elsewhere two folders may differ only in case.
  const isWindows = typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent);
  const norm = (p?: string | null) => {
    const v = (p ?? '').replaceAll('\\', '/').replace(/\/+$/, '');
    return isWindows ? v.toLowerCase() : v;
  };

  // The run's title is the command the catalog action ran (dev/build/test), which can differ
  // from the saved command (e.g. `pnpm dev` vs `npm run dev`), so match on that too.
  const ACTION_IDS: Record<ProjectCommandKind, string> = {
    start: 'dev',
    build: 'build',
    test: 'test',
  };
  let catalogCommands = $state<Partial<Record<ProjectCommandKind, string>>>({});
  $effect(() => {
    const p = project;
    let cancelled = false;
    actions
      .forProject(p)
      .list()
      .then((list) => {
        if (cancelled) return;
        const next: Partial<Record<ProjectCommandKind, string>> = {};
        for (const k of Object.keys(ACTION_IDS) as ProjectCommandKind[]) {
          const c = list.find((a) => a.id === ACTION_IDS[k])?.command?.trim();
          if (c) next[k] = c;
        }
        catalogCommands = next;
      })
      .catch((err) => log.warn('Could not resolve run commands', err));
    return () => {
      cancelled = true;
    };
  });

  const commandsFor = (kind: ProjectCommandKind) =>
    new Set(
      [catalogCommands[kind], getProjectCommand(project, kind)].filter((c): c is string => !!c)
    );

  function activeJob(kind: ProjectCommandKind) {
    const commands = commandsFor(kind);
    if (commands.size === 0) return undefined;
    return backgroundJobs.items.find(
      (j) =>
        j.kind === 'run' &&
        commands.has(j.run?.title.trim() ?? '') &&
        norm(j.run?.workingDirectory) === norm(project.path)
    );
  }

  // How each command last went, from the run list the Action Runs page shows, so a run that
  // ended (a dev server the user stopped) is still on this page afterwards.
  const COMMAND_KINDS: ProjectCommandKind[] = ['start', 'build', 'test'];
  const recentRuns = createQuery(() => ({
    queryKey: queryKeys.actions.recentRuns,
    queryFn: () => getRecentRuns(100),
    refetchOnMount: 'always' as const,
  }));
  $effect(() => {
    if (recentRuns.isError)
      log.warn('Could not load recent runs for the last-run line', recentRuns.error);
  });
  const lastRuns = $derived.by(() => {
    const runs = recentRuns.data ?? [];
    const last: Partial<Record<ProjectCommandKind, RunSummary>> = {};
    for (const kind of COMMAND_KINDS) {
      const run = lastFinishedRun(runs, commandsFor(kind), project.path);
      if (run) last[kind] = run;
    }
    return last;
  });

  // A run that just ended is not in the cached list yet: reload it when the last one stops.
  const anyRunning = $derived(runningCommand !== null || COMMAND_KINDS.some((k) => activeJob(k)));
  let wasRunning = false;
  $effect(() => {
    if (wasRunning && !anyRunning) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.actions.recentRuns });
    }
    wasRunning = anyRunning;
  });

  async function stopJob(label: string, job: { cancel?: () => void | Promise<void> }) {
    const ok = await confirmAction(`This ends the running ${label} command.`, `Stop ${label}?`, {
      confirmLabel: 'Stop',
      destructive: true,
    });
    if (ok) await job.cancel?.();
  }

  const hasRunnable = $derived(
    Boolean(project.start_command || project.build_command || project.test_command)
  );

  function startEditing(field: Field) {
    editingField = field;
    editValue = project[field] ?? '';
  }

  async function save() {
    if (!editingField) return;
    saving = true;
    try {
      await projectService.updateProject(project.id, {
        // '' (not undefined) so clearing a command actually saves; undefined is dropped.
        [editingField]: editValue.trim(),
      });
      editingField = null;
      await onSaved();
    } catch (err) {
      log.error('Failed to save command', err);
      toast.error('Failed to save. Please try again.');
    } finally {
      saving = false;
    }
  }
</script>

<Card>
  <CardHeader>
    <CardTitle class="flex items-center gap-2">
      <Terminal class="h-5 w-5" />
      How to run this
    </CardTitle>
  </CardHeader>
  <CardContent class="space-y-4">
    {#if !hasRunnable && editingField === null}
      <div class="rounded-md border border-dashed p-6 text-center">
        <p class="mb-3 text-sm text-muted-foreground">
          No commands were detected for this project. Re-detect from the project folder, or add the
          command you normally type in a terminal.
        </p>
        <div class="flex flex-wrap justify-center gap-2">
          <Button size="sm" onclick={() => startEditing('start_command')} class="gap-2">
            <Plus class="h-4 w-4" />
            Add command
          </Button>
          <Button
            variant="outline"
            size="sm"
            onclick={onRedetect}
            disabled={refreshing}
            class="gap-2"
          >
            <RefreshCw class="h-4 w-4 {refreshing ? 'animate-spin' : ''}" />
            Re-detect
          </Button>
        </div>
      </div>
    {:else}
      {#each ROWS as row (row.field)}
        {@const value = project[row.field]}
        <div class="space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div class="min-w-48 flex-1">
              <span class="text-sm font-medium">{row.label}</span>
              <span class="text-sm text-muted-foreground"> — {row.help}</span>
              {#if row.kind === 'start' && project.dev_port}
                <Badge variant="outline" class="ml-1">Port {project.dev_port}</Badge>
              {/if}
            </div>
            {#if editingField !== row.field}
              <div class="flex shrink-0 items-center gap-1">
                {#if row.kind && value}
                  {@const kind = row.kind}
                  {@const job = activeJob(kind)}
                  {@const failed = failedRuns[kind]}
                  {#if job}
                    <Badge variant="secondary" class="gap-1">
                      <Loader2 class="h-3 w-3 animate-spin" />
                      Running
                    </Badge>
                    {#if job.href}
                      {@const href = job.href}
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-7 px-2"
                        onclick={() => goto(href)}
                      >
                        View output
                      </Button>
                    {/if}
                    <Button
                      variant="destructive"
                      size="sm"
                      class="h-7 gap-1 px-2"
                      onclick={() => stopJob(row.label, job)}
                    >
                      <Stop class="h-3 w-3" />
                      Stop
                    </Button>
                  {:else if failed}
                    <Badge variant="destructive" class="gap-1" title={failed.detail}>Failed</Badge>
                    {#if failed.executionId}
                      {@const href = `/pipeline-runs/${failed.executionId}`}
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-7 px-2"
                        onclick={() => goto(href)}
                      >
                        View output
                      </Button>
                    {/if}
                  {/if}
                  <Button
                    size="sm"
                    onclick={() => onRun(kind)}
                    disabled={runningCommand !== null || Boolean(job)}
                    class="h-7 gap-1 px-2"
                  >
                    {#if runningCommand === kind}
                      <Loader2 class="h-3 w-3 animate-spin" />
                    {:else}
                      <Play class="h-3 w-3" />
                    {/if}
                    Run
                  </Button>
                {/if}
                <Button
                  variant="ghost"
                  size="sm"
                  onclick={() => startEditing(row.field)}
                  class="h-7 px-2"
                  aria-label={value ? `Edit ${row.label}` : `Add ${row.label}`}
                >
                  {#if value}<Edit class="h-3 w-3" />{:else}<Plus class="h-3 w-3" />{/if}
                </Button>
              </div>
            {/if}
          </div>
          {#if editingField === row.field}
            <div class="flex items-center gap-2">
              <Input
                bind:value={editValue}
                class="font-mono text-sm"
                placeholder={row.placeholder}
                onkeydown={(e) => {
                  if (e.key === 'Enter') save();
                  if (e.key === 'Escape') editingField = null;
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onclick={save}
                disabled={saving}
                class="h-8"
                aria-label="Save"
              >
                <Check class="h-4 w-4 text-green-600" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onclick={() => (editingField = null)}
                disabled={saving}
                class="h-8"
                aria-label="Cancel"
              >
                <X class="h-4 w-4 text-red-600" />
              </Button>
            </div>
          {:else if value}
            <p class="rounded bg-muted p-2 font-mono text-sm break-all">{value}</p>
            {@const failed = row.kind ? failedRuns[row.kind] : undefined}
            {#if failed && row.kind && !activeJob(row.kind)}
              <p class="text-xs break-words text-destructive">Last run failed: {failed.detail}</p>
            {:else if row.kind && lastRuns[row.kind] && runningCommand !== row.kind && !activeJob(row.kind)}
              {@const last = lastRuns[row.kind]!}
              <p
                class="text-xs text-muted-foreground"
                title="Started {formatDateTimeFull(last.startedAt)}"
              >
                Last run: {runStatusWord(last)}, {formatExecutionDuration(
                  last.startedAt,
                  last.finishedAt
                )}
                ·
                <Button variant="link" class="h-auto p-0 text-xs" href="/pipeline-runs/{last.id}">
                  View output
                </Button>
              </p>
            {/if}
          {:else}
            <p class="text-sm text-muted-foreground">Not set</p>
          {/if}
        </div>
      {/each}
    {/if}
  </CardContent>
</Card>
