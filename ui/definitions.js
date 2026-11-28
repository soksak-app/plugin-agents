// The agent definitions section (A4, A5): lists the groups of the project with their roles, opens the dialogs that add a group or a
// definition (A28) and the dialog that changes a definition (A31). The groups are project data under the key groups (plugin.json data), read and changed through the view
// bridge; the group rules are those of groups.js and the role rules those of roles.js. A role is defined and removed through
// core.role.define and core.role.remove, and its text is read from the status core.roles.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { parseGroups } from "./groups.js";
import { parseDefinitions, removeDefinition } from "./definition-records.js";
import { removeMember, roleRows, setLeader } from "./roles.js";
import { changeDefinitionRecord, createGroupRecord, defineDefinitionRecord } from "./definition-commands.js";
import { createMakerListing } from "./maker-listing.js";
import { GROUP_STATUS, createGroupStatus } from "./group-status.js";
import { definitionIcon, definitionMenu, definitionNodes } from "./tree-paths.js";
import { createTreeView } from "./tree-view.js";
import { endSoulSession, launchDefinition, sendSoulSession, sessionStatus, startSoulSession } from "./soul-session.js";
import { iconButtonContent } from "./icon.js";

const CREATE = "agents.group.create";
const DEFINE = "agents.definition.define";
const CHANGE = "agents.definition.change";
const REMOVE = "agents.definition.remove";
const LEADER = "agents.group.leader";
const OPEN_GROUP = "agents.group.open";
const OPEN_DEFINITION = "agents.definition.open";
const SESSION_START = "agents.session.start";
const DEFINITION_LAUNCH = "agents.definition.launch";
const SESSION_END = "agents.session.end";
const SESSION_SEND = "agents.session.send";
const SESSION_STATUS = "agents.session.status";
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
  report: (event) => { if (event.kind !== "open-calls") reportError("view calls", JSON.stringify(event)); },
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
// The rules of the commands that the dialogs of this section serve too: each runs in its own document with the same bridge.
const api = { data: bridge.runtime.data, calls: bridge.calls, settings: bridge.runtime.settings, program: bridge.runtime.program, dataFolder: start.dataFolder };

// The values of the reads, each replaced when its watch delivers a new one: the groups of the project and core.roles.
let groups = {};
let records = {};
// The status agents.groups of this section: the groups that the section last read (docs/spec/makers.md#status).
const groupStatus = createGroupStatus();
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
    groupStatus.publish(groups);
    records = parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {});
    render();
  } catch (error) {
    reportError("agents.definitions", `groups could not be read: ${error?.message ?? error}`);
  }
}

// The command agents.group.create {name}: adds an empty group to the stored groups and returns its identifier.
const create = (params) => createGroupRecord(api, params);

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

// The command agents.definition.define {group, id, name, account, cwd, text, ko, files} and agents.definition.change, whose rules are in
// definition-commands.js.
const define = (params) => defineDefinitionRecord(api, params);
const change = (params) => changeDefinitionRecord(api, params);

// The command agents.definition.remove {group, id}: checks the membership, removes the role with core.role.remove, then removes the
// record and the identifier from the members of the group. A refusal of core keeps the record and the member.
async function remove({ group, id }) {
  const current = parseGroups((await bridge.runtime.data.get(KEY)) ?? {});
  removeMember(current, group, id);
  const records = parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {});
  removeDefinition(records, id);
  await bridge.calls.request("core.role.remove", { id });
  await bridge.runtime.data.change(DEFINITIONS, (value) => removeDefinition(value, id));
  await bridge.runtime.data.change(KEY, (value) => removeMember(value, group, id));
  return null;
}

// The command agents.group.leader {group, id}: makes the member the leader of the group (docs/spec/definitions.md#leader). The rules
// of setLeader refuse a group that is not stored and an identifier that the group does not hold before anything is stored.
async function leader({ group, id }) {
  setLeader(parseGroups((await bridge.runtime.data.get(KEY)) ?? {}), group, id);
  await bridge.runtime.data.change(KEY, (value) => setLeader(value, group, id));
  return null;
}

// The soul sessions that this page started, in the order of the start, and the owned sessions of core (docs/spec/definitions.md#soul-sessions).
const started = [];
let openSessions = null;
let terminals = null;
const sessionListeners = new Set();
const sessionValue = () => (openSessions === null ? null : sessionStatus(started, openSessions));
const publishSessions = () => { for (const listener of sessionListeners) listener(sessionValue()); };

// Runs the declared program home-prepare for the home of an account before a member starts, so the home receives the current settings,
// folders and instructions of the person (docs/spec/definitions.md#home-preparation). A non-zero exit is refused with its error text.
async function prepareHome(kind, home, folder) {
  const reply = await bridge.runtime.program.run("home-prepare", [kind, home, folder]);
  if (reply.code !== 0) throw new Error(`home-prepare exited with ${reply.code}: ${reply.stderr.trim()}`);
}

