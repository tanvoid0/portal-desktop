<!--
  Backup tab: the env backup is one half of "keep a copy of this project"; the other half, a
  whole-folder copy on an external drive, lives on Projects > Sync > External drive. This is
  the signpost, so the word "Backup" leads to it.
-->

<script lang="ts">
  import { goto } from '$app/navigation';
  import { Button } from '$lib/components/ui/button';
  import DesktopOnly from '$lib/components/desktop-only.svelte';
  import SettingsSection from '$lib/domains/settings/components/shared/SettingsSection.svelte';
  import { syncAll } from '../state/syncAll.svelte';
  import HardDrive from '~icons/fa6-solid/hard-drive';

  function openDriveCopy() {
    // The sync page keeps its tab in a module singleton, so choose it before arriving.
    syncAll.tab = 'drive';
    void goto('/projects/sync');
  }
</script>

<DesktopOnly
  command="drive_sync_status"
  what="Copy to an external drive"
  why="It reads and writes the drives attached to the computer Portal runs on."
>
  <SettingsSection
    title="Copy this project to a drive"
    description="Keep a whole copy of the project folder on an external drive. Choose the drive and tick this project on the External drive tab of Sync."
    icon={HardDrive}
  >
    <Button variant="outline" onclick={openDriveCopy}>
      <HardDrive class="mr-2 h-4 w-4" /> Open drive copy
    </Button>
  </SettingsSection>
</DesktopOnly>
