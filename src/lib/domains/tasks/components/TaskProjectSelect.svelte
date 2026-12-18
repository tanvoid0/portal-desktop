<script lang="ts">
  import { cn } from '$lib/utils';
  import * as Popover from '$lib/components/ui/popover';
  import * as Command from '$lib/components/ui/command';
  import { Button } from '$lib/components/ui/button';
  import Check from '~icons/fa6-solid/check';
  import ChevronsUpDown from '~icons/fa6-solid/up-down';
  import { createProjectsQuery } from '$lib/domains/projects/queries/projectQueries';
  import { filterProjectOptions, projectPickerOptions } from '../utils/projectOptions';

  interface Props {
    /** Project id as a string; '' = no project. */
    value?: string;
    /** Lands on the trigger, so the field's label has something to point at. */
    id?: string;
    /** Called with the chosen id ('' = no project) after `value` has been updated. */
    onSelect?: (projectId: string) => void;
    /** The task is linked to a document, which choosing a project replaces (one link slot). */
    replacesDocument?: boolean;
  }

  let { value = $bindable(''), id, onSelect, replacesDocument = false }: Props = $props();

  /** Stands for "no project" in the list; Command items need a non-empty value. */
  const NONE = '__none__';

  // The query only tells this component about the fields it has read so far, and the list
  // (the only reader of `isPending` and `data` when no project is chosen) is not rendered
  // until the popover opens: on a cold load the answer arrived before that, was never
  // delivered, and the list stayed on "Loading projects" for good (QA-385). The trigger
  // reads `isPending` (`aria-busy`) so the component follows the query from the start.
  const projectsQuery = createProjectsQuery();

  let open = $state(false);
  let search = $state('');

  // Two projects can share a folder name; their folder (or id) tells them apart.
  const options = $derived(projectPickerOptions(projectsQuery.data ?? []));
  const matches = $derived(filterProjectOptions(options, search));
  const active = $derived(matches.filter((o) => !o.archived));
  const archived = $derived(matches.filter((o) => o.archived));
  const showNone = $derived(!search.trim() || 'no project'.includes(search.trim().toLowerCase()));

  const selected = $derived(options.find((o) => o.value === value));
  // A link to a project that is not in the list (still loading, or deleted): say so
  // instead of showing "No project", and keep it selected so saving the form does not
  // silently drop it.
  const triggerLabel = $derived(
    !value
      ? 'No project'
      : (selected?.label ?? (projectsQuery.isPending ? 'Loading project…' : 'Unknown project'))
  );

  $effect(() => {
    if (!open) search = '';
  });

  function choose(projectId: string) {
    value = projectId;
    onSelect?.(projectId);
    open = false;
  }
</script>

{#snippet projectGroup(heading: string, rows: typeof matches)}
  {#if rows.length > 0}
    <Command.Group {heading}>
      {#each rows as option (option.value)}
        <Command.Item
          value={option.value}
          onSelect={() => choose(option.value)}
          class="cursor-pointer items-start rounded-md px-2 py-2"
        >
          <Check
            class={cn(
              'mt-0.5 size-4 shrink-0',
              value === option.value ? 'text-primary opacity-100' : 'opacity-0'
            )}
          />
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm">{option.label}</div>
            {#if option.path && !option.label.includes(option.path)}
              <div class="truncate text-xs text-muted-foreground">{option.path}</div>
            {/if}
          </div>
        </Command.Item>
      {/each}
    </Command.Group>
  {/if}
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger {id}>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        role="combobox"
        aria-expanded={open}
        aria-busy={projectsQuery.isPending}
        class={cn(
          'w-full justify-between px-3 font-normal',
          !value && 'text-muted-foreground',
          open && 'border-ring'
        )}
      >
        <span class="min-w-0 flex-1 truncate text-left">{triggerLabel}</span>
        <ChevronsUpDown
          class={cn(
            'ms-2 size-4 shrink-0 opacity-50 transition-transform duration-200',
            open && 'rotate-180'
          )}
        />
      </Button>
    {/snippet}
  </Popover.Trigger>

  <Popover.Content class="w-[min(100vw-2rem,28rem)] p-0 shadow-md" align="start" sideOffset={4}>
    <Command.Root shouldFilter={false} class="rounded-lg">
      <Command.Input
        placeholder="Search projects by name or folder…"
        bind:value={search}
        class="h-9"
      />
      <Command.Empty class="py-6 text-center text-sm text-muted-foreground">
        {projectsQuery.isPending ? 'Loading projects…' : 'No projects found.'}
      </Command.Empty>
      <Command.List class="max-h-72 overflow-y-auto p-1">
        {#if showNone}
          <Command.Group>
            <Command.Item
              value={NONE}
              onSelect={() => choose('')}
              class="cursor-pointer rounded-md px-2 py-2"
            >
              <Check
                class={cn('size-4 shrink-0', value ? 'opacity-0' : 'text-primary opacity-100')}
              />
              <span class="text-sm">No project</span>
            </Command.Item>
          </Command.Group>
        {/if}
        {#if projectsQuery.isPending}
          <p class="px-2 py-3 text-sm text-muted-foreground" role="status">Loading projects…</p>
        {/if}
        {@render projectGroup('Projects', active)}
        {@render projectGroup('Archived', archived)}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>
{#if replacesDocument}
  <p class="text-xs text-muted-foreground">
    This task is linked to a document. A task links to one project or one document, so choosing a
    project replaces the document link.
  </p>
{/if}
{#if projectsQuery.isError}
  <p class="text-sm text-destructive" role="alert">
    Could not load projects{projectsQuery.error instanceof Error
      ? `: ${projectsQuery.error.message}`
      : ''}.
  </p>
{/if}
