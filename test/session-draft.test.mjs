// Checks the input line that a page shares with the terminal (docs/spec/sessions.md#commands): meta.input, the input of the rows of
// agents.session.list and agents.session.draft, on the screens of recorded sessions (scenarios/claude-draft.json, codex-draft.json): an empty
// line with its placeholder, a pasted line, the line cleared with Ctrl+U, and a pasted text of three lines, which both CLIs draw on three
// rows of their input line.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftSession, inputValue, screenValues, sessionMetaOnScreen } from "../ui/sessions/commands.js";
import { createInputLines } from "../ui/sessions/input-lines.js";
import { sessionStatus } from "../ui/sessions/rows.js";
import { screenEvents } from "./mock/screen-events.mjs";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const grid = (app) => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app, state: "idle" } }] }], groups: [] });
const paste = (text) => `\u001b[200~${text}\u001b[201~`;
const ERASE = "\u0015";
const THREE = "first line of the draft\nsecond line\nthird line";

// The terminal of a recording: a key that the recording answers moves the screen and tells the change, as the terminal tells it after the
// CLI drew it.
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
  return { call, typed, at: () => at, events, options: { follow: events.follow } };
}

test("the input line reads its text, \"\" for the placeholder of an empty line, and null while a question is shown", () => {
  assert.deepEqual(inputValue(screen("claude-draft-empty"), "claude", { width: 120 }), { text: "" });
  assert.deepEqual(inputValue(screen("claude-draft-one"), "claude", { width: 120 }), { text: "draft from the page" });
  assert.deepEqual(inputValue(screen("claude-draft-three"), "claude", { width: 120 }), { text: "first line of the draft second line third line" });
  assert.deepEqual(inputValue(screen("codex-draft-empty"), "codex", { width: 120 }), { text: "" });
  assert.deepEqual(inputValue(screen("codex-draft-lines"), "codex", { width: 120 }), { text: "first line of the draft second line third line" });
  assert.equal(inputValue(screen("claude-permission"), "claude", { width: 120 }), null);
});

test("the input line reads the prompt that the person recalled with Up, which claude draws under the rule of its history", () => {
  // scenarios/claude-input-recall.json: Up after the first turn recalls its prompt.
  const recalled = { text: "Reply with the single word one and nothing more." };
  assert.deepEqual(inputValue(screen("claude-input-history"), "claude", { width: 120 }), recalled);
  assert.deepEqual(screenValues(screen("claude-input-history"), "claude", { width: 120 }).input, recalled);
});

test("the hint that claude draws in an empty input line while it holds a queued prompt reads as an empty line", () => {
  // scenarios/claude-input-recall.json: the second prompt, typed while claude works, is queued.
  assert.deepEqual(inputValue(screen("claude-input-queued"), "claude", { width: 120 }), { text: "" });
  assert.deepEqual(screenValues(screen("claude-input-queued"), "claude", { width: 120 }).input, { text: "" });
});

test("draft pastes the text into an empty line with bracketed paste and reads it back", async () => {
  const terminal = recorded("claude-draft-empty", { [`claude-draft-empty ${paste("draft from the page")}`]: "claude-draft-one" });
  assert.deepEqual(await draftSession(terminal.call, grid("claude-code"), { tab: "t", text: "draft from the page", expect: { text: "" } }, null, terminal.options), { tab: "t", text: "draft from the page" });
  assert.deepEqual(terminal.typed, [paste("draft from the page")]);
});

test("draft replaces a line: it clears it as clear does, then pastes text of several lines", async () => {
  const terminal = recorded("claude-draft-one", { [`claude-draft-one ${ERASE}`]: "claude-draft-cleared", [`claude-draft-cleared ${paste(THREE)}`]: "claude-draft-three" });
  const reply = await draftSession(terminal.call, grid("claude-code"), { tab: "t", text: THREE, expect: { text: "draft from the page" } }, null, terminal.options);
  assert.equal(reply.text, "first line of the draft second line third line");
  // The line shows the placeholder after one Ctrl+U, an empty line.
  assert.deepEqual(terminal.typed, [ERASE, paste(THREE)]);
  const codex = recorded("codex-draft-empty", { [`codex-draft-empty ${paste(THREE)}`]: "codex-draft-lines" });
  await draftSession(codex.call, grid("codex"), { tab: "t", text: THREE }, null, codex.options);
  assert.deepEqual(codex.typed, [paste(THREE)]);
});

