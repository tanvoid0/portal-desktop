<script lang="ts">
  import { untrack } from 'svelte';
  import FaPlus from '~icons/fa6-solid/plus';
  import FaXmark from '~icons/fa6-solid/xmark';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Label } from '$lib/components/ui/label';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';
  import { Badge } from '$lib/components/ui/badge';
  import { Separator } from '$lib/components/ui/separator';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { documentActions } from '../stores/documentStore';
  import { toastActions } from '$lib/utils/toast';
  import type { Document } from '../types';

  interface Props {
    document?: Document | null;
    onSave?: (doc: Document) => void;
    onCancel?: () => void;
    initialTitle?: string;
    initialContent?: string;
  }

  let { document, onSave, onCancel, initialTitle, initialContent }: Props = $props();

  // Form drafts, seeded once from the props: a new prop value must not overwrite typing.
  const initial = untrack(() => document);
  let title = $state(initial?.title || untrack(() => initialTitle) || '');
  let content = $state(initial?.content || untrack(() => initialContent) || '');
  let contentDraft = $state(initial?.contentDraft || '');
  let isArchived = $state(initial?.isArchived || false);
  let tags = $state<string[]>(initial?.tags || []);
  const isDraft = $state(initial?.isDraft || false);

  // UI state
  let isSaving = $state(false);
  let newTag = $state('');
  let autoSaveError = $state<string | null>(null);
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

  const isCreateMode = $derived(!document);

  // Auto-save draft
  function startAutoSave() {
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
    }
    autoSaveTimer = setTimeout(async () => {
      if (!isCreateMode && document) {
        try {
          await documentActions.updateDraft(document.id, contentDraft || content);
          autoSaveError = null;
        } catch (error) {
          console.error('Auto-save failed:', error);
          autoSaveError = error instanceof Error ? error.message : String(error);
        }
      }
    }, 2000);
  }

  function addTag() {
    if (newTag.trim() && !tags.includes(newTag.trim())) {
      tags = [...tags, newTag.trim()];
      newTag = '';
    }
  }

  function removeTag(tagToRemove: string) {
    tags = tags.filter((tag) => tag !== tagToRemove);
  }

  async function handleSave() {
    if (!title.trim()) {
      toastActions.error('Document title is required');
      return;
    }

    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    try {
      isSaving = true;
      let savedDoc: Document;

      if (isCreateMode) {
        savedDoc = await documentActions.createDocument(title.trim(), content, tags, isArchived);
        toastActions.success('Document created successfully');
      } else {
        savedDoc = await documentActions.saveDocument(
          document!.id,
          title.trim(),
          content,
          tags,
          isArchived
        );
        toastActions.success('Document saved successfully');
      }

      onSave?.(savedDoc);
    } catch (error) {
      toastActions.error(
        `Failed to ${isCreateMode ? 'create' : 'save'} document`,
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      isSaving = false;
    }
  }

  $effect(() => () => {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
  });
</script>

<Card class="mx-auto max-w-4xl">
  {#if !isCreateMode}
    <CardHeader>
      <CardTitle>Edit Document</CardTitle>
    </CardHeader>
  {/if}
  <CardContent class="space-y-6">
    <!-- Title -->
    <div class="space-y-2">
      <Label for="title">Title *</Label>
      <Input id="title" bind:value={title} placeholder="Enter document title..." />
    </div>

    <!-- Archived Toggle (edit only; a new document is never born archived) -->
    {#if !isCreateMode}
      <div class="flex items-center space-x-2">
        <Checkbox id="isArchived" bind:checked={isArchived} />
        <Label for="isArchived" class="cursor-pointer">Archived (soft delete)</Label>
      </div>
    {/if}

    <!-- Content -->
    <div class="space-y-2">
      <Label for="content">Content</Label>
      <Textarea
        id="content"
        bind:value={content}
        placeholder="Enter document content (Markdown supported)..."
        rows={15}
        oninput={() => {
          contentDraft = content;
          startAutoSave();
        }}
      />
      {#if autoSaveError}
        <p class="text-xs text-destructive" role="status">
          Draft auto-save failed: {autoSaveError}. Use Save Document to keep your edits.
        </p>
      {:else if isDraft}
        <p class="text-xs text-muted-foreground">Draft saved</p>
      {/if}
    </div>

    <!-- Tags -->
    <div class="space-y-2">
      <Label>Tags</Label>
      <div class="flex gap-2">
        <Input
          placeholder="Add a tag..."
          bind:value={newTag}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTag();
            }
          }}
        />
        <Button type="button" variant="outline" onclick={addTag}>
          <FaPlus class="h-4 w-4" />
        </Button>
      </div>
      {#if tags.length > 0}
        <div class="flex flex-wrap gap-2">
          {#each tags as tag}
            <Badge variant="secondary" class="flex items-center gap-1">
              {tag}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onclick={() => removeTag(tag)}
                class="h-4 w-4 p-0"
              >
                <FaXmark class="h-3 w-3" />
              </Button>
            </Badge>
          {/each}
        </div>
      {/if}
    </div>

    <Separator />

    <!-- Actions -->
    <div class="flex justify-end gap-3">
      <Button variant="outline" onclick={onCancel} disabled={isSaving}>Cancel</Button>
      <Button onclick={handleSave} disabled={isSaving}>
        {isCreateMode ? 'Create Document' : 'Save Document'}
      </Button>
    </div>
  </CardContent>
</Card>
