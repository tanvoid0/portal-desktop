<script lang="ts">
  import { onMount } from 'svelte';
  import PathPickerButton from '$lib/components/path-picker-button.svelte';
  import FolderOpen from '~icons/fa6-solid/folder-open';
  import FolderPlus from '~icons/fa6-solid/folder-plus';
  import { Button } from '$lib/components/ui/button';
  import Select from '$lib/components/ui/select.svelte';
  import { cn } from '$lib/utils';
  import { projectService } from '$lib/domains/projects';
  import type { Project } from '$lib/domains/projects';

  interface Props {
    value: string;
    disabled?: boolean;
    onSelect?: (path: string, projectId?: string) => void;
    /** The project list has come back (or failed): `value` now holds its default pick, if any. */
    onLoaded?: () => void;
    /** localStorage key for the last-picked workspace; each provider keeps its own. */
    storageKey?: string;
  }

  let {
    value = $bindable(''),
    disabled = false,
    onSelect,
    onLoaded,
    storageKey: STORAGE_KEY = 'portal-coder-last-workspace',
  }: Props = $props();

  let projects = $state<Project[]>([]);
  let loading = $state(false);
  let importPath = $state<string | null>(null);
  let importing = $state(false);
  let importError = $state<string | null>(null);

  function loadLastWorkspace(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  function saveLastWorkspace(path: string): void {
    if (typeof window === 'undefined' || !path) return;
    try {
      localStorage.setItem(STORAGE_KEY, path);
    } catch {
      // ignore
    }
  }

  function resolveDefaultWorkspace(): string {
    const cached = loadLastWorkspace();
    // No path-exists command is exposed to the frontend, so only trust a cached path that
    // is a known project (stale cross-OS paths, e.g. /media/... on Windows, are dropped).
    if (cached && projects.some((p) => p.path === cached)) return cached;
    return projects[0]?.path ?? '';
  }

  onMount(load);

  $effect(() => {
    if (!disabled && !loading && !value && projects.length > 0) {
      const resolved = resolveDefaultWorkspace();
      if (resolved) value = resolved;
    }
  });

  $effect(() => {
    if (value) saveLastWorkspace(value);
  });

  async function load() {
    loading = true;
    try {
      projects = await projectService.loadProjects();
    } catch {
      projects = [];
    } finally {
      loading = false;
      onLoaded?.();
    }
  }

  function basename(p: string): string {
    const parts = p.split(/[/\\]/).filter(Boolean);
    return parts[parts.length - 1] ?? p;
  }

  const projectOptions = $derived.by(() => {
    const opts = projects.map((p) => ({
      value: p.path,
      label: `${p.name} — ${p.path}`,
    }));
    if (value && !projects.some((p) => p.path === value)) {
      opts.push({ value, label: value });
    }
    return opts;
  });

  function handleProjectChange(path: string) {
    const match = projects.find((p) => p.path === path);
    onSelect?.(path, match?.id);
  }

  function browsed(dir: string) {
    const match = projects.find((p) => p.path === dir);
    if (match) {
      value = match.path;
      handleProjectChange(match.path);
      importPath = null;
    } else {
      // Unknown path — offer to import it as a project.
      importPath = dir;
      importError = null;
    }
  }

  async function confirmImport() {
    if (!importPath) return;
    importing = true;
    importError = null;
    try {
      const project = await projectService.createProject({
        name: basename(importPath),
        path: importPath,
      });
      projects = [...projects, project];
      value = project.path;
      handleProjectChange(project.path);
      importPath = null;
    } catch (e) {
      importError = String(e);
    } finally {
      importing = false;
    }
  }

  function cancelImport() {
    importPath = null;
    importError = null;
  }
</script>

<div class="flex min-w-0 flex-1 flex-col gap-1">
  <div class="flex min-w-0 flex-1 items-center gap-1">
    <Select
      bind:value
      options={projectOptions}
      aria-label="Project"
      placeholder={loading ? 'Loading projects…' : 'Select a project…'}
      disabled={disabled || loading}
      class={cn(
        'min-w-0 flex-1 font-mono text-xs',
        // The first step: no project yet, so mark where to pick one.
        !value && !disabled && !loading && '[&_[data-slot=select-trigger]]:border-primary'
      )}
      onSelect={handleProjectChange}
    />

    <PathPickerButton
      size="icon"
      variant="ghost"
      title="Browse for a folder"
      onPick={browsed}
      {disabled}
    >
      <FolderOpen class="h-4 w-4" />
    </PathPickerButton>
  </div>

  {#if importPath}
    <div
      class="flex items-center gap-2 rounded border border-border bg-muted/40 px-2 py-1.5 text-xs"
    >
      <FolderPlus class="h-3.5 w-3.5 shrink-0 text-primary" />
      <span class="min-w-0 flex-1 truncate">
        Import <span class="font-mono">{importPath}</span> as a new project?
      </span>
      <Button size="sm" onclick={confirmImport} disabled={importing}>
        {importing ? 'Importing…' : 'Import'}
      </Button>
      <Button size="sm" variant="ghost" onclick={cancelImport} disabled={importing}>Cancel</Button>
    </div>
  {/if}

  {#if importError}
    <div class="text-xs text-destructive">{importError}</div>
  {/if}
</div>
