import { describe, expect, it } from 'vitest';
import {
  describeRows,
  excerptOf,
  extendSelection,
  isCommentable,
  parseDiff,
  rowsIn,
} from './diffLines';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,4 +10,5 @@ function a() {',
  ' keep one',
  '-old two',
  '+new two',
  '+++ added line that starts with pluses',
  ' keep three',
  '@@ -40,2 +41,2 @@',
  ' far away',
  '-gone',
  '+here',
  '',
].join('\n');

describe('parseDiff', () => {
  const rows = parseDiff(DIFF);

  it('keeps everything before the first hunk as header, even a `+++` line', () => {
    expect(rows.slice(0, 4).map((r) => r.kind)).toEqual(['meta', 'meta', 'meta', 'meta']);
    expect(rows[3].text).toBe('+++ b/src/a.ts');
  });

  it('numbers lines from the hunk header, old and new apart', () => {
    expect(rows[4]).toMatchObject({ kind: 'hunk' });
    expect(rows[5]).toMatchObject({ kind: 'ctx', text: 'keep one', oldLine: 10, newLine: 10 });
    expect(rows[6]).toMatchObject({ kind: 'del', text: 'old two', oldLine: 11 });
    expect(rows[6].newLine).toBeUndefined();
    expect(rows[7]).toMatchObject({ kind: 'add', text: 'new two', newLine: 11 });
    expect(rows[9]).toMatchObject({ kind: 'ctx', oldLine: 12, newLine: 13 });
  });

  it('reads an added line that starts with pluses as added, inside a hunk', () => {
    expect(rows[8]).toMatchObject({ kind: 'add', text: '++ added line that starts with pluses' });
  });

  it('restarts the numbers at the next hunk and drops the trailing blank line', () => {
    expect(rows[11]).toMatchObject({ kind: 'ctx', oldLine: 40, newLine: 41 });
    expect(rows.at(-1)).toMatchObject({ kind: 'add', text: 'here', newLine: 42 });
    expect(rows).toHaveLength(14);
  });

  it('handles a hunk header with no counts, a new file, and "no newline" notes', () => {
    const added = parseDiff(
      'diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+one\n+two\n\\ No newline at end of file\n'
    );
    expect(added.map((r) => r.kind)).toEqual([
      'meta',
      'meta',
      'meta',
      'meta',
      'hunk',
      'add',
      'add',
      'note',
    ]);
    expect(added[6].newLine).toBe(2);
    expect(parseDiff('@@ -1 +1 @@\n-a\n+b')[1].oldLine).toBe(1);
  });

  it('strips a carriage return so a CRLF file does not show a stray character', () => {
    expect(parseDiff('@@ -1 +1 @@\r\n+line\r\n')[1].text).toBe('line');
  });

  it('is empty for an empty diff', () => {
    expect(parseDiff('')).toEqual([]);
  });
});

describe('selection', () => {
  const rows = parseDiff(DIFF);

  it('only code rows can be commented on', () => {
    expect(rows.filter(isCommentable)).toHaveLength(8);
    expect(isCommentable(rows[4])).toBe(false);
    expect(isCommentable(undefined)).toBe(false);
  });

  it('extends from the first row to the clicked one, either way', () => {
    expect(extendSelection(rows, 5, 8)).toEqual({ from: 5, to: 8 });
    expect(extendSelection(rows, 8, 5)).toEqual({ from: 5, to: 8 });
    expect(extendSelection(rows, 6, 6)).toEqual({ from: 6, to: 6 });
  });

  it('stops at a hunk header instead of joining two places in the file', () => {
    expect(extendSelection(rows, 9, 12)).toEqual({ from: 9, to: 9 });
    expect(extendSelection(rows, 12, 7)).toEqual({ from: 11, to: 12 });
    expect(extendSelection(rows, 6, 8)).toEqual({ from: 6, to: 8 });
  });
});

describe('describing a selection', () => {
  const rows = parseDiff(DIFF);
  const pick = (from: number, to: number) => rowsIn(rows, { from, to });

  it('names the new file lines', () => {
    expect(describeRows(pick(7, 7))).toBe('line 11');
    expect(describeRows(pick(7, 9))).toBe('lines 11-13');
  });

  it('says so when removed lines are part of it, or all of it', () => {
    expect(describeRows(pick(5, 7))).toBe('lines 10-11, with removed lines');
    expect(describeRows(pick(6, 6))).toBe('removed line 11');
    expect(describeRows([])).toBe('');
  });

  it('shows the lines the way the diff does', () => {
    expect(excerptOf(pick(5, 7))).toEqual([' keep one', '-old two', '+new two']);
  });
});
