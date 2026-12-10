/** One line of a file's unified diff, as the diff view draws it. */
export type DiffRowKind = 'meta' | 'hunk' | 'add' | 'del' | 'ctx' | 'note';

export interface DiffRow {
  kind: DiffRowKind;
  /** The line without its leading `+`, `-` or space; the whole line for meta, hunk and note rows. */
  text: string;
  /** The line's number in the old file; set on `del` and `ctx` rows. */
  oldLine?: number;
  /** The line's number in the new file; set on `add` and `ctx` rows. */
  newLine?: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Splits one file's `git diff` text into rows with their line numbers. Everything before the
 * first `@@` is header (`diff --git`, `index`, `---`, `+++`, rename and mode lines); after it a
 * line's first character says what it is, so an added line that starts with `++` is still an
 * added line and not a header.
 */
export function parseDiff(diff: string): DiffRow[] {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const rows: DiffRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const header = HUNK_HEADER.exec(line);
    if (header) {
      inHunk = true;
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      rows.push({ kind: 'hunk', text: line });
    } else if (!inHunk) {
      rows.push({ kind: 'meta', text: line });
    } else if (line.startsWith('+')) {
      rows.push({ kind: 'add', text: line.slice(1), newLine: newNo++ });
    } else if (line.startsWith('-')) {
      rows.push({ kind: 'del', text: line.slice(1), oldLine: oldNo++ });
    } else if (line.startsWith('\\')) {
      // "\ No newline at end of file"
      rows.push({ kind: 'note', text: line });
    } else {
      rows.push({ kind: 'ctx', text: line.slice(1), oldLine: oldNo++, newLine: newNo++ });
    }
  }
  return rows;
}

/** Only these rows are code a reviewer can comment on. */
export function isCommentable(row: DiffRow | undefined): boolean {
  return row?.kind === 'add' || row?.kind === 'del' || row?.kind === 'ctx';
}

export interface RowRange {
  from: number;
  to: number;
}

/**
 * The rows a shift-click selects: from the row the selection started on to the one clicked, but
 * never across a hunk header (two hunks are two places in the file) and never past the diff.
 */
export function extendSelection(rows: DiffRow[], anchor: number, target: number): RowRange {
  const step = target >= anchor ? 1 : -1;
  let end = anchor;
  for (let i = anchor + step; i >= 0 && i < rows.length && i * step <= target * step; i += step) {
    if (rows[i].kind === 'hunk' || rows[i].kind === 'meta') break;
    end = i;
  }
  return { from: Math.min(anchor, end), to: Math.max(anchor, end) };
}

/** The commentable rows in a range, in order. */
export function rowsIn(rows: DiffRow[], range: RowRange): DiffRow[] {
  return rows.slice(range.from, range.to + 1).filter(isCommentable);
}

const span = (nums: number[]) => {
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return lo === hi ? `line ${lo}` : `lines ${lo}-${hi}`;
};

/**
 * Where the selected rows are, in the words a reviewer would use: the new file's line numbers,
 * since that is what the agent has open; removed lines only have an old number, so a selection of
 * those alone says so.
 */
export function describeRows(selected: DiffRow[]): string {
  const news = selected.flatMap((r) => (r.newLine === undefined ? [] : [r.newLine]));
  const olds = selected.flatMap((r) =>
    r.kind === 'del' && r.oldLine !== undefined ? [r.oldLine] : []
  );
  if (news.length === 0) return olds.length ? `removed ${span(olds)}` : '';
  return olds.length ? `${span(news)}, with removed lines` : span(news);
}

const MARKS: Partial<Record<DiffRowKind, string>> = { add: '+', del: '-', ctx: ' ' };

/** The selected rows the way the diff shows them: `+added`, `-removed`, ` unchanged`. */
export function excerptOf(selected: DiffRow[]): string[] {
  return selected.flatMap((r) => {
    const mark = MARKS[r.kind];
    return mark === undefined ? [] : [mark + r.text];
  });
}
