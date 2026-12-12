// The soul sessions of the definitions section (A74, docs/spec/definitions.md#soul-sessions): agents.session.start opens the owned
// session of a definition, or of the leader of a group, with the input of its CLI, and sends the message as its first input; agents.session.status reads the
// state of each session that the page started. The target is resolved with the rules of groups.js and definition-records.js, and the
// session is opened with the owned session commands of core (core docs/spec/plugins.md#owned-sessions). The call function is the view's
// core command call.

import { parseGroups } from "./groups.js";
import { resolveDefinition } from "./definition-records.js";
import { interfaceOf, programInput } from "./accounts.js";
import { inputHolds, inputValue, waitScreen } from "./sessions/commands.js";

const LINE_BREAK = /[\r\n]/;
const positive = (value) => Number.isFinite(value) && value > 0;
const textOf = (error) => (error instanceof Error ? error.message : String(error));

// The isolation arguments of a session of claude: no user settings, user instructions or user-scope MCP servers, and bash as the shell
// of the tool (docs/spec/definitions.md#soul-sessions, room isolation). Codex has none.
const ISOLATION = { claude: ["--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}'] };
// The flag that skips the permission prompts of each kind, and the flags that already count as it.
const ACCEPT_ALL = {
  claude: { add: "--dangerously-skip-permissions", same: ["--dangerously-skip-permissions"] },
  codex: { add: "--yolo", same: ["--yolo", "--dangerously-bypass-approvals-and-sandbox"] },
};

/**
 * The arguments of a session: the arguments of the resolution, then --no-daemon for codex when they lack it, the isolation of the kind when
 * isolation is true, the accept-all flag
 * when acceptAll is set and the arguments hold no flag of it, --agent with the name, and the resume arguments.
 */
export function launchArguments(args, kind, { acceptAll, agent, resume, isolation }) {
  // Codex runs without its daemon, so its process holds its own thread, which the tracker finds, and its commands run in the terminal
  // session of the soul (docs/spec/sessions.md#codex).
  const daemonless = kind === "codex" && !args.includes("--no-daemon") ? ["--no-daemon"] : [];
  const launched = [...args, ...daemonless, ...(isolation === true ? (ISOLATION[kind] ?? []) : [])];
  const accept = acceptAll && !ACCEPT_ALL[kind].same.some((one) => launched.includes(one)) ? [ACCEPT_ALL[kind].add] : [];
  return [...launched, ...accept, ...(agent === undefined ? [] : ["--agent", agent]), ...resume];
}

// Checks the options of a launch: each value that is given must have its form; an absent option has its default. A folder is absolute
// when it starts at the root of a POSIX path or at a drive letter of a Windows path.
function launchOptions({ acceptAll, agent, resume, isolation, directory }) {
  if (directory !== undefined && (typeof directory !== "string" || !/^(\/|[A-Za-z]:[\\/])/.test(directory))) {
    throw new Error("directory must be an absolute folder");
  }
  if (acceptAll !== undefined && typeof acceptAll !== "boolean") throw new Error("acceptAll must be a boolean");
  if (agent !== undefined && (typeof agent !== "string" || agent === "")) throw new Error("agent must be a non-empty text");
  if (resume !== undefined && (!Array.isArray(resume) || !resume.every((one) => typeof one === "string"))) {
    throw new Error("resume must be a list of texts");
  }
  if (isolation !== undefined && typeof isolation !== "boolean") throw new Error("isolation must be a boolean");
  return { acceptAll: acceptAll ?? false, agent, resume: resume ?? [], isolation: isolation ?? false };
}

/**
 * Resolves the session of a definition the way a start opens it: {plugin, params, cwd, input}, with params {program, args, role, directory},
 * where directory is the working folder of the definition, and input the input of the CLI of the account in the table of CLI interfaces,
 * absent for a CLI without an entry. data holds the stored groups, definitions, accounts and accountFolder, the terminal
 * plugins of core.plugin-categories and the project of the page. Refuses what resolveSoulTarget refuses, a project other than the page's,
 * and a plugin that is not a terminal plugin.
 */
export async function launchDefinition(data, options) {
  const { secrets, cli, ...launch } = await resolveLaunch(data, options);
  return launch;
}

// The launch of a definition with the secret variables that the session reads from core before it opens (definitions.md#secrets).
async function resolveLaunch(data, { group, definition, project, acceptAll, agent, resume, isolation, directory }) {
  const id = resolveSoulTarget(data.groups, group, definition);
  if (project !== data.project) throw new Error(`project ${project} is not the project of this page`);
  const options = launchOptions({ acceptAll, agent, resume, isolation, directory });
  if (!Array.isArray(data.terminals)) throw new Error("core.plugin-categories has no terminal list");
  const target = resolveDefinition(data.definitions, data.accounts, data.accountFolder, id);
  if (!data.terminals.includes(target.plugin)) throw new Error(`plugin ${target.plugin} is not a terminal plugin`);
  const account = data.accounts.find((entry) => entry.id === target.account);
  // The folder of the session: directory when the caller gives one, else the working folder of the definition.
  const folder = directory === undefined ? target.cwd : directory;
  // The home of the account receives the current settings, folders, instructions and the trust of the folder of the member before the
  // session opens (docs/spec/definitions.md#home-preparation).
  await data.prepare(account.kind, `${data.accountFolder}/${account.id}`, folder);
  // The CLI of an account of a custom provider is the CLI of its interface (A203).
  const cli = interfaceOf(account);
  const args = launchArguments(target.args, cli, options);
  // The program of the session is env, which starts the CLI of the account kind; the input is that of the CLI (A189).
  const input = programInput(cli);
  return {
    plugin: target.plugin,
    params: { program: target.program, args, role: target.role, directory: folder },
    cwd: folder,
    ...(input === undefined ? {} : { input }),
    secrets: target.secrets,
    cli,
  };
}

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
 * Starts the session of the target, with the input of its CLI, and sends the message to it. data holds the stored groups, definitions, accounts and accountFolder,
 * the terminal plugins of core.plugin-categories, the project of the page and the size of the page. Returns {session}.
 *
 * The session opens deferred with the secret variables of the launch as env (docs/spec/definitions.md#secrets): each value is read with
 * core.settings.secret.read, held in memory until the open request, and sent in no other request or error text. Then the session starts,
 * and the message is sent with core.session.send. A start or a message that core refuses after the session opened ends that session, and the command fails
 * with the refusal text.
 */
export async function startSoulSession(call, { group, definition, project, message, acceptAll, agent, resume }, data) {
  const launch = await resolveLaunch(data, { group, definition, project, acceptAll, agent, resume });
  if (message !== undefined && typeof message !== "string") throw new Error("message must be a text");
  if (typeof message === "string" && LINE_BREAK.test(message)) throw new Error("message must not contain CR or LF");
  const { width, height, scale } = data.size;
  if (![width, height, scale].every(positive)) throw new Error("size width, height and scale must be positive numbers");
  // The key of an account of a custom provider is added by core with core.session.secrets, so the plugin never reads it (A203).
  const keys = launch.secrets.filter((secret) => secret.account !== undefined);
  const env = [];
  for (const secret of launch.secrets) if (secret.account === undefined) env.push({ name: secret.name, value: await readSecret(call, secret) });
  const reply = await call("core.session.open", {
    plugin: launch.plugin,
    params: launch.params,
    size: { width, height, scale },
    env,
    deferred: true,
    ...(launch.input === undefined ? {} : { input: launch.input }),
  });
  const session = reply?.session;
  if (typeof session !== "string" || session === "") throw new Error("core.session.open reply has no session");
  try {
    if (keys.length > 0) await call("core.session.secrets", { session, secrets: keys });
    await call("core.session.start", { session });
  } catch (error) {
    await endRefused(call, session, "did not start", error);
  }
  if (message === undefined) return { session };
  let ended = false;
  try {
    await sendFirst(call, session, launch.cli, message, data.follow, () => { ended = true; });
  } catch (error) {
    if (ended) throw error;
    await endRefused(call, session, "got no message", error);
  }
  return { session };
}

// Whether the rows above the input line of kind show the message, its white space left out: the prompt that the CLI drew in its history
// when it took the line. A session that the start opened has no history before its first message.
function shownAbove(rows, kind, message) {
  const flat = (text) => text.replace(/\s+/gu, "");
  const prompt = kind === "claude" ? /^\s*❯/u : /^\s*›/u;
  const last = rows.findLastIndex((row) => prompt.test(row));
  const above = rows.slice(0, last < 0 ? rows.length : last).map((row) => flat(row.replace(prompt, ""))).join("");
  return above.includes(flat(message));
}

/**
 * Sends the first message of a start when the CLI is ready for it and waits until the CLI took it (docs/spec/definitions.md#first-message).
 * follow is {screen(session, fn), sessions(fn)}: screen is runtime.session.watch, which calls fn after each change of the screen, and sessions
 * calls fn with each value of core.sessions; each returns its stop. Ready is a read of core.session.read that shows the empty input line of
 * the CLI; taken is a report of the program state after the send that is working or blocked, whatever reports follow it, or a read that shows the input line empty
 * after it showed the message or with the message drawn above it. A report after the send that is idle while a read after it still shows the message fails. A question box
 * before the input line fails. A session that ends fails, and gone() tells that it needs no end. The waits run on these events only.
 */
async function sendFirst(call, session, kind, message, follow, gone) {
  if (follow === null || follow === undefined || typeof follow.screen !== "function" || typeof follow.sessions !== "function") {
    throw new Error(`the core of this window tells no change of the screen of session ${session} (runtime.session.watch)`);
  }
  let changes = 0;
  let wake = null;
  let ended = null;
  let program = null;
  let reports = 0;
  let sent = false;
  // The count of reports at the send, and whether a report after it was working or blocked: a turn can report working and idle again
  // between two reads, so the test of a read sees the turn by this mark and not by the last state.
  let entered = Infinity;
  let worked = false;
  const changed = () => {
    changes += 1;
    wake?.();
  };
  const end = (reason) => {
    if (ended !== null) return;
    ended = reason;
    wake?.();
  };
  const stops = [];
  try {
    const screen = follow.screen(session, changed);
    stops.push(screen);
    screen?.ready?.catch?.((error) => end(new Error(`the screen of session ${session} cannot be followed: ${textOf(error)}`)));
    stops.push(follow.sessions((value) => {
      if (!Array.isArray(value)) return;
      const entry = value.find((item) => item?.session === session);
      if (entry === undefined) {
        gone();
        end(new Error(`session ${session} ended before ${sent ? "it took its message" : "its message"}`));
        return;
      }
      const next = entry.program?.state ?? null;
      if (next === null) return;
      program = next;
      reports += 1;
      if (reports > entered && (next === "working" || next === "blocked")) worked = true;
      changed();
    }));
    // Reads the screen once, and again after each change, until test(rows, cells, {program, reports}) gives a value.
    const until = async (test) => {
      for (;;) {
        if (ended !== null) throw ended;
        const seen = changes;
        const state = { program, reports };
        const reply = await call("core.session.read", { session });
        if (!Array.isArray(reply?.rows) || reply.rows.some((row) => typeof row !== "string")) throw new Error(`core.session.read rows of ${session} are not a list of texts`);
        const cells = Array.isArray(reply.cells) && reply.cells.length === reply.rows.length ? reply.cells : undefined;
        const value = test(reply.rows, cells, state);
        if (value !== undefined) return value;
        if (ended !== null) throw ended;
        if (changes === seen) await new Promise((resolve) => { wake = resolve; });
        wake = null;
      }
    };
    await until((rows, cells) => {
      const box = waitScreen(rows, kind);
      if (box !== null) throw new Error(`session ${session} shows the question ${JSON.stringify(box.question ?? box.title)} before its message`);
      return inputValue(rows, kind, { cells })?.text === "" ? true : undefined;
    });
    entered = reports;
    await call("core.session.send", { session, text: message });
    sent = true;
    let held = false;
    await until((rows, cells, state) => {
      const after = state.reports > entered;
      if (worked) return true;
      const value = inputValue(rows, kind, { cells });
      const holds = value !== null && inputHolds(rows, kind, message, { cells });
      if (holds) held = true;
      else if (value?.text === "" && (held || shownAbove(rows, kind, message))) return true;
      if (after && state.program === "idle" && holds) throw new Error(`${kind} stays idle and the input line still holds ${JSON.stringify(message)}`);
      return undefined;
    });
  } finally {
    for (const stop of stops) if (typeof stop === "function") stop();
  }
}

// The resume arguments of each kind, which follow the arguments of a definition (docs/spec/definitions.md#soul-sessions).
const SOUL_RESUME = {
  claude: (conversation) => ["--resume", conversation],
  codex: (conversation) => ["resume", conversation],
};

/**
 * Starts again the definition of a soul session that ended, with the resume arguments of the conversation of the kind, as a new soul
 * session: launches maps each session that the service started to the options of its start {group, definition, project, acceptAll, agent}.
 * Refused for a session that the service did not start, a kind without resume, and a definition whose account is of another kind; the
 * other refusals are those of agents.session.start. Returns {session} of the new session.
 */
export async function resumeSoulSession(call, { session, kind, conversation }, launches, data) {
  const options = launches.get(session);
  if (options === undefined) throw new Error(`session ${session} was not started by agents`);
  if (!Object.hasOwn(SOUL_RESUME, kind)) throw new Error(`a session of kind ${kind} cannot be resumed`);
  const target = resolveDefinition(data.definitions, data.accounts, data.accountFolder, resolveSoulTarget(data.groups, options.group, options.definition));
  const account = data.accounts.find((entry) => entry.id === target.account);
  if (interfaceOf(account) !== kind) throw new Error(`session ${session} runs a ${account.kind} account, not ${kind}`);
  return startSoulSession(call, { ...options, resume: SOUL_RESUME[kind](conversation) }, data);
}

// Reads the value of a secret variable with core.settings.secret.read. A key with no stored value is refused, and the error names the key only.
async function readSecret(call, { name, plugin, key }) {
  const reply = await call("core.settings.secret.read", { plugin, key });
  if (typeof reply?.value !== "string") throw new Error(`secret ${plugin}.${key} has no stored value for variable ${name}`);
  return reply.value;
}

// Ends a session that a refused step left open, then throws the refusal with the session identifier. A failed end is named in the error too.
async function endRefused(call, session, step, error) {
  const reason = textOf(error);
  try {
    await call("core.session.end", { session });
  } catch (end) {
    throw new Error(`session ${session} ${step}: ${reason}; core.session.end ${session} failed: ${textOf(end)}`);
  }
  throw new Error(`session ${session} ${step}: ${reason}; session ${session} ended`);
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

/**
 * Sends a text to a session that the page started, with core.session.send (A85). A session that the page did not start is refused,
 * and so is a text that is not a text or that holds CR or LF, which core.session.send refuses only after a call; nothing is sent then.
 */
export async function sendSoulSession(call, { session, text }, started) {
  if (!started.includes(session)) throw new Error(`session ${session} was not started by agents`);
  if (typeof text !== "string") throw new Error("text must be a text");
  if (LINE_BREAK.test(text)) throw new Error("text must not contain CR or LF");
  await call("core.session.send", { session, text });
  return null;
}
