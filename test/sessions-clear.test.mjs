// Checks agents.session.clear {tab} (docs/spec/sessions.md#commands): it reads the input line of the agent CLI of the tab on the screen,
// types the erase key of the line until the line reads empty, and returns the removed text. The screens are recorded screens of the CLIs
// (test/mock/screens/, recorded by the scenarios claude-input-clear, claude-input-placeholder, codex-input-clear and codex-input-interrupt of
// test/mock/scenarios/), and each erase key moves the replay to the next screen of its recording, as the CLI redrew it after that key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearSession, inputLine } from "../ui/sessions/commands.js";
import { screenEvents } from "./mock/screen-events.mjs";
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

// The window of a replay: core.session.read shows the current screen of the recording, and each erase key moves to the next one and
// tells the change of the screen, as the terminal tells it after the CLI drew it; no key reads anything at an interval.
function replay(...names) {
  const screens = names.map(screen);
  const events = screenEvents();
  let at = 0;
  const keys = [];
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screens[at] };
    if (name === "core.session.input") {
      keys.push(params.text);
      if (params.text === ERASE && at < screens.length - 1) {
        at += 1;
        events.changed();
      }
      return {};
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, keys, events, now: { follow: events.follow } };
}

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
  const { call, keys, now } = replay("claude-input-restored", "claude-input-row-erased", "claude-input-empty");
  assert.deepEqual(await clearSession(call, grid, { tab: "claude" }, null, now), { cleared: true, text: "Run the shell command `sleep 30` with the Bash tool, wait for it to finish, and then reply with the single word done and nothing more at all." });
  assert.deepEqual(keys, [ERASE, ERASE]);
});

test("clearSession types nothing into an empty input line", async () => {
  const { call, keys, now } = replay("claude-input-empty");
  assert.deepEqual(await clearSession(call, grid, { tab: "claude" }, null, now), { cleared: false, text: "" });
  assert.deepEqual(keys, []);
});

test("clearSession types nothing into a line that shows the placeholder of an empty line", async () => {
  const claude = replay("claude-input-placeholder");
  assert.deepEqual(await clearSession(claude.call, grid, { tab: "claude" }, null, claude.now), { cleared: false, text: "" });
  assert.deepEqual(claude.keys, []);
  // codex leaves its composer empty after an interrupt and shows its placeholder.
  const codex = replay("codex-input-interrupted");
  assert.deepEqual(await clearSession(codex.call, grid, { tab: "codex" }, null, codex.now), { cleared: false, text: "" });
  assert.deepEqual(codex.keys, []);
});

test("clearSession erases a line typed into codex, whose composer then shows its placeholder", async () => {
  const { call, keys, now } = replay("codex-input-typed", "codex-input-erased");
  assert.deepEqual(await clearSession(call, grid, { tab: "codex" }, null, now), { cleared: true, text: "Run the shell command sleep 30 with the shell tool, wait for it to finish, and then reply with the single word done and nothing more at all." });
  // The line wraps onto two rows, one line that Ctrl+U erases whole.
  assert.deepEqual(keys, [ERASE]);
});

test("clearSession types the next erase key only after the CLI drew the line that the key before changed", async () => {
  const screens = ["claude-input-restored", "claude-input-row-erased", "claude-input-empty"].map(screen);
  const events = screenEvents();
  let at = 0;
  let drawn = 0;
  const keys = [];
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screens[Math.min(drawn, at)] };
    keys.push([params.text, at, drawn]);
    at += 1;
    return {};
  };
  const cleared = clearSession(call, grid, { tab: "claude" }, null, { follow: events.follow });
  // The CLI has not drawn the line after the first key: no second key is typed, however long the command waits.
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(keys, [[ERASE, 0, 0]]);
  drawn = 1;
  events.changed();
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(keys, [[ERASE, 0, 0], [ERASE, 1, 1]]);
  drawn = 2;
  events.changed();
  assert.equal((await cleared).cleared, true);
  assert.equal(events.following, 0, "the follow of the screen ends with the command");
});

test("clearSession reads and types through the terminal plugin for a tab without an owned session", async () => {
  const screens = await Promise.all(["codex-input-typed", "codex-input-erased"].map((name) => screenCells(screen(name))));
  const events = screenEvents();
  let at = 0;
  const runs = [];
  const io = {
    plugin: "terminal",
    command: async (name, params, surface) => {
      runs.push([name, surface]);
      if (name === "terminal.screen.rows") return screenRowsReply(screens[at], params, 0);
      if (name === "terminal.input" && params.bytes === ERASE && at < screens.length - 1) {
        at += 1;
        events.changed();
      }
      return null;
    },
    session: async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 0, dropped: 0 }, alternate: { active: false, history: 0, dropped: 0 } }),
  };
  const core = async (name) => { throw new Error(`unexpected ${name}`); };
  assert.equal((await clearSession(core, grid, { tab: "shell" }, io, { follow: events.follow })).cleared, true);
  assert.ok(runs.every(([, surface]) => surface === "shell"));
  assert.deepEqual(runs.filter(([name]) => name === "terminal.input").length, 1);
});

test("clearSession refuses a tab of another plugin, a tab without an agent CLI of a known kind, a list and a line that the keys do not empty", async () => {
  const { call, now } = replay("claude-input-empty");
  await assert.rejects(clearSession(call, grid, { tab: "web" }, null, now), /shows no owned session/u);
  await assert.rejects(clearSession(call, grid, { tab: "zsh" }, null, now), /runs no agent CLI of a known kind/u);
  await assert.rejects(clearSession(replay("claude-question").call, grid, { tab: "claude" }, null, now), /shows a list, not its input line/u);
  await assert.rejects(clearSession(replay("codex-input-typed").call, grid, { tab: "claude" }, null, now), /shows no input line of claude/u);
  // A CLI that keeps changing the line without emptying it is refused after one erase key more than three for each row of the line.
  const changing = replay(...Array.from({ length: 9 }, (_, index) => (index % 2 === 0 ? "claude-input-restored" : "claude-input-row-erased")));
  await assert.rejects(clearSession(changing.call, grid, { tab: "claude" }, null, changing.now), /still reads/u);
  assert.equal(changing.keys.length, 7);
});

test("clearSession ends at the end of the tab while it waits for the draw of its key, and refuses a codex that works on several lines", async () => {
  // The recording ends with the restored line: the key draws nothing more, and the tab closes.
  const stuck = replay("claude-input-restored");
  const cleared = clearSession(stuck.call, grid, { tab: "claude" }, null, stuck.now);
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  stuck.events.end("tab claude closed");
  await assert.rejects(cleared, /tab claude closed/u);
  assert.deepEqual(stuck.keys, [ERASE]);
  // codex-draft-lines holds three lines; a working codex is refused before any key, because Ctrl+C would stop its turn.
  const working = { cards: [{ id: "c", tabs: [{ tab: "codex", plugin: "terminal", params: { session: "o2" }, program: { state: "working", app: "codex" } }] }], groups: [] };
  const busy = replay("codex-draft-lines");
  await assert.rejects(clearSession(busy.call, working, { tab: "codex" }, null, busy.now), /on 3 lines; codex works/u);
  assert.deepEqual(busy.keys, []);
});
