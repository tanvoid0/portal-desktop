<!--
	Unified project form component for both creating and updating projects
	Supports auto-detection of project properties when path is selected
-->

<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';
  import FolderPicker from '$lib/components/ui/folder-picker.svelte';
  import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
    TooltipProvider,
  } from '$lib/components/ui/tooltip';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import type { CreateProjectRequest } from '$lib/domains/projects/types';
  import { ProjectFormState } from '$lib/domains/projects/state/projectForm.svelte';
  import ProjectFormNotice from './ProjectFormNotice.svelte';
  import ProjectEntityPickers from './ProjectEntityPickers.svelte';

  interface Props {
    projectId?: number;
    initialData?: Partial<CreateProjectRequest>;
    onSubmit: (data: CreateProjectRequest) => Promise<void>;
    onCancel: () => void;
    isLoading?: boolean;
  }

  let { projectId, initialData = {}, onSubmit, onCancel, isLoading = false }: Props = $props();

  const f = new ProjectFormState(() => ({ projectId, initialData, onSubmit }));
  const isWindows = typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent);
</script>

{#snippet hint(field: string)}
  {@const learned = f.isLearned(field as 'build_command' | 'start_command' | 'dev_port')}
  {#if learned || f.isDetected(field)}
    <p class="flex items-center gap-2 text-xs text-muted-foreground">
      <span>
        {learned
          ? 'Suggested from your past projects with this stack'
          : 'Detected from the project folder'}
      </span>
      <Button
        type="button"
        variant="link"
        size="sm"
        class="h-auto p-0 text-xs"
        onclick={() => f.clearField(field)}
      >
        Clear
      </Button>
    </p>
  {/if}
{/snippet}

<div class="space-y-6">
  {#if f.success}
    <ProjectFormNotice kind="success" message={f.success} />
  {/if}
  {#if f.error}
    <ProjectFormNotice kind="error" message={f.error} />
  {/if}

  <form onsubmit={f.handleSubmit} class="space-y-8">
    <!-- Basic Information -->
    <Card>
      <CardHeader>
        <div class="flex items-center justify-between">
          <div>
            <CardTitle>Basic Information</CardTitle>
          </div>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger>
                {#snippet child({ props })}
                  <Button
                    {...props}
                    type="button"
                    variant="outline"
                    size="sm"
                    onclick={f.handleSync}
                    disabled={isLoading || f.isAnalyzing || !f.path.trim()}
                    aria-label="Re-detect"
                    class="flex items-center gap-2"
                  >
                    <RefreshCw class="h-4 w-4 {f.isAnalyzing ? 'animate-spin' : ''}" />
                    <span class="hidden sm:inline">Re-detect</span>
                  </Button>
                {/snippet}
              </TooltipTrigger>
              <TooltipContent>
                <p>Re-read the name, stack and commands from the project folder</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </CardHeader>
      <CardContent class="space-y-6">
        <!-- Project Path - First and most important -->
        <div class="space-y-2">
          <FolderPicker
            bind:value={f.path}
            label="Project Path"
            description="Choose a folder that already exists. Portal adds it as a project; nothing is created."
            placeholder={isWindows ? 'C:\\projects\\my-app' : '/home/me/projects/my-app'}
            disabled={isLoading || f.isAnalyzing}
            required
            onChange={f.handlePathChange}
          />
          {#if f.pathError}
            <p class="text-sm text-destructive" role="alert">{f.pathError}</p>
          {/if}
        </div>

        <div class="space-y-2">
          <Label for="name">Project Name *</Label>
          <Input
            id="name"
            bind:value={f.name}
            placeholder="Filled from package.json or the folder name"
            disabled={isLoading || f.isAnalyzing}
            required
          />
        </div>

        <div class="space-y-2">
          <Label for="description">Description</Label>
          <Textarea
            id="description"
            bind:value={f.description}
            placeholder="Brief description of your project..."
            disabled={isLoading || f.isAnalyzing}
            rows={3}
          />
        </div>
      </CardContent>
    </Card>

    <!-- Framework, Package Manager & Languages -->
    <Card>
      <CardHeader>
        <CardTitle>Framework, Package Manager & Languages</CardTitle>
      </CardHeader>
      <CardContent class="space-y-6">
        <ProjectEntityPickers
          frameworks={f.frameworks}
          packageManagers={f.packageManagers}
          languages={f.languages}
          bind:frameworkValues={f.frameworkValueStrings}
          bind:packageManagerValues={f.packageManagerValueStrings}
          bind:languageValues={f.languageValueStrings}
          disabled={isLoading || f.isAnalyzing || f.isLoadingEntities}
        />
        {#if f.analyzed && !projectId}
          <p class="text-xs text-muted-foreground">
            {f.detectedChipCount > 0
              ? 'Detected from the project folder; remove any that are wrong.'
              : f.detectedUnlisted.length > 0
                ? `Found ${f.detectedUnlisted.join(', ')} in this folder, but the lists have no entry for it yet. Add it in Settings, or pick another.`
                : 'Nothing was detected in this folder. Pick them yourself if you want them.'}
          </p>
        {/if}
      </CardContent>
    </Card>

    <!-- Commands & Ports -->
    <Card>
      <CardHeader>
        <CardTitle>Commands & Ports</CardTitle>
        <p class="text-sm text-muted-foreground">
          Only text in full colour is saved. Grey text is an example and is ignored.
        </p>
      </CardHeader>
      <CardContent>
        <div class="grid gap-6 sm:grid-cols-2">
          <div class="space-y-2">
            <Label for="build-command">Build Command</Label>
            <Input
              id="build-command"
              bind:value={f.detectedCommands.build_command}
              placeholder="npm run build"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('build_command')}
          </div>

          <div class="space-y-2">
            <Label for="start-command">Start Command</Label>
            <Input
              id="start-command"
              bind:value={f.detectedCommands.start_command}
              placeholder="npm run dev"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('start_command')}
          </div>

          <div class="space-y-2">
            <Label for="test-command">Test Command</Label>
            <Input
              id="test-command"
              bind:value={f.detectedCommands.test_command}
              placeholder="npm test"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('test_command')}
          </div>

          <div class="space-y-2">
            <Label for="output-directory">Output Directory</Label>
            <Input
              id="output-directory"
              bind:value={f.detectedCommands.output_directory}
              placeholder="dist"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('output_directory')}
          </div>

          <div class="space-y-2">
            <Label for="dev-port">Dev Port</Label>
            <Input
              id="dev-port"
              type="number"
              bind:value={f.detectedCommands.dev_port}
              placeholder="5173"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('dev_port')}
          </div>

          <div class="space-y-2">
            <Label for="prod-port">Prod Port</Label>
            <Input
              id="prod-port"
              type="number"
              bind:value={f.detectedCommands.prod_port}
              placeholder="3000"
              disabled={isLoading || f.isAnalyzing}
            />
            {@render hint('prod_port')}
          </div>
        </div>
      </CardContent>
    </Card>

    <!-- Form Actions -->
    <div class="flex justify-end space-x-4">
      <Button
        type="button"
        variant="outline"
        onclick={onCancel}
        disabled={isLoading || f.isAnalyzing}
      >
        Cancel
      </Button>
      <Button type="submit" disabled={isLoading || f.isAnalyzing}>
        {#if f.isAnalyzing}
          Analyzing...
        {:else if isLoading}
          {#if projectId}
            Updating...
          {:else}
            Creating...
          {/if}
        {:else if projectId}
          Update Project
        {:else}
          Create Project
        {/if}
      </Button>
    </div>
  </form>
</div>
