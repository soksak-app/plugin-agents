// The relay dialog of the running agents section (docs/spec/sessions.md#relay): it shows whether the claude home of the person relays its
// sessions, and its button installs or removes the relay with agents.session.relay {action, confirm: true}, so the press of the person is
// the confirmation that the command asks for. The dialog closes with {home, installed} after the change. A refusal shows its text in the
// dialog and is written to the application log.
import { createExpose } from "@soksak/plugin-api";
import { createViewBridge, createViewReporter } from "@soksak/plugin-api/view";
import { exposurePort } from "./exposure-port.js";
import { relayAction } from "./sessions/relay.js";

const RELAY = "agents.session.relay";
const CANCEL = "agents.dialog.cancel";
const WHERE = "agents.relay-dialog";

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
if (start === null || typeof start !== "object") throw new Error("the relay dialog has no start values: window.sokSurface is missing");

const exposure = createExpose(exposurePort(bridge, WHERE, reportError), () => start.declarations);
const applyButton = document.getElementById("apply");
const cancelButton = document.getElementById("cancel");
const stateLine = document.getElementById("state");
const message = document.getElementById("error");

function refused(error) {
  const text = error?.message ?? String(error);
  message.textContent = text;
  reportError(WHERE, text);
}

// The claude home of the person, which the program person-home names.
let home = null;
async function personHome() {
  if (home === null) {
    const result = await bridge.runtime.program.run("person-home", ["HOME"]);
    if (result.code !== 0) throw new Error(`person-home exited with ${result.code}: ${result.stderr.trim()}`);
    home = `${result.stdout.trim()}/.claude`;
  }
  return home;
}

const run = (name, args) => bridge.runtime.program.run(name, args);
let installed = null;

function show(value) {
  installed = value;
  stateLine.textContent = value ? "설치되어 있어요." : "설치되어 있지 않아요.";
  applyButton.textContent = value ? "제거" : "설치";
  applyButton.disabled = false;
}

// The command agents.session.relay {action, confirm}: the same rule as in the running agents section. An install or a removal from the
// dialog closes it with the result, which its opener receives.
async function relay(params) {
  const result = await relayAction(run, await personHome(), params);
  if (params?.action !== "state") await bridge.runtime.dialog.close(result);
  else show(result.installed);
  return result;
}

async function cancel() {
  await bridge.runtime.dialog.close(null);
  return null;
}

await Promise.all([
  exposure.command(RELAY, relay), bridge.commands.register(RELAY, relay),
  exposure.command(CANCEL, cancel), bridge.commands.register(CANCEL, cancel),
]);
await Promise.all([
  exposure.element("agents.relay-dialog.apply", applyButton),
  exposure.element("agents.relay-dialog.cancel", cancelButton),
  exposure.bind(applyButton, RELAY, () => ({ action: installed ? "remove" : "install", confirm: true }), { failed: refused }),
  exposure.bind(cancelButton, CANCEL, {}, { failed: refused }),
]);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") exposure.run(CANCEL, {}).catch(refused);
});

try {
  await relay({ action: "state" });
} catch (error) {
  stateLine.textContent = "";
  refused(error);
}
