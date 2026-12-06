// Checks the progress of the write commands (docs/spec/sessions.md#command-progress): agents.command.progress shows the step of a
// command, the keys and pastes that it sent, the screen state that it waits for and the last screen state that it read, while it runs and
// after it ended; and a respond to a form returns the values that the screen showed when the form took them. The screens are those of
// recorded sessions (scenarios/codex-form-pasted.json, codex-form-typed.json, claude-draft.json).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftSession, respondSession, screenState } from "../ui/sessions/commands.js";
import { createProgress, withProgress } from "../ui/sessions/progress.js";
import { screenEvents } from "./mock/screen-events.mjs";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const grid = (app, state) => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app, state } }] }], groups: [] });
const DOWN = "\u001b[B";
const RIGHT = "\u001b[C";
const ERASE = "\u0015";
const paste = (text) => `\u001b[200~${text}\u001b[201~`;
const THREE = "first line of the draft\nsecond line\nthird line";

// The terminal of a recording: a key that the recording answers moves the screen and tells the change, as the terminal tells it after the
// CLI drew it; a key without a move leaves the screen as it is and tells nothing.
function recorded(start, moves) {
  let at = start;
  const typed = [];
  const events = screenEvents();
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screen(at) };
    if (name === "core.session.input") {
      typed.push(params.text);
      const next = moves[`${at} ${params.text}`];
      if (next !== undefined) {
        at = next;
        events.changed();
      }
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, typed, events };
}

const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

test("an entry keeps the step, what was sent, the wait and the last read; a nested command adds to the running one, and the value is a copy", async () => {
  const progress = createProgress();
  let changes = 0;
  const stop = progress.watch(() => { changes += 1; });
  const handle = progress.begin("t", "submit", "claude");
  handle.step("paste the line", "the input line reads \"hi\"");
  handle.sent("\u001b[200~hi\u001b[201~");
  handle.read({ box: null, input: "hi" });
  const nested = progress.begin("t", "clear", "claude");
  assert.equal(nested.nested, true);
  nested.step("erase the input line", "the input line changes from \"x\"");
  const [running] = progress.value();
  assert.deepEqual({ ...running, started: null }, {
    id: 1, tab: "t", command: "submit", kind: "claude", state: "running", step: "erase the input line", waiting: "the input line changes from \"x\"",
    sent: [{ step: "paste the line", text: "\u001b[200~hi\u001b[201~" }], screen: { box: null, input: "hi" }, result: null, error: null, started: null, ended: null,
  });
  running.sent.push("changed by a reader");
  assert.equal(progress.value()[0].sent.length, 1, "a read of the value changes no entry");
  assert.equal(progress.of("t"), handle);
  handle.done({ tab: "t", taken: true });
  assert.equal(progress.of("t"), null);
  const [done] = progress.value();
  assert.equal(done.state, "done");
  assert.equal(done.waiting, null);
  assert.deepEqual(done.result, { tab: "t", taken: true });
  assert.notEqual(done.ended, null);
  handle.step("late", null);
  assert.equal(progress.value()[0].step, "erase the input line", "an ended entry no longer changes");
  stop();
  const seen = changes;
  await assert.rejects(withProgress(progress, "u", "draft", "codex", async () => { throw new Error("refused"); }), /refused/u);
  assert.equal(changes, seen, "the watch ended");
  assert.deepEqual(progress.value().map(({ tab, state, error }) => ({ tab, state, error })), [{ tab: "t", state: "done", error: null }, { tab: "u", state: "failed", error: "refused" }]);
});

test("a watch gets the value at each change, as a status publishes it, and a watch that throws changes nothing of the command", async () => {
  // A status of the exposure publishes the value that its subscriber gets; the stack proof of 2026-12-06 refused the respond to the codex
  // form with `status agents.command.progress value is undefined` while the listener got no value and threw into the command.
  const reported = [];
  const progress = createProgress({ report: (error) => reported.push(error.message) });
  const values = [];
  progress.watch((value) => values.push(value));
  progress.watch((value) => { if (value === undefined) throw new Error("value is undefined"); throw new Error("the publish failed"); });
  const reply = await withProgress(progress, "t", "clear", "claude", async () => {
    progress.of("t").step("erase the input line", "the input line changes");
    return { cleared: true, text: "x" };
  });
  assert.deepEqual(reply, { cleared: true, text: "x" });
  assert.deepEqual(values.map((value) => value.map(({ state, step }) => ({ state, step }))), [
    [{ state: "running", step: null }], [{ state: "running", step: "erase the input line" }], [{ state: "done", step: "erase the input line" }],
  ]);
  assert.deepEqual(reported, ["the publish failed", "the publish failed", "the publish failed"]);
});

test("the screen state of a codex form names its field, the value that the field shows and the field under the cursor", () => {
  assert.deepEqual(screenState(screen("codex-form-name-typed"), "codex", { width: 120 }).box, {
    title: "Server: ask", question: "Tell me about the order.", focus: "Name", position: { field: 2, total: 3, unanswered: 1 },
    fields: [{ label: "Name", kind: "text", value: "ada", current: true }],
  });
  const large = screenState(screen("codex-form-large"), "codex", { width: 120 }).box;
  assert.deepEqual(large.fields, [{ label: "Size", kind: "choice", value: "large", current: true }]);
  assert.deepEqual(screenState(screen("codex-draft-lines"), "codex", { width: 120 }), { box: null, input: "first line of the draft second line third line" });
});

