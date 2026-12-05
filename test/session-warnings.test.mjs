// Checks agents.session.warnings (docs/spec/sessions.md#commands) on the screens of a recorded Codex 0.174.0 session
// (test/mock/scenarios/codex-warnings-panel.json, test/mock/screens/codex-warnings-panel-<n>.json): started with a model that the account
// refuses, with a draft in its input (screen 0), F2 opened the warnings panel at warning 1 of 2 (screen 1), → showed warning 2 of 2
// (screen 2), and F2 closed it, which left screen 0 again, the draft too; Esc would dismiss the warning, as the panel names it, so the
// command never types it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sessionWarnings } from "../ui/sessions/commands.js";

const screen = (n) => JSON.parse(readFileSync(new URL(`./mock/screens/codex-warnings-panel-${n}.json`, import.meta.url), "utf8"));
const SCREENS = { before: screen(0), panel: [screen(1), screen(2)] };
const F2 = "\u001bOQ";
const RIGHT = "\u001b[C";
const LEFT = "\u001b[D";
const grid = (state = "idle", app = "codex") => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app, state } }] }], groups: [] });

// The terminal of the recording: each key moves the screen as the recording shows; drawn tells how many reads a key takes to draw.
function recorded({ drawn = 2, opens = true } = {}) {
  let at = "before";
  let page = 0;
  let pending = 0;
  const keys = [];
  const screen = () => (at === "panel" ? SCREENS.panel[page] : SCREENS.before);
  const call = async (name, params) => {
    if (name === "core.session.read") {
      // A key draws its screen only after some reads, as the CLI draws it after the key.
      if (pending > 0) {
        pending -= 1;
        return { rows: SCREENS.before };
      }
      return { rows: screen() };
    }
    if (name === "core.session.input") {
      keys.push(params.text);
      if (params.text === F2 && opens) at = at === "panel" ? "before" : "panel";
      else if (params.text === RIGHT && at === "panel") page = Math.min(page + 1, SCREENS.panel.length - 1);
      else if (params.text === LEFT && at === "panel") page = Math.max(page - 1, 0);
      if (params.text === F2 && at === "panel") page = 0;
      pending = params.text === F2 && at === "panel" ? drawn : 0;
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, keys, state: () => at };
}

const pause = async () => {};

test("the warnings of the panel of codex are read page by page, and F2 closes it with the draft as it was", async () => {
  const terminal = recorded();
  const reply = await sessionWarnings(terminal.call, grid(), { tab: "t" }, null, { pause });
  assert.deepEqual(reply, {
    tab: "t",
    warnings: [
      { index: 1, category: "Startup", text: "Configured service tier `priority` is not advertised as supported for model `gpt-4.1` and will be omitted from requests." },
      { index: 2, category: "Warning", text: "Your ChatGPT model list doesn't include `gpt-4.1`. Check the spelling or use /model to choose another model." },
    ],
  });
  assert.deepEqual(terminal.keys, [F2, RIGHT, F2], "Esc, which dismisses a warning, is never typed");
  assert.equal(terminal.state(), "before");
});

test("a panel that F2 does not draw is refused, and the screen is left as it was", async () => {
  const terminal = recorded({ opens: false });
  await assert.rejects(sessionWarnings(terminal.call, grid(), { tab: "t" }, null, { pause }), /drew no warnings panel/u);
  assert.deepEqual(terminal.keys, [F2]);
});

test("a codex that works or waits, a claude and a screen without the input line are refused before any key", async () => {
  for (const [state, app, pattern] of [["working", "codex", /works/u], ["blocked", "codex", /waits/u], ["idle", "claude-code", /no warnings panel/u]]) {
    const terminal = recorded();
    await assert.rejects(sessionWarnings(terminal.call, grid(state, app), { tab: "t" }, null, { pause }), pattern);
    assert.deepEqual(terminal.keys, []);
  }
  const open = recorded();
  await open.call("core.session.input", { session: "o1", text: F2 });
  open.keys.length = 0;
  for (let read = 0; read < 3; read += 1) await open.call("core.session.read", { session: "o1" });
  await assert.rejects(sessionWarnings(open.call, grid(), { tab: "t" }, null, { pause }), /no input line/u);
  assert.deepEqual(open.keys, []);
});
