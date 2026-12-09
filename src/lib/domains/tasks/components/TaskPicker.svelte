<!--
  Pick tasks by title instead of typing their ids (task ids are shown on no card). Several
  can be chosen; they appear below as chips that can be removed one by one.
-->
<script lang="ts">
  import { cn } from '$lib/utils';
  import * as Popover from '$lib/components/ui/popover';
  import * as Command from '$lib/components/ui/command';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import Check from '~icons/fa6-solid/check';
  import ChevronsUpDown from '~icons/fa6-solid/up-down';
  import FaXmark from '~icons/fa6-solid/xmark';
  import { createTasksQuery } from '../queries/taskQueries';
  import { filterTaskOptions, taskOptions } from '../utils/taskOptions';

  interface Props {
    /** Ids of the chosen tasks. */
    value: string[];
    /** Lands on the trigger, so the field's label has something to point at. */
    id?: string;
    /** The task being edited, which cannot be picked. */
    excludeId?: string;
    /** Ids chosen in the sibling field, which are not offered here. */
    taken?: string[];
    placeholder?: string;
  }

  let { value = $bindable(), id, excludeId, taken, placeholder = 'Pick tasks…' }: Props = $props();

  /** Matches shown at once; the rest are reached by typing. */
  const MAX_SHOWN = 50;

  const tasksQuery = createTasksQuery();

  let open = $state(false);
  let search = $state('');

  const options = $derived(taskOptions(tasksQuery.data ?? [], excludeId, value, taken));
  const matches = $derived(filterTaskOptions(options, search));
  const shown = $derived(matches.slice(0, MAX_SHOWN));
  const chosen = $derived(options.filter((o) => value.includes(o.value)));

  $effect(() => {
    if (!open) search = '';
  });

  function toggle(taskId: string) {
    value = value.includes(taskId) ? value.filter((v) => v !== taskId) : [...value, taskId];
  }
</script>

<div class="space-y-2">
  <Popover.Root bind:open>
    <Popover.Trigger {id}>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          class={cn(
            'w-full justify-between px-3 font-normal',
            chosen.length === 0 && 'text-muted-foreground',
            open && 'border-ring'
          )}
        >
          <span class="min-w-0 flex-1 truncate text-left">
            {#if tasksQuery.isPending}
              Loading tasks…
            {:else if chosen.length > 0}
              {chosen.length} selected
            {:else}
              {placeholder}
            {/if}
          </span>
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
        <Command.Input placeholder="Search tasks by title…" bind:value={search} class="h-9" />
        <Command.Empty class="py-6 text-center text-sm text-muted-foreground">
          No tasks found.
        </Command.Empty>
        <Command.List class="max-h-72 overflow-y-auto p-1">
          <Command.Group>
            {#each shown as option (option.value)}
              {@const picked = value.includes(option.value)}
              <Command.Item
                value={option.value}
                onSelect={() => toggle(option.value)}
                class="cursor-pointer items-start rounded-md px-2 py-2"
              >
                <Check
                  class={cn(
                    'mt-0.5 size-4 shrink-0 transition-opacity',
                    picked ? 'text-primary opacity-100' : 'opacity-0'
                  )}
                />
                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm">{option.title}</div>
                  <div class="truncate text-xs text-muted-foreground">{option.detail}</div>
                </div>
              </Command.Item>
            {/each}
          </Command.Group>
          {#if matches.length > shown.length}
            <p class="px-2 py-2 text-center text-xs text-muted-foreground">
              Showing {shown.length} of {matches.length}. Type to narrow the list.
            </p>
          {/if}
        </Command.List>
      </Command.Root>
    </Popover.Content>
  </Popover.Root>

  {#if chosen.length > 0}
    <div class="flex flex-wrap gap-2">
      {#each chosen as option (option.value)}
        <Badge variant="secondary" class="flex max-w-full items-center gap-1">
          <span class="truncate" title="{option.title} {option.detail}">
            {option.title}
            <span class="text-muted-foreground">#{option.value}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onclick={() => toggle(option.value)}
            aria-label="Remove {option.title} #{option.value}"
            title="Remove {option.title} #{option.value}"
            class="h-4 w-4 shrink-0 p-0 hover:bg-destructive hover:text-destructive-foreground dark:hover:bg-destructive"
          >
            <FaXmark class="h-3 w-3" />
          </Button>
        </Badge>
      {/each}
    </div>
  {/if}
</div>
