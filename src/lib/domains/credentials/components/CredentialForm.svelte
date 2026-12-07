<!--
	Credential Form - Add/edit credential dialog
-->

<script lang="ts">
  import { untrack } from 'svelte';
  import { credentialService } from '../services/credentialService';
  import { logger } from '$lib/domains/shared';
  import { toast } from '$lib/utils/toast';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import type {
    Credential,
    CredentialCreateRequest,
    CredentialUpdateRequest,
    CredentialMetadata,
  } from '../types';
  import { CredentialType } from '../types';
  import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
  } from '$lib/components/ui/dialog';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Textarea } from '$lib/components/ui/textarea';
  import Select from '$lib/components/ui/select.svelte';
  import { Alert, AlertDescription } from '$lib/components/ui/alert';
  import Loader2 from '~icons/fa6-solid/spinner';
  import AlertCircle from '~icons/fa6-solid/circle-exclamation';
  import CredentialDatabaseFields from './CredentialDatabaseFields.svelte';
  import CredentialTagsInput from './CredentialTagsInput.svelte';

  interface Props {
    credential?: Credential | null;
    /** Prefills name/value when creating — e.g. "Create shared credential from this .env value". */
    initialName?: string;
    initialValue?: string;
    onSave?: (credential: Credential) => void;
    onClose?: () => void;
  }

  const { credential, initialName = '', initialValue = '', onSave, onClose }: Props = $props();

  let loading = $state(false);
  let error = $state<string | null>(null);
  let validationErrors = $state<string[]>([]);

  // Form drafts, seeded once from the props; the effect below re-seeds on a new credential.
  const initial = untrack(() => credential);
  let name = $state(initial?.name || untrack(() => initialName));
  let type = $state<CredentialType>(initial?.type || CredentialType.OTHER);
  let description = $state(initial?.description || '');
  let value = $state(untrack(() => initialValue));
  let tags = $state<string[]>(initial?.tags || []);
  let expiresAt = $state<string>('');
  let metadata = $state<Partial<CredentialMetadata>>({});

  // Empty inputs would otherwise persist as ''/null and shadow real values.
  const cleanMetadata = $derived.by(() => {
    const entries = Object.entries(metadata).filter(([, v]) => v !== '' && v != null);
    return entries.length > 0
      ? (Object.fromEntries(entries) as Partial<CredentialMetadata>)
      : undefined;
  });

  // Credential type options
  const credentialTypes: {
    value: CredentialType;
    label: string;
    icon: string;
  }[] = [
    { value: CredentialType.SSH_KEY, label: 'SSH Key', icon: '🔑' },
    { value: CredentialType.API_TOKEN, label: 'API Token', icon: '🎫' },
    {
      value: CredentialType.ENV_VAR,
      label: 'Environment Variable',
      icon: '🌍',
    },
    { value: CredentialType.DATABASE, label: 'Database', icon: '🗄️' },
    {
      value: CredentialType.CLOUD_PROVIDER,
      label: 'Cloud Provider',
      icon: '☁️',
    },
    { value: CredentialType.REGISTRY, label: 'Registry', icon: '📦' },
    { value: CredentialType.OTHER, label: 'Other', icon: '🔐' },
  ];

  // Initialize form with credential data
  $effect(() => {
    if (credential) {
      name = credential.name;
      type = credential.type;
      description = credential.description || '';
      tags = [...credential.tags];
      expiresAt = credential.expiresAt ? credential.expiresAt.toISOString().split('T')[0] : '';
      metadata = { ...credential.metadata };
    }
  });

  async function handleSubmit() {
    // Validate form
    validationErrors = [];

    if (!name.trim()) {
      validationErrors.push('Name is required');
    }

    if (!credential && !value.trim()) {
      validationErrors.push('Value is required');
    }

    if (expiresAt && new Date(expiresAt) < new Date()) {
      validationErrors.push('Expiration date must be in the future');
    }

    if (validationErrors.length > 0) {
      return;
    }

    try {
      loading = true;
      error = null;

      // onSave closes the form, which nulls the `credential` prop: read the id first.
      const credentialId = credential?.id;
      if (credentialId) {
        // Update existing credential
        logger.info('Updating credential', {
          context: 'CredentialForm',
          data: { credentialId },
        });

        const updateRequest: CredentialUpdateRequest = {
          name: name.trim(),
          description: description.trim() || undefined,
          tags: tags,
          // empty = keep the existing secret (backend only re-encrypts when a value is sent)
          value: value.trim() || undefined,
          expiresAt: expiresAt ? new Date(expiresAt) : undefined,
          metadata: cleanMetadata,
        };

        const updatedCredential = await credentialService.updateCredential(
          credentialId,
          updateRequest
        );
        onSave?.(updatedCredential);

        logger.info('Credential updated successfully', {
          context: 'CredentialForm',
          data: { credentialId },
        });
      } else {
        // Create new credential
        logger.info('Creating credential', {
          context: 'CredentialForm',
          data: { name, type },
        });

        const createRequest: CredentialCreateRequest = {
          name: name.trim(),
          type,
          description: description.trim() || undefined,
          tags,
          value: value.trim(),
          expiresAt: expiresAt ? new Date(expiresAt) : undefined,
          metadata: cleanMetadata,
        };

        const newCredential = await credentialService.createCredential(createRequest);
        onSave?.(newCredential);

        logger.info('Credential created successfully', {
          context: 'CredentialForm',
          data: { credentialId: newCredential.id },
        });
      }
    } catch (err) {
      logger.error('Failed to save credential', {
        context: 'CredentialForm',
        error: err,
        data: { name, type },
      });
      error = getErrorMessage(err, 'Failed to save credential');
      toast.error(error);
    } finally {
      loading = false;
    }
  }
