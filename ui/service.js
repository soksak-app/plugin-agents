// The service of agents (docs/spec/service.md): the page without presentation that each window runs whatever its layout, so the commands
// and the statuses of the plugin do not depend on the sections that the sidebars show. It follows the sessions of the agent tabs of the
// window with one tracker, gives their notices, reads, writes and resumes them, lists the past sessions, keeps the relay, stores the groups
// and the definitions, starts the soul sessions, which it owns, and lists the connected maker groups. The sections draw from its statuses
// and run its commands; the commands that open a dialog stay with the sections, because a service presents nothing.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge, createViewReporter } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { createMakerListing } from "./maker-listing.js";
import { GROUP_STATUS, createGroupStatus } from "./group-status.js";
import { showSession } from "./sessions.js";
import { accountFolderOf, homesOfKind, parseAccounts, storedProviders } from "./accounts.js";
import { sessionStatus as listStatus } from "./sessions/rows.js";
import { createInputLines } from "./sessions/input-lines.js";
import { createSessionTracker } from "./sessions/tracker.js";
import { createResumeActions } from "./sessions/resume-actions.js";
import { createStatusValues } from "./sessions/status-values.js";
import { createScreenReads } from "./sessions/screen-reads.js";
import { createScreenFollow } from "./sessions/screen-follow.js";
import { createProgress } from "./sessions/progress.js";
import { createSurfaceRegistrations, followRegistered } from "./sessions/surface-registrations.js";
import { screenEffort, screenNotices } from "./sessions/screen-notices.js";
import { answerSession, clearSession, interruptSession, draftSession, readSession, screenValues, respondSession, resumeSession, resumeSessionInTab, sessionChoices, sessionMetaOnScreen, sessionWarnings, submitSession, tabScreenRows } from "./sessions/commands.js";
import { changeDefinitionRecord, createGroupRecord, defineDefinitionRecord, terminalPlugin } from "./definition-commands.js";
import { relayAction } from "./sessions/relay.js";
import { pastSessions } from "./sessions/history.js";
import { createSessionNotices } from "./sessions/notices.js";
import { createServiceRuns } from "./program-slots.js";
import { parseGroups } from "./groups.js";
import { parseDefinitions, removeDefinition } from "./definition-records.js";
import { removeMember, setLeader } from "./roles.js";
import { endSoulSession, launchDefinition, resumeSoulSession, sendSoulSession, sessionStatus as startedStatus, startSoulSession } from "./soul-session.js";

const WHERE = "agents.service";
const GROUPS = "groups";
const DEFINITIONS = "definitions";

// Errors that occur before the bridge exists wait in losses and are written to the application log once it does.
const losses = [];
let reportError = (where, text) => losses.push([where, text]);
const bridge = createViewBridge({
  handler: window.webkit.messageHandlers["sok-view"],
  // The reports of the calls are classed by core: the counts and the ends that a cancel or a closed surface caused are console records.
  report: createViewReporter({ reportError: (error) => reportError("view calls", error.message), console: window.console }),
});
reportError = (where, text) => bridge.runtime.error(where, text);
for (const [where, text] of losses.splice(0)) reportError(where, text);

const start = window.sokSurface;
if (start === null || typeof start !== "object") throw new Error("the service of agents has no start values: window.sokSurface is missing");
// The project of the window, or null at the home of a window without a project: the commands of the stored groups and definitions need one.
const root = start.project?.root ?? null;
const projectRoot = () => {
  if (root === null) throw new Error("the window shows no project");
  return root;
};

const exposure = createExpose(exposurePort(bridge, WHERE, reportError), () => start.declarations);
const callCore = (name, params) => bridge.calls.request(name, params);
// The program runs of the service stay within the four open runs that core allows the surface: one watch of the sessions for each kind,
// and the other runs, such as the reads of every agent tab after a reload of the window, in the places that the watches leave
// (docs/spec/service.md#programs).
const runProgram = createServiceRuns((name, args, options) => bridge.runtime.program.run(name, args, options));
const api = { data: bridge.runtime.data, calls: bridge.calls, settings: bridge.runtime.settings, program: { ...bridge.runtime.program, run: runProgram }, dataFolder: start.dataFolder };

// The values of the watched core statuses, each replaced when its watch delivers a new one.
let grid = null;
let sessions = null;
let terminals = null;
let workbench = null;

