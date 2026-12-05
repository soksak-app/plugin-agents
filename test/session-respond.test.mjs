// Checks the question box of meta.wait and agents.session.respond (docs/spec/sessions.md#commands) on the screens of recorded sessions,
// cut with test/mock/record/screen.mjs into test/mock/screens/:
// - claude-permission, claude-permission-amend, claude-permission-amended: Claude Code 2.1.337 asked to run `touch probe-file.txt`
//   (scenarios/claude-permission-amend.json); Tab on `1. Yes` turned the choice into the field `Yes, and tell Claude what to do next`, and
//   the typed text replaced its placeholder.
// - claude-question-text, claude-question-typed: a question of AskUserQuestion (scenarios/claude-question-text.json) with the cursor on
//   `3. Type something.`, whose row of keys names ctrl+g, and after the text `green`; a rule separates `4. Chat about this`.
// - codex-approval-asked, codex-approval-declined: Codex 0.174.0 asked to approve `mkdir -p /tmp/approval-check-x/a .`
//   (scenarios/codex-approval-decline.json); `3. No, and tell Codex what to do differently (esc)` canceled the request and gave the
//   composer back, with no field of its own.
// - claude-trust: a new Claude Code 2.1.337 asks whether the person trusts its folder before it writes a session file
//   (scenarios/claude-trust.json, which states no answer, so the recording stopped there).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { keyActions, respondSession, screenChoices, sessionMetaOnScreen, waitOf, waitScreen } from "../ui/sessions/commands.js";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const grid = (app) => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app, state: "blocked" } }] }], groups: [] });
const pause = async () => {};
const DOWN = "\u001b[B";

// The terminal of a recording: each typed text moves the screen to the screen that the recording drew after it; a text without a move
// leaves the screen as it is.
function recorded(start, moves) {
  let at = start;
  const typed = [];
  const submitted = [];
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screen(at) };
    if (name === "core.session.input") {
      typed.push(params.text);
      at = moves[`${at} ${params.text}`] ?? at;
      return null;
    }
    if (name === "core.session.submit") {
      submitted.push(params.text);
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, typed, submitted, at: () => at };
}

test("the box of a permission question of claude: its title, question, choices that take a text, and its keys", () => {
  const box = waitScreen(screen("claude-permission"), "claude", { width: 120 });
  assert.equal(box.title, "Bash command");
  assert.equal(box.question, "Do you want to proceed?");
  assert.ok(box.lines.includes("touch probe-file.txt"));
  assert.deepEqual(box.choices.map((choice) => [choice.index, choice.current, choice.amend]), [[0, true, true], [1, false, false], [2, false, false], [3, false, true]]);
  assert.deepEqual([box.choices[0].text, box.choices[3].text], ["1. Yes", "4. No"]);
  assert.deepEqual(box.input, { kind: "choice" });
  assert.deepEqual(box.actions, [
    { action: "cancel", key: "esc", label: "cancel" },
    { action: "amend", key: "tab", label: "amend" },
    { action: "key", key: "ctrl+x r", label: "report unwanted prompt" },
  ]);
});

test("the field that Tab opens on Yes is the input, with its placeholder and then with the typed text", () => {
  assert.deepEqual(waitScreen(screen("claude-permission-amend"), "claude", { width: 120 }).input, { kind: "text", index: 0, placeholder: "and tell Claude what to do next", text: "" });
  assert.deepEqual(waitScreen(screen("claude-permission-amended"), "claude", { width: 120 }).input, { kind: "text", index: 0, placeholder: null, text: "then list the files" });
});

test("a question of AskUserQuestion gives every choice across its rule, and Type something. under the cursor is a text field with ctrl+g", () => {
  const box = waitScreen(screen("claude-question-text"), "claude", { width: 120 });
  assert.deepEqual(box.choices.map((choice) => choice.text), ["1. Red", "2. Blue", "3. Type something.", "4. Chat about this"]);
  assert.ok(box.choices.every((choice) => choice.amend === false));
  assert.deepEqual(box.input, { kind: "text", index: 2, placeholder: "Type something.", text: "" });
  assert.deepEqual(box.actions.map((entry) => [entry.action, entry.key]), [["choose", "enter"], ["key", "ctrl+g"], ["cancel", "esc"]]);
  assert.deepEqual(waitScreen(screen("claude-question-typed"), "claude", { width: 120 }).input, { kind: "text", index: 2, placeholder: null, text: "green" });
  assert.equal(waitOf(null, box).kind, "question");
});

