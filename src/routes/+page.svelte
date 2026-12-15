<script lang="ts">
  import { Progress } from '$lib/components/ui/progress';
  import { goto } from '$app/navigation';
  import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
  } from '$lib/components/ui/card';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { createDashboardOverviewQuery } from '$lib/domains/dashboard/queries/dashboardQueries';
  import {
    ARCHIVED_TASKS_HINT,
    COMPLETED_TASKS_HINT,
    OPEN_TASKS_HINT,
    openTaskCount,
  } from '$lib/domains/dashboard/utils/taskCounts';
  import { NavIcon, PageHeader, PageLoading, PageStats } from '$lib/components/shell';
  import {
    OVERVIEW_AREAS,
    RUNNING_SERVICES_PATH,
  } from '$lib/domains/dashboard/utils/overviewAreas';

  const dashboardQuery = createDashboardOverviewQuery();
  const overview = $derived(dashboardQuery.data);
  // Open = on the Tasks board, as on the Tasks page; archived ones are counted apart.
  const openTasks = $derived(openTaskCount(overview?.task_stats));
  const archivedTasks = $derived(overview?.task_stats.archived ?? 0);

  const projectCount = $derived(overview?.project_stats.total_projects ?? 0);
</script>

<svelte:head>
  <title>Overview - Portal Desktop</title>
</svelte:head>

