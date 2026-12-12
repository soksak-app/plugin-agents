// Checks the first message of agents.session.start (A205, docs/spec/definitions.md#first-message): the start sends the message only after
// a read of the screen shows the empty input line of the CLI, and answers only after the CLI took it, the program state working after the
// send; a CLI that stays idle with the message on its input line, a question box before the input line and a session that ends fail the
// command, and an open session is ended then. The CLI here is a fake of the measured behaviour of claude 2.1.346 and codex 0.175.0 on
// r15-mesh: Enter that arrives before the CLI drew its input line is lost, and the message stays on the input line without a turn.
import assert from "node:assert/strict";
import test from "node:test";
import { startSoulSession } from "../ui/soul-session.js";

const RULE = "─".repeat(40);
const MESSAGE = "Reply with the single word pong.";
const SCREENS = {
  claude: {
    blank: ["", ""],
    empty: [" Claude Code v2.1.346", "", RULE, "❯", RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"],
    held: (text) => [" Claude Code v2.1.346", "", RULE, `❯ ${text}`, RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"],
    answered: [" Claude Code v2.1.346", "", `❯ ${MESSAGE}`, "", "⏺ pong", "", RULE, "❯", RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"],
    question: [" Claude Code v2.1.346", RULE, " Do you trust the files in this folder?", "", " ❯ 1. Yes, I trust this folder", "   2. No, exit", "", " Enter to confirm · Esc to cancel"],
  },
  codex: {
    blank: ["", ""],
    empty: ["  >_ OpenAI Codex (v0.175.0)", "", "› Ask Codex to do anything", "", "  gpt-5.6-luna · ~/work/project"],
    held: (text) => ["  >_ OpenAI Codex (v0.175.0)", "", `› ${text}`, "", "  gpt-5.6-luna · ~/work/project"],
    answered: ["  >_ OpenAI Codex (v0.175.0)", "", `› ${MESSAGE}`, "", "• pong", "", "› Ask Codex to do anything", "", "  gpt-5.6-luna · ~/work/project"],
    question: ["  >_ OpenAI Codex (v0.175.0)", "", "  Update available! 0.175.0 -> 0.176.0", "", "› 1. Update now", "  2. Skip", "", "  Press enter to continue"],
  },
};

const ACCOUNTS = { claude: { id: "claude-main", kind: "claude" }, codex: { id: "codex-main", kind: "codex" } };
const dataOf = (kind, cli) => ({
  groups: { alpha: { name: "Alpha", members: ["reviewer"], leader: "reviewer" } },
  definitions: { reviewer: { name: "Reviewer", account: ACCOUNTS[kind].id, plugin: "terminal", role: "reviewer", cwd: "/work/project" } },
  accounts: [ACCOUNTS[kind]],
  accountFolder: "/data/soksak/accounts/agents",
  terminals: ["terminal"],
  project: "/work/project",
  size: { width: 320, height: 640, scale: 2 },
  prepare: async () => {},
  follow: cli.follow,
});

// The fake CLI of a session: after core.session.start it draws its blank first screen, then its empty input line (or the question box)
// at draw(), which a test calls when it wants the CLI ready; the program state of core.sessions is idle once the CLI runs. A send while the
// input line is drawn pastes the line and takes Enter: the state goes working, the line empties, the answer is drawn and the state goes idle.
// A send before that keeps the message on the input line and starts no turn, as measured. take: false makes a ready CLI keep the line too
// and report idle again, as a CLI that refuses the line.
function fakeCli(kind, { first = "empty", take = true, drawAtStart = true } = {}) {
  const screens = SCREENS[kind];
  let rows = screens.blank;
  let program = null;
  let listed = false;
  let ready = false;
  const calls = [];
  const screenFns = new Set();
  const sessionFns = new Set();
  const list = () => (listed ? [{ session: "s-1", plugin: "terminal", owner: "service/main/agents", shownBy: null, program }] : []);
  const tellScreen = () => queueMicrotask(() => { for (const fn of [...screenFns]) fn({ session: "s-1" }); });
  const tellSessions = () => queueMicrotask(() => { for (const fn of [...sessionFns]) fn(list()); });
  const cli = {
    calls,
    took: false,
    draw() {
      rows = screens[first];
      ready = first === "empty";
      program = program ?? { state: "idle" };
      tellScreen();
      tellSessions();
    },
    end() {
      listed = false;
      tellSessions();
    },
    report(state) {
      program = { state };
      tellSessions();
    },
    show(name) {
      rows = screens[name];
      tellScreen();
    },
    get rows() { return rows; },
    get program() { return program; },
    call: async (name, params) => {
      calls.push({ name, params });
      if (name === "core.session.open") { listed = true; tellSessions(); return { session: "s-1" }; }
      if (name === "core.session.start") { if (drawAtStart) queueMicrotask(() => cli.draw()); return {}; }
      if (name === "core.session.read") return { from: 0, rows, cells: rows.map((row) => [...row].map((ch) => (ch === " " ? { width: 1 } : { ch, width: 1 }))), cursor: { row: 0, column: 0 } };
      if (name === "core.session.end") { listed = false; tellSessions(); return {}; }
      if (name === "core.session.send") {
        rows = screens.held(params.text);
        tellScreen();
        if (!ready) return {};
        if (!take) { setImmediate(() => { program = { state: "idle" }; tellSessions(); }); return {}; }
        setImmediate(() => {
          cli.took = true;
          program = { state: "working" };
          rows = screens.empty;
          tellSessions();
          tellScreen();
          setImmediate(() => { rows = screens.answered; program = { state: "idle" }; tellScreen(); tellSessions(); });
        });
        return {};
      }
      return {};
    },
    follow: {
      screen: (session, fn) => {
        assert.equal(session, "s-1");
        screenFns.add(fn);
        const stop = () => screenFns.delete(fn);
        stop.ready = Promise.resolve();
        return stop;
      },
      sessions: (fn) => {
        sessionFns.add(fn);
        queueMicrotask(() => fn(list()));
        return () => sessionFns.delete(fn);
      },
    },
  };
  return cli;
}

const names = (cli) => cli.calls.map((entry) => entry.name);

for (const kind of ["claude", "codex"]) {
  test(`agents.session.start of ${kind} sends the message after a read shows the empty input line, and answers after the CLI took it`, async () => {
    const cli = fakeCli(kind, { drawAtStart: false });
    const started = startSoulSession(cli.call, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf(kind, cli));
    // The CLI has not drawn its input line yet: no send may come before it.
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(!names(cli).includes("core.session.send"), `no send before the input line: ${names(cli).join(", ")}`);
    cli.draw();
    assert.deepEqual(await started, { session: "s-1" });
    const send = names(cli).indexOf("core.session.send");
    assert.ok(send > 0, "the message is sent");
    assert.ok(names(cli).slice(0, send).includes("core.session.read"), "a read of the screen comes before the send");
    assert.deepEqual(cli.calls[send].params, { session: "s-1", text: MESSAGE });
    assert.ok(!names(cli).includes("core.session.end"), "the session stays open");
    // The CLI took the line: the start answers at the report of its turn (working), so the answer itself may come later.
    assert.equal(cli.took, true);
  });
}

test("agents.session.start fails with the reason and ends the session when the CLI stays idle with the message on its input line", async () => {
  const cli = fakeCli("claude", { take: false });
  await assert.rejects(startSoulSession(cli.call, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf("claude", cli)),
    /session s-1 got no message: claude stays idle and the input line still holds "Reply with the single word pong\."; session s-1 ended/);
  assert.equal(names(cli).at(-1), "core.session.end");
});

test("agents.session.start fails and ends the session when the CLI shows a question before its input line, and sends nothing", async () => {
  const cli = fakeCli("codex", { first: "question" });
  await assert.rejects(startSoulSession(cli.call, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf("codex", cli)),
    /session s-1 got no message: session s-1 shows the question .* before its message; session s-1 ended/);
  assert.ok(!names(cli).includes("core.session.send"));
  assert.equal(names(cli).at(-1), "core.session.end");
});

test("agents.session.start fails without a second end when the session ends before its input line", async () => {
  const cli = fakeCli("claude", { drawAtStart: false });
  const started = startSoulSession(cli.call, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf("claude", cli));
  await new Promise((resolve) => setImmediate(resolve));
  cli.end();
  await assert.rejects(started, /session s-1 ended before its message/);
  assert.ok(!names(cli).includes("core.session.send"));
  assert.ok(!names(cli).includes("core.session.end"));
});

test("agents.session.start refuses a message in a window that follows no screen of an owned session, and ends the session", async () => {
  const cli = fakeCli("claude");
  await assert.rejects(startSoulSession(cli.call, { group: "alpha", project: "/work/project", message: MESSAGE }, { ...dataOf("claude", cli), follow: null }),
    /session s-1 got no message: the core of this window tells no change of the screen of session s-1 \(runtime\.session\.watch\); session s-1 ended/);
  assert.ok(!names(cli).includes("core.session.send"));
});

// Measured on r15-mesh with codex 0.175.0 (A205-2): the turn of a one-word answer reported working 46 ms after the send and idle 1.6 s
// later, before the first read after the send, and the paste never showed in a read. A report working after the send takes the message,
// whatever reports come after it.
test("agents.session.start answers when the turn after the send reported working and then idle before the next read", async () => {
  const cli = fakeCli("codex");
  const fast = async (name, params) => {
    if (name !== "core.session.send") return cli.call(name, params);
    cli.calls.push({ name, params });
    // The turn runs inside the send: the CLI takes the line, works, answers and is idle again before the send answers.
    cli.took = true;
    for (const state of ["working", "idle"]) {
      cli.report(state);
      await new Promise((resolve) => setImmediate(resolve));
    }
    cli.show("answered");
    return {};
  };
  assert.deepEqual(await startSoulSession(fast, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf("codex", cli)), { session: "s-1" });
  assert.ok(!names(cli).includes("core.session.end"));
});

// Measured on r15-mesh (r15-mesh-053346, codex 0.175.0): the service received no value working of the turn, and no read showed the paste;
// the screen showed the prompt above an empty input line. The screen alone takes the message then.
test("agents.session.start answers when the screen shows the message above an empty input line, with no report working", async () => {
  const cli = fakeCli("codex");
  const quiet = async (name, params) => {
    if (name !== "core.session.send") return cli.call(name, params);
    cli.calls.push({ name, params });
    cli.took = true;
    cli.show("answered");
    cli.report("idle");
    return {};
  };
  assert.deepEqual(await startSoulSession(quiet, { group: "alpha", project: "/work/project", message: MESSAGE }, dataOf("codex", cli)), { session: "s-1" });
  assert.ok(!names(cli).includes("core.session.end"));
});
