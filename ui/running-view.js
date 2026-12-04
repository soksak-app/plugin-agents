// The running agents section (A3): draws the group, card and tab tree of the agent tabs of the window from core.grid and the
// activity of each tab from core.activity, both watched through the view bridge. A press on a row runs agents.running.select,
// which selects the tab through core.layout.select. The tree rules are those of running.js.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { createMakerListing } from "./maker-listing.js";
import { GROUP_STATUS, createGroupStatus } from "./group-status.js";
import { runningTree } from "./running.js";
import { showSession } from "./sessions.js";
import { iconProgram, runningNodes } from "./tree-paths.js";
import { createTreeView } from "./tree-view.js";
import { accountFolderOf, parseAccountFolder, parseAccounts } from "./accounts.js";
import { decorateTree, rowDetail, sessionStatus } from "./sessions/rows.js";
import { createSessionTracker } from "./sessions/tracker.js";
import { answerSession, clearSession, interruptSession, readSession, resumeSession, sessionChoices, sessionMeta, submitSession } from "./sessions/commands.js";
import { terminalPlugin } from "./definition-commands.js";
import { relayAction } from "./sessions/relay.js";
import { HISTORY_KINDS, historyGroup, pastSessions, resumeParams } from "./sessions/history.js";
import { createSessionNotices } from "./sessions/notices.js";
import { AGENT_ICON_SYMBOLS } from "./vendor/agent-icons.js";

const SELECT = "agents.running.select";
const SHOW = "agents.session.show";
const SEEN = "agents.session.seen";
const LIST = "agents.session.list";
// The element of the rows of the running tree, declared in plugin.json under exposes.element (A80).
const ROW = "agents.running.row";

// Errors that occur before the bridge exists wait in losses and are written to the application log once it does.
const losses = [];
let reportError = (where, text) => losses.push([where, text]);
const bridge = createViewBridge({
  handler: window.webkit.messageHandlers["sok-view"],
  report: (event) => { if (event.kind !== "open-calls") reportError("view calls", JSON.stringify(event)); },
});
reportError = (where, text) => bridge.runtime.error(where, text);
for (const [where, text] of losses.splice(0)) reportError(where, text);

const start = window.sokSurface;
if (start === null || typeof start !== "object") throw new Error("the running agents section has no start values: window.sokSurface is missing");

const list = document.getElementById("tree");
const relayButton = document.getElementById("relay");
const empty = document.getElementById("empty");

const exposure = createExpose(exposurePort(bridge, "agents.running", reportError), () => start.declarations);
// The status agents.groups of this section: the groups that its listing last read or stored (docs/spec/makers.md#status).
const groupStatus = createGroupStatus();

// The values of the two statuses, each replaced when its watch delivers a new one.
let grid = null;
let activity = {};


// The tree of the section, drawn by the tree library (tree-view.js). A press on a row runs agents.running.select for a tab and
// agents.session.show for a session that no tab shows.
const view = createTreeView(list, {
  exposure,
  // A row of a past session resumes it (docs/spec/sessions.md#past-sessions); one without a working folder runs nothing.
  rowOf: (node) => {
    if (node.kind === "past") {
      const params = resumeParams(node.past);
      return { name: ROW, command: params === null ? null : "agents.session.resume", params };
    }
    return { name: ROW, ...(node.kind === "tab" ? { command: SELECT, params: { tab: node.id } } : { command: SHOW, params: { session: node.id } }) };
  },
  picked: () => {},
  // The end of a row shows the state of its session (docs/spec/sessions.md#rows), or the program state of a CLI without a session.
  detail: (node) => (node.kind === "past" ? pastDetail(node.past) : rowDetail(node)),
  // A row of a known agent CLI shows the icon of its program (A32); a row named by the title of its session keeps the program name.
  icon: (node) => iconProgram(node.agent ?? node.name, Object.keys(AGENT_ICON_SYMBOLS)),
  elements: [ROW],
  failed: (error) => reportError("agents.running", `row: ${error?.message ?? error}`),
});

// The end of the row of a past session: the day and the time of its last change, in the local time.
function pastDetail(past) {
  const time = new Date(past.last);
  const two = (value) => String(value).padStart(2, "0");
  return `${two(time.getMonth() + 1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`;
}

// Draws the tree of the agent tabs and sessions, then the group 지난 세션; an invalid status is reported and the tree keeps what it showed.
function render() {
  if (grid === null || sessions === null) return;
  let tree;
  let all;
  try {
    tree = decorateTree(runningTree(grid, activity, sessions), tracker.row);
    all = [...tree, ...historyGroup(history)];
    view.show(runningNodes(all));
  } catch (error) {
    reportError("agents.running", `the tree could not be drawn: ${error?.message ?? error}`);
    return;
  }
  empty.hidden = tree.length > 0;
  list.hidden = all.length === 0;
}

