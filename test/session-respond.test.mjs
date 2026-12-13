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
import { screenEvents } from "./mock/screen-events.mjs";
import { keyActions, respondSession, sameQuestion, screenChoices, sessionMetaOnScreen, waitOf, waitScreen } from "../ui/sessions/commands.js";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const grid = (app) => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app, state: "blocked" } }] }], groups: [] });
const DOWN = "\u001b[B";

// The terminal of a recording: each typed text moves the screen to the screen that the recording drew after it and tells the change of
// the screen, as the terminal tells it once the CLI drew it; a text without a move leaves the screen as it is and tells nothing.
function recorded(start, moves) {
  let at = start;
  const typed = [];
  const submitted = [];
  const events = screenEvents();
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screen(at) };
    if (name === "core.session.input") {
      typed.push(params.text);
      const next = moves[`${at} ${params.text}`];
      if (next !== undefined) {
        at = next;
        events.changed();
      }
      return null;
    }
    if (name === "core.session.send") {
      submitted.push(params.text);
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  return { call, typed, submitted, at: () => at, events, options: { follow: events.follow } };
}

// A respond on a recording that answers no key.
const respondAt = (start, on, params) => {
  const terminal = recorded(start, {});
  return respondSession(terminal.call, on, params, null, terminal.options);
};

// A respond whose key the recording does not draw waits for the draw; the end of the tab ends it, with what it typed until then.
async function waitsForTheDraw(terminal, responding, typed) {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(terminal.typed, typed);
  terminal.events.end("tab t closed");
  await assert.rejects(responding, /tab t closed/u);
  assert.deepEqual(terminal.typed, typed, "nothing more is typed");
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

test("the model question of codex, which Enter and Esc both confirm, is a box with its two choices (A206)", () => {
  const box = waitScreen(screen("codex-model-asked"), "codex", { width: 115 });
  assert.equal(box.title, "Meet GPT-6 Luna");
  assert.equal(box.question, null);
  assert.deepEqual(box.choices.map((choice) => choice.text), ["1. Try new model", "2. Use existing model"]);
  assert.deepEqual(box.input, { kind: "choice" });
  assert.deepEqual(box.actions, [{ action: "choose", key: "enter", label: "confirm" }, { action: "key", key: "ctrl+c", label: "quit" }]);
});

test("the wait of meta keeps the relayed values and adds the box; without a box its values are empty", () => {
  const box = waitScreen(screen("codex-approval-asked"), "codex", { width: 120 });
  assert.equal(waitOf(null, box).kind, "permission");
  const relayed = { kind: "permission", tool: "Bash", message: "m", time: "t" };
  assert.deepEqual(waitOf(relayed, box), { ...relayed, ...box });
  assert.deepEqual(waitOf(relayed, null), { ...relayed, title: null, question: null, lines: [], links: [], choices: [], input: null, form: null, actions: [] });
  assert.equal(waitOf(null, null), null);
});

test("amend on Yes of claude types Tab, the text once the field is drawn, and Enter, and waits until the question is gone", async () => {
  const terminal = recorded("claude-permission", {
    "claude-permission \t": "claude-permission-amend",
    "claude-permission-amend then list the files": "claude-permission-amended",
    "claude-permission-amended \r": "claude-input-empty",
  });
  const reply = await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "amend", index: 0, text: "then list the files", expect: { title: "Bash command", question: "Do you want to proceed?" } }, null, terminal.options);
  assert.deepEqual(reply, { tab: "t", action: "amend", done: true, screen: { title: "Bash command", question: "Do you want to proceed?" } });
  assert.deepEqual(terminal.typed, ["\t", "then list the files", "\r"]);
});

test("text types into Type something. and Enter", async () => {
  const terminal = recorded("claude-question-text", {
    "claude-question-text green": "claude-question-typed",
    "claude-question-typed \r": "claude-input-empty",
  });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "text", text: "green" }, null, terminal.options);
  assert.deepEqual(terminal.typed, ["green", "\r"]);
});

