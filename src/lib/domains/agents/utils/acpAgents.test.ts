import { describe, expect, it } from 'vitest';
import {
  ANTIGRAVITY_PRESET,
  argsToText,
  hasAcpAgent,
  isSavedAsShown,
  MAX_ACP_AGENTS,
  MAX_ACP_ARGS,
  MAX_ACP_NAME,
  textToArgs,
  validateAcpAgents,
} from './acpAgents';

const agent = (name: string, command: string, args: string[] = [], id = '') => ({
  id,
  name,
  command,
  args,
});

describe('argsToText / textToArgs', () => {
  it('joins with a space and splits on any whitespace', () => {
    expect(argsToText(['--a', 'b'])).toBe('--a b');
    expect(textToArgs('  --a \t b\n c  ')).toEqual(['--a', 'b', 'c']);
  });

  it('gives no arguments for an empty or blank field', () => {
    expect(textToArgs('')).toEqual([]);
    expect(textToArgs('   ')).toEqual([]);
    expect(argsToText([])).toBe('');
  });

  it('round-trips', () => {
    expect(textToArgs(argsToText(['acp', '--x=1']))).toEqual(['acp', '--x=1']);
  });
});

describe('validateAcpAgents', () => {
  it('accepts a plain list, the preset and an empty list', () => {
    expect(validateAcpAgents([])).toBeNull();
    expect(validateAcpAgents([ANTIGRAVITY_PRESET])).toBeNull();
    expect(validateAcpAgents([agent('Gemini', 'C:\\tools\\gemini.cmd', ['--acp'])])).toBeNull();
  });

  it('wants a name and a command', () => {
    expect(validateAcpAgents([agent('  ', 'agy')])).toBe('An agent needs a name.');
    expect(validateAcpAgents([agent('A', '  ')])).toBe("'A' needs a command.");
  });

  it('refuses a command that is an option', () => {
    expect(validateAcpAgents([agent('A', '--version')])).toContain('not an option');
  });

  it('refuses what a shell line reads, in the command and in each argument', () => {
    for (const bad of ['a&b', 'a|b', 'a<b', 'a>b', 'a^b', '%PATH%', 'a"b', 'a`b', 'a\u0007b']) {
      expect(validateAcpAgents([agent('A', bad)]), `command ${bad}`).not.toBeNull();
      expect(validateAcpAgents([agent('A', 'agy', ['ok', bad])]), `arg ${bad}`).not.toBeNull();
    }
  });

  it('lets an argument start with a dash', () => {
    expect(validateAcpAgents([agent('A', 'agy', ['--experimental-acp'])])).toBeNull();
  });

  it('refuses a repeated name, whatever its case', () => {
    expect(validateAcpAgents([agent('Gem', 'a'), agent('gem', 'b')])).toBe(
      "'gem' is listed twice."
    );
  });

  it('refuses a long name, too many arguments and too many agents', () => {
    expect(validateAcpAgents([agent('n'.repeat(MAX_ACP_NAME + 1), 'a')])).toContain('at most');
    expect(validateAcpAgents([agent('n'.repeat(MAX_ACP_NAME), 'a')])).toBeNull();
    const args = Array.from({ length: MAX_ACP_ARGS + 1 }, (_, i) => `a${i}`);
    expect(validateAcpAgents([agent('A', 'a', args)])).toContain('arguments');
    const many = Array.from({ length: MAX_ACP_AGENTS + 1 }, (_, i) => agent(`n${i}`, 'a'));
    expect(validateAcpAgents(many)).toBe(`At most ${MAX_ACP_AGENTS} agents.`);
    expect(validateAcpAgents(many.slice(0, MAX_ACP_AGENTS))).toBeNull();
  });
});

describe('hasAcpAgent', () => {
  it('matches the command and the arguments together', () => {
    const list = [agent('Mine', 'agy', ['acp'], 'acp-mine')];
    expect(hasAcpAgent(list, 'agy', ['acp'])).toBe(true);
    expect(hasAcpAgent(list, 'agy', ['serve'])).toBe(false);
    expect(hasAcpAgent(list, 'other', ['acp'])).toBe(false);
    expect(hasAcpAgent([], 'agy', ['acp'])).toBe(false);
  });
});

describe('isSavedAsShown', () => {
  const saved = [agent('Mine', 'agy', ['acp'], 'acp-mine')];

  it('is true for a saved entry that is unchanged', () => {
    expect(isSavedAsShown(agent('Renamed', ' agy ', ['acp'], 'acp-mine'), saved)).toBe(true);
  });

  it('is false for a new entry or one whose command or arguments changed', () => {
    expect(isSavedAsShown(agent('New', 'agy', ['acp']), saved)).toBe(false);
    expect(isSavedAsShown(agent('Mine', 'agy2', ['acp'], 'acp-mine'), saved)).toBe(false);
    expect(isSavedAsShown(agent('Mine', 'agy', ['acp', 'x'], 'acp-mine'), saved)).toBe(false);
    expect(isSavedAsShown(agent('Mine', 'agy', ['acp'], 'acp-gone'), saved)).toBe(false);
  });
});
