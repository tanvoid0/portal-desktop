import { describe, expect, it } from 'vitest';
import type { ProviderOption } from '$lib/config/agents-tabs';
import type { BackendInfo } from '$lib/domains/agents/generated/BackendInfo';
import type { CatalogProvider } from '$lib/domains/ai/types/index.js';
import {
  buildModelGroups,
  choiceKey,
  choiceLabel,
  filterModelGroups,
  type ModelChoice,
} from './modelChoices';

const providers: ProviderOption[] = [
  { id: 'portal', label: 'Portal' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
];

const catalog: CatalogProvider[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    configured: true,
    reachable: true,
    models: [
      { id: 'sonnet', source: 'live' },
      { id: 'haiku', source: 'live' },
    ],
  },
  {
    id: 'ollama',
    label: 'Ollama',
    configured: true,
    reachable: true,
    models: [{ id: 'qwen', source: 'live' }],
  },
  // Not configured: not offered.
  {
    id: 'gemini',
    label: 'Gemini',
    configured: false,
    reachable: null,
    models: [{ id: 'g', source: 'live' }],
  },
];

const backends: BackendInfo[] = [
  {
    id: 'claude-code',
    display_name: 'Claude Code',
    available: true,
    models: [
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
    ],
  },
  { id: 'codex', display_name: 'Codex', available: true, models: [] },
];

const portalNone: ModelChoice = { provider: 'portal', llmProvider: null, model: null };

describe('buildModelGroups', () => {
  it('groups Portal by engine, then each backend with its default first', () => {
    const groups = buildModelGroups(providers, catalog, backends, portalNone);
    expect(groups.map((g) => g.heading)).toEqual([
      'Portal · Ollama',
      'Portal · Anthropic',
      'Claude Code',
      'Codex',
    ]);
    const anthropic = groups[1];
    expect(anthropic.items.map((i) => [i.llmProvider, i.model])).toEqual([
      ['anthropic', 'haiku'],
      ['anthropic', 'sonnet'],
    ]);
    expect(groups[2].items.map((i) => i.label)).toEqual(['Default model', 'Opus', 'Sonnet']);
    expect(groups[2].freeText).toBe(true);
    expect(groups[3].items.map((i) => i.model)).toEqual([null]);
    expect(groups[3].freeText).toBe(true);
  });

  it('keeps Portal as one choice when the catalog is not there', () => {
    const current = { provider: 'portal', llmProvider: 'anthropic', model: 'sonnet' };
    const groups = buildModelGroups(providers, null, backends, current);
    expect(groups[0]).toMatchObject({ heading: 'Portal', freeText: false });
    expect(groups[0].items.map(choiceKey)).toEqual([choiceKey(current)]);
  });

  it('lists the current pick even when its provider no longer reports it', () => {
    const typed = { provider: 'codex', llmProvider: null, model: 'gpt-5-codex' };
    const codex = buildModelGroups(providers, catalog, backends, typed)[3];
    expect(codex.items.map((i) => i.model)).toEqual(['gpt-5-codex', null]);

    const alias = { provider: 'portal', llmProvider: 'ollama', model: 'old-alias' };
    const ollama = buildModelGroups(providers, catalog, backends, alias)[0];
    expect(ollama.items.map((i) => i.model)).toEqual(['old-alias', 'qwen']);
  });

  it('says which backend is not installed', () => {
    const missing = backends.map((b) => (b.id === 'codex' ? { ...b, available: false } : b));
    const groups = buildModelGroups(providers, catalog, missing, portalNone);
    expect(groups.slice(2).map((g) => g.heading)).toEqual(['Claude Code', 'Codex · not installed']);
  });

  it('offers only the providers it is given', () => {
    const groups = buildModelGroups([providers[1]], catalog, backends, portalNone);
    expect(groups.map((g) => g.heading)).toEqual(['Claude Code']);
  });
});

describe('filterModelGroups', () => {
  const groups = buildModelGroups(providers, catalog, backends, portalNone);

  it('matches models across providers', () => {
    const hits = filterModelGroups(groups, 'sonnet');
    expect(hits.map((g) => [g.heading, g.items.map((i) => i.model)])).toEqual([
      ['Portal · Anthropic', ['sonnet']],
      ['Claude Code', ['sonnet']],
      ['Codex', ['sonnet']],
    ]);
    expect(hits[2].items[0].label).toBe('Use "sonnet"');
  });

  it('keeps a whole group when its heading matches', () => {
    const hits = filterModelGroups(groups, 'claude');
    const claude = hits.find((g) => g.heading === 'Claude Code');
    expect(claude?.items).toHaveLength(3);
  });

  it('returns everything for an empty search', () => {
    expect(filterModelGroups(groups, '  ')).toHaveLength(groups.length);
  });
});

describe('choiceLabel', () => {
  it('names the provider and the model or its default', () => {
    expect(choiceLabel({ provider: 'codex', llmProvider: null, model: null }, providers)).toBe(
      'Codex · Default model'
    );
    expect(
      choiceLabel({ provider: 'portal', llmProvider: 'anthropic', model: 'sonnet' }, providers)
    ).toBe('Portal · sonnet');
  });

  it("reads an agent backend's model as its list names it", () => {
    const claude = { provider: 'claude-code', llmProvider: null, model: 'sonnet' };
    expect(choiceLabel(claude, providers, backends)).toBe('Claude Code · Sonnet');
  });

  it('falls back to the id for a model the list does not have, or no list yet', () => {
    const typed = { provider: 'claude-code', llmProvider: null, model: 'claude-opus-4-1' };
    expect(choiceLabel(typed, providers, backends)).toBe('Claude Code · claude-opus-4-1');
    const claude = { provider: 'claude-code', llmProvider: null, model: 'sonnet' };
    expect(choiceLabel(claude, providers)).toBe('Claude Code · sonnet');
    expect(choiceLabel(claude, providers, [{ ...backends[0], models: [] }])).toBe(
      'Claude Code · sonnet'
    );
  });

  it('keeps a blank label from hiding the id, and never relabels Portal', () => {
    const blank: BackendInfo[] = [{ ...backends[0], models: [{ id: 'sonnet', label: '' }] }];
    const claude = { provider: 'claude-code', llmProvider: null, model: 'sonnet' };
    expect(choiceLabel(claude, providers, blank)).toBe('Claude Code · sonnet');
    const portal = { provider: 'portal', llmProvider: 'anthropic', model: 'sonnet' };
    expect(choiceLabel(portal, providers, backends)).toBe('Portal · sonnet');
  });
});