test("amend on the decline of codex chooses it and submits the text as the next prompt once the composer is back", async () => {
  const terminal = recorded("codex-approval-asked", { [`codex-approval-asked ${DOWN}${DOWN}`]: "codex-approval-moved", "codex-approval-moved \r": "codex-approval-declined" });
  const reply = await respondSession(terminal.call, grid("codex"), { tab: "t", action: "amend", index: 2, text: "make /tmp/other instead" }, null, terminal.options);
  assert.equal(reply.screen.question, "Would you like to run the following command?");
  assert.deepEqual(terminal.typed, [`${DOWN}${DOWN}`, "\r"]);
  assert.deepEqual(terminal.submitted, ["make /tmp/other instead"]);
});

test("choose moves to the choice and types Enter; a key of the row of keys is typed as it is named", async () => {
  // claude-mcp-permission-moved: the permission question of the tool of the MCP server after ↓↓ (scenarios/claude-elicitation.json).
  const chosen = recorded("claude-mcp-permission", { [`claude-mcp-permission ${DOWN}${DOWN}`]: "claude-mcp-permission-moved", "claude-mcp-permission-moved \r": "claude-input-empty" });
  await respondSession(chosen.call, grid("claude-code"), { tab: "t", action: "choose", index: 2, text: "3. No" }, null, chosen.options);
  assert.deepEqual(chosen.typed, [`${DOWN}${DOWN}`, "\r"]);
  // Enter is not typed while the cursor has not reached the choice, because the CLI would read it with the focus before the move.
  const stuck = recorded("claude-mcp-permission", {});
  await waitsForTheDraw(stuck, respondSession(stuck.call, grid("claude-code"), { tab: "t", action: "choose", index: 2 }, null, stuck.options), [`${DOWN}${DOWN}`]);
  // A move that shows no longer the question, such as the prompt after the question was answered in the terminal, refuses the answer.
  const answered = recorded("claude-mcp-permission", { [`claude-mcp-permission ${DOWN}${DOWN}`]: "claude-input-empty" });
  await assert.rejects(respondSession(answered.call, grid("claude-code"), { tab: "t", action: "choose", index: 2 }, null, answered.options), /question of tab t is no longer shown before its cursor reached choice 2/u);
  assert.deepEqual(answered.typed, [`${DOWN}${DOWN}`]);
  const keyed = recorded("claude-permission", {});
  await respondSession(keyed.call, grid("claude-code"), { tab: "t", action: "key", key: "ctrl+x r" }, null, keyed.options);
  assert.deepEqual(keyed.typed, ["\u0018r"]);
});

