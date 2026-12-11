import { describe, expect, it, vi } from 'vitest';
import { applyDelta, applyEvent, emptyView, fromSnapshot, type ThreadView } from './reducer';
import type { ThreadDeltaFrame, ThreadEventFrame, ThreadSnapshot } from '../generated';
import claudeRun from './fixtures/claude_run.json';
import portalTurn from './fixtures/portal_turn.json';

// Written by `fixtures_match_checked_in` in portal-core/.../threads/tests.rs.
interface Fixture {
  events: ThreadEventFrame[];
  snapshot: ThreadSnapshot;
}

function fold(events: ThreadEventFrame[], from: ThreadView = emptyView()): ThreadView {
  return events.reduce((v, f) => {
    const n = applyEvent(v, f);
    if (!n) throw new Error(`gap at seq ${f.seq}`);
    return n;
  }, from);
}

it('follows the permission mode the provider reports', () => {
  const at = { thread_id: 't', provider: 'claude-code', seq: 1, at: '', actor: 'system' };
  const event = { type: 'permission_mode_set' as const, mode: 'plan' };
  expect(applyEvent(emptyView(), { ...at, event })?.permissionMode).toBe('plan');
});

it('follows the commands the provider lists, newest list winning', () => {
  const at = { thread_id: 't', provider: 'claude-code', at: '', actor: 'system' };
  const list = (names: string[]) => ({ type: 'slash_commands_set' as const, names });
  expect(emptyView().slashCommands).toEqual([]);
  const first = applyEvent(emptyView(), { ...at, seq: 1, event: list(['compact', 'review']) });
  expect(first?.slashCommands).toEqual(['compact', 'review']);
  const next = applyEvent(first!, { ...at, seq: 2, event: list(['compact']) });
  expect(next?.slashCommands).toEqual(['compact']);
});

it('keeps the last checkpoints, and ends a turn that has no end where the next one starts', () => {
  const at = '2026-01-01T00:00:00Z';
  const mark = (turn: number, end: boolean, tree: string) => ({
    type: 'turn_checkpointed' as const,
    turn,
    end,
    tree,
    at,
  });
  const events = [
    mark(1, false, 'a'),
    mark(1, true, 'b'),
    mark(2, false, 'c'),
    mark(3, false, 'd'),
  ];
  const frame = { thread_id: 't', provider: 'claude-code', at, actor: 'system' };
  const fold = (list: ReturnType<typeof mark>[]) =>
    list.reduce((v, event, i) => applyEvent(v, { ...frame, seq: i + 1, event })!, emptyView());
  expect(fold(events).checkpoints).toEqual([
    { turn: 1, at, start: 'a', end: 'b' },
    { turn: 2, at, start: 'c', end: 'd' },
    { turn: 3, at, start: 'd', end: null },
  ]);
  const many = fold(Array.from({ length: 25 }, (_, i) => mark(i + 1, false, `t${i}`))).checkpoints;
  expect([many.length, many[0].turn, many[19].turn]).toEqual([20, 6, 25]);
});

it('follows the effort a client picks, and its way back to the default', () => {
  const at = { thread_id: 't', provider: 'claude-code', at: '', actor: 'local' };
  const set = { type: 'effort_set' as const, effort: 'high' };
  const high = applyEvent(emptyView(), { ...at, seq: 1, event: set });
  expect(high?.effort).toBe('high');
  const back = { type: 'effort_set' as const, effort: null };
  expect(applyEvent(high!, { ...at, seq: 2, event: back })?.effort).toBeNull();
});

it('follows the turn stats and plan limits, the window kept when a turn does not name it', () => {
  const at = { thread_id: 't', provider: 'claude-code', at: '', actor: 'system' };
  const stats = (tokens: number, context_window: number | null) => ({
    type: 'turn_stats_updated' as const,
    thinking_tokens: tokens,
    context_tokens: 46_000 + tokens,
    context_window,
  });
  const first = applyEvent(emptyView(), { ...at, seq: 1, event: stats(85, 1_000_000) });
  expect(first?.usage).toMatchObject({
    thinking_tokens: 85,
    context_tokens: 46_085,
    context_window: 1_000_000,
  });
  const next = applyEvent(first!, { ...at, seq: 2, event: stats(0, null) });
  expect(next?.usage).toMatchObject({
    thinking_tokens: 0,
    context_tokens: 46_000,
    context_window: 1_000_000,
  });
  const windows = [
    { name: 'five_hour', utilization: 0.11, resets_at: 1_796_937_600, status: 'ok' },
  ];
  const limited = applyEvent(next!, {
    ...at,
    seq: 3,
    event: { type: 'rate_limits_updated', windows },
  });
  expect(limited?.usage.rate_limits).toEqual(windows);
  // A cost update beside them leaves them alone.
  const costed = applyEvent(limited!, {
    ...at,
    seq: 4,
    event: { type: 'usage_updated', total_cost_usd: 0.5, model_usage: null },
  });
  expect(costed?.usage).toMatchObject({
    total_cost_usd: 0.5,
    context_tokens: 46_000,
    rate_limits: windows,
  });
});

