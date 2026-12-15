/**
 * Pure helpers for the Redis pane: the TTL box, and showing key names that contain characters
 * you cannot see (QA-257, QA-258).
 */

/**
 * Longest TTL the box takes, in seconds: the largest whole number a JS number holds exactly.
 * Anything bigger would reach the backend as `1e+20`, which it cannot read. Mirrors `MAX_TTL_SECS`
 * in `redis.rs`; Redis itself stops a little under 9.22e15.
 */
export const MAX_TTL_SECONDS = Number.MAX_SAFE_INTEGER;

export type TtlInput = { ok: true; seconds: number | null } | { ok: false; message: string };

/** The TTL box: empty is `null` (what that means is the caller's), else whole seconds >= 1. */
export function parseTtl(text: string): TtlInput {
  const t = text.trim();
  if (t === '') return { ok: true, seconds: null };
  if (!/^\d+$/.test(t)) return { ok: false, message: 'TTL must be whole seconds.' };
  const seconds = Number(t);
  if (seconds === 0) return { ok: false, message: 'TTL must be at least 1 second.' };
  if (!Number.isSafeInteger(seconds)) {
    return {
      ok: false,
      message: `TTL is too large: use at most ${MAX_TTL_SECONDS} seconds.`,
    };
  }
  return { ok: true, seconds };
}

/**
 * Control characters, format characters (zero-width space and joiners, left-to-right and
 * right-to-left marks and overrides, soft hyphen, word joiner, BOM...), line and paragraph
 * separators, every space except the plain one, variation selectors, and the few letters that
 * print as blanks (combining grapheme joiner, Hangul fillers). They print as nothing, or as a
 * space, or flip the text around them.
 *
 * `is_hidden` in `redis.rs` is the same set (the confirm dialog's command text escapes it); the
 * two tests share a list of samples so they cannot drift apart unnoticed.
 */
const HIDDEN_CLASS = /(?! )[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}]/u;

/** What the class above leaves out, as code point ranges (written as numbers: they do not show). */
const ALSO_HIDDEN: ReadonlyArray<readonly [number, number]> = [
  [0x034f, 0x034f], // combining grapheme joiner
  [0x180b, 0x180d], // Mongolian free variation selectors
  [0x180f, 0x180f],
  [0x3164, 0x3164], // Hangul filler
  [0xfe00, 0xfe0f], // variation selectors
  [0xffa0, 0xffa0], // halfwidth Hangul filler
  [0xe0100, 0xe01ef], // variation selectors supplement
];

function isHiddenChar(ch: string): boolean {
  if (HIDDEN_CLASS.test(ch)) return true;
  const cp = ch.codePointAt(0)!;
  return ALSO_HIDDEN.some(([from, to]) => cp >= from && cp <= to);
}

/**
 * A key name with something in it you cannot tell apart on screen (see `escapeKeyName`). Spaces
 * count when they are first, last or next to another: a row is one line of text, and HTML shows a
 * run of spaces as one.
 */
export function hasHiddenChars(name: string): boolean {
  if (name.startsWith(' ') || name.endsWith(' ') || name.includes('  ')) return true;
  for (const ch of name) if (isHiddenChar(ch)) return true;
  return false;
}

/**
 * The key name as text you can read: every hidden character as `\u{202e}` (a newline is
 * `\u{a}`), and the spaces `hasHiddenChars` counts as `\u{20}`. A name with nothing hidden in it
 * is returned as it is. One with something hidden also gets its backslashes doubled, so a key
 * that has a real newline (`a\u{a}b`) never reads like one that has a backslash and an `n`
 * (`a\\nb`, or plainly `a\nb` when nothing else in it is hidden).
 */
export function escapeKeyName(name: string): string {
  if (!hasHiddenChars(name)) return name;
  const chars = [...name];
  return chars
    .map((ch, i) => {
      if (ch === '\\') return '\\\\';
      const crowded =
        ch === ' ' &&
        (i === 0 || i === chars.length - 1 || chars[i - 1] === ' ' || chars[i + 1] === ' ');
      if (crowded || isHiddenChar(ch)) return `\\u{${ch.codePointAt(0)!.toString(16)}}`;
      return ch;
    })
    .join('');
}
