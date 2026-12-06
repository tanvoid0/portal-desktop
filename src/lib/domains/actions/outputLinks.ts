/**
 * Local-server links in run output. A dev script prints "ready on http://localhost:5187";
 * this finds those URLs in the (already escape-stripped) text so the output block can
 * make them openable. Output stays text: callers render the segments, never HTML.
 */

export interface OutputSegment {
  text: string;
  /** Set on a local URL: the normalised address to open. Absent on plain text. */
  href?: string;
}

// Anything URL-shaped; whether it is a local server is decided after parsing, so
// `http://localhost.evil.test` and `http://localhost@evil.test` never get through.
const CANDIDATE = /(?<![A-Za-z0-9])https?:\/\/[^\s<>"'`]+/gi;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const count = (text: string, ch: string) => text.split(ch).length - 1;

/** Drops the punctuation that follows a URL in prose: "(see http://localhost:3000/)." */
function trimTrailing(url: string): string {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    const opener = CLOSERS[ch];
    const kept = url.slice(0, end);
    if ('.,;:!?'.includes(ch)) end--;
    // A closer belongs to the URL only when it closes one inside it, as in http://[::1]:80.
    else if (opener && count(kept, ch) > count(kept, opener)) end--;
    else break;
  }
  return url.slice(0, end);
}

/** The address to open for a loopback http(s) URL, or null for anything else. */
function localHref(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const web = parsed.protocol === 'http:' || parsed.protocol === 'https:';
  if (!web || parsed.username || parsed.password) return null;
  return LOCAL_HOSTS.has(parsed.hostname) ? parsed.href : null;
}

/** Splits `text` into plain runs and loopback URLs. Plain runs are never empty. */
export function linkifyLocalUrls(text: string): OutputSegment[] {
  const segments: OutputSegment[] = [];
  let at = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    const url = trimTrailing(match[0]);
    const href = localHref(url);
    if (!href) continue;
    if (match.index > at) segments.push({ text: text.slice(at, match.index) });
    segments.push({ text: url, href });
    at = match.index + url.length;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}
