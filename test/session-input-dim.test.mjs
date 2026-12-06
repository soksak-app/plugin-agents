// Checks that the input line reads only what the person typed when claude or codex offers text on an empty line (docs/spec/sessions.md#commands):
// the cells of test/mock/cells/ are the rows of <plugin>.screen.rows, {ch, width} with dim true for a dim cell, of screens of recordings
// that record/screen.mjs --cells cut and masked: scenarios/claude-input-suggestion.json after a turn, when claude draws a suggested next
// prompt dim on its empty line (claude-input-suggested), with `hi` typed over it (claude-input-typed) and with `/add-dir ` typed, which
// claude follows with the hint `<path>` in a colour that is not dim (claude-input-argument-hint); scenarios/codex-input-placeholder.json
// with the dim placeholder of the empty composer of codex (codex-input-placeholder).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearSession, draftSession, inputLine, inputValue, screenValues, sessionMetaOnScreen, submitSession } from "../ui/sessions/commands.js";
import { screenEvents } from "./mock/screen-events.mjs";
import { rowText, screenRowsReply } from "./mock/terminal-rows.mjs";

const cellsOf = (name) => JSON.parse(readFileSync(new URL(`./mock/cells/${name}.json`, import.meta.url), "utf8"));
// The text rows of the cells, as <plugin>.screen.rows gives them beside the cells.
const textOf = (cells) => cells.map((row) => rowText(row.map((cell) => ({ ...cell, ch: cell.ch ?? "" }))));
const grid = (app) => ({ cards: [{ id: "c", tabs: [{ tab: "t", plugin: "terminal", params: {}, program: { app, state: "idle" } }] }], groups: [] });

// The terminal plugin of a tab that shows the cells of one screen: terminal.screen.rows gives its rows with their cells, and the keys that
// the commands type are kept.
function terminalOf(cells) {
  const typed = [];
  return {
    typed,
    io: {
      plugin: "terminal",
      command: async (name, params) => {
        if (name === "terminal.screen.rows") return screenRowsReply(cells, params, 0);
        if (name === "terminal.input") {
          typed.push(params.bytes);
          return null;
        }
        throw new Error(`unexpected ${name}`);
      },
      session: async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 0, dropped: 0 }, alternate: { active: false, history: 0, dropped: 0 } }),
    },
  };
}
const core = async (name) => { throw new Error(`unexpected ${name}`); };

test("the dim suggestion of claude on an empty input line reads as an empty line, and its text reads without the cells", () => {
  const cells = cellsOf("claude-input-suggested");
  const rows = textOf(cells);
  // The cells of the input line as the terminal holds them: the prompt mark, a blank, and the suggestion dim.
  const line = cells[35];
  assert.deepEqual(line.slice(0, 3).map(({ ch, dim }) => [ch, dim === true]), [["❯", false], [" ", false], ["x", true]]);
  assert.match(rows[35], /^❯ xxxxx xxxx xxxxx-xxxx\.xxx xxxxxx$/u);
  assert.deepEqual(inputLine(rows, "claude", { cells }), { text: "", rows: 1 });
  assert.deepEqual(inputValue(rows, "claude", { width: 120, cells }), { text: "" });
  assert.deepEqual(screenValues(rows, "claude", { width: 120, cells }), { input: { text: "" }, wait: null });
  // A read of text alone cannot tell the suggestion from typed text.
  assert.deepEqual(inputValue(rows, "claude", { width: 120 }), { text: "xxxxx xxxx xxxxx-xxxx.xxx xxxxxx" });
});

test("typed text reads as its text, and the hint of a command, which claude does not draw dim, stays in the line", () => {
  const typed = cellsOf("claude-input-typed");
  assert.deepEqual(inputValue(textOf(typed), "claude", { width: 120, cells: typed }), { text: "xx" });
  const hint = cellsOf("claude-input-argument-hint");
  assert.deepEqual(inputValue(textOf(hint), "claude", { width: 120, cells: hint }), { text: "/xxx-xxx  <xxxx>" });
});

