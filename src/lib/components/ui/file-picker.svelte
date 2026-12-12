<!--
	File picker component for selecting files
	Integrates with Tauri's native file dialog
-->

<script lang="ts">
  import { untrack } from 'svelte';
  import { Button } from './button';
  import { Input } from './input';
  import { Label } from './label';
  import { host } from '$lib/host';
  import FileUp from '~icons/fa6-solid/file-arrow-up';

  interface Props {
    value?: string;
    placeholder?: string;
    disabled?: boolean;
    required?: boolean;
    label?: string;
    description?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    selectFolder?: boolean; // If true, select folder instead of file
    onChange?: (path: string) => void;
  }

  let {
    value: valueProp = '',
    placeholder = '/path/to/file',
    disabled = false,
    required = false,
    label = 'File Path',
    description: descriptionProp,
    filters = [],
    selectFolder = false,
    onChange,
  }: Props = $props();

  let value = $state(untrack(() => valueProp));

  const description = $derived(
    descriptionProp || (selectFolder ? 'Select a folder' : 'Select a file')
  );

  let isSelecting = $state(false);

  async function handleSelectFile() {
    if (disabled || isSelecting) return;

    try {
      isSelecting = true;
      const options = {
        title: label,
        filters: filters.length > 0 ? filters : undefined,
        defaultPath: value || undefined,
      };
      const selectedPath = selectFolder
        ? await host.pickFolder(options)
        : await host.pickFile(options);

      if (selectedPath) {
        value = selectedPath;
        onChange?.(selectedPath);
      }
    } catch (error) {
      console.error('Failed to select file:', error);
    } finally {
      isSelecting = false;
    }
  }

  function handleInputChange(event: Event) {
    const target = event.target as HTMLInputElement;
    value = target.value;
    onChange?.(target.value);
  }

  // Update local value when prop changes
  $effect(() => {
    value = valueProp;
  });
</script>

<div class="space-y-2">
  {#if label}
    <Label for="file-input">{label}</Label>
  {/if}
  <div class="flex gap-2">
    <Input
      id="file-input"
      type="text"
      {value}
      {placeholder}
      {disabled}
      {required}
      oninput={handleInputChange}
      class="flex-1"
    />
    <!-- No native dialog in a browser: the field above is the whole control
         there (ADR-0001 Part 3 §3). -->
    {#if host.has('pickPath')}
      <Button
        type="button"
        variant="outline"
        onclick={handleSelectFile}
        disabled={disabled || isSelecting}
      >
        <FileUp class="mr-2 h-4 w-4" />
        {isSelecting ? 'Selecting...' : 'Browse'}
      </Button>
    {/if}
  </div>
  {#if description}
    <p class="text-sm text-muted-foreground">{description}</p>
  {/if}
</div>