describe('provider_switched', () => {
  const at = { thread_id: 't', provider: 'claude-code', at: '', actor: 'local' };
  const frame = (seq: number, event: ThreadEventFrame['event']): ThreadEventFrame => ({
    ...at,
    seq,
    event,
  });
  const message = (role: string, content: string) => ({ role, content });

  /** A claude-code thread with a conversation, a session, a mode, an effort, commands and a context fill. */
  const talked = () =>
    fold([
      frame(1, {
        type: 'created',
        provider: 'claude-code',
        model: 'sonnet',
        llm_provider: null,
        workspace_root: 'D:/p',
        project_id: null,
        kind: 'agent',
        title: 'T',
      }),
      frame(2, { type: 'message_appended', message: message('user', 'hi') }),
      frame(3, { type: 'message_appended', message: message('assistant', 'hello') }),
      frame(4, { type: 'session_linked', backend_session_id: 'sess' }),
      frame(5, { type: 'permission_mode_set', mode: 'plan' }),
      frame(6, { type: 'effort_set', effort: 'high' }),
      frame(7, { type: 'slash_commands_set', names: ['compact'] }),
      frame(8, {
        type: 'turn_stats_updated',
        thinking_tokens: 5,
        context_tokens: 46_000,
        context_window: 200_000,
      }),
      frame(9, {
        type: 'rate_limits_updated',
        windows: [{ name: 'five_hour', utilization: 0.11, resets_at: 1_796_937_600, status: 'ok' }],
      }),
    ]);
  const switched = (seq: number, from: string, to: string, model: string | null) =>
    frame(seq, { type: 'provider_switched', from, to, model });

  it('moves the thread to the new provider and drops what belonged to the old session', () => {
    const before = talked();
    const after = applyEvent(before, switched(10, 'claude-code', 'antigravity', 'gemini-x'))!;
    expect(after.meta).toEqual({ ...before.meta, provider: 'antigravity', model: 'gemini-x' });
    expect(after.backendSessionId).toBeNull();
    expect(after.permissionMode).toBeNull();
    expect(after.effort).toBeNull();
    expect(after.slashCommands).toEqual([]);
    // The conversation, the status and the usage (context ring, plan limits) are the thread's.
    expect(after.messages).toBe(before.messages);
    expect(after.status).toBe('idle');
    expect(after.usage).toEqual(before.usage);
    expect(after.usage.rate_limits).toHaveLength(1);
    expect(after.seq).toBe(10);
  });

  it('takes the provider own default model when none is named', () => {
    const after = applyEvent(talked(), switched(10, 'claude-code', 'cursor', null))!;
    expect(after.meta.model).toBeNull();
  });

  it('records where in the conversation it happened, oldest first', () => {
    const first = applyEvent(talked(), switched(10, 'claude-code', 'antigravity', null))!;
    expect(first.switches).toEqual([
      { at: 2, from: 'claude-code', to: 'antigravity', model: null },
    ]);
    const more = applyEvent(
      first,
      frame(11, { type: 'message_appended', message: message('user', 'next') })
    )!;
    const second = applyEvent(more, switched(12, 'antigravity', 'cursor', 'auto'))!;
    expect(second.switches.map((s) => [s.at, s.to])).toEqual([
      [2, 'antigravity'],
      [3, 'cursor'],
    ]);
  });

  it('leaves the earlier view untouched', () => {
    const before = talked();
    applyEvent(before, switched(10, 'claude-code', 'antigravity', null));
    expect(before.meta.provider).toBe('claude-code');
    expect(before.switches).toEqual([]);
  });

  it('a snapshot carries no switches, so a resnapshot is given the ones the view held', () => {
    const { snapshot } = claudeRun as unknown as Fixture;
    expect(fromSnapshot(snapshot).switches).toEqual([]);
    const held = [{ at: 1, from: 'claude-code', to: 'antigravity', model: null }];
    expect(fromSnapshot(snapshot, held).switches).toBe(held);
  });
});

