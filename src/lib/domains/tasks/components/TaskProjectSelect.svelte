<script lang="ts">
  import Select from '$lib/components/ui/select.svelte';
  import { createProjectsQuery } from '$lib/domains/projects/queries/projectQueries';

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

  const projectsQuery = createProjectsQuery();

  const options = $derived.by(() => {
    const projects = projectsQuery.data ?? [];
    const nameCount = new Map<string, number>();
    for (const p of projects) nameCount.set(p.name, (nameCount.get(p.name) ?? 0) + 1);

    const list = projects
      .map((p) => ({
        value: String(p.id),
        // Two projects can share a folder name; the path tells them apart.
        label: (nameCount.get(p.name) ?? 0) > 1 ? `${p.name} (${p.path})` : p.name,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));

    const all = [{ value: '', label: 'No project' }, ...list];
    // A link to a project that is not in the list (still loading, or deleted):
    // keep it selectable so saving the form does not silently drop it.
    if (value && !list.some((o) => o.value === value)) {
      all.push({ value, label: projectsQuery.isPending ? 'Loading project…' : 'Unknown project' });
    }
    return all;
  });
</script>

<Select {id} {options} bind:value placeholder="No project" {onSelect} />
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