// The stored values that a session starts from, without the page size.
async function soulData() {
  return {
    prepare: prepareHome,
    groups: (await bridge.runtime.data.get(KEY)) ?? {},
    definitions: (await bridge.runtime.data.get(DEFINITIONS)) ?? {},
    accounts: (await bridge.runtime.data.get("accounts")) ?? [],
    accountFolder: await bridge.runtime.data.get("account-folder"),
    terminals,
    project: start.project.root,
  };
}

// The command agents.session.start {group, definition?, project, message?, acceptAll?, agent?, resume?}: reads the stored values and the
// page size, then starts the session.
async function sessionStart({ group, definition, project, message, acceptAll, agent, resume }) {
  const data = {
    ...(await soulData()),
    size: { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio },
  };
  const { session } = await startSoulSession((name, params) => bridge.calls.request(name, params), { group, definition, project, message, acceptAll, agent, resume }, data);
  started.push(session);
  publishSessions();
  return { session };
}

// The command agents.definition.launch {group, definition?, project, acceptAll?, agent?, resume?, isolation?}: returns the session parameters of
// the definition without opening a session, so a caller that owns its sessions opens them itself (docs/spec/definitions.md#soul-sessions).
const definitionLaunch = async (params) => launchDefinition(await soulData(), params);

// The command agents.session.end {session}: ends a session that this page started; the status changes when core.sessions drops it.
const sessionEnd = (params) => endSoulSession((name, values) => bridge.calls.request(name, values), params, started);

// The command agents.session.send {session, text}: submits the text to a session that this page started (A85).
const sessionSend = (params) => sendSoulSession((name, values) => bridge.calls.request(name, values), params, started);

const exposure = createExpose(exposurePort(bridge, "agents.definitions", reportError), () => start.declarations);

// The commands take their values from their caller. The header button and the + of a group row run the commands that open the dialogs
// (A28), and a double click on a definition row runs agents.definition.open with its identifier (A31).
await Promise.all([
  exposure.command(CREATE, create), bridge.commands.register(CREATE, create),
  exposure.command(DEFINE, define), bridge.commands.register(DEFINE, define),
  exposure.command(CHANGE, change), bridge.commands.register(CHANGE, change),
  exposure.command(REMOVE, remove), bridge.commands.register(REMOVE, remove),
  exposure.command(LEADER, leader), bridge.commands.register(LEADER, leader),
  exposure.command(OPEN_GROUP, openGroup), bridge.commands.register(OPEN_GROUP, openGroup),
  exposure.command(OPEN_DEFINITION, openDefinition), bridge.commands.register(OPEN_DEFINITION, openDefinition),
  exposure.command(SESSION_START, sessionStart), bridge.commands.register(SESSION_START, sessionStart),
  exposure.command(DEFINITION_LAUNCH, definitionLaunch), bridge.commands.register(DEFINITION_LAUNCH, definitionLaunch),
  exposure.command(SESSION_END, sessionEnd), bridge.commands.register(SESSION_END, sessionEnd),
  exposure.command(SESSION_SEND, sessionSend), bridge.commands.register(SESSION_SEND, sessionSend),
  exposure.status(GROUP_STATUS, groupStatus.read, groupStatus.subscribe),
  exposure.status(SESSION_STATUS, sessionValue, (listener) => { sessionListeners.add(listener); return () => { sessionListeners.delete(listener); }; }),
  // The button 그룹 추가 of the header runs agents.group.open (A81), so the page draws it as the element agents.definitions.add-group.
  exposure.element("agents.definitions.add-group", addGroupButton),
  exposure.bind(addGroupButton, OPEN_GROUP, {}, { failed: (error) => reportError("agents.definitions", `add-group: ${error?.message ?? error}`) }),
]);
bridge.runtime.status.watch("core.roles", (value) => { roles = value; render(); });
// A value that is neither null nor a list is reported and leaves the last list in place, so the status never reads an invalid value as unknown.
bridge.runtime.status.watch("core.sessions", (value) => {
  if (value !== null && !Array.isArray(value)) {
    reportError("agents.definitions", "core.sessions is not a list; the status keeps its last value");
    return;
  }
  openSessions = value;
  publishSessions();
});
// The terminal plugins of core: the entries of the category terminal (docs/spec/plugins.md#plugin-categories); null while core gives none.
bridge.runtime.status.watch("core.plugin-categories", (value) => { terminals = Array.isArray(value?.terminal) ? value.terminal.map((entry) => entry?.id) : null; });
bridge.runtime.data.on(() => { reload(); });
// The maker groups are listed by every page of the plugin that a window starts (docs/spec/makers.md#listing).
const listing = createMakerListing({ bridge, reportError, dataFolder: start.dataFolder, root: start.project.root, groupStatus });
await reload();
await listing.start();