test("respond refuses another question, a choice without text, an action that the question does not offer, and a question that stays", async () => {
  const at = (start) => recorded(start, {});
  const claude = grid("claude-code");
  await assert.rejects(respondAt("claude-permission", claude, { tab: "t", action: "choose", index: 0, expect: { title: "Bash command", question: "Other?" } }), /changed before the answer; read it again/u);
  await assert.rejects(respondAt("claude-permission", claude, { tab: "t", action: "amend", index: 1, text: "x" }), /choice 1 of tab t takes no text/u);
  await assert.rejects(respondAt("claude-permission", claude, { tab: "t", action: "text", text: "x" }), /offers no text/u);
  await assert.rejects(respondAt("claude-permission", claude, { tab: "t", action: "key", key: "ctrl+g" }), /offers no key ctrl\+g/u);
  await assert.rejects(respondAt("claude-permission", claude, { tab: "t", action: "choose", index: 9 }), /tab t has no choice 9/u);
  await assert.rejects(respondAt("claude-input-empty", claude, { tab: "t", action: "choose", index: 0 }), /tab t shows no question to answer/u);
  const stays = at("claude-permission");
  await waitsForTheDraw(stays, respondSession(stays.call, claude, { tab: "t", action: "choose", index: 0 }, null, stays.options), ["\r"]);
  const unchanged = at("claude-permission");
  // No text is typed into a field that is not drawn.
  await waitsForTheDraw(unchanged, respondSession(unchanged.call, claude, { tab: "t", action: "amend", index: 0, text: "x" }, null, unchanged.options), ["\t"]);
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

test("meta reads the question box of a hidden tab without a view from its background session", async () => {
  const tracker = { row: (tab) => (tab === "h" ? { tab: "h", kind: "claude", session: null, title: null, state: "waiting" } : null), stateOf: () => null };
  const hidden = { cards: [{ id: "c", active: "s", tabs: [{ tab: "s", plugin: "terminal" }, { tab: "h", plugin: "terminal", program: { app: "claude-code", state: "blocked", pid: 7 } }] }], groups: [] };
  const terminal = { plugin: "terminal", available: async (tab) => { throw new Error(`tab ${tab} is not mounted: its card does not show it since the window loaded, so its screen cannot be read until it is shown`); } };
  const reads = [];
  const call = async (name, params) => {
    if (name !== "core.tab.read") throw new Error(`unexpected ${name}`);
    reads.push(params);
    return { rows: screen("claude-permission"), cursor: { row: 0, column: 0 } };
  };
  const meta = await sessionMetaOnScreen(call, hidden, tracker, { tab: "h" }, terminal);
  assert.deepEqual(reads, [{ tab: "h" }]);
  assert.equal(meta.screenError, null);
  assert.equal(meta.wait.kind, "permission");
  assert.equal(meta.wait.title, "Bash command");
  // A tab whose background session cannot be read keeps both refusals in screenError.
  const refused = async () => { throw new Error("core.tab.read: tab h has no background session"); };
  const failed = await sessionMetaOnScreen(refused, hidden, tracker, { tab: "h" }, terminal);
  assert.match(failed.screenError, /is not mounted: .*, and core\.tab\.read: tab h has no background session$/u);
});

// The questions of an MCP server (test/mock/mcp/server.mjs), recorded with scenarios/claude-elicitation.json and
// scenarios/codex-elicitation.json: claude shows its form whole, codex one field at a time; both ask for a name, a size and a gift wrap.
const RIGHT = "\u001b[C";
const F6 = "\u001b[17~";

test("the form of an MCP server through claude: its fields, the kind under the cursor and the open choices", () => {
  const start = waitScreen(screen("claude-form-start"), "claude", { width: 120 });
  assert.equal(start.title, "MCP server “ask” requests your input");
  assert.equal(start.question, "Tell me about the order.");
  assert.deepEqual(start.choices, []);
  assert.deepEqual(start.input, { kind: "form" });
  assert.deepEqual(start.form.fields.map((field) => [field.label, field.required, field.value, field.current, field.kind]), [["Name", true, "", true, "text"], ["Size", false, null, false, null], ["Gift wrap", false, null, false, null]]);
  assert.equal(start.form.fields[0].description, "The name on the order");
  assert.equal(waitOf(null, start).kind, "elicitation");
  assert.deepEqual(waitScreen(screen("claude-form-large"), "claude", { width: 120 }).form.fields[1].options, [{ text: "small", current: false }, { text: "large", current: true }]);
  assert.equal(waitScreen(screen("claude-form-gift"), "claude", { width: 120 }).form.fields[2].kind, "toggle");
  assert.deepEqual(waitScreen(screen("claude-form-accept"), "claude", { width: 120 }).form.buttons, { current: "Accept" });
  const url = waitScreen(screen("claude-url"), "claude", { width: 120 });
  assert.deepEqual([url.title, url.question, url.choices.map((choice) => [choice.text, choice.current]), url.form], ["MCP server “ask” wants to open a URL", "Sign in to the test service.", [["Accept", true], ["Decline", false]], null]);
});

test("the form of an MCP server through codex: the one field that it shows, its place, and f6 to decline", () => {
  const gift = waitScreen(screen("codex-form-gift"), "codex", { width: 120 });
  assert.deepEqual([gift.title, gift.question], ["Server: ask", "Tell me about the order."]);
  assert.deepEqual(gift.form.position, { field: 1, total: 3, unanswered: 1 });
  assert.deepEqual(gift.form.fields.map((field) => [field.label, field.kind, field.options.map((option) => option.text)]), [["Gift wrap", "choice", ["True", "False"]]]);
  assert.deepEqual(gift.actions.map((entry) => [entry.action, entry.key]), [["choose", "enter"], ["key", "f6"], ["cancel", "esc"]]);
  assert.deepEqual(waitScreen(screen("codex-form-name"), "codex", { width: 120 }).form.fields[0].value, "");
  assert.deepEqual(waitScreen(screen("codex-form-name-typed"), "codex", { width: 120 }).form.fields[0], { index: 1, label: "Name", required: null, value: "ada", current: true, kind: "text", options: null, description: "The name on the order" });
  const approval = waitScreen(screen("codex-mcp-approval"), "codex", { width: 120 });
  assert.equal(approval.form, null);
  assert.equal(approval.question, "Allow the ask MCP server to run tool \"ask_details\"?");
  assert.equal(approval.choices.length, 4);
  assert.equal(waitOf(null, approval).kind, "permission");
});

test("form fills the fields of claude as the person does and accepts", async () => {
  const terminal = recorded("claude-form-start", {
    "claude-form-start ada": "claude-form-typed",
    [`claude-form-typed ${DOWN}`]: "claude-form-size",
    [`claude-form-size ${RIGHT}`]: "claude-form-expanded",
    [`claude-form-expanded ${DOWN}`]: "claude-form-large",
    "claude-form-large \r": "claude-form-gift",
    "claude-form-gift  ": "claude-form-gift-yes",
    [`claude-form-gift-yes ${DOWN}`]: "claude-form-accept",
    "claude-form-accept \r": "claude-input-empty",
  });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "form", values: { Name: "ada", Size: "large", "Gift wrap": true }, submit: "accept" }, null, terminal.options);
  assert.deepEqual(terminal.typed, ["ada", DOWN, RIGHT, DOWN, "\r", " ", DOWN, "\r"]);
});

