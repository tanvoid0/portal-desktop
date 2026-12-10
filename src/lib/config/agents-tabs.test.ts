import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_BACKEND,
  agentTabPath,
  canOpenOverview,
  focusedAgentSession,
  isHiddenBackend,
  providerFromParams,
  providerOptionsFor,
  sessionPath,
} from './agents-tabs';
import { getActiveAiTab } from './ai-tabs';

describe('agentTabPath', () => {
  it('defaults to the primary backend', () => {
    expect(DEFAULT_AGENT_BACKEND).toBe('claude-code');
    expect(agentTabPath()).toBe('/ai/coder?provider=claude-code');
  });

  it('builds a path for any backend id', () => {
    expect(agentTabPath('codex')).toBe('/ai/coder?provider=codex');
  });
});

describe('sessionPath', () => {
  it("links Portal's own thread by ?id=", () => {
    expect(sessionPath('portal', 'abc')).toBe('/ai/coder?id=abc');
  });

  it("links a backend's thread by provider and session", () => {
    expect(sessionPath('codex', 'a b')).toBe('/ai/coder?provider=codex&session=a%20b');
  });

  it('is read back by providerFromParams and focusedAgentSession', () => {
    const url = new URL(`http://x${sessionPath('codex', 's1')}`);
    expect(providerFromParams(url.searchParams)).toBe('codex');
    expect(focusedAgentSession(url)).toBe('s1');
  });
});

describe('providerFromParams', () => {
  it('is null for Portal, whether absent or explicit', () => {
    expect(providerFromParams(new URLSearchParams(''))).toBeNull();
    expect(providerFromParams(new URLSearchParams('provider=portal'))).toBeNull();
    expect(providerFromParams(new URLSearchParams('id=1'))).toBeNull();
  });
});

describe('focusedAgentSession', () => {
  it('reads ?session= on the coder page only', () => {
    expect(focusedAgentSession(new URL('http://x/ai/coder?session=s'))).toBe('s');
    expect(focusedAgentSession(new URL('http://x/ai/coder?id=s'))).toBeNull();
    expect(focusedAgentSession(new URL('http://x/other?session=s'))).toBeNull();
  });
});

describe('providerOptionsFor', () => {
  const backends = [
    { id: 'claude-code', display_name: 'Claude Code' },
    { id: 'codex', display_name: 'Codex' },
    { id: 'cursor', display_name: 'Cursor' },
  ];

  it('desktop offers the Agent Platform plus every backend that is not hidden', () => {
    expect(providerOptionsFor(backends, null)).toEqual([
      { id: 'portal', label: 'Agent Platform' },
      { id: 'claude-code', label: 'Claude Code' },
      { id: 'cursor', label: 'Cursor' },
    ]);
  });

  it('mobile gates Portal on coder and backends on agents plus coder (thread reads)', () => {
    expect(providerOptionsFor(backends, ['coder']).map((o) => o.id)).toEqual(['portal']);
    expect(providerOptionsFor(backends, ['agents'])).toEqual([]);
    expect(providerOptionsFor(backends, ['coder', 'agents']).map((o) => o.id)).toEqual([
      'portal',
      'claude-code',
      'cursor',
    ]);
    expect(providerOptionsFor(backends, [])).toEqual([]);
  });

  it('keeps Codex out of the choices, but still names and links its threads', () => {
    expect(providerOptionsFor(backends, null).map((o) => o.id)).not.toContain('codex');
    expect(isHiddenBackend('codex')).toBe(true);
    expect(isHiddenBackend('claude-code')).toBe(false);
    expect(sessionPath('codex', 's1')).toBe('/ai/coder?provider=codex&session=s1');
  });
});

describe('canOpenOverview', () => {
  it('needs a backend and, on mobile, agents.history', () => {
    expect(canOpenOverview(0, null)).toBe(false);
    expect(canOpenOverview(2, null)).toBe(true);
    expect(canOpenOverview(2, ['coder', 'agents'])).toBe(false);
    expect(canOpenOverview(2, ['coder', 'agents', 'agents.history'])).toBe(true);
  });
});

describe('getActiveAiTab', () => {
  it('treats the merged coder page as the Code tab', () => {
    expect(getActiveAiTab('/ai/coder')).toBe('code');
    expect(getActiveAiTab('/ai/coder/overview')).toBe('code');
  });
});
