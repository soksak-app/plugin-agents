// Checks that the rows of a tree section register their elements (A76). createExpose of @soksak/plugin-api refuses a name that
// plugin.json does not declare, and each registration reaches the port as an element of the exposure.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createExpose } from "@soksak/plugin-api";
import { exposurePort } from "../ui/exposure-port.js";
import { registerTreeElements } from "../ui/tree-elements.js";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));

// A view bridge that records the calls of its exposure.
function recordingBridge() {
  const calls = [];
  const exposure = {
    register: async (kind, name) => { calls.push(["register", kind, name]); },
    reply: async (id, payload) => { calls.push(["reply", id, payload]); },
    changed: async (name, value, version) => { calls.push(["changed", name, value, version]); },
  };
  return { calls, bridge: { exposure, runtime: { native: { on: async () => () => {} } } } };
}

test("the rows, the leader icons and the add buttons of the definitions tree register their elements with the exposure", async () => {
  const { calls, bridge } = recordingBridge();
  const errors = [];
  const expose = createExpose(exposurePort(bridge, "agents.definitions", (where, text) => errors.push([where, text])), () => manifest.exposes);
  const names = ["agents.definitions.row", "agents.definitions.leader", "agents.definitions.add-definition"];
  // The root is read only when the exposure asks for the elements, so registration needs no root.
  await registerTreeElements(expose, null, names, (error) => errors.push(["agents.definitions", String(error)]));
  assert.deepEqual(calls.filter((call) => call[0] === "register"), names.map((name) => ["register", "element", name]));
  assert.deepEqual(errors, []);
});
