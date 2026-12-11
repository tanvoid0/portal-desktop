import { invokeClient } from '$lib/utils/invokeClient';
import { generateId } from '$lib/domains/shared/utils';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AcpAgent,
  AcpCheck,
  AgentEvent,
  AgentEventSeq,
  AgentAnalytics,
  AgentFeedPage,
  AgentSessionDetail,
  AgentSessionSummary,
  BackendInfo,
  BackendStatus,
  CustomModel,
} from '../generated';

/** A fresh id per call: the hub dedups on it, so a user's retry after an error is a new call. */
const commandId = generateId;

/** Thin wrapper over the `agents_*` Tauri commands — the backend trait, the
 * process spawn, and the permission-hook relay all live in Rust. */
export const agentsApi = {
  listBackends(): Promise<BackendInfo[]> {
    return invokeClient.post<BackendInfo[]>('agents_list_backends');
  },

  /** Installed, version and signed in for each agent CLI. Runs `--version` and the like, no model call. */
  backendStatus(): Promise<BackendStatus[]> {
    return invokeClient.post<BackendStatus[]>('agents_backend_status');
  },

  /** The model ids the user added to each provider, by provider id. Rejects if the file is damaged. */
  customModels(): Promise<Record<string, CustomModel[]>> {
    return invokeClient.post<Record<string, CustomModel[]>>('agents_custom_models');
  },

  /** Replace one provider's own model ids; answers what was saved (names filled in). */
  setCustomModels(backendId: string, models: CustomModel[]): Promise<CustomModel[]> {
    return invokeClient.post<CustomModel[]>('agents_set_custom_models', { backendId, models });
  },

  /** The agents the user registered by command (Agent Client Protocol). Rejects if the file is damaged. */
  acpAgents(): Promise<AcpAgent[]> {
    return invokeClient.post<AcpAgent[]>('agents_acp_agents');
  },

  /** Replace the whole list; answers what was saved (ids made for new entries). Rejects with plain text. */
  setAcpAgents(agents: AcpAgent[]): Promise<AcpAgent[]> {
    return invokeClient.post<AcpAgent[]>('agents_set_acp_agents', { agents });
  },

  /** Starts one registered agent briefly and says what it offers. No model call; takes 1-20 s. */
  checkAcpAgent(id: string): Promise<AcpCheck> {
    return invokeClient.post<AcpCheck>('agents_check_acp_agent', { id });
  },

  startRun(
    backendId: string,
    cwd: string,
    prompt: string,
    model?: string | null,
    resumeSessionId?: string | null,
    taskId?: string | null,
    permissionMode?: string | null,
    effort?: string | null
  ): Promise<string> {
    return invokeClient.post<string>('agents_start_run', {
      backendId,
      cwd,
      prompt,
      model: model ?? null,
      resumeSessionId: resumeSessionId ?? null,
      taskId: taskId ?? null,
      permissionMode: permissionMode ?? null,
      effort: effort ?? null,
      commandId: commandId(),
    });
  },

  /** Resumes a prior session in place — same row/id, same backend conversation. */
  resumeSession(sessionId: string, text: string): Promise<string> {
    return invokeClient.post<string>('agents_resume_session', {
      runId: sessionId,
      text,
      commandId: commandId(),
    });
  },

  /** Deletes a persisted session + its transcript/event log. Refused while live. */
  deleteSession(sessionId: string): Promise<void> {
    return invokeClient.post<void>('agents_delete_session', { sessionId });
  },

  sendUser(runId: string, text: string): Promise<void> {
    return invokeClient.post<void>('agents_send_user', { runId, text, commandId: commandId() });
  },

  /**
   * A message into the turn that is running, instead of queueing behind it. Only for a provider
   * whose capabilities say `steer`; any other refuses.
   */
  steerUser(runId: string, text: string): Promise<void> {
    return invokeClient.post<void>('agents_steer_user', { runId, text, commandId: commandId() });
  },

  /** Drops a message from the hub's queue; an unknown id is an error. */
  removeQueued(runId: string, queueId: string): Promise<void> {
    return invokeClient.post<void>('agents_remove_queued', {
      runId,
      queueId,
      commandId: commandId(),
    });
  },

  decidePermission(runId: string, requestId: string, allow: boolean): Promise<void> {
    return invokeClient.post<void>('agents_decide_permission', {
      runId,
      requestId,
      allow,
      commandId: commandId(),
    });
  },

  /** Rejects when the live CLI refuses the mode; nothing changes then. */
  setPermissionMode(runId: string, mode: string): Promise<void> {
    return invokeClient.post<void>('agents_set_permission_mode', {
      runId,
      mode,
      commandId: commandId(),
    });
  },

  /** `null` = the provider's default model. Rejects when the live CLI refuses it. */
  setModel(runId: string, model: string | null): Promise<void> {
    return invokeClient.post<void>('agents_set_model', { runId, model, commandId: commandId() });
  },

  /**
   * Moves an idle thread to another backend, same id, messages kept; `null` model = that
   * backend's default. Rejects while a turn runs or waits on an answer, and for `portal`.
   */
  switchProvider(runId: string, backendId: string, model: string | null): Promise<void> {
    return invokeClient.post<void>('agents_switch_provider', {
      runId,
      backendId,
      model,
      commandId: commandId(),
    });
  },

  /** `null` = the provider's default effort. Rejects when the model has no such level. */
  setEffort(runId: string, effort: string | null): Promise<void> {
    return invokeClient.post<void>('agents_set_effort', { runId, effort, commandId: commandId() });
  },

  interrupt(runId: string): Promise<void> {
    return invokeClient.post<void>('agents_interrupt', { runId, commandId: commandId() });
  },

  cancel(runId: string): Promise<void> {
    return invokeClient.post<void>('agents_cancel', { runId });
  },

  /** Ring-buffer snapshot, for a UI that attaches after the run already
   *  started — `{seq, event}` pairs so a late-attach client can tell which
   *  persisted rows it already has. */
  getEvents(runId: string): Promise<AgentEventSeq[]> {
    return invokeClient.post<AgentEventSeq[]>('agents_get_events', { runId });
  },

  /** Run ids with a live backend process right now, so a reloaded
   *  agent tab (`/ai/coder/<backend>`) can reattach instead of showing a blank launcher (QA-127). */
  listRunning(): Promise<string[]> {
    return invokeClient.post<string[]>('agents_list_running');
  },

  /** Live event stream for every run — filter by `run_id` in the callback.
   *  `seq` orders it against the persisted/ring snapshots (`getEvents`/`getSession`). */
  onEvent(
    cb: (p: { run_id: string; seq: number; event: AgentEvent }) => void
  ): Promise<UnlistenFn> {
    return listen<{ run_id: string; seq: number; event: AgentEvent }>('agents://event', (e) =>
      cb(e.payload)
    );
  },

  /** Persisted sessions, most recent first. */
  listSessions(): Promise<AgentSessionSummary[]> {
    return invokeClient.post<AgentSessionSummary[]>('agents_list_sessions');
  },

  /** Cross-session activity feed, newest first. `afterSeq`/`beforeSeq` are `cursor`s
   *  (global insertion order — per-session `seq` restarts at 1). */
  listEvents(opts: {
    afterSeq?: number;
    beforeSeq?: number;
    limit?: number;
    backendId?: string;
  }): Promise<AgentFeedPage> {
    return invokeClient.post<AgentFeedPage>('agents_list_events', {
      backendId: opts.backendId ?? null,
      afterSeq: opts.afterSeq ?? null,
      beforeSeq: opts.beforeSeq ?? null,
      limit: opts.limit ?? null,
    });
  },

  /** Usage/tool/outcome aggregates; `backendId` filters in SQL. */
  analytics(backendId?: string): Promise<AgentAnalytics> {
    return invokeClient.post<AgentAnalytics>('agents_analytics', { backendId: backendId ?? null });
  },

  /** One session's full persisted transcript + event log, in order. */
  getSession(sessionId: string): Promise<AgentSessionDetail | null> {
    return invokeClient.post<AgentSessionDetail | null>('agents_get_session', { sessionId });
  },
};
