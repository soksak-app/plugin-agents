// Checks that submit is idempotent and judges each draw of its paste (docs/spec/sessions.md#commands): a submit of the line that another
// submit of the same tab is entering is that submit, a line that the input line already holds is entered without a paste, and a draw that
// cannot become the line refuses the command at once. The screens are the cells of test/mock/cells/ (session-input-dim.test.mjs and
// session-input-wrap.test.mjs name their recordings).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftSession, submitSession } from "../ui/sessions/commands.js";
import { screenEvents } from "./mock/screen-events.mjs";
import { screenRowsReply } from "./mock/terminal-rows.mjs";

const cellsOf = (name) => JSON.parse(readFileSync(new URL(`./mock/cells/${name}.json`, import.meta.url), "utf8"));
const LINE = "Run exactly this shell command and nothing else, asking me for the permission it needs: mkdir -p /opt/mock/projects/stack/projects/mock.approval-check-1/a . Then reply ok.";
const grid = (app) => ({ cards: [{ id: "c", tabs: [{ tab: "t", plugin: "terminal", params: {}, program: { app, state: "idle" } }] }], groups: [] });
const paste = (text) => `\u001b[200~${text}\u001b[201~`;
const core = async (name) => { throw new Error(`unexpected ${name}`); };
const prompts = { read: () => null, watch: () => () => {} };

// A terminal that shows the screen of start and moves to the screen that moves names for a key, telling the change.
function terminalOf(events, start, moves = {}) {
  let at = start;
  const typed = [];
  const io = {
    plugin: "terminal",
    command: async (name, params) => {
      if (name === "terminal.screen.rows") return screenRowsReply(cellsOf(at), params, 0);
      if (name === "terminal.input") {
        typed.push(params.bytes);
        if (moves[params.bytes] !== undefined) {
          at = moves[params.bytes];
          events.changed();
        }
        return null;
      }
      throw new Error(`unexpected ${name}`);
    },
    session: async () => ({ cols: 120, rows: 40, scrollback: { offset: 0, history: 0, dropped: 0 }, alternate: { active: false, history: 0, dropped: 0 } }),
  };
  return { io, typed };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a line that the input line already holds is entered without a paste, and a second submit of it while the first runs is the first", async () => {
  const events = screenEvents();
  const terminal = terminalOf(events, "codex-input-wrapped");
  const first = submitSession(core, grid("codex"), { tab: "t", text: LINE }, terminal.io, { follow: events.follow, prompts });
  const second = submitSession(core, grid("codex"), { tab: "t", text: `${LINE} ` }, terminal.io, { follow: events.follow, prompts });
  for (let turns = 0; terminal.typed.length === 0; turns += 1) {
    if (turns > 1000) assert.fail("submit typed nothing");
    await turn();
  }
  for (let i = 0; i < 20; i += 1) await turn();
  assert.deepEqual(terminal.typed, ["\r"]);
  events.end("the tab closed");
  await assert.rejects(first, /the tab closed/u);
  await assert.rejects(second, /the tab closed/u);
});

test("submit and draft refuse at once a draw of the paste that cannot become the line", async () => {
  const events = screenEvents();
  // The input line of the next screen reads `xx`, which is not a start of the line.
  const claude = terminalOf(events, "claude-input-suggested", { [paste("hello")]: "claude-input-typed" });
  await assert.rejects(submitSession(core, grid("claude-code"), { tab: "t", text: "hello" }, claude.io, { follow: events.follow, prompts }), /^Error: the input line of tab t reads "xx" after the paste, not the line$/u);
  assert.deepEqual(claude.typed, [paste("hello")]);
  const drafted = terminalOf(events, "claude-input-suggested", { [paste("hello")]: "claude-input-typed" });
  await assert.rejects(draftSession(core, grid("claude-code"), { tab: "t", text: "hello" }, drafted.io, { follow: events.follow }), /^Error: the input line of tab t reads "xx" after the paste, not the draft$/u);
  assert.equal(events.following, 0);
});