describe.each([
  ['claude run', claudeRun as unknown as Fixture],
  ['portal turn', portalTurn as unknown as Fixture],
])('%s fixture', (_name, { events, snapshot }) => {
  it('folding every event from empty equals the snapshot', () => {
    expect(fold(events)).toEqual(fromSnapshot(snapshot));
  });

  it('seqs are contiguous and end at the snapshot seq', () => {
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(fold(events).seq).toBe(snapshot.seq);
  });

  it('a duplicate frame changes nothing', () => {
    const done = fold(events);
    expect(applyEvent(done, events[3])).toBe(done);
    expect(applyEvent(done, events[events.length - 1])).toBe(done);
  });

  it('an out-of-order frame is a gap, not applied', () => {
    expect(applyEvent(emptyView(), events[2])).toBeNull();
    const v = fold(events.slice(0, 2));
    expect(applyEvent(v, events[3])).toBeNull();
    // catching up in order recovers
    expect(fold(events.slice(2), v)).toEqual(fold(events));
  });
});

it('portal fixture covers stop_requested and sub_agent_updated', () => {
  const { events } = portalTurn as unknown as Fixture;
  const kinds = events.map((e) => e.event.type);
  expect(kinds).toContain('stop_requested');
  expect(kinds).toContain('sub_agent_updated');
  expect(fold(events.slice(0, kinds.indexOf('stop_requested') + 1)).stopping).toBe(true);
  expect(fold(events).subAgents).toHaveLength(1);
});

it('an unknown event type is a no-op that advances the cursor', () => {
  const frame = {
    thread_id: 't',
    provider: 'portal',
    seq: 1,
    at: '',
    actor: 'system',
    event: { type: 'from_the_future' },
  } as unknown as ThreadEventFrame;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const v = applyEvent(emptyView(), frame);
  expect(v).toEqual({ ...emptyView(), seq: 1 });
  warn.mockRestore();
});

const base = (over: Partial<ThreadView> = {}): ThreadView => ({
  ...emptyView(),
  seq: 5,
  status: 'running',
  streamingText: 'hello',
  ...over,
});
const delta = (d: Partial<ThreadDeltaFrame>): ThreadDeltaFrame => ({
  thread_id: 't',
  seq: 5,
  offset: 0,
  text: '',
  thinking: '',
  ...d,
});

describe('applyDelta', () => {
  it('appends at offset == partial length', () => {
    expect(applyDelta(base(), delta({ offset: 5, text: ' you' }))?.streamingText).toBe('hello you');
  });

  it('drops a chunk the snapshot partial already holds', () => {
    const v = base();
    expect(applyDelta(v, delta({ offset: 2, text: 'llo' }))).toBe(v);
    expect(applyDelta(v, delta({ offset: 0, text: 'hello' }))).toBe(v);
  });

  it('keeps only the new tail of an overlapping chunk', () => {
    expect(applyDelta(base(), delta({ offset: 3, text: 'lo!!' }))?.streamingText).toBe('hello!!');
  });

  it('asks for a re-snapshot when the chunk starts past the partial', () => {
    expect(applyDelta(base(), delta({ offset: 6, text: 'x' }))).toBeNull();
  });

  it('drops a chunk behind the cursor, re-snapshots one ahead of it', () => {
    const v = base();
    expect(applyDelta(v, delta({ seq: 4, offset: 5, text: 'x' }))).toBe(v);
    expect(applyDelta(v, delta({ seq: 6, offset: 5, text: 'x' }))).toBeNull();
  });

  it('counts offsets in UTF-16 units', () => {
    const v = base({ streamingText: 'a😀' }); // length 3
    expect(applyDelta(v, delta({ offset: 3, text: 'b' }))?.streamingText).toBe('a😀b');
  });

  it('keeps thinking apart from text', () => {
    const n = applyDelta(base(), delta({ thinking: 'hmm' }))!;
    expect(n.streamingThinking).toBe('hmm');
    expect(n.streamingText).toBe('hello');
  });
});
