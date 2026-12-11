//! The transcript a thread carries into another backend when it is switched to it mid-thread.
//! The new CLI has no memory of the conversation, so its first prompt is this text, then the
//! user's message. Pure: messages in, text out, the same every time (no timestamps).

use crate::domains::coder::types::ChatMessage;

/// What the transcript may take, in chars. The earlier conversation can be long, and the model
/// that reads it is about to be asked something too.
pub const HANDOFF_BUDGET_CHARS: usize = 40_000;

/// A tool call's arguments, cut to this many chars.
const ARGS_CHARS: usize = 120;
/// A tool result, cut to this many chars.
const RESULT_CHARS: usize = 200;
/// Held back for the "omitted" line when the middle of a long conversation is dropped.
const OMITTED_ROOM: usize = 48;

const OPEN: &str = "[Earlier conversation]";
const CLOSE: &str = "[End of the earlier conversation. The user's next message follows.]";

/// The first `max` chars of `text`, with `…` after them when there was more. Cuts on a char
/// boundary, so multi-byte text is never split.
fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// One message as a line of the transcript, `None` for what it leaves out: reasoning, system
/// text, and messages with nothing in them. `cap` bounds one message, so a huge paste cannot
/// take the whole budget.
fn render(m: &ChatMessage, cap: usize) -> Option<String> {
    let text = m.content.as_deref().map(str::trim).unwrap_or_default();
    match m.role.as_str() {
        "user" if !text.is_empty() => Some(format!("User: {}", cut(text, cap))),
        "assistant" => match m.tool_calls.as_deref() {
            // The text of a message that calls a tool is the reasoning that led to it.
            Some(calls) if !calls.is_empty() => {
                let lines: Vec<String> = calls
                    .iter()
                    .map(|c| match one_line(&c.function.arguments).as_str() {
                        "" => format!("[ran {}]", c.function.name),
                        args => format!("[ran {}: {}]", c.function.name, cut(args, ARGS_CHARS)),
                    })
                    .collect();
                Some(cut(&lines.join("\n"), cap))
            }
            _ if !text.is_empty() => Some(format!("Assistant: {}", cut(text, cap))),
            _ => None,
        },
        "tool" if !text.is_empty() => Some(format!("[result: {}]", cut(&one_line(text), RESULT_CHARS))),
        _ => None,
    }
}

/// The entries joined, or, over `budget`, the opening one and the newest that fit beside it,
/// with a line saying how many between were left out. The newest is always kept.
fn fit(entries: &[String], budget: usize) -> String {
    let cost = |s: &String| s.chars().count() + 1;
    if entries.len() < 2 || entries.iter().map(cost).sum::<usize>() <= budget {
        return entries.join("\n");
    }
    let mut room = budget.saturating_sub(cost(&entries[0]) + OMITTED_ROOM);
    let mut from = entries.len();
    while from > 1 && cost(&entries[from - 1]) <= room {
        room -= cost(&entries[from - 1]);
        from -= 1;
    }
    let from = from.min(entries.len() - 1);
    let omitted = from - 1;
    let mut out = vec![entries[0].clone()];
    if omitted > 0 {
        let s = if omitted == 1 { "" } else { "s" };
        out.push(format!("[… {omitted} earlier message{s} omitted …]"));
    }
    out.extend(entries[from..].iter().cloned());
    out.join("\n")
}

