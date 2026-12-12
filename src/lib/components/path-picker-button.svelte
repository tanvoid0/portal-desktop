<!--
	Browse for a folder or a file on this PC.

	ADR-0001 Part 3 §3, the "Pick a folder or file" row: the desktop window opens
	the native dialog; a browser has none, so this asks for the path instead. The
	path is on this PC either way — the page runs beside the backend — which is
	why a field is the honest answer and not a file upload.

	Screens that already show a path field next to their Browse button do not
	need this: they hide the button on `host.has('pickPath')` and the field is
	already there. This is for the ones where the button *is* the only way in.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui/button';
  import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
  } from '$lib/components/ui/dialog';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { host } from '$lib/host';

  interface Props {
    /** Called with the chosen path. Not called when the user backs out. */
    onPick: (path: string) => void;
    /** Pick a file rather than a folder. */
    file?: boolean;
    /** Where the native dialog opens, and the placeholder for the field. */
    defaultPath?: string;
    /** The native dialog's title, and the prompt's. */
    title?: string;
    disabled?: boolean;
    variant?: 'default' | 'outline' | 'ghost' | 'secondary';
    size?: 'default' | 'sm' | 'lg' | 'icon';
    class?: string;
    /** The button's label. An icon-only button should still carry a `title`. */
    children?: Snippet<[]>;
  }

  let {
    onPick,
    file = false,
    defaultPath,
    title,
    disabled = false,
    variant = 'outline',
    size = 'default',
    class: className,
    children,
  }: Props = $props();

  const what = $derived(file ? 'file' : 'folder');
  const heading = $derived(title ?? `Choose a ${what}`);

  let prompting = $state(false);
  let typed = $state('');

  async function browse() {
    if (!host.has('pickPath')) {
      typed = defaultPath ?? '';
      prompting = true;
      return;
    }
    const picked = file
      ? await host.pickFile({ title, defaultPath })
      : await host.pickFolder({ title, defaultPath });
    if (picked) onPick(picked);
  }

  /** Start the same pick the button starts, for a second control that offers it
   *  (an empty state's call to action, say). Reach it with `bind:this`. */
  export function pick(): void {
    void browse();
  }

  function confirm() {
    const path = typed.trim();
    if (!path) return;
    prompting = false;
    onPick(path);
  }
</script>

<Button {variant} {size} {disabled} title={heading} class={className} onclick={browse}>
  {@render children?.()}
</Button>

<Dialog bind:open={prompting}>
  <DialogContent class="sm:max-w-md">
    <DialogHeader>
      <DialogTitle>{heading}</DialogTitle>
      <DialogDescription>
        This page has no file dialog, so type the {what}'s path as it is on the computer running
        Portal.
      </DialogDescription>
    </DialogHeader>
    <div class="space-y-2">
      <Label for="path-picker-input">Path</Label>
      <Input
        id="path-picker-input"
        bind:value={typed}
        class="font-mono"
        placeholder={defaultPath ?? (file ? 'C:\\projects\\app\\.env' : 'C:\\projects\\app')}
        onkeydown={(e) => e.key === 'Enter' && confirm()}
      />
    </div>
    <DialogFooter>
      <Button variant="ghost" onclick={() => (prompting = false)}>Cancel</Button>
      <Button onclick={confirm} disabled={!typed.trim()}>Use this {what}</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
