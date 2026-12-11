import { describe, expect, it } from 'vitest';
import {
  buildActivitySummary,
  buildFeedBlocks,
  filterFeedBlocks,
  isFeedVerbosity,
  type FeedBlock,
} from './feedBlocks.js';
import type { ChatMessage, ToolCall } from '../types.js';

function call(name: string): ToolCall {
  return {
    id: `c-${name}-${Math.random()}`,
    type: 'function',
    function: { name, arguments: '{}' },
  };
}

/** `summary(...)` as one flat string, the way the feed renders it. */
function phrase(tools: Array<{ call: ToolCall; result: string | null }>): string {
  return buildActivitySummary(tools)
    .parts.map((p) => `${p.verb}${p.rest}`)
    .join(', ');
}

describe('buildActivitySummary', () => {
  it('keeps spawn_parallel_tasks distinct from delegate_task', () => {
    expect(phrase([{ call: call('spawn_parallel_tasks'), result: 'ok' }])).toBe(
      'Spawned parallel tasks'
    );
    expect(phrase([{ call: call('delegate_task'), result: 'ok' }])).toBe('Delegated a task');
  });

  it('counts successful calls', () => {
    expect(
      phrase([
        { call: call('write_file'), result: 'ok' },
        { call: call('write_file'), result: 'ok' },
      ])
    ).toBe('Created 2 files');
  });

  // QA-084: two `write_file` calls that both returned `Error: missing arg: path`
  // were reported as "Created 2 files".
  it('does not count failed calls as work done', () => {
    const summary = buildActivitySummary([
      { call: call('write_file'), result: 'Error: missing arg: path' },
      { call: call('write_file'), result: 'Error: missing arg: path' },
    ]);
    expect(summary.hasFailed).toBe(true);
    expect(summary.parts.map((p) => `${p.verb}${p.rest}`).join(', ')).toBe(
      'Failed creating 2 files'
    );
  });

  it('reports the failures alongside the successes', () => {
    expect(
      phrase([
        { call: call('write_file'), result: 'ok' },
        { call: call('write_file'), result: 'Error: missing arg: path' },
      ])
    ).toBe('Created a file (1 failed)');
  });

  it('still reports in-progress calls as active', () => {
    const summary = buildActivitySummary([{ call: call('read_file'), result: null }]);
    expect(summary.isRunning).toBe(true);
    expect(summary.hasFailed).toBe(false);
    expect(summary.parts.map((p) => `${p.verb}${p.rest}`).join(', ')).toBe('Reading a file');
  });

  it('keeps a failed tool from hiding a different tool that worked', () => {
    expect(
      phrase([
        { call: call('read_file'), result: 'contents' },
        { call: call('write_file'), result: 'Error: missing arg: path' },
      ])
    ).toBe('Failed creating a file, Read a file');
  });
});

describe('buildFeedBlocks switches', () => {
  const say = (role: string, content: string): ChatMessage => ({ role, content });
  const move = (at: number, from: string, to: string, model: string | null = null) => ({
    at,
    from,
    to,
    model,
  });
  const talk = [
    say('user', 'one'),
    say('assistant', 'a'),
    say('user', 'two'),
    say('assistant', 'b'),
  ];
  /** The block kinds with the switch's target, to read the order off. */
  const order = (blocks: FeedBlock[]) =>
    blocks.map((b) => (b.kind === 'switch' ? `switch>${b.to}` : b.kind));

  it('puts the marker before the message that came next', () => {
    expect(
      order(buildFeedBlocks(talk, new Map(), [move(2, 'claude-code', 'antigravity')]))
    ).toEqual(['user', 'assistant', 'switch>antigravity', 'user', 'assistant']);
  });

  it('puts a switch at the very start or the very end where the thread was empty or full', () => {
    const blocks = buildFeedBlocks(talk, new Map(), [
      move(0, 'a', 'b'),
      move(4, 'b', 'c'),
      move(9, 'c', 'd'),
    ]);
    expect(order(blocks)).toEqual([
      'switch>b',
      'user',
      'assistant',
      'user',
      'assistant',
      'switch>c',
      'switch>d',
    ]);
  });

  it('keeps switches made one after the other in order, each with its own key', () => {
    const blocks = buildFeedBlocks(talk, new Map(), [move(2, 'a', 'b'), move(2, 'b', 'c', 'm')]);
    const marks = blocks.filter((b) => b.kind === 'switch');
    expect(marks).toEqual([
      { kind: 'switch', index: 0, from: 'a', to: 'b', model: null },
      { kind: 'switch', index: 1, from: 'b', to: 'c', model: 'm' },
    ]);
    expect(order(blocks).slice(2, 4)).toEqual(['switch>b', 'switch>c']);
  });

  it('shows no marker for a thread that never switched', () => {
    expect(buildFeedBlocks(talk, new Map()).some((b) => b.kind === 'switch')).toBe(false);
  });

  it('counts the skipped system and tool messages in the position', () => {
    const withTool = [
      say('user', 'one'),
      say('assistant', 'a'),
      say('tool', 'result'),
      say('user', 'two'),
    ];
    expect(order(buildFeedBlocks(withTool, new Map(), [move(3, 'a', 'b')]))).toEqual([
      'user',
      'assistant',
      'switch>b',
      'user',
    ]);
  });
});

