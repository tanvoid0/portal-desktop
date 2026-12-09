<script lang="ts">
  import AISessionCard from '$lib/domains/ai/components/shared/AISessionCard.svelte';
  import ContextMenuList from '$lib/components/menu/ContextMenuList.svelte';
  import { copyText } from '$lib/domains/shared/utils/clipboard';
  import { PORTAL_PROVIDER, sessionPath } from '$lib/config/agents-tabs';
  import type { SessionCardBadge } from '$lib/domains/ai/components/shared/AISessionCard.svelte';
  import { openCoderSession } from '../utils/launch';
  import { buildCoderThreadMenu } from '../utils/threadMenu';
  import type { CoderThread } from '../types.js';

  interface Props {
    thread: CoderThread;
    onClick?: () => void;
    onDelete?: (thread: CoderThread) => void;
    isActive?: boolean;
    isRunning?: boolean;
    queuedCount?: number;
    subAgentRunning?: number;
    hideProject?: boolean;
    /** Provider-specific badges, e.g. "Needs approval". */
    extraBadges?: SessionCardBadge[];
    /** Menu action for the workspace; undefined = open it in Portal's Coder, null = omit. */
    onLaunchWorkspace?: ((thread: CoderThread) => void) | null;
    starred?: boolean;
    onToggleStar?: (thread: CoderThread) => void;
  }

  let {
    thread,
    onClick,
    onDelete,
    isActive = false,
    isRunning = false,
    queuedCount = 0,
    subAgentRunning = 0,
    hideProject = false,
    extraBadges = [],
    onLaunchWorkspace,
    starred = false,
    onToggleStar,
  }: Props = $props();

  const messageCount = $derived(
    thread.message_count ??
      thread.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length
  );

  const inlineBadges = $derived.by(() => {
    const badges: SessionCardBadge[] = [];
    if (starred) badges.push({ label: '★', variant: 'secondary' });
    if (thread.thread_kind === 'coordinator') {
      badges.push({ label: 'Coordinator', variant: 'secondary' });
    }
    return badges;
  });

  const trailingBadges = $derived.by(() => {
    const badges: SessionCardBadge[] = [...extraBadges];
    if (subAgentRunning > 0) {
      badges.push({
        label: `${subAgentRunning} agent${subAgentRunning === 1 ? '' : 's'}`,
        variant: 'outline',
        class: 'border-purple-500/30 text-purple-600 dark:text-purple-400',
      });
    }
    if (isRunning) {
      badges.push({
        label: 'Active',
        variant: 'outline',
        class: 'border-primary/30 text-primary',
      });
    }
    return badges;
  });
</script>

<ContextMenuList
  items={buildCoderThreadMenu(thread, {
    onOpen: onClick ? () => onClick() : undefined,
    starred,
    onToggleStar,
    onCopyReference: () => copyText(String(thread.id), 'Session ID copied'),
    onCopyLink: () =>
      copyText(sessionPath(thread.provider ?? PORTAL_PROVIDER, thread.id), 'Session link copied'),
    onLaunchWorkspace:
      thread.workspace_root && onLaunchWorkspace !== null
        ? () =>
            onLaunchWorkspace
              ? onLaunchWorkspace(thread)
              : openCoderSession({
                  workspaceRoot: thread.workspace_root,
                  projectId: thread.project_id?.toString(),
                })
        : undefined,
    onDelete,
  })}
>
  {#snippet trigger(menuProps)}
    <AISessionCard
      {...menuProps}
      title={thread.title}
      {isActive}
      {isRunning}
      {queuedCount}
      updatedAt={thread.updated_at}
      {messageCount}
      subtitle={hideProject ? null : thread.workspace_root || null}
      {inlineBadges}
      {trailingBadges}
      deleteTitle="Delete session"
      {onClick}
      onDelete={onDelete ? () => onDelete(thread) : undefined}
    />
  {/snippet}
</ContextMenuList>
