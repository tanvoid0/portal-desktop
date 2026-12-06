//! ConPTY's startup cursor query, answered by the reader thread (QA-321).
//!
//! On Windows `portable-pty` creates the pseudo console with
//! `PSEUDOCONSOLE_INHERIT_CURSOR`. conhost then writes `ESC [ 6 n` ("where is the
//! cursor?") as the first thing it outputs and holds everything the child prints, the
//! child itself is not started, until the terminal answers `ESC [ row ; col R`.
//! Waiting for an xterm to answer meant that every shell without one never started:
//! the coder agent's commands, the script runner, terminals made over RPC.
//!
//! So the reader thread answers it, once, and takes it out of the stream (an xterm that
//! saw it would answer a second time). The answer carries the position the creator of
//! the process gave (`cursor_row` / `cursor_col` of the request: an xterm that already
//! holds a header sits below row 1, and conhost has to start there, which is what
//! `INHERIT_CURSOR` is for), or 1;1 when it gave none.
//!
//! Which `ESC [ 6 n` is conhost's: conhost holds all child output until it is answered,
//! so the first one in the stream is. Should a conhost send none, the first one could
//! be an application's, and eating it would mislead that application. So it only counts
//! as the startup query while everything seen so far from the process is made of escape
//! sequences (conhost's `ESC [ ? 9001 h`, `ESC [ ? 1004 h`, a title in an OSC, ...): the
//! first printable byte, newline or other control byte closes the window for good.
//! Every later `ESC [ 6 n` (a TUI, PSReadLine, a user typing it) passes through for the
//! terminal to answer with its real cursor.

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;

/// The reply when nobody gave a position: the cursor is at row 1, column 1.
pub const REPLY: &[u8] = b"\x1b[1;1R";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    /// Between escape sequences: only an ESC keeps the window open.
    Ground,
    /// `ESC` (held back: it may open the query).
    Esc,
    /// `ESC [` (held back).
    Csi,
    /// `ESC [ 6` (held back).
    Csi6,
    /// Inside some other CSI sequence, up to its final byte.
    OtherCsi,
    /// `ESC` and an intermediate byte, such as `ESC ( B`, up to the final byte.
    EscIntermediate,
    /// Inside an OSC / DCS / ... string, up to BEL or ST.
    Str,
    /// The window is over: the query was answered or can no longer be the startup one.
    Done,
}

/// Watches the start of one process's output for conhost's cursor query.
#[derive(Debug)]
pub struct StartupCursorQuery {
    state: State,
    /// `ESC [ row ; col R`.
    reply: Vec<u8>,
}

/// What [`StartupCursorQuery::feed`] made of one read.
#[derive(Debug, PartialEq, Eq)]
pub struct Fed {
    /// The bytes to go on to the parser and the terminal: the read without the query.
    pub pass: Vec<u8>,
    /// The query was in this read, write [`StartupCursorQuery::reply`] to the PTY.
    pub answer: bool,
}

impl Default for StartupCursorQuery {
    fn default() -> Self {
        Self::new()
    }
}

impl StartupCursorQuery {
    /// Answers with the cursor at row 1, column 1.
    pub fn new() -> Self {
        Self::at(1, 1)
    }

    /// Answers with the cursor at `row`, `col` (1-based; 0 counts as 1).
    pub fn at(row: u16, col: u16) -> Self {
        Self {
            state: State::Ground,
            reply: format!("\x1b[{};{}R", row.max(1), col.max(1)).into_bytes(),
        }
    }

    /// What to write to the PTY when [`Fed::answer`] is set.
    pub fn reply(&self) -> &[u8] {
        &self.reply
    }

    /// No further query will be taken: the caller can stop feeding.
    pub fn is_done(&self) -> bool {
        self.state == State::Done
    }

