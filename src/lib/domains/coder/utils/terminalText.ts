import { toTerminalText } from '$lib/domains/actions/runOutput';

// OSC (ESC ]), DCS (ESC P), SOS (ESC X), PM (ESC ^) and APC (ESC _) strings. They end at BEL or
// ST (ESC \). A body never holds ESC or BEL, so one that a new ESC cuts short, or the end of the
// text does, stops there instead of swallowing what follows it.
const STRING_SEQUENCE = /\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?/g;

// A lone ESC or a CSI whose final byte never came: the text ended mid-sequence.
const TRAILING_PARTIAL = /\x1b(?:\[[0-?]*[ -/]*)?$/;

// What is left once the sequences are gone: C0 controls except tab and newline, DEL, and C1.
const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

/**
 * The text a terminal would show for a raw PTY stream, for a reader that is not a terminal (the
 * agent model reading a tool result, a plain-text mirror). ConPTY wraps every command in mode
 * toggles (`ESC[?9001h`, `ESC[?1004h`), sets the window title (OSC 0) and shows the cursor; shells
 * add SGR colour and OSC 133 prompt marks.
 *
 * Takes the whole stream: strip once the chunks are joined, so a sequence split across two chunks
 * is still one sequence. The xterm keeps getting the raw chunks.
 *
 * CSI, OSC, DCS/APC/PM/SOS and two-byte escapes are removed (`toTerminalText` does the CSI and
 * escape part), `\r\n` becomes `\n`, a `\r` redraw keeps the line's last state, and what is left of
 * the control characters goes. Plain text, tabs and newlines are unchanged.
 */
export function stripTerminalControl(raw: string): string {
  if (!raw) return '';
  const whole = raw.replace(STRING_SEQUENCE, '').replace(TRAILING_PARTIAL, '');
  return toTerminalText(whole).replace(CONTROL, '');
}
