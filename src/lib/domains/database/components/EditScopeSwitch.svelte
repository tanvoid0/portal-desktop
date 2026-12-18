<script lang="ts">
  import { createMutation, useQueryClient } from '@tanstack/svelte-query';
  import { Badge } from '$lib/components/ui/badge';
  import { Label } from '$lib/components/ui/label';
  import { Switch } from '$lib/components/ui/switch';
  import { toast } from '$lib/utils/toast';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { setEditable } from '../api/databaseApi';
  import type { DbSource } from '../generated';

  interface Props {
    sourceId: string;
    /** The backend scope key: a Mongo database, `<db>/system.*`, or a Redis index. */
    scope: string;
    /** What the switch enables, e.g. "database app" or "db4". */
    target: string;
    checked: boolean;
  }
  const uid = $props.id();
  const { sourceId, scope, target, checked }: Props = $props();

  const client = useQueryClient();
  const toggle = createMutation(() => ({
    mutationFn: (on: boolean) => setEditable(sourceId, on, scope),
    // Follow the switch at once (QA-389): the source list takes seconds to refetch, and the pane
    // derives its Save / Delete from it. Refetch in the background, without holding the switch.
    onSuccess: (_r: unknown, on: boolean) => {
      client.setQueryData<DbSource[]>(queryKeys.database.sources, (list) =>
        list?.map((s) =>
          s.id === sourceId
            ? {
                ...s,
                editableScopes: on
                  ? [...new Set([...s.editableScopes, scope])]
                  : s.editableScopes.filter((x) => x !== scope),
              }
            : s
        )
      );
      void client.invalidateQueries({ queryKey: queryKeys.database.sources });
    },
    onError: (e: unknown) => toast.error('Could not toggle editing', String(e)),
  }));
</script>

<div class="flex items-center gap-2 text-xs text-muted-foreground">
  <Switch
    id="{uid}-edit"
    {checked}
    onCheckedChange={(v) => toggle.mutate(v)}
    disabled={toggle.isPending}
    aria-label="Enable editing for {target}"
    class="shrink-0"
  />
  <Label for="{uid}-edit" class="text-xs font-normal">Enable editing for {target}</Label>
  {#if checked}
    <Badge variant="secondary" class="text-[10px] font-normal">Editing on</Badge>
  {/if}
</div>
