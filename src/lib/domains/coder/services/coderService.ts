import { invoke } from '@tauri-apps/api/core';
import { generateId } from '$lib/domains/shared/utils';
import { invokeClient } from '$lib/utils/invokeClient';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { ContextUsage, LlmUsage } from '$lib/domains/ai/types/index.js';
import type { RevertResult } from '../generated';
import type {
  ChatMessage,
  CoderDoneEvent,
  CoderSubAgent,
  CoderThread,
  CoderThreadKind,
  CoderThreadSummary,
  FileChange,
  GitDiffStats,
  GitFileChange,
  GitCommitDraft,
  MultitaskCancelRequest,
  MultitaskCleanupRequest,
  MultitaskSpawnRequest,
  PendingApproval,
  CoderAgentMode,
  PermissionMode,
  PermissionRule,
  ThreadTitleEvent,
} from '../types.js';

/** A file's bytes as base64, which is how they cross to the command. */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Thin wrapper over the `coder_*` Tauri commands. The agent loop, tool
 * execution, and permission gating all live in Rust; this only marshals calls.
 */
export class CoderService {
  createThread(
    workspaceRoot: string,
    model?: string,
    llmProvider?: string,
    threadKind?: CoderThreadKind | null,
    projectId?: number | null
  ): Promise<CoderThread> {
    return invoke<CoderThread>('coder_create_thread', {
      workspaceRoot,
      model: model ?? null,
      llmProvider: llmProvider ?? null,
      threadKind: threadKind ?? null,
      projectId: projectId ?? null,
    });
  }

  listThreads(): Promise<CoderThread[]> {
    return invoke<CoderThread[]>('coder_list_threads');
  }

  listThreadSummaries(): Promise<CoderThreadSummary[]> {
    return invoke<CoderThreadSummary[]>('coder_list_thread_summaries');
  }

  getThread(threadId: string): Promise<CoderThread | null> {
    return invoke<CoderThread | null>('coder_get_thread', { threadId });
  }

  deleteThread(threadId: string): Promise<boolean> {
    return invoke<boolean>('coder_delete_thread', { threadId });
  }

  updateThreadModel(
    threadId: string,
    model: string | null,
    llmProvider?: string | null
  ): Promise<void> {
    return invoke<void>('coder_update_thread_model', {
      threadId,
      model,
      llmProvider: llmProvider ?? null,
    });
  }

  setThreadKind(threadId: string, threadKind: CoderThreadKind): Promise<void> {
    return invoke<void>('coder_set_thread_kind', { threadId, threadKind });
  }

  // Every write carries a fresh `command_id` (the hub dedups on it), so a user retry after
  // an error is a new command. Writes still answer in the legacy shape: Ok, or the
  // rejection code as the error string (`already_resolved`...).

  /** Send a user message and start a background run. */
  send(threadId: string, message: string): Promise<void> {
    return invoke<void>('coder_send', { threadId, message, commandId: generateId() });
  }

  /** Drop a message still waiting in the hub's queue. */
  removeQueued(threadId: string, queueId: string): Promise<void> {
    return invoke<void>('coder_remove_queued', { threadId, queueId, commandId: generateId() });
  }

  /** Resume a failed run from the current thread state. */
  retry(threadId: string): Promise<void> {
    return invoke<void>('coder_retry', { threadId, commandId: generateId() });
  }

  /** Edit a user message and rerun the agent from that point. */
  editMessage(threadId: string, messageIndex: number, content: string): Promise<void> {
    return invoke<void>('coder_edit_message', {
      threadId,
      messageIndex,
      content,
      commandId: generateId(),
    });
  }

  /** Resolve a pending approval and continue the run. */
  approve(
    threadId: string,
    callId: string,
    approve: boolean,
    remember = false,
    editedPattern?: string
  ): Promise<void> {
    return invoke<void>('coder_approve', {
      threadId,
      callId,
      approve,
      remember,
      editedPattern: editedPattern ?? null,
      commandId: generateId(),
    });
  }

  /** Cancel an in-flight run for a thread. */
  stop(threadId: string): Promise<boolean> {
    return invoke<boolean>('coder_stop', { threadId, commandId: generateId() });
  }

  getMode(): Promise<CoderAgentMode> {
    return invoke<CoderAgentMode>('coder_get_mode');
  }

