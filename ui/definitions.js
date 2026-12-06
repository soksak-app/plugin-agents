// The agent definitions section (A4, A5): lists the groups of the project with their roles, opens the dialogs that add a group or a
// definition (A28) and the dialog that changes a definition (A31). The groups are project data under the key groups (plugin.json data), read
// through the view bridge; the group rules are those of groups.js and the role rules those of roles.js, and the role text is read from the
// status core.roles. The commands that store the groups and the definitions and start the soul sessions are served by the service of the
// plugin (docs/spec/service.md); the section keeps the commands that open its dialogs, because a service presents nothing.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge, createViewReporter } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { parseGroups } from "./groups.js";
import { parseDefinitions } from "./definition-records.js";
import { roleRows } from "./roles.js";
import { definitionIcon, definitionMenu, definitionNodes } from "./tree-paths.js";
import { createTreeView } from "./tree-view.js";
import { iconButtonContent } from "./icon.js";

const REMOVE = "agents.definition.remove";
const LEADER = "agents.group.leader";
const OPEN_GROUP = "agents.group.open";
const OPEN_DEFINITION = "agents.definition.open";
const KEY = "groups";
const DEFINITIONS = "definitions";
// The elements of the rows of the definitions tree, declared in plugin.json under exposes.element (A76).
const ROW = "agents.definitions.row";
const LEADER_ICON = "agents.definitions.leader";
const ADD_DEFINITION = "agents.definitions.add-definition";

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
if (start === null || typeof start !== "object") throw new Error("the definitions section has no start values: window.sokSurface is missing");

const list = document.getElementById("groups");
const addGroupButton = document.getElementById("add-group");
// The button 그룹 추가 draws the plus icon before its label, as the design's button component does (A81, ui/icon.js).
addGroupButton.innerHTML = iconButtonContent("plus", "그룹 추가");
const empty = document.getElementById("empty");

// The values of the reads, each replaced when its watch delivers a new one: the groups of the project and core.roles.
let groups = {};
let records = {};
let roles = null;

// The tree of the groups and their definitions, drawn by the tree library (tree-view.js) once the binder exists. A right click on a
// definition opens a menu whose entry runs agents.definition.remove with its group and identifier.
let tree = null;
const treeView = () => tree ??= createTreeView(list, {
  exposure,
  rowOf: () => ({ name: ROW, command: null, params: null }),
  picked: () => {},
  detail: ({ member }) => (member.defined ? null : "정의되지 않음"),
  // The star marks the leader of the group, and a press on the icon of a row makes its member the leader (docs/spec/definitions.md#leader).
  icon: definitionIcon,
  iconAction: ({ group, member }) => ({ name: LEADER_ICON, title: "리더로 정하기", command: LEADER, params: { group, id: member.id } }),
  // The + at the right end of a group row opens the dialog that adds a definition to the group; a double click on a definition row opens
  // the dialog of that definition.
  folderAction: ({ group }) => ({ name: ADD_DEFINITION, label: "+", title: "정의 추가", command: OPEN_DEFINITION, params: { group } }),
  activate: { command: OPEN_DEFINITION, params: ({ group, member }) => ({ group, id: member.id }) },
  menu: (value) => definitionMenu(value),
  elements: [ROW, LEADER_ICON, ADD_DEFINITION],
  failed: (error) => reportError("agents.definitions", `row: ${error?.message ?? error}`),
});

// Draws each group with its roles. Nothing is drawn before core.roles has arrived.
function render() {
  if (roles === null) return;
  const rows = roleRows(groups, roles);
  treeView().show(definitionNodes(rows, records));
  // The tree fills the section, so it is hidden while there is no group and the empty text shows at the top.
  list.hidden = rows.length === 0;
  empty.hidden = rows.length > 0;
}

// Reads the groups and the definitions of the project and draws them; a stored value that does not match the rule is written to the log.
async function reload() {
  try {
    groups = parseGroups((await bridge.runtime.data.get(KEY)) ?? {});
    records = parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {});
    render();
  } catch (error) {
    reportError("agents.definitions", `groups could not be read: ${error?.message ?? error}`);
  }
}

// The command agents.group.open: opens the group dialog of the window, which runs agents.group.create. The dialog is not awaited, so the
// command ends when the dialog is open; a refusal of the dialog is written to the application log.
function openGroup() {
  openDialog("group", {});
  return null;
}

// The command agents.definition.open {group, id}: opens the definition dialog of the window for the group. Without id the dialog adds a
// definition to the group; with id it shows the stored definition for changing.
function openDefinition({ group, id }) {
  openDialog("definition", { group, id: id ?? null });
  return null;
}

function openDialog(name, params) {
  bridge.runtime.dialog(name, params).catch((error) => reportError("agents.definitions", `dialog ${name}: ${error?.message ?? error}`));
}

const exposure = createExpose(exposurePort(bridge, "agents.definitions", reportError), () => start.declarations);

// The tree binds agents.group.leader to the icon of a row and agents.definition.remove to its menu: the binder runs a command of this
// document, which runs the command of the plugin without a surface, so the service answers it (core docs/spec/exposure.md#choosing-a-surface).
// The header button and the + of a group row run the commands that open the dialogs (A28), and a double click on a definition row runs
// agents.definition.open with its identifier (A31).
const forward = (name) => (params) => bridge.runtime.command(name, params);
await Promise.all([
  exposure.command(LEADER, forward(LEADER)),
  exposure.command(REMOVE, forward(REMOVE)),
  exposure.command(OPEN_GROUP, openGroup), bridge.commands.register(OPEN_GROUP, openGroup),
  exposure.command(OPEN_DEFINITION, openDefinition), bridge.commands.register(OPEN_DEFINITION, openDefinition),
  // The button 그룹 추가 of the header runs agents.group.open (A81), so the page draws it as the element agents.definitions.add-group.
  exposure.element("agents.definitions.add-group", addGroupButton),
  exposure.bind(addGroupButton, OPEN_GROUP, {}, { failed: (error) => reportError("agents.definitions", `add-group: ${error?.message ?? error}`) }),
]);
bridge.runtime.status.watch("core.roles", (value) => { roles = value; render(); });
bridge.runtime.data.on(() => { reload(); });
await reload();