// The command agents.running.select {tab}: selects the tab of the row in the window.
async function select({ tab }) {
  await bridge.calls.request("core.layout.select", { tab });
  return null;
}

// The open sessions of core.sessions, replaced when its watch delivers a new value (A6).
let sessions = null;

// The core command call of this view: the view may call the core commands (core docs/spec/native-surfaces.md#view-surfaces).
const callCore = (name, params) => bridge.calls.request(name, params);

// The command agents.session.show {session}: shows the open session in the current card.
async function showAgentSession({ session }) {
  await showSession(callCore, { session }, sessions);
  return null;
}

// The homes of each agent kind: the home of the person, then the homes of the accounts of the kind (docs/spec/sessions.md#homes).
let personHome = null;
async function homes(kind) {
  if (personHome === null) {
    const result = await bridge.runtime.program.run("person-home", ["HOME"]);
    if (result.code !== 0) throw new Error(`person-home exited with ${result.code}: ${result.stderr.trim()}`);
    personHome = result.stdout.trim();
  }
  const accounts = parseAccounts((await bridge.runtime.data.get("accounts")) ?? []);
  const folder = parseAccountFolder((await bridge.runtime.data.get("account-folder")) ?? null) ?? accountFolderOf(start.dataFolder);
  const own = kind === "claude" ? [`${personHome}/.claude`] : kind === "codex" ? [`${personHome}/.codex`] : [];
  return [...own, ...accounts.filter((account) => account.kind === kind).map((account) => `${folder}/${account.id}`)];
}

// The folders that session watch follows for a kind: the home of the person and the folder of the account homes.
async function watchRoots(kind) {
  const all = await homes(kind);
  const folder = parseAccountFolder((await bridge.runtime.data.get("account-folder")) ?? null) ?? accountFolderOf(start.dataFolder);
  return [...new Set(all.map((home) => (home.startsWith(`${folder}/`) ? folder : home)))];
}

// The run of the program session, whose stdout is the answer; a failed run is refused with its stderr, and signal cancels the run.
async function runSession(args, { signal } = {}) {
  const result = await bridge.runtime.program.run("session", args, { signal });
  if (result.code !== 0) throw new Error(`session ${args[0]} exited with ${result.code}: ${result.stderr.trim()}`);
  if (result.truncated?.stdout) throw new Error(`session ${args[0]}: the output passed the limit of a program run`);
  return result.stdout;
}

// The past sessions of the group 지난 세션 (docs/spec/sessions.md#past-sessions): the newest of the homes of claude without the followed
// sessions, read at the start and again when the set of followed sessions changes, such as when a session ends.
const HISTORY_ROWS = 20;
let history = [];
let historyKey = null;
let historyRun = null;

const followedSessions = () => tracker.rows().map((row) => row?.session).filter((session) => typeof session === "string");

async function sessionHistory(params = {}) {
  const kind = params.kind ?? "claude";
  return pastSessions(runSession, await homes(kind), { ...params, kind, exclude: followedSessions() });
}

function refreshHistory() {
  const key = JSON.stringify([...followedSessions()].sort());
  if (key === historyKey) return;
  historyKey = key;
  historyRun = (historyRun ?? Promise.resolve()).then(async () => {
    try {
      // The group shows the newest past sessions of every kind that the section lists.
      const pages = await Promise.all(HISTORY_KINDS.map((kind) => sessionHistory({ kind, limit: HISTORY_ROWS })));
      history = pages.flatMap((page) => page.sessions).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0)).slice(0, HISTORY_ROWS);
    } catch (error) {
      reportError("agents.running", `the past sessions could not be read: ${error?.message ?? error}`);
    }
    render();
  });
}

const listeners = new Set();
const notices = createSessionNotices(callCore, (error) => reportError("agents.running", `notice: ${error?.message ?? error}`));
const tracker = createSessionTracker({
  run: runSession,
  homes,
  roots: watchRoots,
  // A session of a hidden tab that waits for the person or ended its turn gives its card a notice, also as a system notification
  // (docs/spec/sessions.md#notices).
  notify: (notice) => {
    notices.add(notice);
  },
  // The waiting notice of a session closes when its wait ends (docs/spec/sessions.md#notices).
  answered: (end) => notices.answered(end),
  changed: () => {
    render();
    refreshHistory();
    const value = sessionStatus(tracker.rows());
    for (const listener of listeners) listener(value);
  },
});