  setMode(mode: CoderAgentMode): Promise<void> {
    return invoke<void>('coder_set_mode', { mode });
  }

  getPermissionMode(): Promise<PermissionMode> {
    return invoke<PermissionMode>('coder_get_permission_mode');
  }

  setPermissionMode(mode: PermissionMode): Promise<void> {
    return invoke<void>('coder_set_permission_mode', { mode });
  }

  listRules(): Promise<PermissionRule[]> {
    return invoke<PermissionRule[]>('coder_list_rules');
  }

  addRule(rule: PermissionRule): Promise<void> {
    return invoke<void>('coder_add_rule', { rule });
  }

  removeRule(tool: string, pattern: string): Promise<void> {
    return invoke<void>('coder_remove_rule', { tool, pattern });
  }

  // ---- change review (Cursor-style) ---------------------------------

  listChanges(threadId?: string): Promise<FileChange[]> {
    return invoke<FileChange[]>('coder_list_changes', {
      threadId: threadId ?? null,
    });
  }

  acceptChange(changeId: string): Promise<void> {
    return invoke<void>('coder_accept_change', { changeId });
  }

  rejectChange(changeId: string): Promise<void> {
    return invoke<void>('coder_reject_change', { changeId });
  }

  /** Accept or reject a single hunk; rewrites the file on disk. */
  setHunk(changeId: string, hunkIndex: number, accepted: boolean): Promise<void> {
    return invoke<void>('coder_set_hunk', { changeId, hunkIndex, accepted });
  }

  /** Overwrite the file with manually edited content. */
  modifyChange(changeId: string, content: string): Promise<void> {
    return invoke<void>('coder_modify_change', { changeId, content });
  }

  /** A change was created or updated. */
  onChange(cb: (p: { change: FileChange }) => void): Promise<UnlistenFn> {
    return listen<{ change: FileChange }>('coder://change', (e) => cb(e.payload));
  }

  // ---- live streaming events (emitted during a run) ------------------

  /** A message (assistant or tool) was appended to a thread. */
  onMessage(cb: (p: { thread_id: string; message: ChatMessage }) => void): Promise<UnlistenFn> {
    return listen<{ thread_id: string; message: ChatMessage }>('coder://message', (e) =>
      cb(e.payload)
    );
  }

  /** The run paused awaiting an approval decision. */
  onPending(cb: (p: { thread_id: string; pending: PendingApproval }) => void): Promise<UnlistenFn> {
    return listen<{ thread_id: string; pending: PendingApproval }>('coder://pending', (e) =>
      cb(e.payload)
    );
  }

  /** Thread title updated (fallback or smart). */
  onTitle(cb: (p: ThreadTitleEvent) => void): Promise<UnlistenFn> {
    return listen<ThreadTitleEvent>('coder://title', (e) => cb(e.payload));
  }

  /** Fetch current context usage from agent-platform for a thread. */
  getContextUsage(threadId: string): Promise<ContextUsage | null> {
    return invoke<ContextUsage | null>('coder_get_context_usage', { threadId });
  }

  /** Git branch / working-tree diff stats for a workspace path. */
  getGitDiffStats(workspaceRoot: string): Promise<GitDiffStats> {
    return invoke<GitDiffStats>('coder_get_git_diff_stats', {
      workspaceRoot,
    });
  }

  /**
   * Per-file git working-tree diffs for a workspace path, against the last commit or against
   * where the branch left its base branch.
   */
  listGitChanges(workspaceRoot: string, againstBase = false): Promise<GitFileChange[]> {
    return invoke<GitFileChange[]>('coder_list_git_changes', {
      workspaceRoot,
      againstBase,
    });
  }

  /**
   * Saves a file picked, pasted or dropped on the composer under the app's data folder (never the
   * workspace) and returns the absolute path the prompt names it by.
   */
  async saveAttachment(file: File): Promise<string> {
    return invokeClient.post<string>('coder_save_attachment', {
      name: file.name,
      dataBase64: await readBase64(file),
    });
  }

  /** What changed in the workspace while a turn ran. */
  turnChanges(threadId: string, turn: number): Promise<GitFileChange[]> {
    return invoke<GitFileChange[]>('coder_turn_changes', { threadId, turn });
  }

  /** Put back the files a turn changed; the conversation stays. */
  revertTurn(threadId: string, turn: number): Promise<RevertResult> {
    return invoke<RevertResult>('coder_revert_turn', { threadId, turn });
  }

