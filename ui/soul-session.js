// The soul sessions of the definitions section (A74, docs/spec/definitions.md#soul-sessions): agents.session.start opens the owned
// session of a definition, or of the leader of a group, and submits the message as its first input; agents.session.status reads the
// state of each session that the page started. The target is resolved with the rules of groups.js and definition-records.js, and the
// session is opened with the owned session commands of core (core docs/spec/plugins.md#owned-sessions). The call function is the view's
// core command call.

import { parseGroups } from "./groups.js";
import { resolveDefinition } from "./definition-records.js";

const LINE_BREAK = /[\r\n]/;
const positive = (value) => Number.isFinite(value) && value > 0;
const textOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * Resolves the identifier of the definition that a session starts: definition when it is given, which must be a member of group,
 * and the leader of group otherwise. Refuses a group that is not stored, a definition outside the group, and a group with no leader.
 */
export function resolveSoulTarget(groupsValue, group, definition) {
  const groups = parseGroups(groupsValue);
  if (!Object.hasOwn(groups, group)) throw new Error(`group ${group} is not defined`);
  if (definition === undefined) {
    if (groups[group].leader === null) throw new Error(`group ${group} has no leader`);
    return groups[group].leader;
  }
  if (!groups[group].members.includes(definition)) throw new Error(`role ${definition} is not a member of group ${group}`);
  return definition;
}

/**
 * Starts the session of the target and sends the message to it. data holds the stored groups, definitions, accounts and accountFolder,
 * the terminal plugins of core.plugin-categories, the project of the page and the size of the page. Returns {session}. A message that
 * core refuses after the session opened ends that session, and the command fails with the refusal text.
 */
export async function startSoulSession(call, { group, definition, project, message }, data) {
  const id = resolveSoulTarget(data.groups, group, definition);
  if (project !== data.project) throw new Error(`project ${project} is not the project of this page`);
  if (typeof message !== "string") throw new Error("message must be a text");
  if (LINE_BREAK.test(message)) throw new Error("message must not contain CR or LF");
  if (!Array.isArray(data.terminals)) throw new Error("core.plugin-categories has no terminal list");
  const target = resolveDefinition(data.definitions, data.accounts, data.accountFolder, id);
  if (!data.terminals.includes(target.plugin)) throw new Error(`plugin ${target.plugin} is not a terminal plugin`);
  const { width, height, scale } = data.size;
  if (![width, height, scale].every(positive)) throw new Error("size width, height and scale must be positive numbers");
  const params = { program: target.program, args: target.args, role: target.role, directory: target.cwd };
  const reply = await call("core.session.open", { plugin: target.plugin, params, size: { width, height, scale } });
  const session = reply?.session;
  if (typeof session !== "string" || session === "") throw new Error("core.session.open reply has no session");
  try {
    await call("core.session.submit", { session, text: message });
  } catch (error) {
    const reason = textOf(error);
    try {
      await call("core.session.end", { session });
    } catch (end) {
      throw new Error(`session ${session} got no message: ${reason}; core.session.end ${session} failed: ${textOf(end)}`);
    }
    throw new Error(`session ${session} got no message: ${reason}; session ${session} ended`);
  }
  return { session };
}

/**
 * The status agents.session.status: one {session, state} for each started session, in the order of the start. The state is running while
 * core.sessions lists the session, and ended once it does not.
 */
export function sessionStatus(started, sessions) {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  const open = new Set(sessions.map((entry) => entry?.session));
  return started.map((session) => ({ session, state: open.has(session) ? "running" : "ended" }));
}

/**
 * Ends a session that the page started, with core.session.end. A session that the page did not start is refused, so the command ends
 * only the sessions that agents opened.
 */
export async function endSoulSession(call, { session }, started) {
  if (!started.includes(session)) throw new Error(`session ${session} was not started by agents`);
  await call("core.session.end", { session });
  return null;
}
