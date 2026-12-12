<script lang="ts">
  import VaultSettings from '$lib/domains/credentials/components/VaultSettings.svelte';
  import EnvBackupSection from '$lib/domains/projects/components/EnvBackupSection.svelte';
  import DesktopOnly from '$lib/components/desktop-only.svelte';
</script>

<svelte:head>
  <title>Vault - Portal Desktop</title>
</svelte:head>

<div class="space-y-6">
  <DesktopOnly
    command="vault_status"
    what="The vault"
    why="The master key never leaves the computer Portal runs on, so the vault opens in the Portal window only."
  >
    <VaultSettings />
    <EnvBackupSection />
  </DesktopOnly>
</div>
