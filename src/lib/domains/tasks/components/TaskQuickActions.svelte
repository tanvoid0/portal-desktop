<script lang="ts">
  import FaArrowRight from '~icons/fa6-solid/arrow-right';
  import FaPlus from '~icons/fa6-solid/plus';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';
  import { toastActions } from '$lib/utils/toast';
  import { taskActions } from '../stores/taskStore';
  import { moveToNextLabel } from '../utils/taskStatus';
  import type { Task } from '../types';

  interface Props {
    task: Task;
    /** Bound to SubtaskList's inline add form. */
    showAddSubtask?: boolean;
  }

  let { task, showAddSubtask = $bindable(false) }: Props = $props();

  // taskActions announces the move (with an Undo); only a failure is reported here.
  async function moveToNextStatus() {
    try {
      await taskActions.toggleTaskStatus(task.id);
    } catch (err) {
      toastActions.error(
        'Failed to update status',
        err instanceof Error ? err.message : 'An unexpected error occurred'
      );
    }
  }
</script>

<Card>
  <CardHeader>
    <CardTitle class="text-lg">Quick Actions</CardTitle>
  </CardHeader>
  <CardContent class="space-y-2">
    <Button variant="outline" onclick={moveToNextStatus} class="w-full justify-start">
      <FaArrowRight class="mr-2 h-4 w-4" />
      {moveToNextLabel(task.status)}
    </Button>

    {#if !task.parentId}
      <Button
        variant="outline"
        onclick={() => (showAddSubtask = !showAddSubtask)}
        class="w-full justify-start"
      >
        <FaPlus class="mr-2 h-4 w-4" />
        {showAddSubtask ? 'Cancel Add Subtask' : 'Add Subtask'}
      </Button>
    {/if}
  </CardContent>
</Card>