test("agents.session.choices reads 4. Chat about this below the rule of the question (A111)", () => {
  assert.deepEqual(screenChoices(screen("claude-question"), { width: 120 }).map((choice) => choice.text), ["1. Apple", "2. Banana", "3. Type something.", "4. Chat about this"]);
});

test("an approval of codex: its question, the choice that declines and asks what to do instead, and Enter and Esc of its row of keys", () => {
  const box = waitScreen(screen("codex-approval-asked"), "codex", { width: 120 });
  assert.equal(box.title, null);
  assert.equal(box.question, "Would you like to run the following command?");
  assert.deepEqual(box.choices.map((choice) => [choice.text, choice.amend]), [
    ["1. Yes, proceed (y)", false],
    ["2. Yes, and don't ask again for commands that start with `mkdir -p /tmp/approval-check-x/a .` (p)", false],
    ["3. No, and tell Codex what to do differently (esc)", true],
  ]);
  assert.deepEqual(box.input, { kind: "choice" });
  assert.deepEqual(box.actions, [{ action: "choose", key: "enter", label: "confirm" }, { action: "cancel", key: "esc", label: "cancel" }]);
  assert.equal(waitScreen(screen("codex-approval-declined"), "codex", { width: 120 }), null);
  assert.deepEqual(keyActions("  Press enter to confirm or esc to cancel                    ⚠ 1 warning · f2 to view").length, 2);
  // codex 0.174.0 asks about new hooks with a row of keys without `to`.
  assert.deepEqual(keyActions("  enter confirm · esc skip"), [{ action: "choose", key: "enter", label: "confirm" }, { action: "cancel", key: "esc", label: "skip" }]);
});

test("the wait of meta keeps the relayed values and adds the box; without a box its values are empty", () => {
  const box = waitScreen(screen("codex-approval-asked"), "codex", { width: 120 });
  assert.equal(waitOf(null, box).kind, "permission");
  const relayed = { kind: "permission", tool: "Bash", message: "m", time: "t" };
  assert.deepEqual(waitOf(relayed, box), { ...relayed, ...box });
  assert.deepEqual(waitOf(relayed, null), { ...relayed, title: null, question: null, lines: [], choices: [], input: null, actions: [] });
  assert.equal(waitOf(null, null), null);
});

test("amend on Yes of claude types Tab, the text once the field is drawn, and Enter, and waits until the question is gone", async () => {
  const terminal = recorded("claude-permission", {
    "claude-permission \t": "claude-permission-amend",
    "claude-permission-amend then list the files": "claude-permission-amended",
    "claude-permission-amended \r": "claude-input-empty",
  });
  const reply = await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "amend", index: 0, text: "then list the files", expect: { title: "Bash command", question: "Do you want to proceed?" } }, null, { pause });
  assert.deepEqual(reply, { tab: "t", action: "amend", done: true, screen: { title: "Bash command", question: "Do you want to proceed?" } });
  assert.deepEqual(terminal.typed, ["\t", "then list the files", "\r"]);
});

test("text types into Type something. and Enter", async () => {
  const terminal = recorded("claude-question-text", {
    "claude-question-text green": "claude-question-typed",
    "claude-question-typed \r": "claude-input-empty",
  });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "text", text: "green" }, null, { pause });
  assert.deepEqual(terminal.typed, ["green", "\r"]);
});

test("amend on the decline of codex chooses it and submits the text as the next prompt once the composer is back", async () => {
  const terminal = recorded("codex-approval-asked", { [`codex-approval-asked ${DOWN}${DOWN}`]: "codex-approval-asked", "codex-approval-asked \r": "codex-approval-declined" });
  const reply = await respondSession(terminal.call, grid("codex"), { tab: "t", action: "amend", index: 2, text: "make /tmp/other instead" }, null, { pause });
  assert.equal(reply.screen.question, "Would you like to run the following command?");
  assert.deepEqual(terminal.typed, [`${DOWN}${DOWN}`, "\r"]);
  assert.deepEqual(terminal.submitted, ["make /tmp/other instead"]);
});

