// The agent definitions section (A4, A5): lists the groups of the project with their roles, opens the dialogs that add a group or a
// definition (A28) and the dialog that changes a definition (A31). The groups are project data under the key groups (plugin.json data), read and changed through the view
// bridge; the group rules are those of groups.js and the role rules those of roles.js. A role is defined and removed through
// core.role.define and core.role.remove, and its text is read from the status core.roles.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { parseGroups } from "./groups.js";
import { accountFolderOf, parseAccountFolder, parseAccounts } from "./accounts.js";
import { parseDefinitions, removeDefinition } from "./definition-records.js";
import { removeMember, roleRows, setLeader } from "./roles.js";
import { changeDefinitionRecord, createGroupRecord, defineDefinitionRecord, terminalPlugin } from "./definition-commands.js";
import { listGroup, storedChanges } from "./makers-import.js";
import { MAKERS_POINT, parseMakerGroup } from "./makers.js";
import { definitionIcon, definitionMenu, definitionNodes } from "./tree-paths.js";
import { createTreeView } from "./tree-view.js";

const CREATE = "agents.group.create";
const DEFINE = "agents.definition.define";
const CHANGE = "agents.definition.change";
const REMOVE = "agents.definition.remove";
const LEADER = "agents.group.leader";
const OPEN_GROUP = "agents.group.open";
const OPEN_DEFINITION = "agents.definition.open";
const KEY = "groups";
const DEFINITIONS = "definitions";
const ACCOUNTS = "accounts";
const ACCOUNT_FOLDER = "accountFolder";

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
const empty = document.getElementById("empty");
// The rules of the commands that the dialogs of this section serve too: each runs in its own document with the same bridge.
const api = { data: bridge.runtime.data, calls: bridge.calls, settings: bridge.runtime.settings, program: bridge.runtime.program, dataFolder: start.dataFolder };

// The values of the reads, each replaced when its watch delivers a new one: the groups of the project and core.roles.
let groups = {};
let records = {};
let roles = null;

// The tree of the groups and their definitions, drawn by the tree library (tree-view.js) once the binder exists. A right click on a
// definition opens a menu whose entry runs agents.definition.remove with its group and identifier.
let tree = null;
const treeView = () => tree ??= createTreeView(list, {
  exposure,
  rowOf: () => ({ name: "agents.definitions.row", command: null, params: null }),
  picked: () => {},
  detail: ({ member }) => (member.defined ? null : "정의되지 않음"),
  // The star marks the leader of the group, and a press on the icon of a row makes its member the leader (docs/spec/definitions.md#leader).
  icon: definitionIcon,
  iconAction: ({ group, member }) => ({ name: "agents.definitions.leader", title: "리더로 정하기", command: LEADER, params: { group, id: member.id } }),
  // The + at the right end of a group row opens the dialog that adds a definition to the group; a double click on a definition row opens
  // the dialog of that definition.
  folderAction: ({ group }) => ({ name: "agents.definitions.add-definition", label: "+", title: "정의 추가", command: OPEN_DEFINITION, params: { group } }),
  activate: { command: OPEN_DEFINITION, params: ({ group, member }) => ({ group, id: member.id }) },
  menu: (value) => definitionMenu(value),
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

const exposure = createExpose(exposurePort(bridge, "agents.definitions", reportError), () => start.declarations);

// The connected maker groups of agents.makers. A group is listed (docs/spec/makers.md#listing) on load and on each change of
// core.contributions; its stored group shows in the tree, and its sessions load the maker folder through the launch of each definition.
let makers = [];

// The stored values that a listing reads: the groups, the definitions, the accounts of the plugin and the folder of their homes.
async function readStored() {
  return {
    groups: parseGroups((await bridge.runtime.data.get(KEY)) ?? {}),
    definitions: parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {}),
    accounts: parseAccounts((await bridge.runtime.data.get(ACCOUNTS)) ?? []),
    accountFolder: parseAccountFolder((await bridge.runtime.data.get(ACCOUNT_FOLDER)) ?? null),
  };
}

// Stores the records of each connected maker group for the keys that its listing changes. A group whose check fails is marked invalid and
// reported; the other groups are still listed. Each group reads the stored values again, so a listing sees the changes of the one before.
// A cli without an account gets one from core (docs/spec/definitions.md#accounts-created-by-a-listing), then the values are read and planned again.
async function listMakers() {
  for (const entry of makers) {
    let contributed;
    try {
      contributed = parseMakerGroup(await (await import(entry.module)).group(), entry.item.id);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      entry.fail(text);
      reportError("agents.definitions", `maker group ${entry.item.id} is invalid: ${text}`);
      continue;
    }
    try {
      let stored = await readStored();
      const personHome = contributed.clis.includes("codex") ? await personHomeOf() : null;
      const plan = async () => listGroup({ group: contributed, folder: entry.folder, personHome, stored, accountFolder: stored.accountFolder, plugin: await terminalPlugin(api), root: start.project.root });
      let next = await plan();
      if (next.missing.length > 0) {
        for (const cli of next.missing) await bridge.calls.request("core.accounts.add", { plugin: "agents", name: cli, kind: cli });
        stored = await readStored();
        next = await plan();
        if (next.missing.length > 0) throw new Error(`accounts of the clis ${next.missing.join(", ")} are not defined after core.accounts.add`);
      }
      for (const key of storedChanges(stored, next)) await bridge.runtime.data.change(key, () => next[key]);
      // core.role.define of an equal definition writes nothing, so every listing defines the roles of the group (core docs/spec/agent-roles.md).
      for (const role of next.roles) await bridge.calls.request("core.role.define", role);
    } catch (error) {
      reportError("agents.definitions", `maker group ${entry.item.id} could not be listed: ${error?.message ?? error}`);
    }
  }
}

// The listings run one after another: each is queued behind the one before it.
let listing = Promise.resolve();

async function reloadMakers() {
  try {
    makers = await bridge.contributions(MAKERS_POINT);
  } catch (error) {
    reportError("agents.definitions", `maker groups could not be read: ${error?.message ?? error}`);
    return;
  }
  listing = listing.then(listMakers);
  await listing;
}

// The home of the person, which a codex session of a maker folder gives to the commands that it runs (docs/spec/makers.md#listing): the
// output of the declared program person-home, printenv HOME.
async function personHomeOf() {
  const reply = await bridge.runtime.program.run("person-home", []);
  if (reply.code !== 0) throw new Error(`person-home exited with ${reply.code}: ${reply.stderr.trim()}`);
  if (reply.truncated.stdout || reply.truncated.stderr) throw new Error("person-home: output was truncated");
  const home = reply.stdout.replace(/\n$/, "");
  if (!home.startsWith("/") || home.includes("\n")) throw new Error(`person-home printed ${JSON.stringify(reply.stdout)}, not one absolute path`);
  return home;
}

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
]);
bridge.runtime.status.watch("core.roles", (value) => { roles = value; render(); });
bridge.runtime.data.on(() => { reload(); });
bridge.runtime.status.watch("core.contributions", () => { reloadMakers(); });
// The folder of the homes of the accounts is stored before any listing reads it (docs/spec/definitions.md#keys); a refusal is reported.
try {
  const accountFolder = accountFolderOf(start.dataFolder);
  if (parseAccountFolder((await bridge.runtime.data.get(ACCOUNT_FOLDER)) ?? null) !== accountFolder) await bridge.runtime.data.change(ACCOUNT_FOLDER, () => accountFolder);
} catch (error) {
  reportError("agents.definitions", `accountFolder could not be stored: ${error?.message ?? error}`);
}
await reload();
await reloadMakers();
