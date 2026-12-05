// Checks the commands of the followed sessions: the page of a conversation, the meta values, the line and the answer that go through the
// owned session of the tab, and the resume of a past session in the terminal plugin.
import assert from "node:assert/strict";
import test from "node:test";
import { answerSession, interruptSession, readSession, resumeSession, screenChoices, sessionMeta, shownSession, submitSession } from "../ui/sessions/commands.js";
import { apply, emptyState } from "../ui/sessions/model.js";

function tracker() {
  const state = emptyState("claude", "s1");
  apply(state, { type: "user", id: "u1", time: "2026-12-01T10:00:00Z", text: "go" });
  apply(state, { type: "tool.call", id: "t1", name: "Bash", kind: "bash", input: { command: "ls" }, time: "2026-12-01T10:00:01Z" });
  apply(state, { type: "tool.result", id: "t1", state: "done", result: { text: "a" }, time: "2026-12-01T10:00:02Z" });
  apply(state, { type: "tool.call", id: "t2", name: "Read", kind: "read", input: { file_path: "/a" }, time: "2026-12-01T10:00:03Z" });
  apply(state, { type: "queue", op: "enqueue", text: "next" });
  apply(state, { type: "queue", op: "enqueue", text: "<task-notification>x" });
  const row = { tab: "t", kind: "claude", session: "s1", title: "go", state: "working" };
  return { stateOf: (tab) => (tab === "t" ? state : null), row: (tab) => (tab === "t" ? row : null) };
}

const grid = { cards: [{ id: "c", tabs: [{ tab: "t", params: { session: "o1" } }, { tab: "plain", params: null }] }], groups: [] };

test("readSession pages the items with the calls of the page and the running calls", () => {
  const page = readSession(tracker(), { tab: "t", from: 1, count: 1 });
  assert.deepEqual([page.total, page.from, page.next, page.items.map((item) => item.id)], [3, 1, 2, ["t1"]]);
  assert.deepEqual(Object.keys(page.tools).sort(), ["t1", "t2"]);
  assert.throws(() => readSession(tracker(), { tab: "x" }), /tab x runs no agent of a known kind/);
  assert.throws(() => readSession(tracker(), { tab: "t", count: 0 }), /count must be an integer from 1 to 1000/);
});

test("sessionMeta gives the panel values and shows only the queued prompts of the person", () => {
  const meta = sessionMeta(tracker(), { tab: "t" });
  assert.deepEqual(meta.queue, ["next"]);
  assert.equal(meta.session, "s1");
});

test("submitSession refuses a text with CR or LF, a tab without a session it writes to, and a tab that runs no agent CLI", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return {}; };
  await assert.rejects(submitSession(call, grid, { tab: "plain", text: "x" }), /tab plain shows no owned session/);
  await assert.rejects(submitSession(call, grid, { tab: "t", text: "a\nb" }), /must not contain CR or LF/);
  await assert.rejects(submitSession(call, grid, { tab: "t", text: "hello" }), /tab t runs no agent CLI of a known kind/);
  assert.deepEqual(calls, []);
  assert.throws(() => shownSession(grid, "gone"), /tab gone is not in the window/);
});

const SCREEN = ["Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No", ""];

test("screenChoices reads the cursor list, and answerSession types the arrows from the cursor and Enter", async () => {
  assert.deepEqual(screenChoices(SCREEN), [
    { index: 0, text: "1. Yes", current: true },
    { index: 1, text: "2. Yes, and don't ask again", current: false },
    { index: 2, text: "3. No", current: false },
  ]);
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return name === "core.session.read" ? { rows: SCREEN } : {}; };
  assert.deepEqual(await answerSession(call, grid, { tab: "t", index: 2, text: "3. No" }), { index: 2, text: "3. No" });
  assert.deepEqual(calls.at(-1), ["core.session.input", { session: "o1", text: "\u001b[B\u001b[B\r" }]);
  await assert.rejects(answerSession(call, grid, { tab: "t", index: 1, text: "other" }), /choice 1 of tab t reads/);
  await assert.rejects(answerSession(call, grid, { tab: "t", index: 7 }), /has no choice 7/);
});

