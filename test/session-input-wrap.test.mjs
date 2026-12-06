// Checks that submit and draft see a pasted line that the CLI wrapped inside a word (docs/spec/sessions.md#commands): codex wraps a long
// path at a row boundary inside the path, so the rows of its composer joined with a space read `…/projects/ stack/…`, which is not the
// line. The cells of test/mock/cells/codex-input-wrapped.json are the composer of scenarios/codex-input-wrap.json after its paste, cut with
// record/screen.mjs --cells, and codex-input-placeholder.json its empty composer (session-input-dim.test.mjs). claude-input-wrapped-words.json
// and codex-input-wrapped-words.json are the input lines of scenarios/claude-input-wrap.json and codex-input-wrap-words.json after the
// paste of a line of words, which both CLIs wrap at a space.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftSession, inputHolds, inputValue, screenValues, submitSession } from "../ui/sessions/commands.js";
import { screenEvents } from "./mock/screen-events.mjs";
import { rowText, screenRowsReply } from "./mock/terminal-rows.mjs";

const cellsOf = (name) => JSON.parse(readFileSync(new URL(`./mock/cells/${name}.json`, import.meta.url), "utf8"));
const textOf = (cells) => cells.map((row) => rowText(row.map((cell) => ({ ...cell, ch: cell.ch ?? "" }))));
const LINE = "Run exactly this shell command and nothing else, asking me for the permission it needs: mkdir -p /opt/mock/projects/stack/projects/mock.approval-check-1/a . Then reply ok.";
const grid = { cards: [{ id: "c", tabs: [{ tab: "t", plugin: "terminal", params: {}, program: { app: "codex", state: "idle" } }] }], groups: [] };
const paste = (text) => `\u001b[200~${text}\u001b[201~`;

// The terminal of the recording: the paste of the line moves the empty composer to the wrapped one and tells the change.
function recorded(events) {
  const screens = { empty: cellsOf("codex-input-placeholder"), wrapped: cellsOf("codex-input-wrapped") };
  let at = "empty";
  const typed = [];
  const io = {
    plugin: "terminal",
    command: async (name, params) => {
      if (name === "terminal.screen.rows") return screenRowsReply(screens[at], params, 0);
      if (name === "terminal.input") {
        typed.push(params.bytes);
        if (params.bytes === paste(LINE)) {
          at = "wrapped";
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

test("the input line draws and reads a line that codex wrapped inside a path, without a space at the wrap", () => {
  const cells = cellsOf("codex-input-wrapped");
  const rows = textOf(cells);
  assert.equal(rows[34], "› Run exactly this shell command and nothing else, asking me for the permission it needs: mkdir -p /opt/mock/projects/");
  assert.equal(rows[35], "  stack/projects/mock.approval-check-1/a . Then reply ok.");
  assert.equal(inputValue(rows, "codex", { width: 120, cells }).text, LINE);
  // The row of agents.session.list reads the line in the same way.
  assert.equal(screenValues(rows, "codex", { width: 120, cells }).input.text, LINE);
  assert.equal(inputHolds(rows, "codex", LINE, { width: 120, cells }), true);
  assert.equal(inputHolds(rows, "codex", LINE.replace("projects/stack", "projects/ stack"), { width: 120, cells }), true);
  assert.equal(inputHolds(rows, "codex", LINE.replace("mock.approval", "mock-approval"), { width: 120, cells }), false);
  assert.equal(inputHolds(rows, "codex", `${LINE} more`, { width: 120, cells }), false);
});

test("submit types Enter once codex draws the wrapped line, and draft reads it as the draft", async () => {
  const events = screenEvents();
  const submitted = recorded(events);
  const prompts = { read: () => null, watch: () => () => {} };
  const run = submitSession(async () => { throw new Error("no core call"); }, grid, { tab: "t", text: LINE }, submitted.io, { follow: events.follow, prompts });
  for (let turns = 0; submitted.typed.length < 2; turns += 1) {
    if (turns > 1000) assert.fail(`submit typed ${JSON.stringify(submitted.typed)} and no Enter`);
    const settled = await Promise.race([run.then(() => "ended", (error) => error), new Promise((resolve) => setImmediate(() => resolve(null)))]);
    if (settled !== null) assert.fail(`submit ended before Enter: ${settled?.message ?? settled}`);
  }
  assert.deepEqual(submitted.typed, [paste(LINE), "\r"]);
  events.end("the tab closed");
  await assert.rejects(run, /the tab closed/u);
  const drafted = recorded(events);
  const value = await draftSession(async () => { throw new Error("no core call"); }, grid, { tab: "t", text: LINE }, drafted.io, { follow: events.follow });
  assert.deepEqual([drafted.typed, value.tab], [[paste(LINE)], "t"]);
});

test("a line that claude and codex wrapped at a space reads with one space at the wrap", () => {
  const WORDS = "Reply with the single word done and nothing else after you read this long sentence that wraps across the rows of the input line here";
  for (const [kind, name] of [["claude", "claude-input-wrapped-words"], ["codex", "codex-input-wrapped-words"]]) {
    const cells = cellsOf(name);
    const rows = textOf(cells);
    assert.ok(rows.some((row) => /^.\sReply with .* rows of the$/u.test(row)), `${name} draws the line on two rows`);
    assert.equal(inputValue(rows, kind, { width: 120, cells }).text, WORDS, name);
    assert.equal(screenValues(rows, kind, { width: 120, cells }).input.text, WORDS, name);
    assert.equal(inputHolds(rows, kind, WORDS, { width: 120, cells }), true, name);
  }
});
