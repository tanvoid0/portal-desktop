<!--
	Credentials Page
-->

<script lang="ts">
  import { CredentialVault } from '$lib/domains/credentials';
  import DesktopOnly from '$lib/components/desktop-only.svelte';
</script>

<svelte:head>
  <title>Credentials - Portal Desktop</title>
</svelte:head>

<DesktopOnly
  command="vault_status"
  what="The credential vault"
  why="The master key never leaves the computer Portal runs on, so the vault opens in the Portal window only."
>
  <CredentialVault />
</DesktopOnly>
