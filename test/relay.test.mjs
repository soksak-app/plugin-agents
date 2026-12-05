// Checks the relay of the claude homes (docs/spec/sessions.md#relay): the hook program and the status line keep the input that Claude Code
// gives them, the install keeps the settings of the person, the command asks for a confirmation, and the tracker reads the relayed input
// of a recorded session. The inputs are those of test/mock/timelines/claude-relay.jsonl, which a real Claude Code session with the relay
// wrote (test/mock/scenarios/claude-relay.json).
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { HOOK_COMMAND, RELAYED_EVENTS, withRelayHooks } from "../bin/relay.mjs";
import { relayAction } from "../ui/sessions/relay.js";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const program = (name) => fileURLToPath(new URL(`../bin/${name}.mjs`, import.meta.url));
const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude-relay.jsonl", import.meta.url), "utf8"));
const SESSION = /^home:soksak-sessions\/([^/]+)\//u.exec(TIMELINE.find((entry) => (entry.path ?? "").startsWith("home:soksak-sessions/") && entry.path.endsWith("hooks.jsonl")).path)[1];
// The inputs that the recorded session gave its hooks and its status line, without the time that the relay added.
const without = ({ time, ...input }) => input;
const HOOKS = TIMELINE.filter((entry) => entry.op === "append" && entry.path.endsWith("/hooks.jsonl")).flatMap((entry) => entry.text.split("\n").filter(Boolean)).map((line) => without(JSON.parse(line)));
const STATUS = without(JSON.parse(TIMELINE.findLast((entry) => entry.op === "write" && entry.path.endsWith("/status.json")).text));

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "agents-relay-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude"));
  return root;
}

const run = (name, args, env, input) => new Promise((resolve) => {
  const child = execFile(program(name), args, { env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  child.stdin.end(input ?? "");
});

const lines = (path) => readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));

test("the recorded session gave the hooks of the relay the events of a prompt, a permission, a question, the end of a turn and of the session", () => {
  assert.deepEqual([...new Set(HOOKS.map((input) => input.hook_event_name))], ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Stop", "SubagentStop", "SessionEnd"]);
  assert.ok(HOOKS.every((input) => input.session_id === SESSION && RELAYED_EVENTS.includes(input.hook_event_name)));
});

test("the hook program appends each recorded input to hooks.jsonl of its session in the home of the person only inside soksak", async (t) => {
  const root = folder(t);
  const outside = { PATH: process.env.PATH, HOME: root };
  for (const input of HOOKS) assert.deepEqual(await run("relay", ["hook"], outside, JSON.stringify(input)), { code: 0, stdout: "", stderr: "" });
  assert.equal(existsSync(join(root, ".claude", "soksak-sessions")), false, "a session outside soksak records nothing");
  const inside = { ...outside, SOKSAK_CONFIG_DIR: "/soksak" };
  for (const input of HOOKS) assert.equal((await run("relay", ["hook"], inside, JSON.stringify(input))).code, 0);
  assert.equal((await run("relay", ["hook"], inside, JSON.stringify({ ...HOOKS[0], hook_event_name: "PreToolUse" }))).code, 0);
  const kept = lines(join(root, ".claude", "soksak-sessions", SESSION, "hooks.jsonl"));
  assert.deepEqual(kept.map(without), HOOKS, "the events that the relay does not relay are left out");
  assert.ok(kept.every((record) => !Number.isNaN(Date.parse(record.time))));
});

test("the hook program of an account home records without soksak, clips long texts, and never fails the agent", async (t) => {
  const root = folder(t);
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: join(root, ".claude") };
  const stop = HOOKS.find((input) => input.hook_event_name === "Stop");
  assert.equal((await run("relay", ["hook"], env, JSON.stringify({ ...stop, last_assistant_message: "x".repeat(5000) }))).code, 0);
  const [record] = lines(join(root, ".claude", "soksak-sessions", SESSION, "hooks.jsonl"));
  assert.equal(record.last_assistant_message.length, 4001);
  const broken = await run("relay", ["hook"], env, "{");
  assert.equal(broken.code, 0);
  assert.match(broken.stderr, /^relay: /);
  assert.equal((await run("relay", ["hook"], env, JSON.stringify({ ...stop, session_id: "../x" }))).code, 0);
  assert.equal(existsSync(join(root, ".claude", "soksak-sessions", "..", "x")), false);
});