test("draft refuses a line that changed from expect, a question, and a paste that the line does not show", async () => {
  const changed = recorded("claude-draft-one", {});
  await assert.rejects(draftSession(changed.call, grid("claude-code"), { tab: "t", text: "x", expect: { text: "" } }, null, changed.options), /the input line of tab t changed: it reads "draft from the page"/u);
  const asked = recorded("claude-permission", {});
  await assert.rejects(draftSession(asked.call, grid("claude-code"), { tab: "t", text: "x" }, null, asked.options), /shows a question/u);
  // A paste that the CLI does not draw leaves the draft waiting for the draw; the end of the tab ends it.
  const lost = recorded("claude-draft-empty", {});
  const waiting = draftSession(lost.call, grid("claude-code"), { tab: "t", text: "x" }, null, lost.options);
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  lost.events.end("tab t closed");
  await assert.rejects(waiting, /tab t closed/u);
  assert.deepEqual(lost.typed, [paste("x")]);
});

test("the rows of agents.session.list give the input line of their tab", () => {
  const row = { tab: "t", kind: "claude", session: "s", title: null, subtitle: null, state: "idle", cwd: null, branch: null, prs: [], unread: false, last: null, error: null };
  const box = { kind: "permission", title: "Bash command", question: "Do you want to proceed?" };
  const listed = sessionStatus([row], new Map([["t", { input: { text: "draft" }, wait: box }]]))[0];
  assert.deepEqual([listed.input, listed.wait], [{ text: "draft" }, box]);
  assert.deepEqual([sessionStatus([row])[0].input, sessionStatus([row])[0].wait], [null, null]);
});

test("the input lines are read at each change of the screen, one read at a time, and a change of the line is told once", async () => {
  const watchers = new Map();
  let value = { text: "" };
  let told = 0;
  let reads = 0;
  // A read waits on its gate while one is set, as a read of the screen that takes a while.
  let gate = null;
  const lines = createInputLines({
    watch: (tab, fn) => { watchers.set(tab, fn); return () => watchers.delete(tab); },
    read: async () => { reads += 1; if (gate !== null) await gate.promise; return value; },
    changed: () => { told += 1; },
    report: (error) => { throw error; },
  });
  // Settles the reads that are not held, with no timer.
  const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };
  lines.sync([{ tab: "t", kind: "claude" }]);
  await settle();
  assert.deepEqual([lines.get("t"), told, reads], [{ text: "" }, 1, 1]);
  // A change reads the screen at once, without waiting for the screen to be quiet.
  value = { text: "t" };
  watchers.get("t")();
  await settle();
  assert.deepEqual([lines.get("t"), told, reads], [{ text: "t" }, 2, 2], "a change is read at once");
  // Changes during a read give one read after it, which reads the last screen.
  gate = Promise.withResolvers();
  value = { text: "ty" };
  watchers.get("t")();
  await settle();
  value = { text: "typ" };
  watchers.get("t")();
  watchers.get("t")();
  await settle();
  assert.equal(reads, 3, "one read at a time");
  const held = gate;
  gate = null;
  held.resolve();
  await settle();
  assert.deepEqual([lines.get("t"), reads], [{ text: "typ" }, 4], "the changes during a read are read once after it");
  const toldBefore = told;
  watchers.get("t")();
  await settle();
  assert.equal(told, toldBefore, "a read that finds the same line tells nothing");
  lines.sync([]);
  assert.equal(watchers.size, 0);
});

// claude-draft-two, claude-draft-first, claude-draft-cleared-three: the draft of three lines after each Ctrl+U of the recording, which erases
// one row of the line; its rows indented under the prompt mark are not a list of a question.
test("draft clears a line of several rows row by row, which is not a question", async () => {
  const terminal = recorded("claude-draft-three", {
    [`claude-draft-three ${ERASE}`]: "claude-draft-two",
    [`claude-draft-two ${ERASE}`]: "claude-draft-first",
    [`claude-draft-first ${ERASE}`]: "claude-draft-cleared-three",
    [`claude-draft-cleared-three ${paste("draft from the page")}`]: "claude-draft-one",
  });
  await draftSession(terminal.call, grid("claude-code"), { tab: "t", text: "draft from the page", expect: { text: "first line of the draft second line third line" } }, null, terminal.options);
  assert.deepEqual(terminal.typed, [ERASE, ERASE, ERASE, paste("draft from the page")]);
});

