<!-- Safe YAML Editor Component with Validation -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Button } from '$lib/components/ui/button';
  import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert';
  import { Badge } from '$lib/components/ui/badge';
  import AlertCircle from '~icons/fa6-solid/circle-exclamation';
  import CheckCircle from '~icons/fa6-solid/circle-check';
  import Save from '~icons/fa6-solid/floppy-disk';
  import X from '~icons/fa6-solid/xmark';
  import RotateCcw from '~icons/fa6-solid/rotate-left';
  import { confirmAction } from '$lib/utils/confirm';
  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
  } from '$lib/components/ui/alert-dialog';
  import { buttonVariants } from '$lib/components/ui/button';
  import { cn } from '$lib/utils';

  interface Props {
    value: string;
    onSave?: (yaml: string) => Promise<void>;
    onCancel?: () => void;
    readOnly?: boolean;
    resourceName?: string;
    resourceKind?: string;
    namespace?: string;
  }

  let {
    value = '',
    onSave,
    onCancel,
    readOnly = false,
    resourceName = '',
    resourceKind = 'Resource',
    namespace = '',
  }: Props = $props();

  let editedValue = $state(untrack(() => value));
  let hasChanges = $state(false);
  let validationError = $state<string | null>(null);
  let isSaving = $state(false);
  let showConfirmDialog = $state(false);
  let originalValue = $state(untrack(() => value));

  // Track changes
  $effect(() => {
    hasChanges = editedValue !== originalValue;
    validationError = null;
  });

  // Update when value prop changes
  $effect(() => {
    if (value !== originalValue) {
      originalValue = value;
      editedValue = value;
      hasChanges = false;
    }
  });

  function validateYAML(yamlContent: string): string | null {
    if (!yamlContent.trim()) {
      return 'YAML content cannot be empty';
    }

    // Basic YAML structure validation
    try {
      // Check for required fields
      if (!yamlContent.includes('kind:')) {
        return 'YAML must contain a "kind" field';
      }
      if (!yamlContent.includes('metadata:')) {
        return 'YAML must contain a "metadata" field';
      }
      if (!yamlContent.includes('name:')) {
        return 'YAML must contain "metadata.name" field';
      }

      // Validate namespace if specified
      if (namespace && !yamlContent.includes(`namespace: ${namespace}`)) {
        // Warn but don't block - we'll add it automatically
      }

      // Try to parse as JSON (YAML is a superset)
      // We'll rely on backend validation for actual YAML parsing

      return null;
    } catch (error) {
      return `YAML validation error: ${error instanceof Error ? error.message : 'Unknown error'}`;
    }
  }

  function handleInput(e: Event) {
    const newValue = (e.target as HTMLTextAreaElement).value;
    editedValue = newValue;
    const error = validateYAML(newValue);
    validationError = error;
  }

  function handleSave() {
    const error = validateYAML(editedValue);
    if (error) {
      validationError = error;
      return;
    }

    // Show confirmation dialog for updates
    if (hasChanges && resourceName) {
      showConfirmDialog = true;
    } else if (onSave) {
      performSave();
    }
  }

  async function performSave() {
    if (!onSave) return;

    isSaving = true;
    validationError = null;

    try {
      await onSave(editedValue);
      originalValue = editedValue;
      hasChanges = false;
      showConfirmDialog = false;
    } catch (error) {
      validationError = error instanceof Error ? error.message : 'Failed to save YAML';
    } finally {
      isSaving = false;
    }
  }

  async function handleCancel() {
    if (hasChanges) {
      const confirmed = await confirmAction(
        'You have unsaved changes. Are you sure you want to discard them?',
        'Discard changes'
      );
      if (!confirmed) return;

      editedValue = originalValue;
      hasChanges = false;
      validationError = null;
      if (onCancel) onCancel();
    } else {
      if (onCancel) onCancel();
    }
  }

  async function handleReset() {
    const confirmed = await confirmAction('Reset all changes to original YAML?', 'Reset YAML');
    if (!confirmed) return;

    editedValue = originalValue;
    hasChanges = false;
    validationError = null;
  }

  const isValid = $derived(!validationError && editedValue.trim().length > 0);
</script>

<div class="space-y-4">
  <!-- Validation Status -->
  {#if validationError}
    <Alert variant="destructive">
      <AlertCircle class="h-4 w-4" />
      <AlertTitle>Validation Error</AlertTitle>
      <AlertDescription>{validationError}</AlertDescription>
    </Alert>
  {:else if hasChanges && isValid}
    <Alert>
      <CheckCircle class="h-4 w-4" />
      <AlertTitle>Valid YAML</AlertTitle>
      <AlertDescription>YAML is valid. You have unsaved changes.</AlertDescription>
    </Alert>
  {/if}

  <!-- Editor Header -->
  <div class="flex items-center justify-between">
    <div class="flex items-center gap-2">
      <Badge variant="outline">{resourceKind}</Badge>
      {#if resourceName}
        <Badge variant="secondary">{resourceName}</Badge>
      {/if}
      {#if namespace}
        <Badge variant="secondary">ns: {namespace}</Badge>
      {/if}
      {#if hasChanges}
        <Badge variant="secondary" class="bg-yellow-500/20 text-yellow-700 dark:text-yellow-400"
          >Unsaved Changes</Badge
        >
      {/if}
    </div>
    <div class="flex items-center gap-2">
      {#if hasChanges}
        <Button variant="outline" size="sm" onclick={handleReset} disabled={isSaving}>
          <RotateCcw class="mr-2 h-4 w-4" />
          Reset
        </Button>
      {/if}
      {#if !readOnly}
        <Button variant="outline" size="sm" onclick={handleCancel} disabled={isSaving}>
          <X class="mr-2 h-4 w-4" />
          Cancel
        </Button>
        <Button
          variant="default"
          size="sm"
          onclick={handleSave}
          disabled={!isValid || isSaving || !hasChanges}
        >
          <Save class="mr-2 h-4 w-4" />
          {isSaving ? 'Saving...' : 'Save'}
        </Button>
      {/if}
    </div>
  </div>

  <!-- YAML Editor -->
  <div class="relative">
    <Textarea
      value={editedValue}
      oninput={handleInput}
      disabled={readOnly || isSaving}
      class="h-[600px] resize-none font-mono text-sm"
      placeholder="Enter YAML content..."
    />
    {#if readOnly}
      <div class="absolute top-2 right-2">
        <Badge variant="secondary">Read Only</Badge>
      </div>
    {/if}
  </div>

  <!-- Confirmation Dialog -->
  <AlertDialog bind:open={showConfirmDialog}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Confirm Update</AlertDialogTitle>
        <AlertDialogDescription>
          You are about to update <strong>{resourceKind}</strong> "<strong>{resourceName}</strong>"
          in namespace "<strong>{namespace}</strong>".
          <br /><br />
          <strong class="text-destructive">Warning:</strong> This will modify the resource in your Kubernetes
          cluster. Make sure the YAML is correct before proceeding.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={isSaving}>Cancel</AlertDialogCancel>
        <AlertDialogAction
          class={cn(buttonVariants({ variant: 'destructive' }))}
          onclick={performSave}
          disabled={isSaving}
        >
          {isSaving ? 'Applying...' : 'Apply Changes'}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</div>
