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

/** Appends `more`, joining plain text onto a plain tail so segments stay few. */
function append(into: OutputSegment[], more: OutputSegment[]): OutputSegment[] {
  const out = into.slice();
  for (const seg of more) {
    const last = out.at(-1);
    if (last && !last.href && !seg.href) out[out.length - 1] = { text: last.text + seg.text };
    else out.push(seg);
  }
  return out;
}

/**
 * Linkifies a buffer that only grows, one poll at a time. Lines that ended with a
 * newline never change, so they are scanned once and kept; each call scans only the
 * lines added since the last one plus the unfinished last line. If the buffer is not
 * an extension of the previous one (another run, or the final output replacing the
 * live one) it starts over.
 */
export class OutputLinkifier {
  /** The scanned prefix of the buffer: everything up to and including its last "\n". */
  private settledText = '';
  private settled: OutputSegment[] = [];

  constructor(private readonly scan: (text: string) => OutputSegment[] = linkifyLocalUrls) {}

  update(text: string): OutputSegment[] {
    if (!text.startsWith(this.settledText)) {
      this.settledText = '';
      this.settled = [];
    }
    const fresh = text.slice(this.settledText.length);
    const lines = fresh.slice(0, fresh.lastIndexOf('\n') + 1);
    if (lines) {
      this.settled = append(this.settled, this.scan(lines));
      this.settledText += lines;
    }
    const open = fresh.slice(lines.length);
    return open ? append(this.settled, this.scan(open)) : this.settled;
  }
}