test("the dim placeholder of the empty composer of codex reads as an empty line", () => {
  const cells = cellsOf("codex-input-placeholder");
  const rows = textOf(cells);
  assert.equal(rows[35], "› Ask Codex to do anything");
  assert.ok(cells[35].slice(2, 5).every((cell) => cell.dim === true));
  assert.deepEqual(inputValue(rows, "codex", { width: 120, cells }), { text: "" });
  // A dim cell that a draw leaves after the first typed letter reads as a blank as well.
  const drawing = cells.map((row, index) => (index === 35 ? row.map((cell, column) => (column === 2 ? { ch: "h", width: 1 } : cell)) : row));
  assert.deepEqual(inputValue(textOf(drawing), "codex", { width: 120, cells: drawing }), { text: "h" });
});

test("meta, clear, draft and submit read the suggestion of claude as an empty line from the cells of the terminal", async () => {
  const cells = cellsOf("claude-input-suggested");
  const tracker = { row: () => ({ tab: "t", kind: "claude", session: "s", title: null, state: "idle" }), stateOf: () => null };
  const meta = await sessionMetaOnScreen(core, grid("claude-code"), tracker, { tab: "t" }, terminalOf(cells).io);
  assert.deepEqual([meta.input, meta.screenError], [{ text: "" }, null]);
  // clear types no erase key into the empty line.
  const cleared = terminalOf(cells);
  const events = screenEvents();
  assert.deepEqual(await clearSession(core, grid("claude-code"), { tab: "t" }, cleared.io, { follow: events.follow }), { cleared: false, text: "" });
  assert.deepEqual(cleared.typed, []);
  // draft with expect "" takes the line as the empty line that the page knows, and a draft of "" types nothing.
  const drafted = terminalOf(cells);
  assert.deepEqual(await draftSession(core, grid("claude-code"), { tab: "t", text: "", expect: { text: "" } }, drafted.io, { follow: events.follow }), { tab: "t", text: "" });
  assert.deepEqual(drafted.typed, []);
  // submit types no erase key before its paste: its first key is the paste of the line.
  const submitted = terminalOf(cells);
  const prompts = { read: () => null, watch: () => () => {} };
  const run = submitSession(core, grid("claude-code"), { tab: "t", text: "hello" }, submitted.io, { follow: events.follow, prompts });
  while (submitted.typed.length === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(submitted.typed, ["\u001b[200~hello\u001b[201~"]);
  events.end("the tab closed");
  await assert.rejects(run, /the tab closed/u);
});

test("the reads of core that give the cells of the rows, of an owned session and of a tab without a view, read the suggestion as an empty line", async () => {
  const cells = cellsOf("claude-input-suggested");
  const rows = textOf(cells);
  const tracker = { row: () => ({ tab: "t", kind: "claude", session: "s", title: null, state: "idle" }), stateOf: () => null };
  // An owned session: core.session.read gives {from, rows, cursor, cells}, and clear types no erase key into the empty line.
  const typed = [];
  const events = screenEvents();
  const owned = async (name, params) => {
    if (name === "core.session.read") return { from: 0, rows, cursor: { row: 35, column: 2 }, cells };
    if (name === "core.session.input") {
      typed.push(params.text);
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  const ownedGrid = { cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app: "claude-code", state: "idle" } }] }], groups: [] };
  assert.deepEqual((await sessionMetaOnScreen(owned, ownedGrid, tracker, { tab: "t" })).input, { text: "" });
  assert.deepEqual(await clearSession(owned, ownedGrid, { tab: "t" }, null, { follow: events.follow }), { cleared: false, text: "" });
  assert.deepEqual(typed, []);
  // A tab without a view: core.tab.read gives the rows of its background session with their cells.
  const hidden = async (name) => {
    if (name === "core.tab.read") return { rows, cursor: { row: 35, column: 2 }, cells };
    throw new Error(`unexpected ${name}`);
  };
  const unmounted = { plugin: "terminal", available: async (tab) => { throw new Error(`tab ${tab} is not mounted`); } };
  assert.deepEqual((await sessionMetaOnScreen(hidden, grid("claude-code"), tracker, { tab: "t" }, unmounted)).input, { text: "" });
  // A read without cells knows the suggestion by its text only.
  const textOnly = async (name) => {
    if (name === "core.session.read") return { from: 0, rows, cursor: { row: 35, column: 2 } };
    throw new Error(`unexpected ${name}`);
  };
  assert.deepEqual((await sessionMetaOnScreen(textOnly, ownedGrid, tracker, { tab: "t" })).input, { text: "xxxxx xxxx xxxxx-xxxx.xxx xxxxxx" });
});
