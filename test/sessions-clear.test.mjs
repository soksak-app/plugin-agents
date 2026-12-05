// Checks agents.session.clear {tab} (docs/spec/sessions.md#commands): it reads the input line of the agent CLI of the tab on the screen,
// types the erase key of the line until the line reads empty, and returns the removed text. The screens are recorded screens of the CLIs
// (test/mock/screens/, recorded by the scenarios claude-input-clear, claude-input-placeholder, codex-input-clear and codex-input-interrupt of
// test/mock/scenarios/), and each erase key moves the replay to the next screen of its recording, as the CLI redrew it after that key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearSession, inputLine } from "../ui/sessions/commands.js";
import { screenCells, screenRowsReply } from "./mock/terminal-rows.mjs";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const ERASE = "\u0015";
const grid = {
  cards: [{ id: "c", tabs: [
    { tab: "claude", plugin: "terminal", params: { session: "o1" }, program: { state: "idle", app: "claude-code" } },
    { tab: "codex", plugin: "terminal", params: { session: "o2" }, program: { state: "idle", app: "codex" } },
    { tab: "shell", plugin: "terminal", params: {}, program: { state: "idle", app: "codex" } },
    { tab: "zsh", plugin: "terminal", params: { session: "o3" }, program: { state: "idle", app: null } },
    { tab: "web", plugin: "browser", params: {}, program: null },
  ] }],
  groups: [],
};

// The window of a replay: core.session.read shows the current screen of the recording, and each erase key moves to the next one.
function replay(...names) {
  const screens = names.map(screen);
  let at = 0;
  const keys = [];
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screens[at] };
    if (name === "core.session.input") {
      keys.push(params.text);
      if (params.text === ERASE) at = Math.min(at + 1, screens.length - 1);
      return {};
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, keys };
}
const now = { pause: async () => {} };

test("inputLine reads the input line of claude between its two rules and of codex at the composer nearest the bottom", () => {
  assert.deepEqual(inputLine(screen("claude-input-restored"), "claude"), { text: "Run the shell command `sleep 30` with the Bash tool, wait for it to finish, and then reply with the single word done and nothing more at all.", rows: 2 });
  assert.deepEqual(inputLine(screen("claude-input-row-erased"), "claude"), { text: "Run the shell command `sleep 30` with the Bash tool, wait for it to finish, and then reply with the single word done", rows: 2 });
  assert.deepEqual(inputLine(screen("claude-input-empty"), "claude"), { text: "", rows: 1 });
  assert.deepEqual(inputLine(screen("claude-input-placeholder"), "claude"), { text: 'Try "write a test for <filepath>"', rows: 1 });
  assert.deepEqual(inputLine(screen("codex-input-typed"), "codex"), { text: "Run the shell command sleep 30 with the shell tool, wait for it to finish, and then reply with the single word done and nothing more at all.", rows: 2 });
  // The submitted prompt above, in the history of codex, starts with the same mark; the composer is the row nearest the bottom.
  assert.deepEqual(inputLine(screen("codex-input-interrupted"), "codex"), { text: "Ask Codex to do anything", rows: 1 });
  assert.equal(inputLine(screen("codex-input-typed"), "claude"), null);
});

test("clearSession erases the prompt that claude puts back into its input line after an interrupt, one row per erase key", async () => {
  const { call, keys } = replay("claude-input-restored", "claude-input-row-erased", "claude-input-empty");
  assert.deepEqual(await clearSession(call, grid, { tab: "claude" }, null, now), { cleared: true, text: "Run the shell command `sleep 30` with the Bash tool, wait for it to finish, and then reply with the single word done and nothing more at all." });
  assert.deepEqual(keys, [ERASE, ERASE]);
});

test("clearSession types nothing into an empty input line", async () => {
  const { call, keys } = replay("claude-input-empty");
  assert.deepEqual(await clearSession(call, grid, { tab: "claude" }, null, now), { cleared: false, text: "" });
  assert.deepEqual(keys, []);
});

test("clearSession reads a line that the erase key leaves as it is as the placeholder of an empty line", async () => {
  const claude = replay("claude-input-placeholder", "claude-input-placeholder");
  assert.deepEqual(await clearSession(claude.call, grid, { tab: "claude" }, null, now), { cleared: false, text: "" });
  assert.deepEqual(claude.keys, [ERASE]);
  // codex leaves its composer empty after an interrupt and shows its placeholder.
  const codex = replay("codex-input-interrupted", "codex-input-interrupted");
  assert.deepEqual(await clearSession(codex.call, grid, { tab: "codex" }, null, now), { cleared: false, text: "" });
  assert.deepEqual(codex.keys, [ERASE]);
});

test("clearSession erases a line typed into codex, whose composer then shows its placeholder", async () => {
  const { call, keys } = replay("codex-input-typed", "codex-input-erased", "codex-input-erased");
  assert.deepEqual(await clearSession(call, grid, { tab: "codex" }, null, now), { cleared: true, text: "Run the shell command sleep 30 with the shell tool, wait for it to finish, and then reply with the single word done and nothing more at all." });
  assert.deepEqual(keys, [ERASE, ERASE]);
});

test("clearSession reads and types through the terminal plugin for a tab without an owned session", async () => {
  const screens = await Promise.all(["codex-input-typed", "codex-input-erased", "codex-input-erased"].map((name) => screenCells(screen(name))));
  let at = 0;
  const runs = [];
  const io = {
    plugin: "terminal",
    command: async (name, params, surface) => {
      runs.push([name, surface]);
      if (name === "terminal.screen.rows") return screenRowsReply(screens[at], params, 0);
      if (name === "terminal.input" && params.bytes === ERASE) at = Math.min(at + 1, screens.length - 1);
      return null;
    },
    session: async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 0, dropped: 0 }, alternate: { active: false, history: 0, dropped: 0 } }),
  };
  const core = async (name) => { throw new Error(`unexpected ${name}`); };
  assert.equal((await clearSession(core, grid, { tab: "shell" }, io, now)).cleared, true);
  assert.ok(runs.every(([, surface]) => surface === "shell"));
  assert.deepEqual(runs.filter(([name]) => name === "terminal.input").length, 2);
});

test("clearSession refuses a tab of another plugin, a tab without an agent CLI of a known kind, a list and a line that the keys do not empty", async () => {
  const { call } = replay("claude-input-empty");
  await assert.rejects(clearSession(call, grid, { tab: "web" }, null, now), /shows no owned session/u);
  await assert.rejects(clearSession(call, grid, { tab: "zsh" }, null, now), /runs no agent CLI of a known kind/u);
  await assert.rejects(clearSession(replay("claude-question").call, grid, { tab: "claude" }, null, now), /shows a list, not its input line/u);
  await assert.rejects(clearSession(replay("codex-input-typed").call, grid, { tab: "claude" }, null, now), /shows no input line of claude/u);
  // A CLI that keeps changing the line without emptying it is refused after one erase key more than three for each row of the line: the
  // text of a row, the row itself, and Backspace for a row that codex keeps.
  const changing = replay(...Array.from({ length: 8 }, (_, index) => (index % 2 === 0 ? "claude-input-restored" : "claude-input-row-erased")));
  await assert.rejects(clearSession(changing.call, grid, { tab: "claude" }, null, now), /still reads/u);
});
