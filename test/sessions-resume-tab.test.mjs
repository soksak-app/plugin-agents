// Checks the resume of a past session in a given terminal tab whose agent ended (docs/spec/sessions.md#commands): the command line of the
// resume is typed at the prompt of the shell of that tab, so the tab, and a page drawn over it, follows the resumed session.
import assert from "node:assert/strict";
import test from "node:test";
import { resumeSessionInTab } from "../ui/sessions/commands.js";

const SHELL_TAB = { tab: "t", plugin: "terminal", params: null, program: null };
const grid = (entry = SHELL_TAB) => ({ cards: [{ id: "c", tabs: [entry, { tab: "o", plugin: "terminal", params: { session: "o1" }, program: null }] }], groups: [] });

function terminal({ exited = false, state = "idle" } = {}) {
  const runs = [];
  return {
    runs,
    plugin: "terminal",
    command: async (name, params, surface) => { runs.push([name, params, surface]); return null; },
    session: async () => ({ exited, cols: 120, rows: 40 }),
    state: async () => ({ state, source: "osc133", sequence: 3, exit: state === "running" ? null : 0 }),
  };
}

const claude = { kind: "claude", session: "0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab", cwd: "/work/app", home: "/home/.claude", tab: "t", defaultHome: "/home/.claude" };

test("a resume in a tab types the resume line of the kind at the prompt of the shell of the tab and answers the card and the tab", async () => {
  const shell = terminal();
  assert.deepEqual(await resumeSessionInTab(async () => ({}), grid(), claude, shell), { card: "c", tab: "t" });
  assert.deepEqual(shell.runs, [["terminal.submit", { text: "cd /work/app && claude --resume 0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab" }, "t"]]);
});

test("a resume in a tab quotes the folder for the shell and runs the program of an account home through /usr/bin/env", async () => {
  const shell = terminal();
  const thread = "01a2400b-6a5c-7243-9268-4b54f0fb6aac";
  await resumeSessionInTab(async () => ({}), grid(), { kind: "codex", session: thread, cwd: "/work/it's app", home: "/data/accounts/c", tab: "t", defaultHome: "/home/.codex" }, shell);
  assert.deepEqual(shell.runs.map(([, params]) => params.text), [
    `cd '/work/it'\\''s app' && /usr/bin/env CODEX_HOME=/data/accounts/c codex --no-daemon resume ${thread}`,
  ]);
});

test("a resume in the owned session of a tab submits the line to that session", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push([name, params]); return null; };
  assert.deepEqual(await resumeSessionInTab(call, grid(), { ...claude, tab: "o" }, terminal()), { card: "c", tab: "o" });
  assert.deepEqual(calls, [["core.session.submit", { session: "o1", text: "cd /work/app && claude --resume 0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab" }]]);
});

test("a resume in a tab refuses a tab whose agent runs, whose program works or waits, whose shell runs a command or whose session ended", async () => {
  const none = async () => { throw new Error("no call"); };
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, program: { state: "idle", pid: 9, app: "claude-code" } }), claude, terminal()),
    /^Error: tab t runs claude-code; resume in a tab whose agent ended$/);
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, program: { state: "working", pid: 9, app: null } }), claude, terminal()),
    /^Error: tab t runs a program that is working; resume at the prompt of its shell$/);
  await assert.rejects(resumeSessionInTab(none, grid(), claude, terminal({ state: "running" })),
    /^Error: tab t runs a command; resume at the prompt of its shell$/);
  await assert.rejects(resumeSessionInTab(none, grid(), claude, terminal({ exited: true })),
    /^Error: the terminal session of tab t has ended; resume in a new tab$/);
  await assert.rejects(resumeSessionInTab(none, grid(), { ...claude, tab: "x" }, terminal()), /^Error: tab x is not in the window$/);
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, plugin: "editor" }), claude, terminal()), /is not a tab of the terminal plugin terminal/);
  await assert.rejects(resumeSessionInTab(none, grid(), { ...claude, session: "s1;rm" }, terminal()), /identifier of a session/);
});