test("form answers each field that codex shows and sends the form from its last field; decline types f6", async () => {
  // scenarios/codex-form-pasted.json: a text pasted between the marks of bracketed paste, and Enter typed once codex drew it, answers the
  // field. scenarios/codex-form-typed.json: the same text typed as one write, and Enter typed once codex drew it, leaves the field as it is
  // (codex-form-name-entered, three recordings of three); a text typed key by key answers it as well (scenarios/codex-elicitation.json).
  const PASTED = "\u001b[200~ada\u001b[201~";
  const terminal = recorded("codex-form-gift", {
    "codex-form-gift \r": "codex-form-name",
    [`codex-form-name ${PASTED}`]: "codex-form-name-typed",
    // The text typed as one write: codex draws it as the recording drew it, and an Enter after it moves to no screen.
    "codex-form-name ada": "codex-form-name-entered",
    "codex-form-name-typed \r": "codex-form-size",
    [`codex-form-size ${DOWN}`]: "codex-form-large",
    "codex-form-large \r": "codex-approval-declined",
  });
  const run = respondSession(terminal.call, grid("codex"), { tab: "t", action: "form", values: { "Gift wrap": true, Name: "ada", Size: "large" }, submit: "accept" }, null, terminal.options);
  while (terminal.typed.length < 2) await new Promise((resolve) => setImmediate(resolve));
  // Typed as one write, the text would leave the Enter after it without an answer and the command waiting for a draw that never comes.
  if (terminal.typed[1] !== PASTED) {
    terminal.events.end("the field took no answer");
    await Promise.allSettled([run]);
    assert.fail(`form typed ${JSON.stringify(terminal.typed[1])} into the field of codex, not a paste`);
  }
  await run;
  assert.deepEqual(terminal.typed, ["\r", PASTED, "\r", DOWN, "\r"]);
  // The screen that the Enter after the typed text left is the field with its text, as before the Enter.
  const after = (name) => waitScreen(screen(name), "codex", { width: 120 });
  assert.deepEqual(after("codex-form-name-entered").form, after("codex-form-name-typed").form);
  const declined = recorded("codex-form-gift", { [`codex-form-gift ${F6}`]: "codex-approval-declined" });
  await respondSession(declined.call, grid("codex"), { tab: "t", action: "form", values: {}, submit: "decline" }, null, declined.options);
  assert.deepEqual(declined.typed, [F6]);
});