test("the status line keeps the recorded input as status.json of its session and runs the status line of the person that the install kept", async (t) => {
  const root = folder(t);
  writeFileSync(join(root, ".claude", "soksak-status-line.json"), JSON.stringify({ statusLine: { type: "command", command: "cat >/dev/null; echo mine" } }));
  const env = { PATH: process.env.PATH, HOME: root, SOKSAK_CONFIG_DIR: "/soksak" };
  assert.deepEqual(await run("statusline", [], env, JSON.stringify(STATUS)), { code: 0, stdout: "mine\n", stderr: "" });
  assert.deepEqual(without(JSON.parse(readFileSync(join(root, ".claude", "soksak-sessions", SESSION, "status.json"), "utf8"))), STATUS);
  rmSync(join(root, ".claude", "soksak-sessions"), { recursive: true });
  const { SOKSAK_CONFIG_DIR, ...outside } = env;
  assert.equal((await run("statusline", [], outside, JSON.stringify(STATUS))).stdout, "mine\n");
  assert.equal(existsSync(join(root, ".claude", "soksak-sessions")), false, "the status line outside soksak records nothing");
});

test("relay-install keeps the status line and the hooks of the person, and remove puts the settings back as they were", async (t) => {
  const root = folder(t);
  const home = join(root, ".claude");
  const own = { model: "opus", statusLine: { type: "command", command: "echo mine" }, hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } };
  writeFileSync(join(home, "settings.json"), JSON.stringify(own));
  const env = { PATH: process.env.PATH };
  assert.deepEqual(JSON.parse((await run("relay-install", ["state", home], env)).stdout), { installed: false });
  assert.deepEqual(JSON.parse((await run("relay-install", ["install", home], env)).stdout), { installed: true });
  const installed = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
  assert.equal(installed.model, "opus");
  assert.deepEqual(installed.statusLine, { type: "command", command: JSON.stringify(program("statusline")) });
  assert.deepEqual(installed.hooks, withRelayHooks(own.hooks));
  assert.deepEqual(installed.hooks.Stop[0], own.hooks.Stop[0], "the hook of the person stays first");
  assert.ok(installed.hooks.Stop.some((group) => group.hooks[0].command === HOOK_COMMAND));
  assert.deepEqual(JSON.parse(readFileSync(join(home, "soksak-status-line.json"), "utf8")), { statusLine: own.statusLine });
  // A second install changes nothing: the kept status line of the person is not replaced by the status line of the plugin.
  await run("relay-install", ["install", home], env);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "settings.json"), "utf8")), installed);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "soksak-status-line.json"), "utf8")), { statusLine: own.statusLine });
  assert.deepEqual(JSON.parse((await run("relay-install", ["remove", home], env)).stdout), { installed: false });
  assert.deepEqual(JSON.parse(readFileSync(join(home, "settings.json"), "utf8")), own);
  assert.equal(existsSync(join(home, "soksak-status-line.json")), false);
  const refused = await run("relay-install", ["other", home], env);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /the action is install, remove or state/);
});

test("relay-install on a home without settings adds the relay and remove leaves no key", async (t) => {
  const home = join(folder(t), ".claude");
  await run("relay-install", ["install", home], { PATH: process.env.PATH });
  await run("relay-install", ["remove", home], { PATH: process.env.PATH });
  assert.deepEqual(JSON.parse(readFileSync(join(home, "settings.json"), "utf8")), {});
});

test("agents.session.relay reads the state, and refuses an install or a removal without confirm true before the program runs", async () => {
  const calls = [];
  const runProgram = async (name, args) => {
    calls.push([name, ...args]);
    return { code: 0, stdout: `${JSON.stringify({ installed: args[0] === "install" })}\n`, stderr: "" };
  };
  assert.deepEqual(await relayAction(runProgram, "/p/.claude", { action: "state" }), { home: "/p/.claude", installed: false });
  await assert.rejects(relayAction(runProgram, "/p/.claude", { action: "install" }), /install changes the settings of the person in \/p\/\.claude\/settings\.json; ask the person/);
  await assert.rejects(relayAction(runProgram, "/p/.claude", { action: "remove", confirm: false }), /remove changes the settings/);
  await assert.rejects(relayAction(runProgram, "/p/.claude", { action: "other" }), /action must be one of state, install, remove/);
  assert.deepEqual(calls, [["relay-install", "state", "/p/.claude"]]);
  assert.deepEqual(await relayAction(runProgram, "/p/.claude", { action: "install", confirm: true }), { home: "/p/.claude", installed: true });
  await assert.rejects(relayAction(async () => ({ code: 1, stdout: "", stderr: "relay-install: bad\n" }), "/p/.claude", { action: "state" }), /exited with 1: relay-install: bad/);
});

