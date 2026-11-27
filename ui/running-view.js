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
import { AGENT_ICON_SYMBOLS } from "./vendor/agent-icons.js";

const SELECT = "agents.running.select";
const SHOW = "agents.session.show";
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
  rowOf: (node) => ({ name: ROW, ...(node.kind === "tab"
    ? { command: SELECT, params: { tab: node.id } } : { command: SHOW, params: { session: node.id } }) }),
  picked: () => {},
  // The end of a row shows the program state of the CLI, idle, working or blocked, and nothing when the CLI reports none.
  detail: (node) => node.program?.state ?? null,
  // A row of a known agent CLI shows the icon of its program (A32).
  icon: (node) => iconProgram(node.name, Object.keys(AGENT_ICON_SYMBOLS)),
  elements: [ROW],
  failed: (error) => reportError("agents.running", `row: ${error?.message ?? error}`),
});

// Draws the tree of the agent tabs and sessions; an invalid status is reported and the tree keeps what it showed.
function render() {
  if (grid === null || sessions === null) return;
  let tree;
  try {
    tree = runningTree(grid, activity, sessions);
    view.show(runningNodes(tree));
  } catch (error) {
    reportError("agents.running", `the tree could not be drawn: ${error?.message ?? error}`);
    return;
  }
  empty.hidden = tree.length > 0;
  list.hidden = tree.length === 0;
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

await Promise.all([
  exposure.command(SELECT, select), bridge.commands.register(SELECT, select),
  exposure.command(SHOW, showAgentSession), bridge.commands.register(SHOW, showAgentSession),
  exposure.status(GROUP_STATUS, groupStatus.read, groupStatus.subscribe),
]);
bridge.runtime.status.watch("core.grid", (value) => { grid = value; render(); });
bridge.runtime.status.watch("core.activity", (value) => { activity = value?.tabs ?? {}; render(); });
bridge.runtime.status.watch("core.sessions", (value) => { sessions = value; render(); });
// Every page of the plugin that a window starts lists the connected maker groups (docs/spec/makers.md#listing), so the groups do not depend on
// the sections that the sidebars show.
await createMakerListing({ bridge, reportError, dataFolder: start.dataFolder, root: start.project.root, groupStatus }).start();
