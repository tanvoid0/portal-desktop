<script lang="ts">
  import { untrack } from 'svelte';
  import FaArrowLeft from '~icons/fa6-solid/arrow-left';
  import FaCheck from '~icons/fa6-solid/check';
  import FaXmark from '~icons/fa6-solid/xmark';
  import FaPenToSquare from '~icons/fa6-solid/pen-to-square';
  import FaTrash from '~icons/fa6-solid/trash';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
  } from '$lib/components/ui/alert-dialog';
  import ProviderModelSelector from '../ProviderModelSelector.svelte';
  import type { Conversation } from '../../types/index.js';

  interface Props {
    conversation: Conversation;
    selectedModel?: string | null;
    selectedBackendProvider?: string | null;
    onTitleChange?: (title: string) => void;
    onDelete?: () => void;
    onBack?: () => void;
    onModelChange?: (model: string) => void;
  }

  let {
    conversation,
    selectedModel = $bindable<string | null>(null),
    selectedBackendProvider = $bindable<string | null>(null),
    onTitleChange,
    onDelete,
    onBack,
    onModelChange,
  }: Props = $props();

  let selectedProvider = $state(untrack(() => conversation.provider));

  let isEditing = $state(false);
  let editedTitle = $state(untrack(() => conversation.title));

  function handleSave() {
    if (editedTitle.trim() && onTitleChange) {
      onTitleChange(editedTitle.trim());
    }
    isEditing = false;
  }

  function handleCancel() {
    editedTitle = conversation.title;
    isEditing = false;
  }

  $effect(() => {
    editedTitle = conversation.title;
    selectedProvider = conversation.provider;
  });
</script>

<div class="divider-edge-b divider-edge-full flex items-center gap-4 p-4">
  {#if onBack}
    <Button variant="ghost" size="sm" onclick={onBack}>
      <FaArrowLeft class="mr-2 h-4 w-4" />
      Back
    </Button>
  {/if}
  <div class="flex-1">
    {#if isEditing}
      <div class="flex items-center gap-2">
        <Input
          bind:value={editedTitle}
          class="flex-1"
          onkeydown={(e) => {
            if (e.key === 'Enter') handleSave();
            if (e.key === 'Escape') handleCancel();
          }}
        />
        <Button variant="ghost" size="sm" onclick={handleSave}>
          <FaCheck class="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="sm" onclick={handleCancel}>
          <FaXmark class="h-4 w-4" />
        </Button>
      </div>
    {:else}
      <div class="flex items-center gap-2">
        <h2 class="text-lg font-semibold">{conversation.title}</h2>
        <Button variant="ghost" size="sm" onclick={() => (isEditing = true)}>
          <FaPenToSquare class="h-4 w-4" />
        </Button>
      </div>
    {/if}
  </div>
  <div class="flex items-center gap-2">
    <ProviderModelSelector
      bind:selectedProvider
      bind:selectedBackendProvider
      bind:selectedModel
      {onModelChange}
      modelSelectClass="w-[220px]"
    />
  </div>
  {#if onDelete}
    <AlertDialog>
      <AlertDialogTrigger>
        <Button variant="destructive" size="sm">
          <FaTrash class="mr-2 h-4 w-4" />
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Conversation</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete "{conversation.title}"? This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onclick={onDelete}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  {/if}
</div>