test("session relay gives the hooks from an offset and the last status line input", (t) => {
  const root = folder(t);
  const relayFolder = join(root, ".claude", "soksak-sessions", SESSION);
  const read = (offset) => execFileSync(process.execPath, [program("session"), "relay", relayFolder, String(offset)], { encoding: "utf8" }).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(read(0), [{ next: 0, size: 0, restarted: false, status: null }]);
  mkdirSync(relayFolder, { recursive: true });
  const text = `${HOOKS.slice(0, 2).map((input) => JSON.stringify(input)).join("\n")}\n${JSON.stringify(HOOKS[2]).slice(0, 20)}`;
  writeFileSync(join(relayFolder, "hooks.jsonl"), text);
  writeFileSync(join(relayFolder, "status.json"), JSON.stringify(STATUS));
  const first = read(0);
  assert.deepEqual(first.slice(0, 2), HOOKS.slice(0, 2));
  assert.equal(first[2].next, text.lastIndexOf("\n") + 1, "a line without its newline waits for the next read");
  assert.deepEqual(first[2].status, STATUS);
  assert.equal(read(first[2].next).length, 1);
  assert.throws(() => execFileSync(process.execPath, [program("session"), "relay", root, "0"], { stdio: "pipe" }), /relay needs the absolute folder/);
});

// Replays the recorded session in the mock window and stops at the first entry after a submit that test accepts.
async function playTo(window, prompt, test) {
  for (;;) {
    const text = await window.toPrompt();
    assert.notEqual(text, null, `the recording has no line ${prompt}`);
    if (text.startsWith(prompt)) return window.submitUntil(text, test);
    await window.submit(text);
  }
}

const relayedHook = (event) => (entry) => entry.op === "append" && entry.path.endsWith("/hooks.jsonl") && entry.text.includes(`"hook_event_name":"${event}"`);

test("the row of the recorded session waits for a permission with the call, then for a question, as the relayed hooks name them", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    await playTo(window, "Use the Bash tool", relayedHook("PermissionRequest"));
    assert.equal(window.row().state, "waiting");
    assert.equal(window.row().wait, "permission");
    assert.equal(window.row().subtitle, "Bash: touch relay.txt");
    const { time, ...wait } = window.meta().wait;
    assert.deepEqual(wait, { kind: "permission", tool: "Bash", message: "Bash: touch relay.txt" });
    assert.ok(!Number.isNaN(Date.parse(time)));
    await playTo(window, "Use the AskUserQuestion", relayedHook("PermissionRequest"));
    assert.equal(window.row().wait, "question");
    assert.equal(window.row().subtitle, window.meta().wait.message.split("\n")[0]);
    assert.equal(window.meta().wait.tool, "AskUserQuestion");
  } finally {
    window.close();
  }
});

test("the meta values of the recorded session hold the model, the effort, the context window, the cost and the rate limits of its status line", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    let text;
    let meta = null;
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      meta = window.meta();
    }
    assert.equal(meta.wait, null, "the end of the turn ends the wait");
    assert.deepEqual(meta.status.model, { id: STATUS.model.id, name: STATUS.model.display_name });
    assert.equal(meta.status.effort, STATUS.effort.level);
    assert.equal(meta.status.contextWindow.size, STATUS.context_window.context_window_size);
    assert.equal(meta.status.contextWindow.usedPercentage, STATUS.context_window.used_percentage);
    assert.equal(meta.status.cost.usd, STATUS.cost.total_cost_usd);
    assert.deepEqual(meta.status.rateLimits.windows.map((window) => window.name), Object.keys(STATUS.rate_limits));
    assert.equal(meta.status.version, STATUS.version);
  } finally {
    window.close();
  }
});
