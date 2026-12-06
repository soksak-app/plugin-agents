// The running agents section (A3): draws the group, card and tab tree of the agent tabs of the window from core.grid and the
// activity of each tab from core.activity, both watched through the view bridge, with the rows of the followed sessions of the status
// agents.session.list and the past sessions of agents.session.history, which the service of the plugin serves (docs/spec/service.md).
// The section serves nothing that another page needs: a press on a row runs a command of the service, and only the command that opens
// the relay dialog stays here, because a service presents nothing. The tree rules are those of running.js.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge, createViewReporter } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { runningTree } from "./running.js";
import { iconProgram, runningNodes } from "./tree-paths.js";
import { createTreeView } from "./tree-view.js";
import { decorateTree, rowDetail } from "./sessions/rows.js";
import { HISTORY_KINDS, historyGroup, resumeParams } from "./sessions/history.js";
import { AGENT_ICON_SYMBOLS } from "./vendor/agent-icons.js";

const SELECT = "agents.running.select";
const SHOW = "agents.session.show";
const RESUME = "agents.session.resume";
const HISTORY = "agents.session.history";
const LIST = "agents.session.list";
const RELAY_OPEN = "agents.session.relay.open";
// The element of the rows of the running tree, declared in plugin.json under exposes.element (A80).
const ROW = "agents.running.row";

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
if (start === null || typeof start !== "object") throw new Error("the running agents section has no start values: window.sokSurface is missing");

const list = document.getElementById("tree");
const relayButton = document.getElementById("relay");
const empty = document.getElementById("empty");

const exposure = createExpose(exposurePort(bridge, "agents.running", reportError), () => start.declarations);

// The values of the watched statuses, each replaced when its watch delivers a new one.
let grid = null;
let activity = {};
let sessions = null;
// The rows of agents.session.list by tab, and the past sessions of the group 지난 세션.
let rows = new Map();
let history = [];

// The tree of the section, drawn by the tree library (tree-view.js). A press on a row runs agents.running.select for a tab,
// agents.session.show for a session that no tab shows and agents.session.resume for a past session.
const view = createTreeView(list, {
  exposure,
  // A row of a past session resumes it (docs/spec/sessions.md#past-sessions); one without a working folder runs nothing.
  rowOf: (node) => {
    if (node.kind === "past") {
      const params = resumeParams(node.past);
      return { name: ROW, command: params === null ? null : RESUME, params };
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
    tree = decorateTree(runningTree(grid, activity, sessions), (tab) => rows.get(tab) ?? null);
    all = [...tree, ...historyGroup(history)];
    view.show(runningNodes(all));
  } catch (error) {
    reportError("agents.running", `the tree could not be drawn: ${error?.message ?? error}`);
    return;
  }
  empty.hidden = tree.length > 0;
  list.hidden = all.length === 0;
}

// The past sessions of the group 지난 세션 (docs/spec/sessions.md#past-sessions): the newest of the homes of every kind, read with
// agents.session.history when the set of followed sessions of agents.session.list changes, such as when a session ends.
const HISTORY_ROWS = 20;
let historyKey = null;
let historyRun = Promise.resolve();
function refreshHistory(value) {
  const key = JSON.stringify(value.map((row) => row.session).filter((session) => typeof session === "string").sort());
  if (key === historyKey) return;
  historyKey = key;
  historyRun = historyRun.then(async () => {
    try {
      const pages = await Promise.all(HISTORY_KINDS.map((kind) => bridge.runtime.command(HISTORY, { kind, limit: HISTORY_ROWS })));
      history = pages.flatMap((page) => page.sessions).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0)).slice(0, HISTORY_ROWS);
    } catch (error) {
      reportError("agents.running", `the past sessions could not be read: ${error?.message ?? error}`);
    }
    render();
  });
}

// The command agents.session.relay.open: opens the relay dialog, whose button runs agents.session.relay with confirm true. The dialog is not
// awaited, so the command ends when the dialog is open; a refusal of the dialog is written to the application log.
function openRelay() {
  bridge.runtime.dialog("relay", {}).catch((error) => reportError("agents.running", `dialog relay: ${error?.message ?? error}`));
  return null;
}

// The rows bind the commands of the service: the binder runs a command of this document, which runs the command of the plugin without a
// surface, so the service answers it (core docs/spec/exposure.md#choosing-a-surface).
const forward = (name) => (params) => bridge.runtime.command(name, params);
await Promise.all([
  ...[SELECT, SHOW, RESUME].map((name) => exposure.command(name, forward(name))),
  exposure.command(RELAY_OPEN, openRelay), bridge.commands.register(RELAY_OPEN, openRelay),
  // The button 세션 중계 of the header opens the relay dialog (docs/spec/sessions.md#relay).
  exposure.element("agents.running.relay", relayButton),
  exposure.bind(relayButton, RELAY_OPEN, {}, { failed: (error) => reportError("agents.running", `relay: ${error?.message ?? error}`) }),
]);
bridge.runtime.status.watch("core.grid", (value) => { grid = value; render(); });
bridge.runtime.status.watch("core.activity", (value) => { activity = value?.tabs ?? {}; render(); });
bridge.runtime.status.watch("core.sessions", (value) => { sessions = value; render(); });
// The status is null while the service has not registered it.
bridge.runtime.status.watch(LIST, (value) => {
  if (!Array.isArray(value)) return;
  rows = new Map(value.map((row) => [row.tab, row]));
  render();
  refreshHistory(value);
});