test("the address of an MCP server is chosen with ←/→, and a form refuses an unknown field, a missing value and a box without a form", async () => {
  const url = recorded("claude-url", {});
  // The buttons of an address lie on one row.
  await waitsForTheDraw(url, respondSession(url.call, grid("claude-code"), { tab: "t", action: "choose", index: 1, text: "Decline" }, null, url.options), [RIGHT]);
  const at = (start) => recorded(start, {});
  await assert.rejects(respondAt("claude-form-start", grid("claude-code"), { tab: "t", action: "form", values: { Color: "red" }, submit: "accept" }), /has no field Color/u);
  await assert.rejects(respondAt("claude-form-start", grid("claude-code"), { tab: "t", action: "form", values: { Size: "large" }, submit: "accept" }), /needs a value for Name/u);
  await assert.rejects(respondAt("codex-form-gift", grid("codex"), { tab: "t", action: "form", values: { Name: "ada" }, submit: "accept" }), /asks Gift wrap; give it a value/u);
  await assert.rejects(respondAt("claude-permission", grid("claude-code"), { tab: "t", action: "form", values: {}, submit: "accept" }), /offers no form/u);
});

// claude-trust-moved: the trust question of a new claude after ↓ (scenarios/claude-trust-move.json), whose choices have no numbers, so the
// rows above them end at the first row of a choice and the question stays the same while the cursor moves.
test("choose answers the trust question of a new claude, whose choices have no numbers", async () => {
  const terminal = recorded("claude-trust", { [`claude-trust ${DOWN}`]: "claude-trust-moved", "claude-trust-moved \r": "claude-input-empty" });
  const reply = await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "choose", index: 1, text: "Yes, I trust this folder", expect: { title: "Accessing workspace:", question: null } }, null, terminal.options);
  assert.equal(reply.done, true);
  assert.deepEqual(terminal.typed, [DOWN, "\r"]);
});

// The address of claude-url with the cursor moved to Decline, as the window drew it after → (the recording of that move ends with a half
// drawn row, so the moved box is the recorded box with the cursor on its other button).
test("an address of an MCP server stays the same question while the cursor moves between its buttons", () => {
  const url = waitScreen(screen("claude-url"), "claude", { width: 120 });
  const moved = { ...url, lines: url.lines.map((row) => (row === "❯ Accept    Decline" ? "Accept  ❯ Decline" : row)), choices: url.choices.map((choice) => ({ ...choice, current: choice.index === 1 })) };
  assert.ok(url.lines.includes("❯ Accept    Decline"));
  assert.equal(sameQuestion(url, moved), true);
  assert.equal(sameQuestion(url, { ...moved, question: "Sign in to another service." }), false);
  const trust = waitScreen(screen("claude-trust"), "claude", { width: 120 });
  assert.equal(sameQuestion(trust, waitScreen(screen("claude-trust-moved"), "claude", { width: 120 })), true);
  assert.equal(sameQuestion(trust, null), false);
});

