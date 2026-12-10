import { describe, expect, it } from 'vitest';
import { applyMention, findMention, mentionText, splitPath } from './fileMention';

describe('findMention', () => {
  it('finds an @ that starts the message, with what follows up to the caret', () => {
    expect(findMention('@src/li', 7)).toEqual({ query: 'src/li', start: 0, end: 7 });
  });

  it('finds an @ after a space or a newline', () => {
    expect(findMention('read @app', 9)).toEqual({ query: 'app', start: 5, end: 9 });
    expect(findMention('read\n@app', 9)).toEqual({ query: 'app', start: 5, end: 9 });
  });

  it('opens on a bare @, with an empty query', () => {
    expect(findMention('see @', 5)).toEqual({ query: '', start: 4, end: 5 });
  });

  it('is not a mention in an address, or once a space ends the word', () => {
    expect(findMention('mail me@host', 12)).toBeNull();
    expect(findMention('see @app now', 12)).toBeNull();
    expect(findMention('plain text', 10)).toBeNull();
  });

  it('is not a mention before the caret has passed the @', () => {
    expect(findMention('@app', 0)).toBeNull();
  });

  it('keeps the whole word as the span to replace when the caret is inside it', () => {
    expect(findMention('see @src/lib/foo.ts now', 8)).toEqual({ query: 'src', start: 4, end: 19 });
  });

  it('answers null for a caret outside the text', () => {
    expect(findMention('@a', 5)).toBeNull();
    expect(findMention('@a', -1)).toBeNull();
  });
});

describe('mentionText', () => {
  it('writes @path, and quotes a path with a space', () => {
    expect(mentionText('src/app.ts')).toBe('@src/app.ts');
    expect(mentionText('my docs/a b.md')).toBe('@"my docs/a b.md"');
  });
});

describe('applyMention', () => {
  it('replaces the word and adds the space that ends it', () => {
    expect(applyMention('look at @ap', { query: 'ap', start: 8, end: 11 }, 'src/app.ts')).toEqual({
      text: 'look at @src/app.ts ',
      caret: 20,
    });
  });

  it('reuses a space that is already there and steps over it', () => {
    expect(applyMention('@ap now', { query: 'ap', start: 0, end: 3 }, 'a.ts')).toEqual({
      text: '@a.ts now',
      caret: 6,
    });
  });

  it('adds no space before a newline', () => {
    expect(applyMention('@ap\nnext', { query: 'ap', start: 0, end: 3 }, 'a.ts')).toEqual({
      text: '@a.ts\nnext',
      caret: 5,
    });
  });

  it('replaces the rest of a word the caret was inside', () => {
    expect(
      applyMention('see @src/lib/foo.ts now', { query: 'src', start: 4, end: 19 }, 'b.ts')
    ).toEqual({
      text: 'see @b.ts now',
      caret: 10,
    });
  });
});

describe('splitPath', () => {
  it('splits the name from its folder', () => {
    expect(splitPath('src/lib/app.ts')).toEqual({ name: 'app.ts', dir: 'src/lib' });
    expect(splitPath('README.md')).toEqual({ name: 'README.md', dir: '' });
  });
});