test("choose moves to the choice and types Enter; a key of the row of keys is typed as it is named", async () => {
  const chosen = recorded("claude-permission", { [`claude-permission ${DOWN}${DOWN}${DOWN}`]: "claude-permission", "claude-permission \r": "claude-input-empty" });
  await respondSession(chosen.call, grid("claude-code"), { tab: "t", action: "choose", index: 3, text: "4. No" }, null, { pause });
  assert.deepEqual(chosen.typed, [`${DOWN}${DOWN}${DOWN}`, "\r"]);
  const keyed = recorded("claude-permission", {});
  await respondSession(keyed.call, grid("claude-code"), { tab: "t", action: "key", key: "ctrl+x r" }, null, { pause });
  assert.deepEqual(keyed.typed, ["\u0018r"]);
});

test("respond refuses another question, a choice without text, an action that the question does not offer, and a question that stays", async () => {
  const at = (start) => recorded(start, {});
  const claude = grid("claude-code");
  await assert.rejects(respondSession(at("claude-permission").call, claude, { tab: "t", action: "choose", index: 0, expect: { title: "Bash command", question: "Other?" } }, null, { pause }), /changed before the answer; read it again/u);
  await assert.rejects(respondSession(at("claude-permission").call, claude, { tab: "t", action: "amend", index: 1, text: "x" }, null, { pause }), /choice 1 of tab t takes no text/u);
  await assert.rejects(respondSession(at("claude-permission").call, claude, { tab: "t", action: "text", text: "x" }, null, { pause }), /offers no text/u);
  await assert.rejects(respondSession(at("claude-permission").call, claude, { tab: "t", action: "key", key: "ctrl+g" }, null, { pause }), /offers no key ctrl\+g/u);
  await assert.rejects(respondSession(at("claude-permission").call, claude, { tab: "t", action: "choose", index: 9 }, null, { pause }), /tab t has no choice 9/u);
  await assert.rejects(respondSession(at("claude-input-empty").call, claude, { tab: "t", action: "choose", index: 0 }, null, { pause }), /tab t shows no question to answer/u);
  const stays = at("claude-permission");
  await assert.rejects(respondSession(stays.call, claude, { tab: "t", action: "choose", index: 0 }, null, { pause }), /is still shown after choose/u);
  assert.deepEqual(stays.typed, ["\r"]);
  const unchanged = at("claude-permission");
  await assert.rejects(respondSession(unchanged.call, claude, { tab: "t", action: "amend", index: 0, text: "x" }, null, { pause }), /choice 0 of tab t drew no text field/u);
  assert.deepEqual(unchanged.typed, ["\t"], "no text is typed into a field that is not drawn");
});

test("before the session file is read, meta answers with read false and the trust question of a new claude as its wait", async () => {
  const tracker = { row: (tab) => (tab === "t" ? { tab: "t", kind: "claude", session: null, title: null, state: "waiting" } : null), stateOf: () => null };
  const call = async (name) => {
    if (name === "core.session.read") return { rows: screen("claude-trust") };
    throw new Error(`unexpected ${name}`);
  };
  const meta = await sessionMetaOnScreen(call, grid("claude-code"), tracker, { tab: "t" });
  assert.equal(meta.read, false);
  assert.deepEqual([meta.kind, meta.session, meta.state, meta.model, meta.cwd], ["claude", null, "waiting", null, null]);
  assert.deepEqual(meta.files, []);
  assert.equal(meta.wait.kind, "other");
  assert.equal(meta.wait.title, "Accessing workspace:");
  assert.deepEqual(meta.wait.choices.map((choice) => [choice.text, choice.current]), [["No, exit", true], ["Yes, I trust this folder", false]]);
  assert.deepEqual(meta.wait.actions.map((entry) => entry.action), ["choose", "cancel"]);
  await assert.rejects(sessionMetaOnScreen(call, grid("claude-code"), tracker, { tab: "x" }), /tab x runs no agent of a known kind/u);
});
