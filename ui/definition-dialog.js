// The definition dialog of the definitions section (A28, A31): a dialog of the window with the fields of a definition in a group. Its start
// values name the group and an identifier. Without an identifier the save defines a new definition (agents.definition.define); with one,
// the dialog shows the stored definition and its role from core.roles, and the save changes it (agents.definition.change). The save
// button runs agents.definition.save, which stores and then closes the dialog. A refusal shows its text in the dialog and is written to the application log. The account select lists the accounts of core by
// name; core adds, logs in to and removes them (docs/spec/definitions.md#controls-and-dialogs).
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge, createViewReporter } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { KINDS, parseAccounts } from "./accounts.js";
import { parseDefinitions } from "./definition-records.js";
import { definitionFormValues, definitionParams } from "./dialog-rules.js";
import { changeDefinitionRecord, defineDefinitionRecord, newDefinitionId } from "./definition-commands.js";
import { accountStatusError } from "./account-status.js";

const DEFINE = "agents.definition.define";
const CHANGE = "agents.definition.change";
const SAVE = "agents.definition.save";
const CANCEL = "agents.dialog.cancel";
const ACCOUNTS = "accounts";
const DEFINITIONS = "definitions";
const WHERE = "agents.definition-dialog";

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
if (start === null || typeof start !== "object") throw new Error("the definition dialog has no start values: window.sokSurface is missing");
// The group, the identifier and the save command of the dialog, which readParams sets from the parameters of the start values.
let group;
let editing;
let id;
let save;

// Reads the parameters of the start values. The identifier of a new definition is made once, so a refused save that is repeated names
// the same identifier.
function readParams() {
  const params = start.params;
  if (params === null || typeof params !== "object" || typeof params.group !== "string") {
    throw new Error("the definition dialog has no group in its parameters");
  }
  if (params.id !== null && typeof params.id !== "string") throw new Error("the definition dialog id must be text or null");
  group = params.group;
  editing = params.id !== null;
  id = editing ? params.id : newDefinitionId();
  save = editing ? CHANGE : DEFINE;
}

const api = { data: bridge.runtime.data, calls: bridge.calls, settings: bridge.runtime.settings };
const exposure = createExpose(exposurePort(bridge, WHERE, reportError), () => start.declarations);
const nameField = document.getElementById("name");
const accountField = document.getElementById("account");
const cwdField = document.getElementById("cwd");
const textField = document.getElementById("text");
const koField = document.getElementById("ko");
const filesField = document.getElementById("files");
const saveButton = document.getElementById("save");
const cancelButton = document.getElementById("cancel");
const message = document.getElementById("error");

// Shows the text of a refusal on the dialog page, its error display, and records it at that moment through runtime.error.
function refused(error) {
  const text = error?.message ?? String(error);
  message.textContent = text;
  reportError(WHERE, text);
}

// The command agents.definition.define or agents.definition.change of this dialog: stores the definition and answers its caller with the
// identifier; it leaves the dialog open, because a close ends every call that waits on the dialog (A56).
async function storeDefinition(values) {
  return editing ? changeDefinitionRecord(api, values) : defineDefinitionRecord(api, values);
}

// The command agents.definition.save, which the save button runs: stores the definition, then ends the dialog explicitly with the
// identifier, which the opener of the dialog receives.
async function saveDefinition(values) {
  const result = await storeDefinition(values);
  await bridge.runtime.dialog.close(result);
  return result;
}

// Reads the accounts and fills the account select with one option per account, in their stored order, labeled with the identifier and the
// kind of the account (docs/spec/definitions.md#controls-and-dialogs).
async function showAccounts() {
  const accounts = parseAccounts((await bridge.runtime.data.get(ACCOUNTS)) ?? []);
  accountField.replaceChildren(...accounts.map((account) => new Option(`${account.id} (${KINDS[account.kind].label})`, account.id)));
}

// The status core.accounts (null until core publishes one) and the error that the dialog shows for the selected account (A43,
// docs/spec/definitions.md#account-status-in-the-definition-dialog). The display holds the error while it shows one, so a repeated
// publish with the same error writes nothing again to the application log.
let accountStatus = null;
let shownAccountError = null;
function showAccountError() {
  let text;
  try {
    text = accountStatusError(accountStatus, accountField.value);
  } catch (error) {
    text = error?.message ?? String(error);
  }
  if (text === shownAccountError) return;
  shownAccountError = text;
  message.textContent = text ?? "";
  if (text !== null) reportError(WHERE, text);
}

// The command agents.dialog.cancel: closes the dialog without a change.
async function cancel() {
  await bridge.runtime.dialog.close(null);
  return null;
}

// The cancel button and Escape close the dialog before any other start step runs, so a dialog whose start fails still closes.
await Promise.all([exposure.command(CANCEL, cancel), bridge.commands.register(CANCEL, cancel)]);
await Promise.all([
  exposure.element("agents.definition-dialog.cancel", cancelButton),
  exposure.bind(cancelButton, CANCEL, {}, { failed: refused }),
]);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") exposure.run(CANCEL, {}).catch(refused);
});

// Reads the parameters, registers the commands, statuses and elements of the form and fills the fields.
async function startForm() {
  readParams();

  await Promise.all([
    exposure.command(save, storeDefinition), bridge.commands.register(save, storeDefinition),
    exposure.command(SAVE, saveDefinition), bridge.commands.register(SAVE, saveDefinition),
  ]);
  await Promise.all([
    exposure.element("agents.definition-dialog.name", nameField),
    exposure.element("agents.definition-dialog.account", accountField),
    exposure.element("agents.definition-dialog.cwd", cwdField),
    exposure.element("agents.definition-dialog.text", textField),
    exposure.element("agents.definition-dialog.ko", koField),
    exposure.element("agents.definition-dialog.files", filesField),
    exposure.element("agents.definition-dialog.save", saveButton),
    // Each field gives one parameter of the save command, which the save button runs.
    ...[[nameField, "name"], [accountField, "account"], [cwdField, "cwd"], [textField, "text"], [koField, "ko"], [filesField, "files"]]
      .map(([field, parameter]) => exposure.mark(field, SAVE, null, parameter)),
    exposure.bind(saveButton, SAVE, () => definitionParams({
      group, id, name: nameField.value, account: accountField.value, cwd: cwdField.value, text: textField.value, ko: koField.value, files: filesField.value,
    }), { failed: refused }),
  ]);

  // The accounts fill the account field. A stored definition fills every field from its record and its role in core.roles.
  await showAccounts();
  // The status of core.accounts shows the error of the selected account; the select reads the held value at each change.
  accountField.addEventListener("change", showAccountError);
  bridge.runtime.status.watch("core.accounts", (value) => { accountStatus = value; showAccountError(); });
  if (editing) {
    const records = parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {});
    if (!Object.hasOwn(records, id)) throw new Error(`definition ${id} is not defined`);
    // The first value of core.roles is the value at the time of the dialog, and the watch ends with it.
    let stop;
    const roles = await new Promise((resolve) => { stop = bridge.runtime.status.watch("core.roles", resolve); });
    stop();
    const values = definitionFormValues(records[id], roles);
    nameField.value = values.name;
    accountField.value = values.account;
    cwdField.value = values.cwd;
    textField.value = values.text;
    koField.value = values.ko;
    filesField.value = values.files;
    showAccountError();
  }
}

// A start step that fails shows its refusal in the dialog, whose cancel button and Escape close it.
try {
  await startForm();
} catch (error) {
  refused(error);
}
nameField.focus();
