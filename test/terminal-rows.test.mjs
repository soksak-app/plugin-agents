// Checks the rows that the session commands read from a tab of the terminal plugin (docs/spec/sessions.md#commands): the text of a row of
// <plugin>.screen.rows keeps a blank cell as a space, skips the cell after a wide character and ends at the last character, so the recorded
// screens of test/mock/screens are rows of that shape, and agents.session.choices and agents.session.clear read them as they read the rows
// of core.session.read.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { clearSession, sessionChoices } from "../ui/sessions/commands.js";
import { screenEvents } from "./mock/screen-events.mjs";
import { rowText, screenCells, screenRowsReply } from "./mock/terminal-rows.mjs";

const SCREENS = new URL("./mock/screens/", import.meta.url);
const screen = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, SCREENS), "utf8"));
const ERASE = "\u0015";
const grid = {
  cards: [{ id: "c", tabs: [
    { tab: "claude", plugin: "terminal", params: {}, program: { state: "blocked", pid: 7, app: "claude-code" } },
    { tab: "codex", plugin: "terminal", params: {}, program: { state: "idle", pid: 8, app: "codex" } },
  ] }],
  groups: [],
};

test("the text of each row of a terminal tab is the recorded row: blanks as spaces, the cell after a wide character skipped, no blanks at the end", async () => {
  for (const file of readdirSync(SCREENS).filter((name) => name.endsWith(".json"))) {
    const rows = screen(file.slice(0, -5));
    const cells = await screenCells(rows);
    assert.deepEqual(cells.map(rowText), rows, `${file}: the text of its cells differs from the recorded rows`);
  }
  // A wide character takes two cells, the second of width 0, which adds nothing to the text.
  const [wide] = await screenCells(["  Xxxxxx: 가 가가"]);
  assert.deepEqual(wide.slice(10, 13), [{ ch: "가", width: 2 }, { ch: "", width: 0 }, { ch: " ", width: 1 }]);
  // A cell that the program never wrote has no character, and the text gives it as a space.
  assert.deepEqual(wide.slice(100, 101), [{ ch: "", width: 1 }]);
  assert.equal(rowText(wide), "  Xxxxxx: 가 가가");
});

// The terminal of the window: the cells of the screens in turn, kept below 30 rows of history, and an erase key moves to the next screen.
async function terminalOf(...names) {
  const screens = await Promise.all(names.map((name) => screenCells(screen(name))));
  let at = 0;
  const runs = [];
  const events = screenEvents();
  return {
    runs,
    options: { follow: events.follow },
    plugin: "terminal",
    command: async (name, params, surface) => {
      runs.push([name, params, surface]);
      if (name === "terminal.screen.rows") return screenRowsReply(screens[at], params, 30);
      if (name === "terminal.input" && params.bytes === ERASE && at < screens.length - 1) {
        at += 1;
        events.changed();
      }
      return null;
    },
    session: async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 25, dropped: 5 }, alternate: { active: false, history: 0, dropped: 0 } }),
  };
}
const core = async (name) => { throw new Error(`a terminal tab reads no ${name}`); };

test("agents.session.choices reads the lists of claude and codex from the rows of a terminal tab", async () => {
  const claude = await sessionChoices(core, grid, { tab: "claude" }, await terminalOf("claude-question"));
  assert.deepEqual(claude.map((choice) => choice.text), ["1. Apple", "2. Banana", "3. Type something.", "4. Chat about this"]);
  const codex = await terminalOf("codex-approval");
  const choices = await sessionChoices(core, grid, { tab: "codex" }, codex);
  assert.deepEqual(choices.map((choice) => choice.text.slice(0, 6)), ["1. Yes", "2. Yes", "3. No,"]);
  assert.deepEqual(codex.runs, [["terminal.screen.rows", { screen: "primary", from: 30, count: 40 }, "codex"]]);
});

test("agents.session.clear erases the input lines of claude and codex through the rows and the keys of a terminal tab", async () => {
  const claude = await terminalOf("claude-input-restored", "claude-input-row-erased", "claude-input-empty");
  assert.deepEqual(await clearSession(core, grid, { tab: "claude" }, claude, claude.options), { cleared: true, text: "Run the shell command `sleep 30` with the Bash tool, wait for it to finish, and then reply with the single word done and nothing more at all." });
  assert.deepEqual(claude.runs.filter(([name]) => name === "terminal.input").map(([, params]) => params.bytes), [ERASE, ERASE]);
  const codex = await terminalOf("codex-input-typed", "codex-input-erased", "codex-input-erased");
  assert.equal((await clearSession(core, grid, { tab: "codex" }, codex, codex.options)).cleared, true);
});
