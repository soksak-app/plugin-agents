// Checks agents.session.submit and the input line that it types into (docs/spec/sessions.md#commands) on the screens and the timeline of a
// recorded claude session (scenarios/claude-input-recall.json): the person recalls the last prompt with Up, erases it with Ctrl+U, types a
// prompt, and types the next one while claude works, so claude queues it and draws its hint in the empty input line. submit types the line
// into an input line that holds no other text and answers whether the agent took it, by the prompt that the session gives, or not, by the
// screen and the program state after Enter.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { submitSession } from "../ui/sessions/commands.js";
import { createMockWindow } from "./mock/window.mjs";
import { parseTimeline } from "./mock/replay.mjs";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude-input-recall.jsonl", import.meta.url), "utf8"));
const grid = (state = "idle") => ({ cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" }, program: { app: "claude-code", state } }] }], groups: [] });
const paste = (text) => `\u001b[200~${text}\u001b[201~`;
const ERASE = "\u0015";
const POEM = "Write a 300-word poem about rain. Do not use any tools.";
const RECALLED = "Reply with the single word one and nothing more.";

// The terminal of the recording: a key that the recording answers moves the screen, and the window tells each change of the screen and of
// the program state after the CLI drew it; the prompts are those that the tracker read of the session, which the test adds as the
// recording gave them.
function recorded(start, moves, state = "idle") {
  let at = start;
  let program = state;
  const typed = [];
  const handlers = new Set();
  const told = () => queueMicrotask(() => { for (const each of [...handlers]) each.change(); });
  const prompts = { items: [], queue: [], relayed: [] };
  const promptListeners = new Set();
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screen(at) };
    if (name === "core.session.input") {
      typed.push(params.text);
      const next = moves[`${at} ${JSON.stringify(params.text)}`];
      if (next !== undefined) {
        at = next;
        told();
      }
      return null;
    }
    throw new Error(`unexpected ${name}`);
  };
  const follow = (target, each) => {
    handlers.add(each);
    return () => handlers.delete(each);
  };
  return {
    call,
    typed,
    options: {
      follow,
      prompts: { read: () => prompts, watch: (fn) => { promptListeners.add(fn); return () => promptListeners.delete(fn); } },
    },
    // The program state that the terminal reports, such as working after Enter and idle at the end of the turn.
    program(next) {
      program = next;
      queueMicrotask(() => { for (const each of [...handlers]) each.program?.(next); });
    },
    // A prompt that the tracker read of the session: a relayed prompt, a prompt of the session file, or a queued prompt.
    prompt(kind, text) {
      prompts[kind].push(text);
      queueMicrotask(() => { for (const fn of [...promptListeners]) fn(); });
    },
    screen: (name) => { at = name; told(); },
    get state() {
      return program;
    },
    get following() {
      return handlers.size;
    },
  };
}