describe('filterFeedBlocks', () => {
  const tc = (id: string, name: string): ToolCall => ({
    id,
    type: 'function',
    function: { name, arguments: '{}' },
  });
  const say = (role: string, content: string, tool_calls?: ToolCall[]): ChatMessage => ({
    role,
    content,
    tool_calls,
  });

  /** A run with two quiet reads, a failed command, a question, and one call still running. */
  const blocks = buildFeedBlocks(
    [
      say('user', 'fix it'),
      say('assistant', 'Looking', [tc('c1', 'read_file'), tc('c2', 'read_file')]),
      say('assistant', 'Building', [tc('c3', 'run_command')]),
      say('assistant', '', [tc('c4', 'ask_user')]),
      say('assistant', 'Trying again', [tc('c5', 'run_command')]),
      say('assistant', 'Done.'),
    ],
    new Map([
      ['c1', 'one'],
      ['c2', 'two'],
      ['c3', 'exit 1\nboom'],
      ['c4', 'yes'],
    ])
  );
  const kinds = (verbosity: Parameters<typeof filterFeedBlocks>[1]) =>
    filterFeedBlocks(blocks, verbosity).map((b) => b.kind);

  it('shows every block at All', () => {
    expect(filterFeedBlocks(blocks, 'all')).toBe(blocks);
    expect(kinds('all')).toEqual([
      'user',
      'thought',
      'activity',
      'thought',
      'tool',
      'tool',
      'thought',
      'activity',
      'assistant',
    ]);
  });

  it('hides only the steps that succeeded at Hide successful', () => {
    // The two reads (an activity group) go; the failed command, the question and the
    // running call stay, and so does the narration.
    expect(kinds('hide-successful')).toEqual([
      'user',
      'thought',
      'thought',
      'tool',
      'tool',
      'thought',
      'activity',
      'assistant',
    ]);
  });

  it('keeps the messages and what needs a look at Zen', () => {
    expect(kinds('zen')).toEqual(['user', 'tool', 'tool', 'activity', 'assistant']);
    const kept = filterFeedBlocks(blocks, 'zen');
    const toolNames = kept.flatMap((b) => (b.kind === 'tool' ? [b.call.function.name] : []));
    expect(toolNames).toEqual(['run_command', 'ask_user']);
  });

  it('keeps a provider switch at every level', () => {
    const switched = buildFeedBlocks(
      [say('user', 'fix it'), say('assistant', 'Done.')],
      new Map(),
      [{ at: 2, from: 'claude-code', to: 'antigravity', model: null }]
    );
    for (const level of ['all', 'hide-successful', 'zen'] as const) {
      expect(filterFeedBlocks(switched, level).map((b) => b.kind)).toEqual([
        'user',
        'assistant',
        'switch',
      ]);
    }
  });

  it('knows its own levels', () => {
    expect(['all', 'hide-successful', 'zen'].every(isFeedVerbosity)).toBe(true);
    expect(isFeedVerbosity('quiet')).toBe(false);
    expect(isFeedVerbosity(null)).toBe(false);
  });
});