// The sign-in of an MCP server over HTTP that requires OAuth (test/mock/mcp/oauth-server.mjs), recorded with
// scenarios/claude-mcp-signin.json: /mcp opens the menu of servers, the view of signin offers Authenticate, and the sign-in box shows the
// address of the authorization page, which claude breaks over full rows, and a field for the address that the browser reached; a refused
// authorization brings the view back with `✘ OAuth error: access_denied` (scenarios/claude-mcp-signin-denied.json).
test("the MCP menu gives every server of its sections as a choice, and the view of a server its actions", () => {
  const menu = waitScreen(screen("claude-mcp-menu"), "claude", { width: 120 });
  assert.deepEqual([menu.title, waitOf(null, menu).kind], ["MCP servers", "mcp"]);
  assert.equal(menu.choices.length, 4);
  assert.deepEqual(menu.choices.at(-1), { index: 3, text: "⚠ signin needs sign-in", current: false, amend: false });
  assert.deepEqual(menu.actions.map((entry) => [entry.action, entry.label]), [["choose", "view"], ["cancel", "close"]]);
  const view = waitScreen(screen("claude-mcp-server"), "claude", { width: 120 });
  assert.deepEqual([view.title, waitOf(null, view).kind, view.choices.map((choice) => choice.text)], ["signin", "mcp", ["Authenticate", "Disable in this project", "Back"]]);
  assert.ok(waitScreen(screen("claude-mcp-signin-failed"), "claude", { width: 120 }).lines.includes("✘ OAuth error: access_denied"));
});

test("the sign-in box gives the whole address of the authorization page and its field", () => {
  const rows = screen("claude-mcp-signin");
  const box = waitScreen(rows, "claude", { width: 120 });
  assert.deepEqual([box.title, box.question, waitOf(null, box).kind], ["Authenticate with signin", "Waiting for you to sign in with your browser…", "mcp"]);
  const start = rows.findIndex((row) => row.startsWith("http://127.0.0.1:47391/authorize"));
  assert.deepEqual(box.links, [rows.slice(start, start + 3).join("")]);
  assert.match(box.links[0], /&state=[^&]+&resource=http%3A%2F%2F127\.0\.0\.1%3A47391%2Fmcp$/u);
  assert.deepEqual(box.input, { kind: "text", index: null, placeholder: null, text: "" });
  assert.deepEqual(box.actions.map((entry) => [entry.action, entry.label]), [["choose", "submit"], ["cancel", "go back"]]);
});

test("respond moves through the MCP menu to Authenticate as the person does", async () => {
  const terminal = recorded("claude-mcp-menu", {
    [`claude-mcp-menu ${DOWN}${DOWN}${DOWN}`]: "claude-mcp-menu-signin",
    "claude-mcp-menu-signin \r": "claude-mcp-server",
    "claude-mcp-server \r": "claude-mcp-signin",
  });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "choose", index: 3, text: "⚠ signin needs sign-in" }, null, terminal.options);
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "choose", index: 0, text: "Authenticate" }, null, terminal.options);
  assert.deepEqual(terminal.typed, [`${DOWN}${DOWN}${DOWN}`, "\r", "\r"]);
  assert.equal(terminal.at(), "claude-mcp-signin");
});

// claude-mcp-signin-pasted: the sign-in box in a window of core 0.0.75 after the address of the callback was typed into its field, which
// wraps it onto the rows below it.
test("the field of the sign-in box reads the whole address that it wraps onto its rows", () => {
  const box = waitScreen(screen("claude-mcp-signin-pasted"), "claude");
  assert.match(box.input.text, /^http:\/\/localhost:\d+\/callback\?state=[\w-]+&code=code-[0-9a-f]{24}$/u);
});

// claude-mcp-signin-field, -spun, -pasted, -signed: one sign-in of Claude Code 2.1.337 (scenarios/claude-mcp-signin-paste.json), whose
// recorder typed the address of the callback into the field and Enter: the spinner in front of the waiting row turns while the box waits,
// the field wraps the address onto a second row, and Enter signs claude in.
test("the sign-in box stays the same question while its spinner turns and its field fills", () => {
  const box = waitScreen(screen("claude-mcp-signin-field"), "claude", { width: 120 });
  assert.equal(sameQuestion(box, waitScreen(screen("claude-mcp-signin-field-spun"), "claude", { width: 120 })), true);
  assert.equal(sameQuestion(box, waitScreen(screen("claude-mcp-signin-field-pasted"), "claude", { width: 120 })), true);
  // Another sign-in, with another address of its authorization page, is another question.
  assert.equal(sameQuestion(box, waitScreen(screen("claude-mcp-signin"), "claude", { width: 120 })), false);
});

