// Checks the choices of the cursor list on the rows of real screens (docs/spec/sessions.md#commands): test/mock/screens holds the rows that
// record/record.mjs recorded of a claude question of AskUserQuestion and of a codex approval in a terminal of 120 columns, cleaned as the
// timelines are. The claude screen shows the prompt of the person, which starts with ❯ too, above the question, and the second choice of the
// codex approval wraps onto a second row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { screenChoices } from "../ui/sessions/commands.js";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));

test("screenChoices reads the question of claude, not the prompt of the person above it, without the description rows, and across the rule above its last choice", () => {
  assert.deepEqual(screenChoices(screen("claude-question"), { width: 120 }), [
    { index: 0, text: "1. Apple", current: true },
    { index: 1, text: "2. Banana", current: false },
    { index: 2, text: "3. Type something.", current: false },
    { index: 3, text: "4. Chat about this", current: false },
  ]);
});

test("screenChoices reads every choice of the codex approval and joins the wrapped rows of a choice", () => {
  assert.deepEqual(screenChoices(screen("codex-approval"), { width: 120 }), [
    { index: 0, text: "1. Yes, proceed (y)", current: true },
    { index: 1, text: "2. Yes, and don't ask again for commands that start with `mkdir -p /tmp/approval-check/deeply/nested/folders/for/the/approval/choice/to/wrap/across/one/line/of/the/terminal/screen .` (p)", current: false },
    { index: 2, text: "3. No, and tell Codex what to do differently (esc)", current: false },
  ]);
});

test("screenChoices takes the width of the screen from its longest row when no width is given", () => {
  assert.equal(screenChoices(screen("codex-approval")).length, 3);
});

test("screenChoices reads no list from a screen that shows only the prompt line of the person", () => {
  const rows = screen("claude-question").slice(0, 21);
  assert.deepEqual(screenChoices(rows, { width: 120 }), []);
});