// The terminal plugin of the setting terminalPlugin, whose declared commands write to a tab that runs its own terminal session, on the
// surface of the tab (docs/spec/sessions.md#commands); null while the setting names none, so only the owned sessions take writes.
async function terminalWrites() {
  const settings = await bridge.runtime.settings.read();
  const plugin = typeof settings?.terminalPlugin === "string" && settings.terminalPlugin !== "" ? settings.terminalPlugin : null;
  if (plugin === null) return null;
  return {
    plugin,
    command: (name, params, surface) => bridge.runtime.command(name, params, { surface }),
    session: (surface) => statusOnce(`${plugin}.session`, surface),
  };
}

// The value that the status name of the plugin of surface has now: the first value of a watch on the surface, which then ends.
function statusOnce(name, surface) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stop = null;
    stop = bridge.runtime.status.watch(name, (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      queueMicrotask(() => stop?.());
    }, { surface });
    stop.ready.catch((error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

// The commands that read, write and resume the followed sessions (docs/spec/sessions.md#commands).
const sessionCommands = {
  "agents.session.read": async (params) => readSession(tracker, params),
  "agents.session.relay": relaySession,
  "agents.session.history": sessionHistory,
  "agents.session.relay.open": async () => openRelay(),
  "agents.session.meta": async (params) => sessionMeta(tracker, params),
  "agents.session.submit": async (params) => submitSession(callCore, grid, params, await terminalWrites()),
  "agents.session.choices": async (params) => sessionChoices(callCore, grid, params, await terminalWrites()),
  "agents.session.answer": async (params) => answerSession(callCore, grid, params, await terminalWrites()),
  "agents.session.interrupt": async (params) => interruptSession(callCore, grid, params, await terminalWrites()),
  "agents.session.clear": async (params) => clearSession(callCore, grid, params, await terminalWrites()),
  "agents.session.resume": async (params) => resumeSession(callCore, {
    ...params,
    defaultHome: (await homes(params.kind))[0] ?? null,
    plugin: await terminalPlugin({ settings: bridge.runtime.settings }),
    size: { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio },
  }),
};

// The command agents.session.relay {action, confirm}: reads, installs or removes the relay in the claude home of the person
// (docs/spec/sessions.md#relay); install and remove need confirm true.
async function relaySession(params) {
  return relayAction((name, args) => bridge.runtime.program.run(name, args), (await homes("claude"))[0], params);
}

// The command agents.session.relay.open: opens the relay dialog, whose button runs agents.session.relay with confirm true. The dialog is not
// awaited, so the command ends when the dialog is open; a refusal of the dialog is written to the application log.
function openRelay() {
  bridge.runtime.dialog("relay", {}).catch((error) => reportError("agents.running", `dialog relay: ${error?.message ?? error}`));
  return null;
}

// The command agents.session.seen {tab}: marks the session of the tab seen.
async function seenSession({ tab }) {
  tracker.seen(tab);
  return null;
}

await Promise.all([
  exposure.command(SELECT, select), bridge.commands.register(SELECT, select),
  exposure.command(SEEN, seenSession), bridge.commands.register(SEEN, seenSession),
  ...Object.entries(sessionCommands).flatMap(([name, handler]) => [exposure.command(name, handler), bridge.commands.register(name, handler)]),
  exposure.status(LIST, () => sessionStatus(tracker.rows()), (listener) => { listeners.add(listener); return () => listeners.delete(listener); }),
  exposure.command(SHOW, showAgentSession), bridge.commands.register(SHOW, showAgentSession),
  exposure.status(GROUP_STATUS, groupStatus.read, groupStatus.subscribe),
  // The button 세션 중계 of the header opens the relay dialog (docs/spec/sessions.md#relay).
  exposure.element("agents.running.relay", relayButton),
  exposure.bind(relayButton, "agents.session.relay.open", {}, { failed: (error) => reportError("agents.running", `relay: ${error?.message ?? error}`) }),
]);
bridge.runtime.status.watch("core.grid", (value) => {
  grid = value;
  try {
    tracker.sync(value);
  } catch (error) {
    reportError("agents.running", `the sessions could not follow core.grid: ${error?.message ?? error}`);
  }
  render();
});
bridge.runtime.status.watch("core.activity", (value) => { activity = value?.tabs ?? {}; render(); });
bridge.runtime.status.watch("core.sessions", (value) => { sessions = value; render(); });
// Every page of the plugin that a window starts lists the connected maker groups (docs/spec/makers.md#listing), so the groups do not depend on
// the sections that the sidebars show.
await createMakerListing({ bridge, reportError, dataFolder: start.dataFolder, root: start.project.root, groupStatus }).start();