  /** Review working tree and suggest a commit message (optional AI). */
  prepareGitCommit(workspaceRoot: string, useAi = true): Promise<GitCommitDraft> {
    return invoke<GitCommitDraft>('coder_prepare_git_commit', {
      workspaceRoot,
      useAi,
    });
  }

  /** Stage all changes and commit with the given title and summary. */
  gitCommit(workspaceRoot: string, title: string, summary?: string | null): Promise<string> {
    return invoke<string>('coder_git_commit', {
      workspaceRoot,
      title,
      summary: summary ?? null,
    });
  }

  /** Push the current branch to origin (sets upstream if missing). Never force-pushes. */
  gitPush(workspaceRoot: string): Promise<string> {
    return invoke<string>('coder_git_push', { workspaceRoot });
  }

  /** Context window usage (and the last LLM step's tokens/cost) updated for a thread. */
  onContextUsage(
    cb: (p: { thread_id: string; context_usage: ContextUsage; llm_usage?: LlmUsage | null }) => void
  ): Promise<UnlistenFn> {
    return listen<{
      thread_id: string;
      context_usage: ContextUsage;
      llm_usage?: LlmUsage | null;
    }>('coder://context-usage', (e) => cb(e.payload));
  }

  /** The run finished. */
  onDone(cb: (p: CoderDoneEvent) => void): Promise<UnlistenFn> {
    return listen<CoderDoneEvent>('coder://done', (e) => cb(e.payload));
  }

  /** Run failed with an error. */
  onError(cb: (p: { thread_id: string; error: string }) => void): Promise<UnlistenFn> {
    return listen<{ thread_id: string; error: string }>('coder://error', (e) => cb(e.payload));
  }

  submitCommandResult(threadId: string, callId: string, result: string): Promise<void> {
    return invoke<void>('coder_submit_command_result', {
      threadId,
      callId,
      result,
      commandId: generateId(),
    });
  }

  submitTerminalList(threadId: string, callId: string, listJson: string): Promise<void> {
    return invoke<void>('coder_submit_terminal_list', {
      threadId,
      callId,
      listJson,
      commandId: generateId(),
    });
  }

  multitaskSpawn(request: MultitaskSpawnRequest): Promise<CoderSubAgent[]> {
    return invoke<CoderSubAgent[]>('coder_multitask_spawn', { request });
  }

  listSubAgents(coordinatorThreadId: string): Promise<CoderSubAgent[]> {
    return invoke<CoderSubAgent[]>('coder_multitask_list', { coordinatorThreadId });
  }

  multitaskCancel(request: MultitaskCancelRequest): Promise<CoderSubAgent[]> {
    return invoke<CoderSubAgent[]>('coder_multitask_cancel', { request });
  }

  multitaskCleanup(request: MultitaskCleanupRequest): Promise<CoderSubAgent[]> {
    return invoke<CoderSubAgent[]>('coder_multitask_cleanup', { request });
  }

  onSubAgentStarted(
    cb: (p: { coordinator_id: string; subagent: CoderSubAgent }) => void
  ): Promise<UnlistenFn> {
    return listen<{ coordinator_id: string; subagent: CoderSubAgent }>(
      'coder://subagent-started',
      (e) => cb(e.payload)
    );
  }

  onSubAgentProgress(
    cb: (p: { coordinator_id: string; subagent: CoderSubAgent }) => void
  ): Promise<UnlistenFn> {
    return listen<{ coordinator_id: string; subagent: CoderSubAgent }>(
      'coder://subagent-progress',
      (e) => cb(e.payload)
    );
  }

  onSubAgentFinished(
    cb: (p: { coordinator_id: string; subagent: CoderSubAgent | null }) => void
  ): Promise<UnlistenFn> {
    return listen<{ coordinator_id: string; subagent: CoderSubAgent | null }>(
      'coder://subagent-finished',
      (e) => cb(e.payload)
    );
  }

  onMultitaskComplete(
    cb: (p: { coordinator_id: string; subagents: CoderSubAgent[] }) => void
  ): Promise<UnlistenFn> {
    return listen<{ coordinator_id: string; subagents: CoderSubAgent[] }>(
      'coder://multitask-complete',
      (e) => cb(e.payload)
    );
  }
}

export const coderService = new CoderService();
