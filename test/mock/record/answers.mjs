// The answer of the recorder to a question of a CLI (docs/spec/sessions.md#mock). A question is answered only with the keys of an answer of
// the scenario, and only once it has drawn the line of its keys, because a pattern of the scenario may match a question that is still
// drawing. A question that no answer of the scenario knows stops the recording: the recorder never chooses for the person, so no key that
// the scenario did not state approves a call or answers a question.

// The line of the keys that a question of claude or codex draws under its choices, such as `Enter to confirm · Esc to cancel`,
// `Enter to select` of a question of claude, `Press enter to continue` of codex, and `Enter to view · Esc to close` of the MCP menu of claude.
export const KEYS_LINE = /(enter|Enter) (to )?(confirm|continue|select|view)|(esc|Esc) (to )?(skip|cancel|close|go back)/u;

/**
 * The answer to the screen text plain: {keys, writes} for an answer of the scenario whose pattern the screen matches, {stop} for a drawn question
 * that no answer knows, or null when the screen shows no drawn question.
 */
export function answerOf(plain, answers, programState) {
  if (!KEYS_LINE.test(plain)) return null;
  for (const answer of answers ?? []) {
    // An answer with wait leaves the question to a later step of the scenario, such as a visit of the address that it shows.
    if (new RegExp(answer.pattern, "u").test(plain)) return answer.wait === true ? { wait: true, pattern: answer.pattern } : { keys: answer.keys, ...(answer.writes === undefined ? {} : { writes: answer.writes }), pattern: answer.pattern };
  }
  // A program that reports working draws no question of its own; the line of keys then belongs to its output.
  if (programState === "working") return null;
  return { stop: "unknown question" };
}

/**
 * Whether the screen text plain shows the whole line text that the recorder typed, also when the CLI wraps it over rows and indents its
 * rows. Enter is typed only then: an Enter that the CLI reads together with the line, as a pasted line, becomes a new line of the input and
 * sends nothing.
 */
export function showsLine(plain, text) {
  const squeeze = (value) => value.replace(/\s+/gu, "");
  return squeeze(plain).includes(squeeze(text));
}
