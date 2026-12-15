<script lang="ts">
  import FaEye from '~icons/fa6-solid/eye';
  import FaPenToSquare from '~icons/fa6-solid/pen-to-square';
  import FaTrash from '~icons/fa6-solid/trash';
  import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
  } from '$lib/components/ui/table';
  import { Button } from '$lib/components/ui/button';
  import { formatDate } from '$lib/domains/shared/utils/dateTime';
  import type { TrainingData } from '../../types/index.js';

  interface Props {
    data: TrainingData[];
    onView?: (data: TrainingData) => void;
    onEdit?: (data: TrainingData) => void;
    onDelete?: (data: TrainingData) => void;
  }

  let { data, onView, onEdit, onDelete }: Props = $props();
</script>

<div class="rounded-md border">
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Name</TableHead>
        <TableHead>Type</TableHead>
        <TableHead>Created</TableHead>
        <TableHead>Updated</TableHead>
        <TableHead class="text-right">Actions</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {#if data.length === 0}
        <TableRow>
          <TableCell colspan={5} class="py-8 text-center text-muted-foreground">
            No training data found
          </TableCell>
        </TableRow>
      {:else}
        {#each data as item}
          <TableRow>
            <TableCell class="font-medium">{item.name}</TableCell>
            <TableCell>
              <span class="rounded bg-muted px-2 py-1 text-xs">{item.type}</span>
            </TableCell>
            <TableCell>{formatDate(item.created_at)}</TableCell>
            <TableCell>{formatDate(item.updated_at)}</TableCell>
            <TableCell class="text-right">
              <div class="flex items-center justify-end gap-2">
                {#if onView}
                  <Button variant="ghost" size="sm" onclick={() => onView(item)}>
                    <FaEye class="h-4 w-4" />
                  </Button>
                {/if}
                {#if onEdit}
                  <Button variant="ghost" size="sm" onclick={() => onEdit(item)}>
                    <FaPenToSquare class="h-4 w-4" />
                  </Button>
                {/if}
                {#if onDelete}
                  <Button variant="ghost" size="sm" onclick={() => onDelete(item)}>
                    <FaTrash class="h-4 w-4" />
                  </Button>
                {/if}
              </div>
            </TableCell>
          </TableRow>
        {/each}
      {/if}
    </TableBody>
  </Table>
</div>