// The size that an owned session opens with: the content size and the backing scale of the window, because the service has no place of its
// own; the tab that shows the session gives it the size of its card (core docs/spec/plugins.md#owned-sessions).
function sessionSize() {
  const { width, height, scale } = workbench ?? {};
  if (![width, height, scale].every((value) => typeof value === "number" && value > 0)) throw new Error("the size of the window is not known yet: core.window.workbench has no width, height and scale");
  return { width, height, scale };
}

// The homes of each agent kind: the home of the person, then the homes of the accounts of the kind (docs/spec/sessions.md#homes).
// The reads that start together share one run of person-home; a failed run is run again by the next read.
let personHome = null;
async function readPersonHome() {
  const result = await runProgram("person-home", ["HOME"]);
  if (result.code !== 0) throw new Error(`person-home exited with ${result.code}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}
async function homes(kind) {
  if (personHome === null) personHome = readPersonHome().catch((error) => {
    personHome = null;
    throw error;
  });
  const person = await personHome;
  const accounts = parseAccounts((await bridge.runtime.data.get("accounts")) ?? []);
  const folder = accountFolderOf(start);
  const own = kind === "claude" ? [`${person}/.claude`] : kind === "codex" ? [`${person}/.codex`] : [];
  // A provider account is a home of the CLI of its interface (A203).
  return [...own, ...homesOfKind(accounts, folder, kind)];
}

// The folders that session watch follows for a kind: the home of the person and the folder of the account homes.
async function watchRoots(kind) {
  const all = await homes(kind);
  const folder = accountFolderOf(start);
  return [...new Set(all.map((home) => (home.startsWith(`${folder}/`) ? folder : home)))];
}

// The run of the program session, whose stdout is the answer; a failed run is refused with its stderr, and signal cancels the run.
async function runSession(args, { signal } = {}) {
  const result = await runProgram("session", args, { signal });
  if (result.code !== 0) throw new Error(`session ${args[0]} exited with ${result.code}: ${result.stderr.trim()}`);
  if (result.truncated?.stdout) throw new Error(`session ${args[0]}: the output passed the limit of a program run`);
  return result.stdout;
}

// The registrations of the surfaces of the tabs, after which the service reads and follows the screen of a tab (core.surfaces).
const registrations = createSurfaceRegistrations();
// The input line of each agent tab, read after its screen changed and quieted, which the rows of agents.session.list give as input. The
// screen is followed from each registration of its status by the view of the tab, and read once at each, so a box that the screen already
// shows when the view registers, such as after a reload of the window, is read without a change of the screen.
const inputLines = createInputLines({
  watch: (tab, fn) => {
    const plugin = programsOf(grid).get(tab)?.plugin;
    if (typeof plugin !== "string") return () => {};
    return followRegistered(registrations, tab, [`status ${plugin}.screen`], () => {
      const stop = statusValues.watch(`${plugin}.screen`, tab, fn);
      stop.ready?.catch((error) => reportError(WHERE, `input line: ${plugin}.screen of ${tab}: ${error?.message ?? error}`));
      fn();
      return stop;
    });
  },
  read: async (tab, kind) => {
    const { rows, width, cells } = await tabScreenRows(callCore, grid, tab, await terminalWrites());
    return screenValues(rows, kind, { width, cells });
  },
  changed: () => publishList(),
  report: (error) => reportError(WHERE, `input line: ${error?.message ?? error}`),
});
// The one tracker of the window: it follows the session of each agent tab of core.grid (docs/spec/sessions.md#tracker).
const listListeners = new Set();
// The listeners of the changes of the sessions that the tracker reads, which agents.session.submit waits on for the prompt of its line.
const promptListeners = new Set();
const notices = createSessionNotices(callCore, (error) => reportError(WHERE, `notice: ${error?.message ?? error}`));
const tracker = createSessionTracker({
  run: runSession,
  homes,
  roots: watchRoots,
  // A session of a hidden tab that waits for the person or ended its turn gives its card a notice (docs/spec/sessions.md#notices).
  notify: (notice) => { notices.add(notice); },
  answered: (end) => notices.answered(end),
  changed: () => {
    publishList();
    resumeActions.remember(tracker.rows());
    for (const listener of [...promptListeners]) listener();
  },
});
// The prompts that agents.session.submit reads after its Enter (docs/spec/sessions.md#commands).
const sessionPrompts = {
  read: (tab) => tracker.prompts(tab),
  watch: (listener) => {
    promptListeners.add(listener);
    return () => promptListeners.delete(listener);
  },
};
// The value of agents.session.list, with the input line of each tab that the service follows on its screen.
const publishList = () => {
  const value = listStatus(tracker.rows(), inputLines);
  for (const listener of listListeners) listener(value);
};

// The resume action of each ended agent tab (docs/spec/sessions.md#resume-action): the last session of each tab is kept in the project
// data tab-sessions, which a window without a project does not have, so there the service keeps it in memory.
const TAB_SESSIONS = "tab-sessions";
const resumeActions = createResumeActions({
  read: async () => (root === null ? null : (await bridge.runtime.data.get(TAB_SESSIONS)) ?? {}),
  write: (change) => bridge.runtime.data.change(TAB_SESSIONS, change),
  command: (name, params, surface) => bridge.runtime.command(name, params, { surface }),
  // The status is followed from each registration of it and of the required entries by the view of the tab, as the input lines follow
  // the screen; the following ends, and lost runs, when the view stops holding them.
  watch: (name, surface, fn, { requires = [], lost } = {}) => followRegistered(registrations, surface, [`status ${name}`, ...requires], () => {
    const stop = statusValues.watch(name, surface, fn);
    stop.ready?.catch((error) => reportError(WHERE, `resume action: ${name} of ${surface}: ${error?.message ?? error}`));
    return () => {
      stop();
      lost?.();
    };
  }),
  resume: (tab, record) => commands["agents.session.resume"]({ ...record, tab }),
  report: (error) => reportError(WHERE, `resume action: ${error?.message ?? error}`),
});

// The command agents.session.history {kind, limit, before}: the past sessions of the homes of the kind without the followed sessions.
const followedSessions = () => tracker.rows().map((row) => row?.session).filter((session) => typeof session === "string");
async function sessionHistory(params = {}) {
  const kind = params.kind ?? "claude";
  return pastSessions(runSession, await homes(kind), { ...params, kind, exclude: followedSessions() });
}

// The terminal plugin of the setting terminalPlugin, whose declared commands write to a tab that runs its own terminal session, on the
// surface of the tab (docs/spec/sessions.md#commands); null while the setting names none, so only the owned sessions take writes.
async function terminalWrites() {
  const settings = await bridge.runtime.settings.read();
  const plugin = typeof settings?.terminalPlugin === "string" && settings.terminalPlugin !== "" ? settings.terminalPlugin : null;
  if (plugin === null) return null;
  return {
    plugin,
    command: (name, params, surface) => bridge.runtime.command(name, params, { surface }),
    // A read of the screen of a tab waits until its view registered the status of the session and the command of the rows.
    available: (surface) => registrations.when(surface, [`status ${plugin}.session`, `command ${plugin}.screen.rows`]),
    session: (surface) => statusOnce(`${plugin}.session`, surface),
    state: (surface) => statusOnce(`${plugin}.state`, surface),
  };
}

// The statuses that the service follows on the surfaces of tabs, through one place that keeps the last value of each subscription, so a
// read of a status that another follower already watches resolves at once (ui/sessions/status-values.js).
const statusValues = createStatusValues((name, fn, options) => bridge.runtime.status.watch(name, fn, options));
// The value that the status name of the plugin of surface has now.
const statusOnce = (name, surface) => statusValues.once(name, surface);

// The follow of the screens of the tabs that the write commands wait on (docs/spec/sessions.md#screen-waits). An owned session is followed
// through runtime.session.watch of core; a core without it gives none, and the commands refuse to type into an owned session there.
const screenFollow = createScreenFollow({
  grid: () => grid,
  watchStatus: (name, surface, fn) => statusValues.watch(name, surface, fn),
  watchSession: typeof bridge.runtime.session?.watch === "function" ? (session, fn) => bridge.runtime.session.watch(session, fn) : null,
});
const followScreens = (target, handlers) => screenFollow.follow(target, handlers);
// The progress of the write commands, which agents.command.progress shows while they run (docs/spec/sessions.md#command-progress).
const progress = createProgress({ report: (error) => reportError(WHERE, `agents.command.progress: ${error?.message ?? error}`) });

// The command agents.running.select {tab}: selects the tab in the window.
async function select({ tab }) {
  await callCore("core.layout.select", { tab });
  return null;
}

// The command agents.session.show {session}: shows the open session in the current card.
async function showAgentSession({ session }) {
  await showSession(callCore, { session }, sessions);
  return null;
}

// The command agents.session.seen {tab}: marks the session of the tab seen, as a page that shows the session asks (docs/spec/sessions.md#tracker).
async function seenSession({ tab }) {
  tracker.seen(tab);
  return null;
}


// The command agents.session.relay {action, confirm}: reads, installs or removes the relay in the claude home of the person
// (docs/spec/sessions.md#relay); install and remove need confirm true.
async function relaySession(params) {
  return relayAction((name, args) => runProgram(name, args), (await homes("claude"))[0], params);
}

// The commands of the stored groups and definitions (docs/spec/definitions.md), whose rules are in definition-commands.js and roles.js.
async function removeDefinitionCommand({ group, id }) {
  projectRoot();
  const current = parseGroups((await bridge.runtime.data.get(GROUPS)) ?? {});
  removeMember(current, group, id);
  removeDefinition(parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {}), id);
  await callCore("core.role.remove", { id });
  await bridge.runtime.data.change(DEFINITIONS, (value) => removeDefinition(value, id));
  await bridge.runtime.data.change(GROUPS, (value) => removeMember(value, group, id));
  return null;
}

// The command agents.group.leader {group, id}: makes the member the leader of the group (docs/spec/definitions.md#leader).
async function leader({ group, id }) {
  projectRoot();
  setLeader(parseGroups((await bridge.runtime.data.get(GROUPS)) ?? {}), group, id);
  await bridge.runtime.data.change(GROUPS, (value) => setLeader(value, group, id));
  return null;
}

// The soul sessions that the service started, in the order of the start (docs/spec/definitions.md#soul-sessions). The service owns them,
// so they live while the window and the plugin do, whichever sections the sidebars show.
const started = [];
// The options of the start of each session that the service started, by session, so a session that ended starts again with them.
const launches = new Map();
const startedListeners = new Set();
const startedValue = () => (sessions === null ? null : startedStatus(started, sessions));
const publishStarted = () => { for (const listener of startedListeners) listener(startedValue()); };

// Runs the declared program home-prepare for the home of an account before a member starts (docs/spec/definitions.md#home-preparation).
async function prepareHome(kind, home, folder) {
  const reply = await runProgram("home-prepare", [kind, home, folder]);
  if (reply.code !== 0) throw new Error(`home-prepare exited with ${reply.code}: ${reply.stderr.trim()}`);
}

// The stored values that a session starts from.
async function soulData() {
  return {
    prepare: prepareHome,
    groups: (await bridge.runtime.data.get(GROUPS)) ?? {},
    definitions: (await bridge.runtime.data.get(DEFINITIONS)) ?? {},
    accounts: (await bridge.runtime.data.get("accounts")) ?? [],
    accountFolder: await bridge.runtime.data.get("account-folder"),
    terminals,
    project: projectRoot(),
  };
}

// The listeners of the values of core.sessions, for the first message of a start, which waits on the program state and the end of its session.
const sessionsWatchers = new Set();
// The events that the first message of agents.session.start waits on (docs/spec/definitions.md#first-message): the changes of the screen
// of the session, with runtime.session.watch of core, and each value of core.sessions, the last one first; null without that watch.
const firstMessageFollow = typeof bridge.runtime.session?.watch === "function" ? {
  screen: (session, fn) => bridge.runtime.session.watch(session, fn),
  sessions: (fn) => {
    sessionsWatchers.add(fn);
    if (sessions !== null) queueMicrotask(() => { if (sessionsWatchers.has(fn)) fn(sessions); });
    return () => sessionsWatchers.delete(fn);
  },
} : null;

async function sessionStart({ group, definition, project, message, acceptAll, agent, resume }) {
  const data = { ...(await soulData()), size: sessionSize(), follow: firstMessageFollow };
  const { session } = await startSoulSession(callCore, { group, definition, project, message, acceptAll, agent, resume }, data);
  started.push(session);
  launches.set(session, { group, definition, project, acceptAll, agent });
  publishStarted();
  return { session };
}

// The owned sessions of the tabs for agents.session.resume {tab} (docs/spec/sessions.md#commands): whether core.sessions lists a session,
// null before its first value; the new soul session that resumes the conversation of a session that the service started and that
// ended; the end of such a session; and the restart of a tab of a terminal plugin with the session that it shows from then on.
const ownedSessions = {
  open: (session) => (Array.isArray(sessions) ? sessions.some((entry) => entry?.session === session) : null),
  resume: async (session, kind, conversation) => {
    // The refusal of a session that the service did not start comes before the stored values and the size of the window are read.
    if (!launches.has(session)) throw new Error(`session ${session} was not started by agents`);
    const reply = await resumeSoulSession(callCore, { session, kind, conversation }, launches, { ...(await soulData()), size: sessionSize() });
    started.push(reply.session);
    launches.set(reply.session, launches.get(session));
    publishStarted();
    return reply;
  },
  end: (session) => callCore("core.session.end", { session }),
  restart: (plugin, tab, session) => bridge.runtime.command(`${plugin}.session.restart`, { session }, { surface: tab }),
};

// The status agents.groups: the maker groups that the service last read from the stored groups or stored in a listing (docs/spec/makers.md#status).
const groupStatus = createGroupStatus();
async function readGroups() {
  try {
    groupStatus.publish(parseGroups((await bridge.runtime.data.get(GROUPS)) ?? {}));
  } catch (error) {
    reportError(WHERE, `groups could not be read: ${error?.message ?? error}`);
  }
}

// The sessions that the service ends: core refuses a read of a session that ended, so the service leaves the screen of the tab that shows
// one before it ends it, and reads it again only when the end is refused (docs/spec/definitions.md#soul-sessions).
const ending = new Set();
async function endSession(params) {
  const session = params?.session;
  if (!started.includes(session)) return endSoulSession(callCore, params, started);
  ending.add(session);
  const tabs = [...programsOf(grid)].filter(([, entry]) => entry.params?.session === session).map(([tab]) => tab);
  await Promise.all(tabs.flatMap((tab) => [inputLines.leave(tab), screenReads.leave(tab)]));
  try {
    return await endSoulSession(callCore, params, started);
  } catch (error) {
    ending.delete(session);
    syncReads();
    throw error;
  }
}

const commands = {
  "agents.running.select": select,
  "agents.session.show": showAgentSession,
  "agents.session.seen": seenSession,
  "agents.session.read": async (params) => readSession(tracker, params),
  "agents.session.meta": async (params) => sessionMetaOnScreen(callCore, grid, tracker, params, await terminalWrites()),
  "agents.session.submit": async (params) => submitSession(callCore, grid, params, await terminalWrites(), { follow: followScreens, prompts: sessionPrompts , progress }),
  "agents.session.choices": async (params) => sessionChoices(callCore, grid, params, await terminalWrites()),
  "agents.session.answer": async (params) => answerSession(callCore, grid, params, await terminalWrites()),
  "agents.session.respond": async (params) => respondSession(callCore, grid, params, await terminalWrites(), { follow: followScreens , progress }),
  "agents.session.draft": async (params) => draftSession(callCore, grid, params, await terminalWrites(), { follow: followScreens , progress }),
  "agents.session.interrupt": async (params) => interruptSession(callCore, grid, params, await terminalWrites()),
  "agents.session.clear": async (params) => clearSession(callCore, grid, params, await terminalWrites(), { follow: followScreens , progress }),
  "agents.session.warnings": async (params) => sessionWarnings(callCore, grid, params, await terminalWrites(), { follow: followScreens , progress }),
  // A resumed session is owned by the terminal tab that runs it, so it outlives every restart of the service (docs/spec/service.md#owned-sessions).
  // With tab, the resume runs in that tab, whose agent ended, so the tab and the pages drawn over it follow the resumed session.
  "agents.session.resume": async (params) => (params?.tab === undefined
    ? resumeSession(callCore, { ...params, defaultHome: (await homes(params.kind))[0] ?? null, plugin: await terminalPlugin(api) }, { grid, terminal: await terminalWrites() })
    : resumeSessionInTab(callCore, grid, { ...params, defaultHome: (await homes(params.kind))[0] ?? null }, await terminalWrites(), ownedSessions)),
  "agents.session.history": sessionHistory,
  "agents.session.relay": relaySession,
  "agents.session.start": sessionStart,
  "agents.definition.launch": async (params) => launchDefinition(await soulData(), params),
  "agents.session.end": endSession,
  "agents.session.send": (params) => sendSoulSession(callCore, params, started),
  "agents.group.create": (params) => { projectRoot(); return createGroupRecord(api, params); },
  "agents.definition.define": (params) => { projectRoot(); return defineDefinitionRecord(api, params); },
  "agents.definition.change": (params) => { projectRoot(); return changeDefinitionRecord(api, params); },
  "agents.definition.remove": removeDefinitionCommand,
  "agents.group.leader": leader,
};

const subscribe = (set) => (listener) => { set.add(listener); return () => { set.delete(listener); }; };
await Promise.all([
  ...Object.entries(commands).flatMap(([name, handler]) => [exposure.command(name, handler), bridge.commands.register(name, handler)]),
  exposure.status("agents.session.list", () => listStatus(tracker.rows(), inputLines), subscribe(listListeners)),
  exposure.status("agents.session.status", startedValue, subscribe(startedListeners)),
  exposure.status(GROUP_STATUS, groupStatus.read, groupStatus.subscribe),
  exposure.status("agents.command.progress", () => progress.value(), progress.watch),
  // Who holds the places of the program runs and who waits for one (docs/spec/service.md#programs).
  exposure.status("agents.programs", runProgram.state, runProgram.subscribe),
]);

// The notices that an agent CLI shows only on its screen, read at each change of the state of its program (docs/spec/sessions.md#screen-notices).
const screenReads = createScreenReads({
  read: async (tab) => (await tabScreenRows(callCore, grid, tab, await terminalWrites())).rows,
  take: (tab, kind, rows) => tracker.screenNoticed(tab, screenNotices(kind, rows), new Date().toISOString(), screenEffort(kind, rows)),
  report: (error) => reportError(WHERE, `screen notices: ${error?.message ?? error}`),
});
const programsOf = (value) => new Map((value?.cards ?? []).flatMap((card) => (card.tabs ?? []).map((entry) => [entry.tab, entry])));
// A tab of an owned session is read only when the service started that session: core.session.read serves the owner of a session alone.
const screenReadable = (entry) => entry !== undefined
  && (typeof entry.params?.session !== "string" || (launches.has(entry.params.session) && !ending.has(entry.params.session)));
// The tabs whose screens the service reads, from the rows of the tracker and the last core.grid.
function syncReads() {
  const programs = programsOf(grid);
  const rows = tracker.rows().filter((row) => screenReadable(programs.get(row.tab)));
  screenReads.sync(rows.map((row) => ({ tab: row.tab, kind: row.kind, program: programs.get(row.tab).program ?? null })));
  inputLines.sync(rows.map((row) => ({ tab: row.tab, kind: row.kind })));
}

await resumeActions.start().catch((error) => reportError(WHERE, `resume action: ${error?.message ?? error}`));
bridge.runtime.status.watch("core.surfaces", (value) => registrations.surfaces(value));
bridge.runtime.status.watch("core.grid", (value) => {
  grid = value;
  if (value === null) return;
  screenFollow.grid(value);
  registrations.grid(value);
  resumeActions.sync(value, sessions);
  try {
    tracker.sync(value);
    syncReads();
  } catch (error) {
    reportError(WHERE, `the sessions could not follow core.grid: ${error?.message ?? error}`);
  }
});
// A value that is neither null nor a list is reported and leaves the last list in place.
bridge.runtime.status.watch("core.sessions", (value) => {
  if (value !== null && !Array.isArray(value)) {
    reportError(WHERE, "core.sessions is not a list; the service keeps its last value");
    return;
  }
  sessions = value;
  screenFollow.sessions(value);
  for (const fn of [...sessionsWatchers]) fn(value);
  publishStarted();
  if (grid !== null) resumeActions.sync(grid, sessions);
});
bridge.runtime.status.watch("core.window.workbench", (value) => { workbench = value; });
// The terminal plugins of core: the entries of the category terminal (core docs/spec/plugins.md#plugin-categories); null while core gives none.
bridge.runtime.status.watch("core.plugin-categories", (value) => { terminals = Array.isArray(value?.terminal) ? value.terminal.map((entry) => entry?.id) : null; });

// The stored groups and the maker groups belong to the project of the window, so a window without a project lists none.
// The providers of plugin.json are stored at each start of the service in place of the earlier value, so the clubhouse room reads the
// interface of an account's provider (docs/spec/definitions.md#providers). They are plugin data, so no project is needed.
await bridge.runtime.data.change("providers", () => storedProviders());

if (root !== null) {
  bridge.runtime.data.on(() => { readGroups(); });
  await readGroups();
  await createMakerListing({ bridge, reportError, dataFolder: start.dataFolder, accountsFolder: accountFolderOf(start), root, groupStatus }).start();
}