test("respond text types the address of the callback into the field of the sign-in box and signs in with Enter", async () => {
  const pasted = waitScreen(screen("claude-mcp-signin-field-pasted"), "claude", { width: 120 }).input.text;
  const terminal = recorded("claude-mcp-signin-field", {
    [`claude-mcp-signin-field ${pasted}`]: "claude-mcp-signin-field-pasted",
    "claude-mcp-signin-field-pasted \r": "claude-mcp-signin-field-signed",
  });
  const answer = await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "text", text: pasted }, null, terminal.options);
  assert.deepEqual(terminal.typed, [pasted, "\r"]);
  assert.deepEqual(answer, { tab: "t", action: "text", done: true, screen: { title: "Authenticate with signin", question: "Waiting for you to sign in with your browser…" } });
  assert.equal(terminal.at(), "claude-mcp-signin-field-signed");
});

// claude-url-waiting: after an accepted address claude waits for the server to complete it, with the buttons `❯ Reopen URL    Skip
// confirmation` on one row (scenarios/claude-url-waiting.json).
test("the buttons of the box that waits for the completion of an address are its choices, and Esc cancels a box", async () => {
  const box = waitScreen(screen("claude-url-waiting"), "claude", { width: 120 });
  assert.deepEqual([box.title, box.question, waitOf(null, box).kind], ["MCP server “ask” — waiting for completion", "Sign in to the test service.", "elicitation"]);
  assert.deepEqual(box.choices.map((choice) => [choice.text, choice.current]), [["Reopen URL", true], ["Skip confirmation", false]]);
  assert.deepEqual(box.links, ["http://127.0.0.1:9/sign-in"]);
  const terminal = recorded("claude-url-waiting", { "claude-url-waiting \u001b": "claude-input-empty" });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "cancel" }, null, terminal.options);
  assert.deepEqual(terminal.typed, ["\u001b"]);
  const moved = recorded("claude-url-waiting", {});
  // The buttons on one row are switched with →.
  await waitsForTheDraw(moved, respondSession(moved.call, grid("claude-code"), { tab: "t", action: "choose", index: 1 }, null, moved.options), [RIGHT]);
});

// Reopen URL opens the address again and leaves the box that waits, as the capturing browser of a window saw a second address while the
// screen kept the box; the answer is the Enter on the button, not a change of the box.
test("Reopen URL of the box that waits for completion keeps its box, and respond answers it", async () => {
  const box = waitScreen(screen("claude-url-waiting"), "claude", { width: 120 });
  assert.deepEqual(box.choices.map((choice) => [choice.text, choice.stays]), [["Reopen URL", true], ["Skip confirmation", false]]);
  const terminal = recorded("claude-url-waiting", { "claude-url-waiting \r": "claude-url-waiting" });
  const reply = await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "choose", index: 0, text: "Reopen URL" }, null, terminal.options);
  assert.deepEqual([reply.done, terminal.typed], [true, ["\r"]]);
});

// claude-url-skip: the same box after →, which claude draws as `Reopen URL  ❯ Skip confirmation` (scenarios/claude-url-skip.json); the
// row of the buttons changes with the cursor and is not a row of the head of the box.
test("a button on one row is chosen once the cursor is drawn on it, though its row changes", async () => {
  const skip = waitScreen(screen("claude-url-skip"), "claude", { width: 120 });
  assert.deepEqual(skip.choices.map((choice) => [choice.text, choice.current]), [["Reopen URL", false], ["Skip confirmation", true]]);
  const terminal = recorded("claude-url-waiting", { [`claude-url-waiting ${RIGHT}`]: "claude-url-skip", "claude-url-skip \r": "claude-input-empty" });
  await respondSession(terminal.call, grid("claude-code"), { tab: "t", action: "choose", index: 1, text: "Skip confirmation",
    expect: { title: "MCP server “ask” — waiting for completion", question: "Sign in to the test service." } }, null, terminal.options);
  assert.deepEqual(terminal.typed, [RIGHT, "\r"]);
});