const turns = async (count = 20) => { for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

test("submit erases a recalled prompt, types the line once the line is empty, and answers taken at the prompt that the session gives", async () => {
  const terminal = recorded("claude-input-history", {
    [`claude-input-history ${JSON.stringify(ERASE)}`]: "claude-submit-erased",
    [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed",
  });
  const submitted = submitSession(terminal.call, grid(), { tab: "t", text: POEM }, null, terminal.options);
  await turns();
  assert.deepEqual(terminal.typed, [ERASE, paste(POEM), "\r"], "the line is typed only after the recalled prompt is erased");
  // claude reports working, draws the prompt in its conversation, and the relay gives the prompt.
  terminal.program("working");
  terminal.screen("claude-submit-entered");
  await turns();
  terminal.prompt("relayed", POEM);
  assert.deepEqual(await submitted, { tab: "t", taken: true });
  assert.equal(terminal.following, 0);
});

test("a change of the screen that comes before the report of claude after Enter decides nothing, in either order of the two statuses", async () => {
  // The terminal tells the screen and the program state as two statuses, so a draw after Enter that still shows the line can come before
  // the report that claude works, which it wrote before that draw.
  const terminal = recorded("claude-submit-erased", { [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed" });
  let answer = null;
  const submitted = submitSession(terminal.call, grid(), { tab: "t", text: POEM }, null, terminal.options).then((value) => { answer = value; });
  await turns();
  assert.deepEqual(terminal.typed, [paste(POEM), "\r"]);
  terminal.screen("claude-submit-typed");
  await turns();
  assert.equal(answer, null, "the state that the follow knew before Enter is no state after it");
  terminal.program("working");
  terminal.screen("claude-submit-entered");
  await turns();
  terminal.prompt("relayed", POEM);
  await submitted;
  assert.deepEqual(answer, { tab: "t", taken: true });
  // A report that arrives while the screen is read belongs to the reads after it: the read that started before it still shows the line,
  // which claude queues as its turn ends, so it decides nothing with that report, and the read after it shows the line gone.
  const late = recorded("claude-submit-erased", { [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed" }, "working");
  let during = null;
  const read = async (name, params) => {
    const value = await late.call(name, params);
    if (name === "core.session.read" && during !== null) { const report = during; during = null; report(); }
    return value;
  };
  let lateAnswer = null;
  const later = submitSession(read, grid("working"), { tab: "t", text: POEM }, null, late.options).then((value) => { lateAnswer = value; });
  await turns();
  during = () => { late.program("idle"); late.screen("claude-input-queued"); };
  late.screen("claude-submit-typed");
  await turns();
  assert.equal(lateAnswer, null, "a read that started before the report decides nothing with it");
  late.prompt("queue", POEM);
  await later;
  assert.deepEqual(lateAnswer, { tab: "t", taken: true });
});

test("submit answers not taken when the turn ends while the line is still in the input line, and taken at a queued prompt", async () => {
  const working = recorded("claude-submit-erased", { [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed" }, "working");
  const passed = submitSession(working.call, grid("working"), { tab: "t", text: POEM }, null, working.options);
  await turns();
  // A change while claude works decides nothing; the end of the turn with the line still there does.
  working.screen("claude-submit-entered");
  await turns();
  working.program("idle");
  assert.deepEqual(await passed, { tab: "t", taken: false, reason: `claude stays idle and the input line of tab t still holds ${JSON.stringify(POEM)}` });
  // While claude works, Enter queues the line: the input line shows the hint of the queue, and the session file gives the queued prompt.
  const queued = recorded("claude-submit-erased", {
    [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed",
    [`claude-submit-typed ${JSON.stringify("\r")}`]: "claude-input-queued",
  }, "working");
  const taken = submitSession(queued.call, grid("working"), { tab: "t", text: POEM }, null, queued.options);
  await turns();
  assert.deepEqual(queued.typed, [paste(POEM), "\r"]);
  queued.prompt("queue", POEM);
  assert.deepEqual(await taken, { tab: "t", taken: true });
});

test("the tracker reads the prompts of the recorded session: each relayed prompt, the prompts of its file and the queued prompt", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    // The prompts after each entry of the timeline from the last line of the person to the end of its turn.
    const seen = [];
    let text;
    while ((text = await window.toPrompt()) !== "Then name the poem.") await window.submit(text);
    await window.submitUntil(text, (entry) => {
      const prompts = window.tracker.prompts("tab");
      if (prompts !== null) seen.push(prompts);
      return entry.op === "idled";
    });
    const last = seen.at(-1);
    assert.deepEqual(last.relayed, [RECALLED, POEM, "Then name the poem."]);
    assert.deepEqual(last.items.filter((item) => [RECALLED, POEM, "Then name the poem."].includes(item)), [RECALLED, POEM, "Then name the poem."]);
    assert.deepEqual(last.queue, []);
    assert.ok(seen.some((prompts) => prompts.queue.includes("Then name the poem.")), "the queued prompt is read while claude holds it");
  } finally {
    window.close();
  }
});

// The panels that /status and /config of claude 2.1.337 draw in place of the input line, recorded in a local instance: a box with the row
// of its tabs as its title and `Esc to close` or `Esc to go back` in its row of keys, and no input line.
const PANEL = { title: "Settings  Status   Config   Usage   Stats", question: null };

test("a command line that the CLI takes and that replaces the input line with a panel is taken, with the panel named in the answer", async () => {
  for (const [command, panel] of [["/status", "claude-status-panel"], ["/config", "claude-config-panel"]]) {
    const typed = `claude-${command.slice(1)}-typed`;
    const terminal = recorded("claude-input-empty", { [`claude-input-empty ${JSON.stringify(paste(command))}`]: typed });
    const submitted = submitSession(terminal.call, grid(), { tab: "t", text: command }, null, terminal.options);
    await turns();
    // claude draws the panel after Enter and reports no program state: the panel ends the wait.
    terminal.screen(panel);
    assert.deepEqual(await submitted, { tab: "t", taken: true, screen: PANEL }, command);
    assert.deepEqual(terminal.typed, [paste(command), "\r"]);
    assert.equal(terminal.following, 0);
  }
});

test("a prompt line after which the screen shows a box in place of the input line ends with an error that names the box once the program is idle", async () => {
  const terminal = recorded("claude-submit-erased", { [`claude-submit-erased ${JSON.stringify(paste(POEM))}`]: "claude-submit-typed" });
  let outcome = null;
  const submitted = submitSession(terminal.call, grid(), { tab: "t", text: POEM }, null, terminal.options).then(
    (value) => { outcome = { value }; }, (error) => { outcome = { error: error.message }; });
  await turns();
  assert.deepEqual(terminal.typed, [paste(POEM), "\r"]);
  terminal.screen("claude-status-panel");
  await turns();
  assert.equal(outcome, null, "a box while no report came after Enter decides nothing");
  terminal.program("idle");
  await submitted;
  assert.deepEqual(outcome, { error: `tab t shows "${PANEL.title}" in place of the input line of claude after the line, and claude is idle; read the screen of the tab` });
  assert.equal(terminal.following, 0);
});

// The question that claude 2.1.337 asks while it works on a line, recorded in a local instance: the Write tool asks to create a file.
const WRITE_LINE = "Create the file note.txt in this folder with the text hello, using the Write tool.";

test("a prompt line after which a question box is drawn while the program reports blocked is taken, with the question named in the answer", async () => {
  const terminal = recorded("claude-input-empty", { [`claude-input-empty ${JSON.stringify(paste(WRITE_LINE))}`]: "claude-permission-write-typed" });
  let outcome = null;
  const submitted = submitSession(terminal.call, grid(), { tab: "t", text: WRITE_LINE }, null, terminal.options).then(
    (value) => { outcome = { value }; }, (error) => { outcome = { error: error.message }; });
  await turns();
  assert.deepEqual(terminal.typed, [paste(WRITE_LINE), "\r"]);
  // A report of blocked while the screen is still the one before Enter decides nothing: no box came after Enter.
  terminal.program("blocked");
  await turns();
  assert.equal(outcome, null, "the screen before Enter is no box after it");
  terminal.screen("claude-permission-write");
  await submitted;
  assert.deepEqual(outcome, { value: { tab: "t", taken: true, screen: { title: "Create file", question: "Do you want to create note.txt?" } } });
  assert.equal(terminal.following, 0);
});
