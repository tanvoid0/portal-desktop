import { describe, expect, it } from 'vitest';
import {
  APP_COMMANDS,
  cliEntries,
  dropCommand,
  findSlashCommand,
  insertCommand,
  matchCommands,
  toSlashEntries,
  type SlashEntry,
} from './slashCommand';

const file = (
  name: string,
  description = '',
  source: 'command' | 'skill' = 'command'
): SlashEntry => ({
  name,
  description,
  source,
  scope: 'project',
});

describe('findSlashCommand', () => {
  it('finds a / that opens the message, with what follows up to the caret', () => {
    expect(findSlashCommand('/rev', 4)).toEqual({ query: 'rev', start: 0, end: 4 });
  });

  it('opens on a bare /, with an empty query', () => {
    expect(findSlashCommand('/', 1)).toEqual({ query: '', start: 0, end: 1 });
  });

  it('is not a command when the / is anywhere but the start', () => {
    expect(findSlashCommand('run /rev', 8)).toBeNull();
    expect(findSlashCommand(' /rev', 5)).toBeNull();
    expect(findSlashCommand('rev', 3)).toBeNull();
  });

  it('is not a command once a space ends the word, or when the caret has not passed the /', () => {
    expect(findSlashCommand('/ship now', 9)).toBeNull();
    expect(findSlashCommand('/ship now', 0)).toBeNull();
  });

  it('keeps the whole first word as the span when the caret is inside it', () => {
    expect(findSlashCommand('/review now', 3)).toEqual({ query: 're', start: 0, end: 7 });
  });

  it('takes a namespaced name but not a path', () => {
    expect(findSlashCommand('/team:rev', 9)).toEqual({ query: 'team:rev', start: 0, end: 9 });
    expect(findSlashCommand('/usr/bin/env', 12)).toBeNull();
    expect(findSlashCommand('/C:\\x', 5)).toBeNull();
  });

  it('answers null for a caret outside the text', () => {
    expect(findSlashCommand('/a', 5)).toBeNull();
    expect(findSlashCommand('/a', -1)).toBeNull();
  });
});

describe('matchCommands', () => {
  const entries = [
    ...APP_COMMANDS,
    file('ship', 'Ship the branch'),
    file('team:review', 'Review a diff'),
    file('review', 'Review the diff for bugs', 'skill'),
    file('lint', 'Run the linter'),
  ];
  const names = (query: string) => matchCommands(entries, query).map((e) => e.name);

  it('lists everything in the order it came, with no query', () => {
    expect(names('')).toEqual([
      ...APP_COMMANDS.map((c) => c.name),
      'ship',
      'team:review',
      'review',
      'lint',
    ]);
  });

  it('puts an exact name first, then a prefix, then a part of the name', () => {
    expect(names('review')).toEqual(['review', 'team:review']);
    expect(names('rev')).toEqual(['review', 'team:review']);
    expect(names('int')).toEqual(['lint']);
  });

  it('ranks a name that holds the query above one whose description does', () => {
    // "threads" holds "re"; "new" and "working" only have it in their descriptions.
    expect(names('re')).toEqual(['review', 'team:review', 'threads', 'new', 'working']);
  });

  it('matches a part after a colon, and ignores case and surrounding space', () => {
    expect(names('  REVIEW ')).toEqual(['review', 'team:review']);
  });

  it('falls back to the description, then to the letters of the name', () => {
    expect(names('linter')).toEqual(['lint']);
    expect(names('shp')).toEqual(['ship']);
  });

  it('returns nothing when nothing fits, and honours the limit', () => {
    expect(names('zzzq')).toEqual([]);
    expect(matchCommands(entries, '', 2)).toHaveLength(2);
  });

  it('prefers the shorter name among equal fits for a typed query', () => {
    const list = [file('deploy-staging'), file('deploy')];
    expect(matchCommands(list, 'dep').map((e) => e.name)).toEqual(['deploy', 'deploy-staging']);
  });
});

describe('cliEntries', () => {
  it("lists the CLI's names as entries with no description, in its order", () => {
    expect(cliEntries(['compact', 'context'], [])).toEqual([
      { name: 'compact', description: '', source: 'cli' },
      { name: 'context', description: '', source: 'cli' },
    ]);
  });

  it("leaves out a name the app's own or a file's entry already has", () => {
    const known = [...APP_COMMANDS.slice(0, 1), file('review', 'Review the diff')];
    const names = cliEntries(['model', 'review', 'compact', 'team:review'], known).map(
      (e) => e.name
    );
    expect(names).toEqual(['compact', 'team:review']);
  });

  it('lists a repeated name once, skips an empty one, and takes no list as none', () => {
    expect(cliEntries(['init', '', 'init'], []).map((e) => e.name)).toEqual(['init']);
    expect(cliEntries(undefined, [])).toEqual([]);
  });

  it('is found by matchCommands after the entries that carry a description', () => {
    const known = [file('review', 'Review the diff')];
    const list = [...known, ...cliEntries(['review', 'security-review', 'compact'], known)];
    expect(matchCommands(list, 'review').map((e) => e.name)).toEqual(['review', 'security-review']);
  });
});

describe('insertCommand', () => {
  it('writes /name and a space after it', () => {
    expect(insertCommand('/re', { start: 0, end: 3 }, 'review')).toEqual({
      text: '/review ',
      caret: 8,
    });
  });

  it('replaces the whole first word and keeps what follows', () => {
    expect(insertCommand('/re main', { start: 0, end: 3 }, 'review')).toEqual({
      text: '/review main',
      caret: 8,
    });
  });
});

describe('dropCommand', () => {
  it('leaves an empty prompt when the command was all there was', () => {
    expect(dropCommand('/model', { end: 6 })).toEqual({ text: '', caret: 0 });
  });

  it('keeps the rest of the message, without the space that followed the word', () => {
    expect(dropCommand('/model sonnet', { end: 6 })).toEqual({ text: 'sonnet', caret: 0 });
  });
});

describe('toSlashEntries', () => {
  it('maps the backend rows and drops what does not look right', () => {
    expect(
      toSlashEntries([
        { name: 'ship', description: 'Ship it', kind: 'command', scope: 'user' },
        { name: 'graph', kind: 'skill', scope: 'project' },
        { name: '', kind: 'command', scope: 'user' },
        { name: 'odd', kind: 'plugin', scope: 'user' },
        null,
        'text',
      ])
    ).toEqual([
      { name: 'ship', description: 'Ship it', source: 'command', scope: 'user' },
      { name: 'graph', description: '', source: 'skill', scope: 'project' },
    ]);
  });

  it('answers an empty list for anything that is not a list', () => {
    expect(toSlashEntries(null)).toEqual([]);
    expect(toSlashEntries({ name: 'x' })).toEqual([]);
  });
});
