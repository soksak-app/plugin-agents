// Checks the writes to a tab that runs its own terminal session, such as a claude that a person started in a shell (docs/spec/sessions.md#commands):
// the session commands run the declared commands of the terminal plugin of the setting terminalPlugin on the surface of the tab, the tab
// identifier of core.grid, and a tab that shows an owned session keeps core.session.*. The screen is the screen of a recorded codex approval
// (test/mock/screens/codex-approval.json), as the terminal keeps it below 30 rows of history.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { answerSession, interruptSession, sessionChoices, submitSession } from "../ui/sessions/commands.js";
import { screenCells, screenRowsReply } from "./mock/terminal-rows.mjs";

const ROWS = JSON.parse(readFileSync(new URL("./mock/screens/codex-approval.json", import.meta.url), "utf8"));
// The cells of the screen, whose text the terminal gives by its rule (test/mock/terminal-rows.mjs).
const CELLS = await screenCells(ROWS);
const grid = {
  cards: [{ id: "c", tabs: [
    { tab: "own", plugin: "terminal", params: { session: "o1" } },
    { tab: "shell", plugin: "terminal", params: {} },
    { tab: "web", plugin: "browser", params: {} },
  ] }],
  groups: [],
};

// The terminal of the window: the commands that run on a surface, and the status terminal.session of each surface.
function terminal() {
  const runs = [];
  return {
    runs,
    plugin: "terminal",
    command: async (name, params, surface) => {
      runs.push([name, params, surface]);
      if (name === "terminal.screen.rows") return screenRowsReply(CELLS, params, 30);
      return null;
    },
    session: async (surface) => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 25, dropped: 5 }, alternate: { active: false, history: 0, dropped: 0 }, surface }),
  };
}
const core = () => {
  const calls = [];
  return { calls, call: async (name, params) => { calls.push([name, params]); return name === "core.session.read" ? { rows: ROWS } : {}; } };
};

test("submitSession submits to a tab of the terminal plugin with terminal.submit on its surface, and to an owned session with core.session.submit", async () => {
  const io = terminal();
  const { calls, call } = core();
  await submitSession(call, grid, { tab: "shell", text: "hello" }, io);
  await submitSession(call, grid, { tab: "own", text: "hi" }, io);
  assert.deepEqual(io.runs, [["terminal.submit", { text: "hello" }, "shell"]]);
  assert.deepEqual(calls, [["core.session.submit", { session: "o1", text: "hi" }]]);
  await assert.rejects(submitSession(call, grid, { tab: "web", text: "x" }, io), /tab web shows no owned session and is not a tab of the terminal plugin terminal/);
  await assert.rejects(submitSession(call, grid, { tab: "shell", text: "x" }), /tab shell shows no owned session, and no terminal plugin is set/);
});

test("sessionChoices reads the screen of a terminal tab from the rows that the terminal keeps below its history, without input to the program", async () => {
  const io = terminal();
  const choices = await sessionChoices(core().call, grid, { tab: "shell" }, io);
  assert.deepEqual(io.runs, [["terminal.screen.rows", { screen: "primary", from: 30, count: 40 }, "shell"]]);
  assert.deepEqual(choices.map((choice) => choice.text.slice(0, 6)), ["1. Yes", "2. Yes", "3. No,"]);
});

test("answerSession and interruptSession type into a terminal tab with terminal.input on its surface", async () => {
  const io = terminal();
  assert.deepEqual(await answerSession(core().call, grid, { tab: "shell", index: 2, text: "3. No, and tell Codex what to do differently (esc)" }, io), { index: 2, text: "3. No, and tell Codex what to do differently (esc)" });
  assert.deepEqual(io.runs.at(-1), ["terminal.input", { bytes: "\u001b[B\u001b[B\r" }, "shell"]);
  assert.deepEqual(await interruptSession(core().call, grid, { tab: "shell" }, io), { tab: "shell" });
  assert.deepEqual(io.runs.at(-1), ["terminal.input", { bytes: "\u001b" }, "shell"]);
});

test("a terminal tab on the alternate screen is read from the rows of the alternate screen", async () => {
  const io = terminal();
  io.session = async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 25, dropped: 5 }, alternate: { active: true, history: 30, dropped: 0 } });
  await sessionChoices(core().call, grid, { tab: "shell" }, io);
  assert.deepEqual(io.runs, [["terminal.screen.rows", { screen: "alternate", from: 30, count: 40 }, "shell"]]);
});
