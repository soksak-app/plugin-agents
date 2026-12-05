// Checks the resume of a past session in a given terminal tab whose agent ended (docs/spec/sessions.md#commands): the command line of the
// resume is typed at the prompt of the shell of that tab, and a tab whose session ended with its program starts the resume as its program
// again, so the tab, and a page drawn over it, follows the resumed session.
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

test("a resume in a tab refuses a tab whose agent runs, whose program works or waits, or whose shell runs a command", async () => {
  const none = async () => { throw new Error("no call"); };
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, program: { state: "idle", pid: 9, app: "claude-code" } }), claude, terminal()),
    /^Error: tab t runs claude-code; resume in a tab whose agent ended$/);
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, program: { state: "working", pid: 9, app: null } }), claude, terminal()),
    /^Error: tab t runs a program that is working; resume at the prompt of its shell$/);
  await assert.rejects(resumeSessionInTab(none, grid(), claude, terminal({ state: "running" })),
    /^Error: tab t runs a command; resume at the prompt of its shell$/);
  await assert.rejects(resumeSessionInTab(none, grid(), { ...claude, tab: "x" }, terminal()), /^Error: tab x is not in the window$/);
  await assert.rejects(resumeSessionInTab(none, grid({ ...SHELL_TAB, plugin: "editor" }), claude, terminal()), /is not a tab of the terminal plugin terminal/);
  await assert.rejects(resumeSessionInTab(none, grid(), { ...claude, session: "s1;rm" }, terminal()), /identifier of a session/);
});

test("a resume in a tab whose session ended with its program starts the resume as the program of a new session of the tab", async () => {
  const ended = terminal({ exited: true, state: "exited" });
  const none = async () => { throw new Error("no call"); };
  const program = { tab: "t", plugin: "terminal", params: { program: "claude" }, program: null };
  assert.deepEqual(await resumeSessionInTab(none, grid(program), claude, ended), { card: "c", tab: "t" });
  assert.deepEqual(ended.runs, [["terminal.session.restart", { program: "claude", args: ["--resume", claude.session], directory: "/work/app" }, "t"]]);
  const thread = "01a2400b-6a5c-7243-9268-4b54f0fb6aac";
  const codex = terminal({ exited: true, state: "exited" });
  await resumeSessionInTab(none, grid(program), { kind: "codex", session: thread, cwd: "/work/it's app", home: "/data/accounts/c", tab: "t", defaultHome: "/home/.codex" }, codex);
  assert.deepEqual(codex.runs, [["terminal.session.restart", {
    program: "/usr/bin/env", args: ["CODEX_HOME=/data/accounts/c", "codex", "--no-daemon", "resume", thread], directory: "/work/it's app",
  }, "t"]], "the launch passes the folder and the arguments as they are, with no shell quoting");
});

test("a refusal of the restart by the terminal plugin is the refusal of the resume", async () => {
  const ended = terminal({ exited: true });
  ended.command = async () => { throw new Error("a tab with a role keeps the launch that its role was given to"); };
  const none = async () => { throw new Error("no call"); };
  await assert.rejects(resumeSessionInTab(none, grid(), claude, ended), /^Error: a tab with a role keeps the launch that its role was given to$/);
});

// An owned session that a tab shows ends with its agent, as a soul session does: the definition starts again with the resume, and the
// tab of the terminal plugin shows the new owned session (docs/spec/sessions.md#commands).
function ownedSessions({ open = false, refuse = null } = {}) {
  const runs = [];
  return {
    runs,
    open: (session) => { runs.push(["open", session]); return open; },
    resume: async (session, kind, conversation) => { runs.push(["resume", session, kind, conversation]); return { session: "o2" }; },
    end: async (session) => { runs.push(["end", session]); },
    restart: async (plugin, tab, session) => {
      runs.push(["restart", plugin, tab, session]);
      if (refuse !== null) throw new Error(refuse);
    },
  };
}

test("a resume in the tab of an owned session that ended starts the resume as a new owned session that the tab shows", async () => {
  const owned = ownedSessions();
  const none = async () => { throw new Error("no call"); };
  assert.deepEqual(await resumeSessionInTab(none, grid(), { ...claude, tab: "o" }, terminal(), owned), { card: "c", tab: "o" });
  assert.deepEqual(owned.runs, [["open", "o1"], ["resume", "o1", "claude", claude.session], ["restart", "terminal", "o", "o2"]]);
});

test("a resume in the tab of an owned session that runs types the resume line into it", async () => {
  const owned = ownedSessions({ open: true });
  const calls = [];
  await resumeSessionInTab(async (name, params) => { calls.push([name, params]); }, grid(), { ...claude, tab: "o" }, terminal(), owned);
  assert.deepEqual(calls, [["core.session.submit", { session: "o1", text: `cd /work/app && claude --resume ${claude.session}` }]]);
});

test("a refused restart of the tab of an owned session ends the new session and is the refusal of the resume", async () => {
  const owned = ownedSessions({ refuse: "the session of this tab has not ended" });
  await assert.rejects(resumeSessionInTab(async () => null, grid(), { ...claude, tab: "o" }, terminal(), owned), /^Error: the session of this tab has not ended$/);
  assert.deepEqual(owned.runs.at(-1), ["end", "o2"]);
});