</script>

<Dialog open={true} onOpenChange={(open) => !open && onClose?.()}>
  <DialogContent class="sm:max-w-md">
    <DialogHeader>
      <DialogTitle>
        {credential ? 'Edit Credential' : 'Add New Credential'}
      </DialogTitle>
      <DialogDescription>
        {credential ? 'Update the credential details' : 'Add a new credential to your vault'}
      </DialogDescription>
    </DialogHeader>

    <div class="space-y-4">
      <!-- Name -->
      <div class="space-y-2">
        <Label for="name">Name *</Label>
        <Input
          id="name"
          placeholder="e.g., GitHub API Token"
          bind:value={name}
          disabled={loading}
        />
      </div>

      <!-- Type -->
      <div class="space-y-2">
        <Label for="type">Type *</Label>
        <Select
          options={credentialTypes.map((typeOption) => ({
            value: typeOption.value,
            label: `${typeOption.icon} ${typeOption.label}`,
          }))}
          defaultValue={type}
          placeholder="Select credential type"
          onSelect={(value) => (type = value as CredentialType)}
          disabled={loading}
        />
      </div>

      <!-- Description -->
      <div class="space-y-2">
        <Label for="description">Description</Label>
        <Textarea
          id="description"
          placeholder="Optional description"
          bind:value={description}
          disabled={loading}
          rows={2}
        />
      </div>

      {#if type === CredentialType.DATABASE}
        <CredentialDatabaseFields bind:metadata disabled={loading} />
      {/if}

      <!-- Value -->
      <div class="space-y-2">
        <Label for="value">{credential ? 'Value' : 'Value *'}</Label>
        <Textarea
          id="value"
          placeholder={credential
            ? 'Leave empty to keep the current value'
            : 'Enter the credential value'}
          bind:value
          disabled={loading}
          rows={3}
          class="font-mono"
        />
      </div>

      <!-- Tags -->
      <CredentialTagsInput bind:tags disabled={loading} />

      <!-- Expiration Date -->
      <div class="space-y-2">
        <Label for="expiresAt">Expiration Date</Label>
        <Input id="expiresAt" type="date" bind:value={expiresAt} disabled={loading} />
      </div>

      <!-- Validation Errors -->
      {#if validationErrors.length > 0}
        <Alert variant="destructive">
          <AlertCircle class="h-4 w-4" />
          <AlertDescription>
            <ul class="list-inside list-disc">
              {#each validationErrors as validationError (validationError)}
                <li>{validationError}</li>
              {/each}
            </ul>
          </AlertDescription>
        </Alert>
      {/if}

      <!-- Error Alert -->
      {#if error}
        <Alert variant="destructive">
          <AlertCircle class="h-4 w-4" />
          <AlertDescription>
            {error}
          </AlertDescription>
        </Alert>
      {/if}

      <!-- Actions -->
      <div class="flex justify-end gap-2">
        <Button variant="outline" onclick={onClose} disabled={loading}>Cancel</Button>
        <Button onclick={handleSubmit} disabled={loading}>
          {#if loading}
            <Loader2 class="mr-2 h-4 w-4 animate-spin" />
          {/if}
          {credential ? 'Update' : 'Create'}
        </Button>
      </div>
    </div>
  </DialogContent>
</Dialog>