    /// The bytes held back, at most `ESC [ 6`: the start of something that may still
    /// turn out to be the query. They are only held while the next byte can decide.
    fn held(&self) -> &'static [u8] {
        match self.state {
            State::Esc => b"\x1b",
            State::Csi => b"\x1b[",
            State::Csi6 => b"\x1b[6",
            _ => b"",
        }
    }

    /// Takes the next read of the process's output.
    pub fn feed(&mut self, chunk: &[u8]) -> Fed {
        let mut pass = Vec::with_capacity(chunk.len() + 3);
        let mut answer = false;
        for (at, &byte) in chunk.iter().enumerate() {
            if self.is_done() {
                pass.extend_from_slice(&chunk[at..]);
                break;
            }
            answer |= self.step(byte, &mut pass);
        }
        Fed { pass, answer }
    }

    /// The process's output ended: whatever was held back is not going to be completed.
    pub fn finish(&mut self) -> Vec<u8> {
        let held = self.held().to_vec();
        self.state = State::Done;
        held
    }

    /// One byte. Returns true when it completes the startup query.
    fn step(&mut self, byte: u8, pass: &mut Vec<u8>) -> bool {
        use State::*;
        match (self.state, byte) {
            (Esc, b'[') => {
                self.state = Csi;
                return false;
            }
            (Csi, b'6') => {
                self.state = Csi6;
                return false;
            }
            (Csi6, b'n') => {
                self.state = Done;
                return true;
            }
            _ => {}
        }

        // Not the query after all: what was held goes on first, in order.
        pass.extend_from_slice(self.held());
        // (next state, whether this byte goes on; false when it is held instead)
        let (next, keep) = match (self.state, byte) {
            (Ground, ESC) => (Esc, false),
            (Ground, _) => (Done, true),
            (Esc, ESC) | (Csi | Csi6 | OtherCsi | EscIntermediate, ESC) => (Esc, false),
            (Esc, b']' | b'P' | b'X' | b'^' | b'_') => (Str, true),
            (Esc, 0x20..=0x2f) => (EscIntermediate, true),
            (Esc, 0x30..=0x7e) => (Ground, true),
            (Csi | Csi6 | OtherCsi, 0x20..=0x3f) => (OtherCsi, true),
            (Csi | Csi6 | OtherCsi, 0x40..=0x7e) => (Ground, true),
            (EscIntermediate, 0x20..=0x2f) => (EscIntermediate, true),
            (EscIntermediate, 0x30..=0x7e) => (Ground, true),
            (Str, BEL) => (Ground, true),
            // An ESC inside a string ends it and opens a new sequence (ST is `ESC \`, a
            // two-byte escape), as in a VT parser. Held, since `ESC [ 6 n` may follow.
            (Str, ESC) => (Esc, false),
            (Str, _) => (Str, true),
            // A control or 8-bit byte inside a sequence, or after an ESC that opens none.
            (Esc | Csi | Csi6 | OtherCsi | EscIntermediate, _) => (Done, true),
            (Done, _) => (Done, true),
        };
        self.state = next;
        if keep {
            pass.push(byte);
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUERY: &[u8] = b"\x1b[6n";

    /// Feeds `stream` cut at `cuts` (ascending offsets), returns what passed, how many
    /// times the query was taken, and what `finish` released.
    fn run(stream: &[u8], cuts: &[usize]) -> (Vec<u8>, usize, Vec<u8>) {
        let mut filter = StartupCursorQuery::new();
        let mut passed = Vec::new();
        let mut answers = 0;
        let mut from = 0;
        for &cut in cuts.iter().chain(std::iter::once(&stream.len())) {
            let fed = filter.feed(&stream[from..cut]);
            passed.extend(fed.pass);
            answers += usize::from(fed.answer);
            from = cut;
        }
        let rest = filter.finish();
        (passed, answers, rest)
    }

    /// Every way to cut `stream` into one, two or three reads gives the same result.
    fn assert_same_for_every_split(stream: &[u8], passed: &[u8], answers: usize) {
        let len = stream.len();
        let mut splits: Vec<Vec<usize>> = vec![vec![]];
        for a in 0..=len {
            splits.push(vec![a]);
            for b in a..=len {
                splits.push(vec![a, b]);
            }
        }
        for cuts in splits {
            let (got, n, rest) = run(stream, &cuts);
            let mut all = got;
            all.extend(rest);
            assert_eq!(
                (&all[..], n),
                (passed, answers),
                "cut at {cuts:?} of {:?}",
                String::from_utf8_lossy(stream)
            );
        }
    }

    #[test]
    fn the_bare_query_is_taken_and_answered() {
        let (passed, answers, rest) = run(QUERY, &[]);
        assert_eq!(
            (passed.as_slice(), answers, rest.as_slice()),
            (&b""[..], 1, &b""[..])
        );
    }

    #[test]
    fn conhosts_mode_sets_before_the_query_pass_and_the_query_does_not() {
        let stream = b"\x1b[?9001h\x1b[?1004h\x1b[6n";
        assert_same_for_every_split(stream, b"\x1b[?9001h\x1b[?1004h", 1);
    }

    #[test]
    fn a_title_and_other_escapes_do_not_close_the_window() {
        // OSC title ended by BEL, one ended by ST, a two-byte escape, one with an
        // intermediate byte: all escape sequences, however much text sits inside.
        let before = b"\x1b]0;C:\\Program Files\\Git\\bin\\bash.exe\x07\x1b]2;a title\x1b\\\x1b=\x1b(B\x1b[2J\x1b[H";
        let mut stream = before.to_vec();
        stream.extend_from_slice(QUERY);
        assert_same_for_every_split(&stream, before, 1);
    }

    #[test]
    fn text_before_the_query_closes_the_window() {
        for first in [&b"hello "[..], b"\r\n", b"\n", b" ", b"\x07", b"\xc3\xa9"] {
            let mut stream = first.to_vec();
            stream.extend_from_slice(QUERY);
            assert_same_for_every_split(&stream, &stream, 0);
        }
    }

    #[test]
    fn text_after_escapes_closes_it_too() {
        let stream = b"\x1b[?25l\x1b[2Jprompt\x1b[6n";
        assert_same_for_every_split(stream, stream, 0);
    }

    #[test]
    fn only_the_first_query_is_taken_the_rest_pass_through() {
        let stream = b"\x1b[?9001h\x1b[6n\x1b[6nafter\x1b[6n";
        assert_same_for_every_split(stream, b"\x1b[?9001h\x1b[6nafter\x1b[6n", 1);
    }

    #[test]
    fn a_query_in_a_later_read_is_not_taken_again() {
        let mut filter = StartupCursorQuery::new();
        let first = filter.feed(b"\x1b[6n");
        assert!(first.answer && first.pass.is_empty());
        assert!(filter.is_done());
        let later = filter.feed(b"\x1b[6n");
        assert!(!later.answer);
        assert_eq!(later.pass, QUERY);
    }

    #[test]
    fn lookalikes_are_not_the_query() {
        for stream in [
            &b"\x1b[?6n"[..],
            b"\x1b[5n",
            b"\x1b[16n",
            b"\x1b[6;1H",
            b"\x1b[6~",
            b"\x1b[6",
            b"\x1b[",
            b"\x1b",
            b"\x1b[6m",
            b"\x1b6n",
            b"\x1b[>6n",
        ] {
            assert_same_for_every_split(stream, stream, 0);
        }
    }

    #[test]
    fn a_held_prefix_that_turns_out_to_be_something_else_is_released_in_order() {
        let mut filter = StartupCursorQuery::new();
        for (feed, pass) in [
            (&b"\x1b"[..], &b""[..]),
            (b"[", b""),
            (b"6", b""),
            (b";1Hx", b"\x1b[6;1Hx"),
        ] {
            let fed = filter.feed(feed);
            assert_eq!((fed.pass.as_slice(), fed.answer), (pass, false));
        }
        assert!(filter.is_done());
    }

    #[test]
    fn a_new_escape_ends_the_held_one() {
        // `ESC ESC [ 6 n`: the first ESC opens nothing, the second opens the query.
        assert_same_for_every_split(b"\x1b\x1b[6n", b"\x1b", 1);
        // `ESC [ ESC [ 6 n`.
        assert_same_for_every_split(b"\x1b[\x1b[6n", b"\x1b[", 1);
    }

    #[test]
    fn at_most_the_query_prefix_is_ever_held_and_eof_releases_it() {
        for prefix in [&b"\x1b"[..], b"\x1b[", b"\x1b[6"] {
            let mut filter = StartupCursorQuery::new();
            let fed = filter.feed(prefix);
            assert!(fed.pass.is_empty() && !fed.answer);
            assert_eq!(filter.finish(), prefix);
            assert!(filter.is_done());
            assert!(filter.finish().is_empty());
        }
        // Inside any other sequence nothing is held: it all goes on at once.
        for open in [&b"\x1b[?25"[..], b"\x1b]0;ti", b"\x1b("] {
            let mut filter = StartupCursorQuery::new();
            assert_eq!(filter.feed(open).pass, open);
            assert!(filter.finish().is_empty());
        }
        // An ESC inside a string is held like any ESC: it may start the query.
        let mut filter = StartupCursorQuery::new();
        assert_eq!(filter.feed(b"\x1b]0;t\x1b").pass, b"\x1b]0;t");
        assert_eq!(filter.finish(), b"\x1b");
    }

    #[test]
    fn an_esc_inside_a_string_ends_it_like_in_a_vt_parser() {
        // The OSC is cut short by `ESC [ 6 n`: that is the query, not part of the title.
        assert_same_for_every_split(b"\x1b]0;t\x1b[6n", b"\x1b]0;t", 1);
        assert_same_for_every_split(b"\x1bP1$r\x1b[?25l\x1b[6n", b"\x1bP1$r\x1b[?25l", 1);
        // A proper ST, a second OSC after an aborted one, a plain ESC ESC.
        assert_same_for_every_split(b"\x1b]0;t\x1b\\\x1b[6n", b"\x1b]0;t\x1b\\", 1);
        assert_same_for_every_split(b"\x1b]0;a\x1b]0;b\x07\x1b[6n", b"\x1b]0;a\x1b]0;b\x07", 1);
        assert_same_for_every_split(b"\x1b]0;t\x1b\x1b[6n", b"\x1b]0;t\x1b", 1);
        // Text after the aborted string is text: the window closes.
        let text = b"\x1b]0;t\x1bxhello\x1b[6n";
        assert_same_for_every_split(text, text, 0);
    }

    #[test]
    fn the_reply_carries_the_given_position() {
        assert_eq!(StartupCursorQuery::new().reply(), b"\x1b[1;1R");
        assert_eq!(StartupCursorQuery::new().reply(), REPLY);
        assert_eq!(StartupCursorQuery::default().reply(), REPLY);
        assert_eq!(StartupCursorQuery::at(3, 1).reply(), b"\x1b[3;1R");
        assert_eq!(StartupCursorQuery::at(12, 80).reply(), b"\x1b[12;80R");
        // 0 is not a position: it counts as 1.
        assert_eq!(StartupCursorQuery::at(0, 0).reply(), REPLY);
        assert_eq!(StartupCursorQuery::at(0, 7).reply(), b"\x1b[1;7R");
        assert_eq!(
            StartupCursorQuery::at(u16::MAX, 1).reply(),
            b"\x1b[65535;1R"
        );
    }

    #[test]
    fn nothing_is_taken_after_the_window_is_closed() {
        let mut filter = StartupCursorQuery::new();
        assert_eq!(filter.feed(b"x").pass, b"x");
        assert!(filter.is_done());
        let fed = filter.feed(b"\x1b[6n");
        assert_eq!((fed.pass.as_slice(), fed.answer), (QUERY, false));
    }
}