// codex erases only the last of several lines of its composer with Ctrl+U and keeps its emptied row; Ctrl+C empties the composer while it
// holds text, as it did in a window of core 0.0.75, and while codex works it would stop the turn instead, so it is typed only while codex
// does not work.
test("draft empties a codex composer of several lines with Ctrl+C, and never while codex works", async () => {
  const terminal = recorded("codex-draft-lines", { "codex-draft-lines \u0003": "codex-draft-empty", [`codex-draft-empty ${paste(THREE)}`]: "codex-draft-lines" });
  assert.equal((await draftSession(terminal.call, grid("codex"), { tab: "t", text: THREE }, null, terminal.options)).text, "first line of the draft second line third line");
  assert.deepEqual(terminal.typed, ["\u0003", paste(THREE)]);
  const working = { cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app: "codex", state: "working" } }] }], groups: [] };
  const busy = recorded("codex-draft-lines", {});
  await assert.rejects(draftSession(busy.call, working, { tab: "t", text: "x" }, null, busy.options), /codex works, and Ctrl\+C, which empties them, would stop its turn/u);
  assert.deepEqual(busy.typed, []);
});

// The rows change whenever the question box changes: screenValues gives its identity, which differs between the permission question of
// a shell command and that of a tool of an MCP server, and is null at the prompt.
test("the identity of the question box on the screen is a value of the row, as the input line is", () => {
  assert.deepEqual(screenValues(screen("claude-permission"), "claude", { width: 120 }), { input: null, wait: { kind: "permission", title: "Bash command", question: "Do you want to proceed?" } });
  assert.deepEqual(screenValues(screen("claude-mcp-permission"), "claude", { width: 120 }).wait, { kind: "permission", title: "Tool use", question: "Do you want to proceed?" });
  assert.deepEqual(screenValues(screen("claude-draft-one"), "claude", { width: 120 }), { input: { text: "draft from the page" }, wait: null });
});

// A terminal tab: its view registers the status of the session and the command of the rows a moment after it mounts, such as after a
// reload of the window, and the screen is read only after that registration, which core.surfaces announces.
function terminalTab(rows) {
  let registered;
  const ready = new Promise((resolve) => { registered = resolve; });
  const reads = [];
  const terminal = {
    plugin: "terminal",
    available: () => ready,
    session: async () => { reads.push("session"); return { rows: rows.length, cols: 120, scrollback: { history: 0, dropped: 0 } }; },
    command: async (name) => { reads.push(name); return { text: rows }; },
  };
  const tabGrid = { cards: [{ id: "c", active: "t", tabs: [{ tab: "t", plugin: "terminal", params: {}, program: { app: "claude-code", state: "blocked" } }] }], groups: [] };
  return { terminal, tabGrid, reads, registered };
}
const waitingTracker = { row: () => ({ tab: "t", kind: "claude", session: "s", title: null, state: "waiting" }), stateOf: () => null };

test("meta waits for the view of a terminal tab to register its screen, reads it then, and gives its box", async () => {
  const { terminal, tabGrid, reads, registered } = terminalTab(screen("claude-permission"));
  const meta = sessionMetaOnScreen(async () => { throw new Error("no core call"); }, tabGrid, waitingTracker, { tab: "t" }, terminal);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, []);
  registered();
  const value = await meta;
  assert.deepEqual(reads, ["session", "terminal.screen.rows"]);
  assert.deepEqual([value.wait.title, value.screenError], ["Bash command", null]);
});

test("meta of a tab whose screen cannot be read gives the refusal of the read", async () => {
  const { terminal, tabGrid } = terminalTab(screen("claude-permission"));
  terminal.available = async () => { throw new Error("tab t is not mounted: its card does not show it since the window loaded, so its screen cannot be read until it is shown"); };
  // core reads the screen of a tab without a view from its background session, and refuses a tab that holds none (core.tab.read).
  const refused = async (name) => { throw new Error(`${name}: tab t has no background session`); };
  const value = await sessionMetaOnScreen(refused, tabGrid, waitingTracker, { tab: "t" }, terminal);
  assert.deepEqual([value.wait, value.input], [null, null]);
  assert.match(value.screenError, /^tab t is not mounted: .*, and core\.tab\.read: tab t has no background session$/u);
});
