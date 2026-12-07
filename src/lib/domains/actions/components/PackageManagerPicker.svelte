<!-- "Runs with" control: which package manager this project's Actions use (Auto = the detected one). -->
<script lang="ts">
  import { Label } from '$lib/components/ui/label';
  import Select from '$lib/components/ui/select.svelte';
  import {
    PACKAGE_MANAGER_CHOICES,
    autoPackageManagerLabel,
    isJsPackageManager,
    normalizePackageManagerOverride,
  } from '$lib/domains/projects/utils/packageManager';

  interface Props {
    /** The project's pinned manager; null/absent = auto. */
    pinned: string | null | undefined;
    /** What detection found, shown on the Auto option; null = nothing, undefined = unknown. */
    detected: string | null | undefined;
    disabled?: boolean;
    /** Resolves true when the change was saved; false puts the control back. */
    onChange: (packageManager: string | null) => Promise<boolean>;
  }

  let { pinned, detected, disabled = false, onChange }: Props = $props();

  const AUTO = 'auto';
  const value = $derived(normalizePackageManagerOverride(pinned) ?? AUTO);
  const options = $derived.by(() => {
    const auto = { value: AUTO, label: autoPackageManagerLabel(detected) };
    if (detected === null || isJsPackageManager(detected)) {
      return [auto, ...PACKAGE_MANAGER_CHOICES.map((pm) => ({ value: pm, label: pm }))];
    }
    // A pin left on a non-JS project does nothing: say so, and only offer to clear it.
    // While detection is unknown, offer the same but claim nothing about the pin.
    if (value === AUTO) return [auto];
    return [auto, { value, label: detected ? `${value} (not used)` : value }];
  });

  // The select keeps what the user picked; remounting it re-reads `value`
  // when the save failed.
  let syncKey = $state(0);

  async function pick(next: string) {
    if (next === value) return;
    if (!(await onChange(next === AUTO ? null : next))) syncKey++;
  }
</script>

<div class="flex flex-wrap items-center gap-2">
  <Label for="actions-package-manager" class="text-sm text-muted-foreground">Runs with</Label>
  {#key syncKey}
    <Select
      id="actions-package-manager"
      class="w-full min-w-40 sm:w-56"
      {options}
      {value}
      {disabled}
      onValueChange={(next) => void pick(next)}
    />
  {/key}
</div>
