// The notices that an agent CLI shows only on its screen (docs/spec/sessions.md#screen-notices), such as the startup warning of a model that
// the account does not serve, which neither the session file nor a hook holds. The rows of the screen are split at the input of the CLI:
// the rows above it are the transcript, whose warning rows are notices, and the rows under it are the footer, where only the warning count
// of codex is a notice; the status line of the person under the input of claude is not part of the conversation.

// The row of the input of each kind: claude draws its input between two rules, codex draws it as a row that starts with ›.
const INPUT = { claude: /^❯/u, codex: /^› /u };
const RULE = /^─+$/u;
// A warning row of the transcript, and the row that continues a warning that wrapped: indented by two spaces.
const WARNING = /^⚠\s+(\S.*)$/u;
const CONTINUES = /^ {2}\S/u;
// The warning count of codex under its input, `⚠ 3 warnings · f2 to view`; the warnings themselves are in its panel, which
// agents.session.warnings reads (commands.js).
const COUNT = /⚠\s+((\d+)\s+warnings?)\s+·\s+f2 to view/u;

/**
 * The notices on the rows of the screen of an agent CLI of kind: [{key, text, data: {count}}], in the order of the rows. key names the
 * notice within its session: the text of a warning, or `count:<n>` for the warning count, so the same notice that the screen draws again is
 * one notice and a new count is another. A screen without the input row of its kind gives none, and so does a kind without a known input.
 */
export function screenNotices(kind, rows) {
  const input = INPUT[kind];
  if (input === undefined) return [];
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const at = trimmed.findLastIndex((row) => input.test(row));
  if (at === -1) return [];
  // The transcript ends above the input: for claude above the rule over its input row.
  let end = at;
  if (kind === "claude" && end > 0 && RULE.test(trimmed[end - 1])) end -= 1;
  const notices = [];
  for (let index = 0; index < end; index += 1) {
    const match = WARNING.exec(trimmed[index]);
    if (match === null) continue;
    let text = match[1];
    while (index + 1 < end && CONTINUES.test(trimmed[index + 1])) {
      index += 1;
      text += ` ${trimmed[index].trim()}`;
    }
    notices.push({ key: `warning:${text}`, text, data: { count: null } });
  }
  if (kind === "codex") {
    for (const row of trimmed.slice(at + 1)) {
      const match = COUNT.exec(row);
      if (match !== null) notices.push({ key: `count:${match[2]}`, text: match[1], data: { count: Number(match[2]) } });
    }
  }
  return notices;
}

// The effort row of claude above the rule over its input, such as `● high · /effort`.
const EFFORT = /^\s*\S\s+([a-z]+)\s+·\s+\/effort$/u;

/**
 * The effort that the screen of an agent CLI of kind names, or null: claude names its effort in the row above the rule over its input and
 * in no record of its session file; codex names it in its rollout, so its screen is not read for it.
 */
export function screenEffort(kind, rows) {
  if (kind !== "claude") return null;
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const at = trimmed.findLastIndex((row) => INPUT.claude.test(row));
  if (at < 2 || !RULE.test(trimmed[at - 1])) return null;
  const match = EFFORT.exec(trimmed[at - 2]);
  return match === null ? null : match[1];
}