test("respond to a codex form shows each field in agents.command.progress and returns the values that each field showed when Enter took it", async () => {
  const terminal = recorded("codex-form-gift", {
    "codex-form-gift \r": "codex-form-name",
    [`codex-form-name ${paste("ada")}`]: "codex-form-name-typed",
    "codex-form-name-typed \r": "codex-form-size",
    [`codex-form-size ${DOWN}`]: "codex-form-large",
    "codex-form-large \r": "codex-approval-declined",
  });
  const progress = createProgress();
  const steps = [];
  progress.watch(() => {
    const [entry] = progress.value();
    if (steps.at(-1) !== entry.step) steps.push(entry.step);
  });
  const reply = await respondSession(terminal.call, grid("codex", "blocked"), { tab: "t", action: "form", values: { "Gift wrap": true, Name: "ada", Size: "large" }, submit: "accept" }, null, { follow: terminal.events.follow, progress });
  assert.deepEqual(reply.values, { "Gift wrap": "True", Name: "ada", Size: "large" });
  assert.deepEqual(steps, [null, "take field Gift wrap", "enter the text of field Name", "take field Name", "move to large in field Size", "take field Size"]);
  const [entry] = progress.value();
  assert.equal(entry.command, "respond");
  assert.equal(entry.state, "done");
  assert.deepEqual(entry.result, reply);
  assert.deepEqual(entry.sent, [
    { step: "take field Gift wrap", text: "\r" },
    { step: "enter the text of field Name", text: paste("ada") },
    { step: "take field Name", text: "\r" },
    { step: "move to large in field Size", text: DOWN },
    { step: "take field Size", text: "\r" },
  ]);
});

test("a codex form that takes no Enter after its text shows the field with its text and the wait for the next field while the respond waits", async () => {
  // scenarios/codex-form-typed.json: codex leaves the field as it is after the Enter (codex-form-name-entered); here the recording draws
  // no screen after the Enter, and the progress shows where the respond waits and what the screen shows.
  const terminal = recorded("codex-form-gift", {
    "codex-form-gift \r": "codex-form-name",
    [`codex-form-name ${paste("ada")}`]: "codex-form-name-typed",
  });
  const progress = createProgress();
  const run = respondSession(terminal.call, grid("codex", "blocked"), { tab: "t", action: "form", values: { "Gift wrap": true, Name: "ada", Size: "large" }, submit: "accept" }, null, { follow: terminal.events.follow, progress });
  let ended = false;
  run.catch(() => {}).finally(() => { ended = true; });
  while (terminal.typed.length < 3 && !ended) await new Promise((resolve) => setImmediate(resolve));
  await settle();
  const [waiting] = progress.value();
  assert.equal(waiting.state, "running");
  assert.equal(waiting.step, "take field Name");
  assert.equal(waiting.waiting, "field 3 of the form, or the form is no longer shown");
  assert.deepEqual(waiting.sent.at(-1), { step: "take field Name", text: "\r" });
  assert.deepEqual(waiting.screen.box.fields, [{ label: "Name", kind: "text", value: "ada", current: true }]);
  assert.deepEqual(waiting.screen.box.position, { field: 2, total: 3, unanswered: 1 });
  terminal.events.end("tab t closed");
  await assert.rejects(run, /tab t closed/u);
  const [failed] = progress.value();
  assert.equal(failed.state, "failed");
  assert.equal(failed.error, "tab t closed");
});

test("respond to a claude form returns the values that its fields showed before Accept", async () => {
  const terminal = recorded("claude-form-start", {
    "claude-form-start ada": "claude-form-typed",
    [`claude-form-typed ${DOWN}`]: "claude-form-size",
    [`claude-form-size ${RIGHT}`]: "claude-form-expanded",
    [`claude-form-expanded ${DOWN}`]: "claude-form-large",
    "claude-form-large \r": "claude-form-gift",
    "claude-form-gift  ": "claude-form-gift-yes",
    [`claude-form-gift-yes ${DOWN}`]: "claude-form-accept",
    "claude-form-accept \r": "claude-input-empty",
  });
  const progress = createProgress();
  const reply = await respondSession(terminal.call, grid("claude-code", "blocked"), { tab: "t", action: "form", values: { Name: "ada", Size: "large", "Gift wrap": true }, submit: "accept" }, null, { follow: terminal.events.follow, progress });
  assert.deepEqual(reply.values, { Name: "ada", Size: "large", "Gift wrap": "Yes" });
  const [entry] = progress.value();
  assert.equal(entry.state, "done");
  assert.deepEqual(entry.sent, [
    { step: "set field Name", text: "ada" },
    { step: "move to Size", text: DOWN },
    { step: "set field Size", text: RIGHT },
    { step: "set field Size", text: DOWN },
    { step: "set field Size", text: "\r" },
    { step: "set field Gift wrap", text: " " },
    { step: "move to Accept", text: DOWN },
    { step: "accept the form", text: "\r" },
  ]);
});

test("a draft over a line keeps the erase of its clear and its paste in one entry with the line that it measured", async () => {
  const terminal = recorded("claude-draft-one", { [`claude-draft-one ${ERASE}`]: "claude-draft-cleared", [`claude-draft-cleared ${paste(THREE)}`]: "claude-draft-three" });
  const progress = createProgress();
  const reply = await draftSession(terminal.call, grid("claude-code", "idle"), { tab: "t", text: THREE }, null, { follow: terminal.events.follow, progress });
  assert.equal(progress.value().length, 1, "the clear of the draft is a part of its entry");
  const [entry] = progress.value();
  assert.equal(entry.command, "draft");
  assert.equal(entry.state, "done");
  assert.deepEqual(entry.result, reply);
  assert.deepEqual(entry.sent, [{ step: "erase the input line", text: ERASE }, { step: "paste the draft", text: paste(THREE) }]);
  assert.deepEqual(entry.screen, { box: null, input: "first line of the draft second line third line" });
});