test("resumeSession opens a terminal tab in the current card that runs the resume, through /usr/bin/env for the home of an account, and returns the tab", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return name === "core.layout.open" ? { card: "c1", tab: "t9" } : {}; };
  assert.deepEqual(await resumeSession(call, { kind: "claude", session: "s1", cwd: "/w", home: "/data/accounts/a", defaultHome: "/home/.claude", plugin: "terminal" }), { card: "c1", tab: "t9" });
  // The tab owns its terminal session, so it ends with the tab and no page of agents holds it. The parameters are the ones of the terminal
  // category, program, args and directory, so env runs the program with the variable of the home in its environment.
  assert.deepEqual(calls, [
    ["core.layout.open", { card: "current", plugin: "terminal", params: { program: "/usr/bin/env", args: ["CLAUDE_CONFIG_DIR=/data/accounts/a", "claude", "--resume", "s1"], directory: "/w" } }],
  ]);
  await assert.rejects(resumeSession(call, { kind: "claude", session: "s1;rm", cwd: "/w", home: "/h", plugin: "terminal" }), /identifier of a session/);
});

test("resumeSession resumes a codex thread without the daemon, with CODEX_HOME for the home of an account and the program itself for the person", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return { card: "c1", tab: "t3" }; };
  const thread = "01a2400b-6a5c-7243-9268-4b54f0fb6aac";
  await resumeSession(call, { kind: "codex", session: thread, cwd: "/w", home: "/data/accounts/c", defaultHome: "/home/.codex", plugin: "terminal" });
  await resumeSession(call, { kind: "codex", session: thread, cwd: "/w", home: "/home/.codex", defaultHome: "/home/.codex", plugin: "terminal" });
  assert.deepEqual(calls.map(([name, params]) => [name, params.params]), [
    ["core.layout.open", { program: "/usr/bin/env", args: ["CODEX_HOME=/data/accounts/c", "codex", "--no-daemon", "resume", thread], directory: "/w" }],
    ["core.layout.open", { program: "codex", args: ["--no-daemon", "resume", thread], directory: "/w" }],
  ]);
});

test("interruptSession types Escape into the owned session of the tab and refuses a tab without one", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return {}; };
  assert.deepEqual(await interruptSession(call, grid, { tab: "t" }), { tab: "t" });
  assert.deepEqual(calls, [["core.session.input", { session: "o1", text: "\u001b" }]]);
  await assert.rejects(interruptSession(call, grid, { tab: "plain" }));
});

// core.layout.open selects the tab of the card whose parameters equal the ones of the open, so a resume of a session that a tab of the card
// resumed before, whose program has ended since, selects that ended tab and starts nothing; the resume then starts in it again
// (docs/spec/sessions.md#commands).
test("resumeSession starts the resume again in the ended tab that the open selected, and reads no tab that the open made", async () => {
  const params = { program: "claude", args: ["--resume", "s1"], directory: "/w" };
  const ended = { cards: [{ id: "c1", tabs: [{ tab: "t9", plugin: "terminal", params, program: null }] }] };
  const runs = [];
  const terminal = (exited) => ({
    plugin: "terminal",
    session: async (surface) => { runs.push(["session", surface]); return { exited }; },
    command: async (name, value, surface) => { runs.push([name, value, surface]); return null; },
  });
  const call = async (name) => (name === "core.layout.open" ? { card: "c1", tab: "t9" } : {});
  const resume = { kind: "claude", session: "s1", cwd: "/w", home: "/home/.claude", defaultHome: "/home/.claude", plugin: "terminal" };
  const first = terminal(true);
  assert.deepEqual(await resumeSession(call, resume, { grid: ended, terminal: first }), { card: "c1", tab: "t9" });
  assert.deepEqual(runs, [["session", "t9"], ["terminal.session.restart", params, "t9"]]);
  runs.length = 0;
  await resumeSession(call, resume, { grid: ended, terminal: terminal(false) });
  assert.deepEqual(runs, [["session", "t9"]], "a running tab that the open selected is left as it is");
  runs.length = 0;
  await resumeSession(call, resume, { grid: { cards: [{ id: "c1", tabs: [] }] }, terminal: terminal(true) });
  assert.deepEqual(runs, [], "a tab that the open made is not read");
});
