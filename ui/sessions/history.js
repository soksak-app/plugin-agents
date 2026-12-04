// The past sessions of the homes of a kind (docs/spec/sessions.md#past-sessions): the program session history lists each home a page at a
// time, newest first; the section merges the pages of the homes, leaves out the sessions that a followed tab runs, and resumes a past
// session with agents.session.resume.

// The mode of the program session that lists the past sessions of a home of each kind.
const MODES = { claude: "history", codex: "codex-history" };
export const HISTORY_KINDS = Object.keys(MODES);
const LIMIT = 50;

const lines = (stdout) => stdout.split("\n").filter((line) => line !== "");

/**
 * The past sessions of the kind in the homes, newest first: {sessions, next}. run(args) resolves to the stdout of the program session;
 * before is a time in milliseconds, 0 for now; exclude holds the sessions to leave out, such as those of the followed tabs. next is the
 * time to pass as before for the next page, or null when no home holds an older session.
 */
export async function pastSessions(run, homes, { kind = "claude", limit = LIMIT, before = 0, exclude = [] } = {}) {
  if (!HISTORY_KINDS.includes(kind)) throw new Error(`the past sessions of kind ${kind} are not listed`);
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMIT) throw new Error(`limit must be an integer from 1 to ${LIMIT}`);
  if (!Number.isInteger(before) || before < 0) throw new Error("before must be a non-negative integer of milliseconds");
  const skip = new Set(exclude);
  const all = [];
  let more = false;
  for (const home of homes) {
    const out = lines(await run([MODES[kind], home, String(before)]));
    const tail = JSON.parse(out.pop());
    if (tail.next !== null) more = true;
    for (const line of out) {
      const entry = JSON.parse(line);
      if (!skip.has(entry.session)) all.push(entry);
    }
  }
  all.sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  const sessions = all.slice(0, limit);
  // The next page starts at the millisecond after the time of the last session, so it may repeat that session and passes over none.
  const next = (more || all.length > limit) && sessions.length > 0 ? Date.parse(sessions.at(-1).last) + 1 : null;
  return { sessions, next };
}

/** The group 지난 세션 of the running agents tree: a row for each past session, or no group without one. */
export function historyGroup(sessions) {
  if (sessions.length === 0) return [];
  return [{
    kind: "group",
    id: "agents.history",
    name: "지난 세션",
    children: sessions.map((entry) => ({ kind: "past", id: `${entry.home}/${entry.session}`, name: entry.title ?? entry.session, agent: entry.kind, past: entry })),
  }];
}

/** The resume of the row of a past session: the parameters of agents.session.resume, or null for a session without a working folder. */
export function resumeParams(past) {
  if (typeof past?.cwd !== "string" || !past.cwd.startsWith("/")) return null;
  return { kind: past.kind, session: past.session, cwd: past.cwd, home: past.home };
}
