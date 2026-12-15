import { describe, it, expect } from 'vitest';
import { MAX_TTL_SECONDS, escapeKeyName, hasHiddenChars, parseTtl } from './redisPane';

describe('parseTtl (QA-257)', () => {
  it('takes an empty box as no TTL, and whole seconds as a number', () => {
    expect(parseTtl('')).toEqual({ ok: true, seconds: null });
    expect(parseTtl('  ')).toEqual({ ok: true, seconds: null });
    expect(parseTtl('90')).toEqual({ ok: true, seconds: 90 });
    expect(parseTtl(' 007 ')).toEqual({ ok: true, seconds: 7 });
  });

  it('says why a value is not a TTL', () => {
    for (const bad of ['abc', '1.5', '-5', '1e5', '10s']) {
      expect(parseTtl(bad)).toEqual({ ok: false, message: 'TTL must be whole seconds.' });
    }
    expect(parseTtl('0')).toEqual({ ok: false, message: 'TTL must be at least 1 second.' });
  });

  it('refuses a number too big to send, with a sentence and not serde text', () => {
    expect(parseTtl(String(MAX_TTL_SECONDS))).toEqual({ ok: true, seconds: MAX_TTL_SECONDS });
    for (const big of ['9007199254740992', '9223372036854775', '99999999999999999999']) {
      const r = parseTtl(big);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).toBe('TTL is too large: use at most 9007199254740991 seconds.');
        expect(r.message).not.toMatch(/serde|invalid type|floating point|expected u64/);
      }
    }
  });
});

/** The same list is in the `is_hidden` test in `redis.rs`: keep them equal. */
const HIDDEN_SAMPLES = [
  0x0001, 0x000a, 0x007f, 0x0085, 0x00a0, 0x00ad, 0x034f, 0x0600, 0x061c, 0x180b, 0x180e, 0x2000,
  0x200b, 0x200d, 0x200f, 0x2028, 0x2029, 0x202e, 0x202f, 0x2060, 0x2064, 0x2066, 0x2069, 0x3000,
  0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xe0001, 0xe0100, 0xe01ef,
].map((cp) => String.fromCodePoint(cp));
const VISIBLE_SAMPLES = ['a', 'Z', '0', ':', '\\', 'é', '日', '😀', 'ß', '\u2010', '\u00b7'];

describe('escapeKeyName (QA-258)', () => {
  it('leaves an ordinary name exactly as it is, backslashes and single spaces inside included', () => {
    for (const k of ['user:1', 'qa:r258:k', 'C:\\temp\\x', 'a b c', 'é:ü:日本語', '😀:ok', '']) {
      expect(hasHiddenChars(k)).toBe(false);
      expect(escapeKeyName(k)).toBe(k);
    }
  });

  it('treats every sample hidden character as hidden and writes it as \\u{hex}', () => {
    for (const ch of HIDDEN_SAMPLES) {
      expect(hasHiddenChars(`a${ch}b`), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(true);
      expect(escapeKeyName(`a${ch}b`)).toBe(`a\\u{${ch.codePointAt(0)!.toString(16)}}b`);
    }
    for (const ch of VISIBLE_SAMPLES) expect(hasHiddenChars(`a${ch}b`)).toBe(false);
    expect(escapeKeyName('qa:r258:k\n\u202e')).toBe('qa:r258:k\\u{a}\\u{202e}');
    expect(escapeKeyName('a\r\tb\u0001')).toBe('a\\u{d}\\u{9}b\\u{1}');
    expect(escapeKeyName('a\u0085b\u2028c\ufeffd\u00ade')).toBe(
      'a\\u{85}b\\u{2028}c\\u{feff}d\\u{ad}e'
    );
  });

  it('shows what looks like another key: look-alike spaces, emoji selectors, blank letters', () => {
    expect(escapeKeyName('a\u00a0b')).toBe('a\\u{a0}b');
    expect(escapeKeyName('a\u3000b')).toBe('a\\u{3000}b');
    // a heart with and without the emoji selector are two keys that look alike
    expect(escapeKeyName('\u2764\ufe0f')).toBe('\u2764\\u{fe0f}');
    expect(escapeKeyName('\u2764')).toBe('\u2764');
    expect(escapeKeyName('a\u3164b\uffa0c\u034fd')).toBe('a\\u{3164}b\\u{ffa0}c\\u{34f}d');
  });

  it('writes out runs of spaces and a space at either end, which a one-line row would collapse', () => {
    expect(hasHiddenChars('a b')).toBe(false);
    expect(escapeKeyName('a  b')).toBe('a\\u{20}\\u{20}b');
    expect(escapeKeyName('a   b c')).toBe('a\\u{20}\\u{20}\\u{20}b c');
    expect(escapeKeyName(' k')).toBe('\\u{20}k');
    expect(escapeKeyName('k ')).toBe('k\\u{20}');
    expect(escapeKeyName('a b ')).toBe('a b\\u{20}');
    expect(new Set(['a b', 'a  b', 'a   b', ' a b', 'a b '].map(escapeKeyName)).size).toBe(5);
  });

  it('gives the three keys of QA-258 three different labels', () => {
    const labels = ['qa:r258:k', 'qa:r258:k\u200b', 'qa:r258:k\n\u202e'].map(escapeKeyName);
    expect(new Set(labels).size).toBe(3);
    expect(labels).toEqual(['qa:r258:k', 'qa:r258:k\\u{200b}', 'qa:r258:k\\u{a}\\u{202e}']);
  });

  it('never gives a real newline and a backslash-n the same label', () => {
    // a real newline is `\u{a}`; a backslash followed by n is shown as written, or doubled
    expect(escapeKeyName('a\nb')).toBe('a\\u{a}b');
    expect(escapeKeyName('a\\nb')).toBe('a\\nb');
    expect(escapeKeyName('a\nb')).not.toBe(escapeKeyName('a\\nb'));
    // with something else hidden in the name the backslash is doubled, so it still differs
    expect(escapeKeyName('a\\n\u200b')).toBe('a\\\\n\\u{200b}');
    expect(escapeKeyName('a\\n\u200b')).not.toBe(escapeKeyName('a\n\u200b'));
    expect(escapeKeyName('a\\u{a}\u200b')).not.toBe(escapeKeyName('a\n\u200b'));
  });

  it('keeps a long name whole', () => {
    const long = 'k'.repeat(4000);
    expect(escapeKeyName(long)).toBe(long);
    expect(escapeKeyName(`${long}\u200b`)).toBe(`${long}\\u{200b}`);
  });
});