<div class="space-y-4">
  <PageHeader title="Overview" description="What's happening with your workspace">
    {#snippet actions()}
      <Button size="sm" onclick={() => goto('/projects/create')}>New Project</Button>
      <Button size="sm" variant="outline" onclick={() => goto('/tasks/create')}>New Task</Button>
    {/snippet}
  </PageHeader>

  <!-- Orientation. Static copy, so it is on screen before the dashboard query answers. -->
  <section class="space-y-1.5 rounded-md border bg-card px-4 py-3" aria-label="About Portal">
    <p class="max-w-prose text-sm">
      Portal Desktop keeps the development work on this computer in one place: projects and their
      tasks, a terminal, language versions and local services, databases, Docker and Kubernetes, and
      an AI coding agent.
    </p>
    {#if overview}
      <p class="max-w-prose text-sm text-muted-foreground">
        {#if projectCount === 0}
          First step:
          <Button
            variant="link"
            href="/projects/create"
            class="h-auto p-0 align-baseline underline"
          >
            add a project
          </Button>, a folder on this machine. Tasks can then be linked to it.
        {:else}
          Start from
          <Button variant="link" href="/projects" class="h-auto p-0 align-baseline underline">
            Projects
          </Button>
          or
          <Button variant="link" href="/tasks" class="h-auto p-0 align-baseline underline"
            >Tasks</Button
          >. The areas below list the other main sections.
        {/if}
      </p>
    {/if}
  </section>

  {#if dashboardQuery.isPending && !overview}
    <PageLoading message="Loading dashboard..." />
  {:else}
    <PageStats
      stats={[
        { label: 'Open tasks', value: openTasks, description: OPEN_TASKS_HINT },
        { label: 'Archived', value: archivedTasks, description: ARCHIVED_TASKS_HINT },
        {
          label: 'Completed',
          value: overview?.task_stats.completed ?? 0,
          description: COMPLETED_TASKS_HINT,
        },
        {
          label: 'Completion',
          value: `${overview?.task_stats.completion_percentage ?? 0}%`,
          description: 'Completed tasks as a share of all tasks, archived ones included.',
        },
        { label: 'Projects', value: overview?.project_stats.total_projects ?? 0 },
        { label: 'Running services', value: overview?.running_services_count ?? 0 },
      ]}
    />
    <p class="text-xs text-muted-foreground">
      Running services are local services Portal finds running, such as Docker, Ollama or a database
      server. Manage them under
      <Button
        variant="link"
        href={RUNNING_SERVICES_PATH}
        class="h-auto p-0 align-baseline text-xs underline"
      >
        SDK Manager &gt; Services
      </Button>.
    </p>

    <!-- Main Navigation -->
    <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
      <Card
        class="cursor-pointer transition-shadow hover:shadow-sm"
        onclick={() => goto('/projects')}
      >
        <CardHeader>
          <div class="flex items-center justify-between">
            <CardTitle class="flex items-center gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <svg
                  class="h-5 w-5 text-primary"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                  />
                </svg>
              </div>
              Projects
            </CardTitle>
            {#if (overview?.project_stats.total_projects ?? 0) > 0}
              <Badge variant="secondary">
                {overview?.project_stats.total_projects ?? 0}
              </Badge>
            {/if}
          </div>
          <CardDescription>Manage your projects and workspaces</CardDescription>
        </CardHeader>
        <CardContent>
          <p class="text-sm text-muted-foreground">
            {#if (overview?.project_stats.total_projects ?? 0) === 0}
              No projects yet. Create your first project to get started.
            {:else if (overview?.project_stats.recent_projects.length ?? 0) > 0}
              Recent: {overview?.project_stats.recent_projects[0]?.name}
            {:else}
              {overview?.project_stats.total_projects ?? 0} project
              {(overview?.project_stats.total_projects ?? 0) !== 1 ? 's' : ''} available
            {/if}
          </p>
        </CardContent>
      </Card>

      <Card class="cursor-pointer transition-shadow hover:shadow-sm" onclick={() => goto('/tasks')}>
        <CardHeader>
          <div class="flex items-center justify-between">
            <CardTitle class="flex items-center gap-3">
              <div
                class="flex h-10 w-10 items-center justify-center rounded-lg bg-status-success-bg"
              >
                <svg
                  class="h-5 w-5 text-status-success"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </div>
              Tasks
            </CardTitle>
            {#if openTasks > 0}
              <Badge variant="secondary" title={OPEN_TASKS_HINT}>{openTasks}</Badge>
            {/if}
          </div>
          <CardDescription>View and manage your tasks</CardDescription>
        </CardHeader>
        <CardContent>
          <div class="space-y-2">
            <div class="flex items-center justify-between text-sm" title={OPEN_TASKS_HINT}>
              <span class="text-muted-foreground">Open</span>
              <span class="font-medium">{openTasks}</span>
            </div>
            <div class="flex items-center justify-between text-sm" title={ARCHIVED_TASKS_HINT}>
              <span class="text-muted-foreground">Archived</span>
              <span class="font-medium">{archivedTasks}</span>
            </div>
            <div class="flex items-center justify-between text-sm" title={COMPLETED_TASKS_HINT}>
              <span class="text-muted-foreground">Completed (all time)</span>
              <span class="font-medium text-status-success">
                {overview?.task_stats.completed ?? 0}
              </span>
            </div>
            {#if (overview?.task_stats.total ?? 0) > 0}
              <Progress
                value={((overview?.task_stats.completed ?? 0) / (overview?.task_stats.total ?? 1)) *
                  100}
                class="mt-2 bg-secondary"
                indicatorClass="bg-status-success"
              />
            {/if}
          </div>
        </CardContent>
      </Card>
    </div>
  {/if}

  <!-- The rest of the sidebar, one line each. Static, like the intro above. -->
  <section class="space-y-2" aria-labelledby="overview-areas-heading">
    <h2 id="overview-areas-heading" class="text-sm font-medium text-muted-foreground">
      Areas of Portal
    </h2>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {#each OVERVIEW_AREAS as area (area.href)}
        <Button
          variant="outline"
          href={area.href}
          class="h-auto min-w-0 items-start justify-start gap-3 px-3 py-3 text-left whitespace-normal"
        >
          <span
            class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
          >
            <NavIcon icon={area.icon} class="size-4" />
          </span>
          <span class="min-w-0 space-y-0.5">
            <span class="block font-medium">{area.title}</span>
            <span class="block text-xs font-normal text-muted-foreground">
              {area.description}
            </span>
          </span>
        </Button>
      {/each}
    </div>
  </section>
</div>
