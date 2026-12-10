import { describe, expect, it } from 'vitest';
import {
  addCustomModel,
  listedIds,
  MAX_CUSTOM_LABEL,
  MAX_CUSTOM_MODELS,
  removeCustomModel,
} from './customModels';

const mine = [{ id: 'claude-x[1m]', label: 'X 1M' }];

describe('addCustomModel', () => {
  it('adds a trimmed id, naming it by the id when no name is given', () => {
    expect(addCustomModel([], ['opus'], ' claude-opus-5-5[1m] ', '')).toEqual({
      models: [{ id: 'claude-opus-5-5[1m]', label: 'claude-opus-5-5[1m]' }],
    });
    expect(addCustomModel(mine, [], 'b', ' Bee ')).toEqual({
      models: [...mine, { id: 'b', label: 'Bee' }],
    });
  });

  it('takes the ids the CLIs use', () => {
    for (const id of ['opus', 'us.anthropic.claude-x-v1:0', 'a/b@c', 'gemini-4-hydrogen']) {
      expect(addCustomModel([], [], id, ''), id).toHaveProperty('models');
    }
  });

  it('refuses an empty id and anything a shell would read', () => {
    expect(addCustomModel([], [], '  ', '')).toEqual({ error: 'Type a model id.' });
    for (const id of ['x&calc', 'a b', '--settings', '-x', 'x|y', '%PATH%', 'x"y']) {
      expect(addCustomModel([], [], id, ''), id).toHaveProperty('error');
    }
  });

  it('refuses an id the provider already lists, its own or the user’s', () => {
    expect(addCustomModel([], ['opus'], 'opus', '')).toEqual({
      error: "'opus' is already in the list.",
    });
    expect(addCustomModel(mine, [], 'claude-x[1m]', '')).toHaveProperty('error');
  });

  it('refuses a long name and a full list', () => {
    expect(addCustomModel([], [], 'x', 'n'.repeat(MAX_CUSTOM_LABEL + 1))).toHaveProperty('error');
    expect(addCustomModel([], [], 'x', 'n'.repeat(MAX_CUSTOM_LABEL))).toHaveProperty('models');
    const full = Array.from({ length: MAX_CUSTOM_MODELS }, (_, i) => ({ id: `m${i}`, label: '' }));
    expect(addCustomModel(full, [], 'one-more', '')).toHaveProperty('error');
  });
});

describe('removeCustomModel / listedIds', () => {
  it('removes by id and leaves the rest', () => {
    const two = [...mine, { id: 'b', label: 'b' }];
    expect(removeCustomModel(two, 'b')).toEqual(mine);
    expect(removeCustomModel(two, 'nope')).toEqual(two);
  });

  it('reads ids from a provider’s model list, or none', () => {
    expect(listedIds([{ id: 'a' }, { id: 'b' }])).toEqual(['a', 'b']);
    expect(listedIds(undefined)).toEqual([]);
  });
});