/// The earlier conversation of a thread, as the text to put in front of the user's next
/// message for a backend that has none of it. `from_label` is what the user calls the
/// assistant it was held with. Reasoning is left out, a tool call is one short line and its
/// result a shorter one. `budget_chars` bounds the transcript itself (not its few lines of
/// framing). Empty when there is nothing to carry over.
pub fn build_handoff(messages: &[ChatMessage], from_label: &str, budget_chars: usize) -> String {
    let cap = (budget_chars / 4).max(1);
    let entries: Vec<String> = messages.iter().filter_map(|m| render(m, cap)).collect();
    if entries.is_empty() {
        return String::new();
    }
    let with = match from_label.trim() {
        "" => "another assistant".to_string(),
        label => format!("another assistant ({label})"),
    };
    format!(
        "This thread was held earlier with {with}, and you are taking it over. You do not remember it: \
         the transcript below is all you have of it. Tool results are shortened and reasoning is left \
         out. The user's next message follows the transcript; answer that.\n\n{OPEN}\n{}\n{CLOSE}",
        fit(&entries, budget_chars)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn say(role: &str, text: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: Some(text.into()),
            tool_calls: None,
            tool_call_id: None,
            timestamp: Some("2026-01-01T00:00:00Z".into()),
        }
    }

    /// The lines of the transcript itself, between its framing.
    fn body(handoff: &str) -> Vec<&str> {
        let start = handoff.find(OPEN).unwrap() + OPEN.len() + 1;
        let end = handoff.find(CLOSE).unwrap() - 1;
        handoff[start..end].lines().collect()
    }

    #[test]
    fn it_names_who_held_the_conversation_and_where_the_users_message_goes() {
        let h = build_handoff(&[say("user", "hi"), say("assistant", "hello")], "Claude Code", HANDOFF_BUDGET_CHARS);
        assert!(h.starts_with("This thread was held earlier with another assistant (Claude Code)"), "{h}");
        assert!(h.contains("The user's next message follows the transcript"), "{h}");
        assert!(h.ends_with(CLOSE), "{h}");
        let anon = build_handoff(&[say("user", "hi")], "  ", HANDOFF_BUDGET_CHARS);
        assert!(anon.contains("held earlier with another assistant, and"), "{anon}");
    }

    #[test]
    fn it_lists_the_turns_in_order_as_user_and_assistant_lines() {
        let h = build_handoff(
            &[say("user", "one"), say("assistant", "two"), say("user", "three\nmore of three"), say("assistant", "four")],
            "X",
            HANDOFF_BUDGET_CHARS,
        );
        assert_eq!(body(&h), ["User: one", "Assistant: two", "User: three", "more of three", "Assistant: four"]);
    }

    #[test]
    fn a_tool_call_is_one_short_line_and_the_reasoning_is_left_out() {
        let long_args = json!({ "command": "x".repeat(300) });
        let mut ran = ChatMessage::assistant_tool_call("t1", "Bash", &json!({ "command": "ls -la" }), Some("I should list the files".into()));
        ran.timestamp = None;
        let mut big = ChatMessage::assistant_tool_call("t2", "Read", &long_args, None);
        big.timestamp = None;
        let result = ChatMessage::tool_result("t1", format!("first line\nsecond {}", "y".repeat(400)));
        let h = build_handoff(&[say("user", "go"), ran, result, big, say("assistant", "done")], "X", HANDOFF_BUDGET_CHARS);
        let lines = body(&h);
        assert_eq!(lines[1], r#"[ran Bash: {"command":"ls -la"}]"#);
        assert!(!h.contains("I should list"), "reasoning stays out");
        assert!(lines[2].starts_with("[result: first line second yyy") && lines[2].ends_with("…]"), "{}", lines[2]);
        assert_eq!(lines[2].chars().count(), "[result: ".len() + 200 + 2);
        assert!(lines[3].starts_with("[ran Read: {\"command\":\"xxx") && lines[3].ends_with("…]"), "{}", lines[3]);
        assert_eq!(lines[3].chars().count(), "[ran Read: ".len() + 120 + 2);
        assert_eq!(lines[4], "Assistant: done");
    }

    #[test]
    fn what_has_nothing_to_say_is_skipped() {
        let mut no_args = ChatMessage::assistant_tool_call("t", "Glob", &json!(null), None);
        no_args.tool_calls.as_mut().unwrap()[0].function.arguments = String::new();
        let h = build_handoff(&[say("system", "rules"), say("user", "  "), say("assistant", ""), no_args], "X", 1000);
        assert_eq!(body(&h), ["[ran Glob]"]);
    }

    #[test]
    fn an_empty_conversation_carries_nothing() {
        assert_eq!(build_handoff(&[], "X", HANDOFF_BUDGET_CHARS), "");
        assert_eq!(build_handoff(&[say("system", "rules"), say("assistant", " ")], "X", HANDOFF_BUDGET_CHARS), "");
    }

    #[test]
    fn it_is_the_same_every_time() {
        let messages = [say("user", "a"), say("assistant", "b")];
        let h = build_handoff(&messages, "X", HANDOFF_BUDGET_CHARS);
        assert_eq!(h, build_handoff(&messages, "X", HANDOFF_BUDGET_CHARS));
        assert!(!h.contains("2026"), "no timestamps");
    }

    #[test]
    fn over_budget_it_keeps_the_first_message_and_the_newest_and_counts_the_rest() {
        let messages: Vec<ChatMessage> = (0..40)
            .map(|i| say(if i % 2 == 0 { "user" } else { "assistant" }, &format!("message number {i:02}")))
            .collect();
        let budget = 400;
        let h = build_handoff(&messages, "X", budget);
        let lines = body(&h);
        assert_eq!(lines[0], "User: message number 00", "the opening message stays");
        assert_eq!(*lines.last().unwrap(), "Assistant: message number 39", "so does the newest");
        let shown = lines.len() - 2; // the first, and the omitted line
        let omitted = 40 - 1 - shown;
        assert_eq!(lines[1], format!("[… {omitted} earlier messages omitted …]"));
        assert!(omitted > 0 && shown > 1, "the newest run of messages is kept, not just one");
        // What is kept after the marker is the unbroken tail of the conversation.
        let tail: Vec<String> = (40 - shown..40)
            .map(|i| format!("{}: message number {i:02}", if i % 2 == 0 { "User" } else { "Assistant" }))
            .collect();
        assert_eq!(lines[2..], tail[..]);
        assert!(lines.iter().map(|l| l.chars().count() + 1).sum::<usize>() <= budget);
        assert!(!h.contains("message number 05"));
    }

    #[test]
    fn a_conversation_that_fits_is_not_cut() {
        let messages: Vec<ChatMessage> = (0..6).map(|i| say("user", &format!("m{i}"))).collect();
        let h = build_handoff(&messages, "X", 200);
        assert_eq!(body(&h).len(), 6);
        assert!(!h.contains("omitted"));
    }

    #[test]
    fn one_omitted_message_is_said_in_the_singular() {
        let said = |role, c: &str| say(role, &c.repeat(100));
        let messages = [said("user", "a"), said("assistant", "b"), said("user", "c"), said("assistant", "d")];
        // The four take 107 + 112 + 107 + 112 = 438. After the opening one and the marker's room
        // there is space for the last two (219) but not the one before them.
        let h = build_handoff(&messages, "X", 405);
        assert!(h.contains("[… 1 earlier message omitted …]"), "{h}");
        assert!(h.contains("cccc") && h.contains("dddd") && !h.contains("bbbb"));
    }

    #[test]
    fn one_huge_message_cannot_take_the_whole_budget() {
        let messages = [say("user", &"q".repeat(50_000)), say("assistant", "ok"), say("user", &"z".repeat(50_000))];
        let h = build_handoff(&messages, "X", 1_000);
        for line in body(&h) {
            assert!(line.chars().count() <= 250 + "Assistant: ".len() + 1, "{} chars", line.chars().count());
        }
        let lines = body(&h);
        assert!(lines.first().unwrap().starts_with("User: qqq") && lines.last().unwrap().starts_with("User: zzz"));
    }

    #[test]
    fn it_cuts_on_char_boundaries() {
        // 'é' is two bytes and '😀' four: any byte-based cut lands inside one and panics.
        let text = "é😀".repeat(50);
        assert_eq!(cut(&text, 3), "é😀é…");
        assert_eq!(cut("é😀", 2), "é😀");
        let messages = [say("user", &text), say("assistant", &text), say("user", &text), say("assistant", &text)];
        for budget in [0, 1, 7, 40, 97, 120, 333] {
            let h = build_handoff(&messages, "é😀", budget);
            assert!(h.contains("é😀"), "budget {budget}");
        }
        let h = build_handoff(&[say("user", &text)], "X", 20);
        assert_eq!(body(&h), [format!("User: {}", cut(&text, 5))]);
    }
}
