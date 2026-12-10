// Checks the soul sessions of the definitions section (A74): the command agents.session.start opens the session of a definition, or of the
// leader of a group, and sends the message as its first input; the status agents.session.status reads running while core lists the session
// and ended after it does not. The rules are those of ui/soul-session.js; the core call is a recording function that answers the declared
// shapes (docs/spec/definitions.md#soul-sessions).
import assert from "node:assert/strict";
import test from "node:test";
import { endSoulSession, launchDefinition, resumeSoulSession, sendNowSoulSession, sendSoulSession, sessionStatus, startSoulSession } from "../ui/soul-session.js";
import { INTERFACES, programInput } from "../ui/accounts.js";

const ACCOUNT_FOLDER = "/config/plugin-data/agents/accounts";
const ACCOUNTS = [{ id: "claude-main", kind: "claude" }];
const SIZE = { width: 320, height: 640, scale: 2 };
const ISOLATION = ["--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}'];
const HOME_VARIABLE = `CLAUDE_CONFIG_DIR=${ACCOUNT_FOLDER}/claude-main`;
// The input of each CLI in the table of CLI interfaces (A189, docs/spec/definitions.md#cli-interfaces).
const CLAUDE_INPUT = { steer: "\r", sendNow: "\u0018\u0013" };
const CODEX_INPUT = { steer: "\r", sendNow: "\r" };
const DEFINITIONS = {
  reviewer: { name: "Reviewer", account: "claude-main", plugin: "terminal", role: "reviewer", cwd: "/work/project" },
  planner: { name: "Planner", account: "claude-main", plugin: "other-terminal", role: "planner", cwd: "/work/project" },
  stray: { name: "Stray", account: "claude-main", plugin: "terminal", role: "stray", cwd: "/work/project" },
};
const GROUPS = {
  alpha: { name: "Alpha", members: ["reviewer", "planner"], leader: "reviewer" },
  empty: { name: "Empty", members: [], leader: null },
};
const DATA = {
  groups: GROUPS,
  definitions: DEFINITIONS,
  accounts: ACCOUNTS,
  accountFolder: ACCOUNT_FOLDER,
  terminals: ["terminal"],
  project: "/work/project",
  size: SIZE,
  // The preparation of the home that each start runs before its session opens (docs/spec/definitions.md#home-preparation).
  prepare: async () => {},
};

// A call function that records each core command and answers with reply(name, params).
function recorder(reply = () => null) {
  const calls = [];
  const call = async (name, params) => {
    calls.push({ name, params });
    return reply(name, params);
  };
  return { call, calls };
}

const opened = (session = "s-1") => (name) => (name === "core.session.open" ? { session } : {});

test("agents.session.start with a definition opens its session with the input of claude and sends the message as its first input", async () => {
  const { call, calls } = recorder(opened());
  const result = await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Review the plan" }, DATA);
  assert.deepEqual(result, { session: "s-1" });
  assert.deepEqual(calls, [
    {
      name: "core.session.open",
      params: {
        plugin: "terminal",
        params: { program: "env", args: [`CLAUDE_CONFIG_DIR=${ACCOUNT_FOLDER}/claude-main`, "claude"], role: "reviewer", directory: "/work/project" },
        size: SIZE,
        env: [],
        deferred: true,
        input: CLAUDE_INPUT,
      },
    },
    { name: "core.session.start", params: { session: "s-1" } },
    { name: "core.session.send", params: { session: "s-1", text: "Review the plan" } },
  ]);
});

test("agents.session.start without a definition opens the session of the leader of the group", async () => {
  const { call, calls } = recorder(opened());
  await startSoulSession(call, { group: "alpha", project: "/work/project", message: "Start" }, DATA);
  assert.equal(calls[0].name, "core.session.open");
  assert.equal(calls[0].params.params.role, "reviewer");
});

test("agents.session.start refuses an unknown group with the text of the rule and opens no session", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "missing", project: "/work/project", message: "Start" }, DATA), /group missing is not defined/);
  assert.deepEqual(calls, []);
});

test("agents.session.start refuses a group with no leader, a definition outside the group and a definition that is not stored", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "empty", project: "/work/project", message: "Start" }, DATA), /group empty has no leader/);
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "stray", project: "/work/project", message: "Start" }, DATA), /role stray is not a member of group alpha/);
  const orphan = { ...DATA, groups: { alpha: { name: "Alpha", members: ["ghost"], leader: "ghost" } } };
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "Start" }, orphan), /definition ghost is not defined/);
  assert.deepEqual(calls, []);
});

test("agents.session.start refuses a plugin that is not a terminal plugin, before any session opens", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "planner", project: "/work/project", message: "Start" }, DATA), /plugin other-terminal is not a terminal plugin/);
  assert.deepEqual(calls, []);
});

test("agents.session.start refuses a project other than the project of its page, and a message with CR or LF, before any session opens", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/elsewhere", message: "Start" }, DATA), /project \/elsewhere is not the project of this page/);
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "one\ntwo" }, DATA), /message must not contain CR or LF/);
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "one\rtwo" }, DATA), /message must not contain CR or LF/);
  assert.deepEqual(calls, []);
});

test("agents.session.start ends the session when its message is refused, and fails with the refusal text", async () => {
  const { call, calls } = recorder((name) => {
    if (name === "core.session.send") throw new Error("session s-2 is not open");
    return name === "core.session.open" ? { session: "s-2" } : {};
  });
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "Start" }, DATA), /session s-2 is not open; session s-2 ended/);
  assert.deepEqual(calls.map((entry) => entry.name), ["core.session.open", "core.session.start", "core.session.send", "core.session.end"]);
  assert.deepEqual(calls[3].params, { session: "s-2" });
});

test("agents.session.start refuses a session reply that names no session", async () => {
  const { call } = recorder(() => ({}));
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "Start" }, DATA), /core.session.open reply has no session/);
});

test("agents.session.start refuses a size that is not positive, before any session opens", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "alpha", project: "/work/project", message: "Start" }, { ...DATA, size: { width: 0, height: 640, scale: 2 } }), /size width, height and scale must be positive numbers/);
  assert.deepEqual(calls, []);
});

test("agents.session.status reads running while core lists the session and ended after it no longer does", () => {
  assert.deepEqual(sessionStatus(["s-1"], [{ session: "s-1", plugin: "terminal" }]), [{ session: "s-1", state: "running" }]);
  assert.deepEqual(sessionStatus(["s-1"], []), [{ session: "s-1", state: "ended" }]);
});

test("agents.session.status holds one entry per started session in the order of the start, and [] before any start", () => {
  const open = [{ session: "s-2", plugin: "terminal" }];
  assert.deepEqual(sessionStatus(["s-1", "s-2"], open), [{ session: "s-1", state: "ended" }, { session: "s-2", state: "running" }]);
  assert.deepEqual(sessionStatus([], open), []);
});

test("agents.session.status refuses a value of core.sessions that is not a list", () => {
  assert.throws(() => sessionStatus(["s-1"], null), /core.sessions is not a list/);
});

test("agents.session.end ends a session that the page started with core.session.end", async () => {
  const { call, calls } = recorder();
  assert.equal(await endSoulSession(call, { session: "s-1" }, ["s-1"]), null);
  assert.deepEqual(calls, [{ name: "core.session.end", params: { session: "s-1" } }]);
});

test("agents.session.end refuses a session that the page did not start, and ends none", async () => {
  const { call, calls } = recorder();
  await assert.rejects(endSoulSession(call, { session: "s-9" }, ["s-1"]), /session s-9 was not started by agents/);
  assert.deepEqual(calls, []);
});

// A85: agents.session.send sends a text to a session that the page started, so a maker surface sends a later message to its soul.
test("agents.session.send sends the text to a session that the page started with core.session.send", async () => {
  const { call, calls } = recorder();
  assert.equal(await sendSoulSession(call, { session: "s-1", text: "make the cat jump higher" }, ["s-1"]), null);
  assert.deepEqual(calls, [{ name: "core.session.send", params: { session: "s-1", text: "make the cat jump higher" } }]);
});

test("agents.session.send refuses a session that the page did not start, a text that is not a text and a text with CR or LF, and submits nothing", async () => {
  const { call, calls } = recorder();
  await assert.rejects(sendSoulSession(call, { session: "s-9", text: "hi" }, ["s-1"]), /session s-9 was not started by agents/);
  await assert.rejects(sendSoulSession(call, { session: "s-1", text: 3 }, ["s-1"]), /text must be a text/);
  await assert.rejects(sendSoulSession(call, { session: "s-1", text: "one\ntwo" }, ["s-1"]), /text must not contain CR or LF/);
  assert.deepEqual(calls, []);
});

test("agents.session.sendnow sends the text to a session that the page started with core.session.sendnow", async () => {
  const { call, calls } = recorder();
  assert.equal(await sendNowSoulSession(call, { session: "s-1", text: "make the cat jump higher" }, ["s-1"]), null);
  assert.deepEqual(calls, [{ name: "core.session.sendnow", params: { session: "s-1", text: "make the cat jump higher" } }]);
});

test("agents.session.sendnow refuses a session that the page did not start, a text that is not a text and a text with CR or LF, and sends nothing", async () => {
  const { call, calls } = recorder();
  await assert.rejects(sendNowSoulSession(call, { session: "s-9", text: "hi" }, ["s-1"]), /session s-9 was not started by agents/);
  await assert.rejects(sendNowSoulSession(call, { session: "s-1", text: 3 }, ["s-1"]), /text must be a text/);
  await assert.rejects(sendNowSoulSession(call, { session: "s-1", text: "one\ntwo" }, ["s-1"]), /text must not contain CR or LF/);
  assert.deepEqual(calls, []);
});

test("agents.session.sendnow passes through a no-sendNow refusal from core unchanged", async () => {
  const refusal = new Error("session s-1 declares no sendNow input");
  const { call, calls } = recorder((name) => {
    if (name === "core.session.sendnow") throw refusal;
  });
  await assert.rejects(sendNowSoulSession(call, { session: "s-1", text: "make the cat jump higher" }, ["s-1"]), (error) => error === refusal && error.message === "session s-1 declares no sendNow input");
  assert.deepEqual(calls, [{ name: "core.session.sendnow", params: { session: "s-1", text: "make the cat jump higher" } }]);
});

test("agents.session.start accepts isolation and directory as its first two options, adding isolation arguments and using the requested directory", async () => {
  const { call, calls } = recorder(opened());
  const result = await startSoulSession(call, {
    group: "alpha", definition: "reviewer", project: "/work/project", isolation: true, directory: "/work/member-tree",
  }, DATA);
  assert.deepEqual(result, { session: "s-1" });
  assert.deepEqual(calls[0].params.params, {
    program: "env",
    args: [HOME_VARIABLE, "claude", "--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}'],
    role: "reviewer",
    directory: "/work/member-tree",
  });
  assert.deepEqual(calls[0].params.input, CLAUDE_INPUT);
});

test("agents.session.start refuses a directory that is not a non-empty absolute path before opening a session", async () => {
  const { call, calls } = recorder(opened());
  for (const directory of ["", "relative/path", 3]) {
    await assert.rejects(startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", directory }, DATA), /directory must be an absolute path/);
  }
  assert.deepEqual(calls, []);
});

test("agents.session.start refuses an invalid isolation before resolving the group or preparing its home", async () => {
  const prepared = [];
  const { call, calls } = recorder(opened());
  const data = { ...DATA, prepare: async (...args) => prepared.push(args) };
  await assert.rejects(startSoulSession(call, { group: "missing", definition: "reviewer", project: "/work/project", isolation: "yes" }, data), /isolation must be a boolean/);
  assert.deepEqual(prepared, []);
  assert.deepEqual(calls, []);
});

test("agents.session.start refuses an isolation value that is not a boolean before opening a session", async () => {
  const { call, calls } = recorder(opened());
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", isolation: "yes" }, DATA), /isolation must be a boolean/);
  assert.deepEqual(calls, []);
});

// The start options (A82, docs/spec/definitions.md#soul-sessions): the arguments of the session are the resolution's arguments, then the
// isolation of claude, the accept-all flag, --agent and the resume arguments, in that order.
const startedArgs = async (options) => {
  const { call, calls } = recorder(opened());
  await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", ...options }, DATA);
  return calls[0].params.params.args;
};

test("agents.session.start adds the accept-all flag of claude when acceptAll is true, unless the arguments already hold it", async () => {
  assert.deepEqual(await startedArgs({ message: "Start", acceptAll: true }), [HOME_VARIABLE, "claude", "--dangerously-skip-permissions"]);
  const { call, calls } = recorder(opened());
  await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Start", acceptAll: false }, DATA);
  assert.deepEqual(calls[0].params.params.args, [HOME_VARIABLE, "claude"]);
});

test("agents.session.start adds --agent with the name and then the resume arguments", async () => {
  assert.deepEqual(await startedArgs({ message: "Start", agent: "reviewer-x", resume: ["--resume", "s-42"] }), [HOME_VARIABLE, "claude", "--agent", "reviewer-x", "--resume", "s-42"]);
});

test("agents.session.start without message opens the session and submits nothing", async () => {
  const { call, calls } = recorder(opened());
  assert.deepEqual(await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project" }, DATA), { session: "s-1" });
  assert.deepEqual(calls.map((entry) => entry.name), ["core.session.open", "core.session.start"]);
});

test("agents.session.start refuses acceptAll, agent, resume and message values of another form, before any session opens", async () => {
  const { call, calls } = recorder(opened());
  const base = { group: "alpha", definition: "reviewer", project: "/work/project", message: "Start" };
  await assert.rejects(startSoulSession(call, { ...base, acceptAll: "yes" }, DATA), /acceptAll must be a boolean/);
  await assert.rejects(startSoulSession(call, { ...base, agent: "" }, DATA), /agent must be a non-empty text/);
  await assert.rejects(startSoulSession(call, { ...base, resume: "--resume" }, DATA), /resume must be a list of texts/);
  await assert.rejects(startSoulSession(call, { ...base, message: 7 }, DATA), /message must be a text/);
  assert.deepEqual(calls, []);
});

test("codex runs without its daemon and gets no isolation arguments, and acceptAll adds --yolo unless --dangerously-bypass-approvals-and-sandbox is held", async () => {
  const codex = { ...DATA, accounts: [{ id: "codex-main", kind: "codex" }], definitions: { ...DATA.definitions, reviewer: { ...DATA.definitions.reviewer, account: "codex-main" } } };
  const { call, calls } = recorder(opened());
  await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Start", acceptAll: true }, codex);
  assert.deepEqual(calls[0].params.params.args, [`CODEX_HOME=${ACCOUNT_FOLDER}/codex-main`, "codex", "--no-daemon", "--yolo"]);
  // The resume of a codex soul session runs without the daemon as well.
  const resumed = recorder(opened("s-2"));
  const launches = new Map([["s-1", { group: "alpha", definition: "reviewer", project: "/work/project" }]]);
  await resumeSoulSession(resumed.call, { session: "s-1", kind: "codex", conversation: "thread-1" }, launches, codex);
  assert.deepEqual(resumed.calls[0].params.params.args, [`CODEX_HOME=${ACCOUNT_FOLDER}/codex-main`, "codex", "--no-daemon", "resume", "thread-1"]);
  // A189: each open of a codex session passes the input of codex.
  assert.deepEqual(calls[0].params.input, CODEX_INPUT);
  assert.deepEqual(resumed.calls[0].params.input, CODEX_INPUT);
});

// A82-1 (docs/spec/definitions.md#soul-sessions): a soul session carries no isolation arguments, because isolation is a room policy that
// the room asks for with the isolation option of agents.definition.launch.
test("agents.session.start opens a soul session of claude with no isolation arguments", async () => {
  assert.deepEqual(await startedArgs({ message: "Start" }), [HOME_VARIABLE, "claude"]);
});

test("agents.definition.launch returns the plugin, the params, the working folder and the input of the definition", async () => {
  const launch = await launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project" });
  assert.deepEqual(launch, {
    plugin: "terminal",
    params: { program: "env", args: [HOME_VARIABLE, "claude"], role: "reviewer", directory: "/work/project" },
    cwd: "/work/project",
    input: CLAUDE_INPUT,
  });
});

// A189 (docs/spec/definitions.md#cli-interfaces): the input of a launch is the input of the CLI of the account in the table of CLI
// interfaces, which the room passes to its own core.session.open.
test("agents.definition.launch returns the input of codex for a definition of a codex account", async () => {
  const codex = { ...DATA, accounts: [{ id: "codex-main", kind: "codex" }], definitions: { ...DATA.definitions, reviewer: { ...DATA.definitions.reviewer, account: "codex-main" } } };
  const launch = await launchDefinition(codex, { group: "alpha", definition: "reviewer", project: "/work/project" });
  assert.deepEqual(launch.input, CODEX_INPUT);
});

test("the table of CLI interfaces gives the input of a program by its base name, and none for a program without an entry", () => {
  assert.deepEqual(programInput("claude"), CLAUDE_INPUT);
  assert.deepEqual(programInput("codex"), CODEX_INPUT);
  assert.deepEqual(programInput("/usr/local/bin/codex"), CODEX_INPUT);
  assert.equal(programInput("gemini"), undefined);
  assert.equal(programInput("env"), undefined);
  // A caller that changes the answer leaves the table as it is.
  programInput("claude").steer = "x";
  assert.deepEqual(programInput("claude"), CLAUDE_INPUT);
  assert.deepEqual(Object.keys(INTERFACES).sort(), ["claude", "codex"]);
});

test("agents.definition.launch adds the isolation arguments of claude only when isolation is true", async () => {
  const launch = await launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project", isolation: true });
  assert.deepEqual(launch.params.args, [HOME_VARIABLE, "claude", ...ISOLATION]);
  const plain = await launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project", isolation: false });
  assert.deepEqual(plain.params.args, [HOME_VARIABLE, "claude"]);
});

test("agents.definition.launch refuses an isolation that is not a boolean", async () => {
  await assert.rejects(async () => launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project", isolation: "yes" }), /isolation must be a boolean/);
});

// A82-2 (docs/spec/definitions.md#soul-sessions): directory, an absolute folder, replaces the working folder of the definition in the
// session parameters and in cwd; without it the working folder of the definition is used.
test("agents.definition.launch takes directory as the working folder of the session in params and cwd", async () => {
  const launch = await launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project", directory: "/work/member-tree" });
  assert.equal(launch.params.directory, "/work/member-tree");
  assert.equal(launch.cwd, "/work/member-tree");
});

test("agents.definition.launch without directory keeps the working folder of the definition", async () => {
  const launch = await launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project" });
  assert.equal(launch.params.directory, "/work/project");
  assert.equal(launch.cwd, "/work/project");
});

test("agents.definition.launch refuses a directory that is not an absolute path", async () => {
  for (const directory of ["work/member-tree", "", 7]) {
    await assert.rejects(async () => launchDefinition(DATA, { group: "alpha", definition: "reviewer", project: "/work/project", directory }), /directory must be an absolute path/);
  }
});

// A45 (docs/spec/definitions.md#home-preparation): the launch of a definition prepares the home of its account before it answers, and a
// failed preparation refuses the start, so no session opens with a home that the person's settings did not reach.
test("agents.definition.launch prepares the home of the account of the definition before it answers", async () => {
  const prepared = [];
  await launchDefinition({ ...DATA, prepare: async (kind, home, folder) => { prepared.push([kind, home, folder]); } },
    { group: "alpha", definition: "reviewer", project: "/work/project" });
  assert.deepEqual(prepared, [["claude", `${ACCOUNT_FOLDER}/claude-main`, "/work/project"]]);
});

test("agents.session.start refuses the start, with the text of the preparation, when the home cannot be prepared, and opens no session", async () => {
  const { call, calls } = recorder(opened());
  const failing = { ...DATA, prepare: async () => { throw new Error("home-prepare exited with 1: HOME is not an absolute folder"); } };
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Start" }, failing),
    /home-prepare exited with 1: HOME is not an absolute folder/);
  assert.deepEqual(calls, []);
});

// A87 (docs/spec/definitions.md#secrets): a member launch reads each secret variable from core, opens the session deferred with the values
// in env only, and starts it. No other request, and no error text, carries a value.
test("a member launch with a secret variable opens deferred with the value in env and then starts the session", async () => {
  const SECRET = "sk-test-a87-value";
  const launch = { args: [], env: {}, secrets: { MOAI_KEY: { plugin: "moai-plugin", key: "api-key" } } };
  const data = { ...DATA, definitions: { ...DEFINITIONS, reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } } };
  const { call, calls } = recorder((name) => {
    if (name === "core.settings.secret.read") return { value: SECRET };
    if (name === "core.session.open") return { session: "s-1" };
    return {};
  });
  const result = await startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Review the plan" }, data);
  assert.deepEqual(result, { session: "s-1" });
  assert.deepEqual(calls, [
    { name: "core.settings.secret.read", params: { plugin: "moai-plugin", key: "api-key" } },
    {
      name: "core.session.open",
      params: {
        plugin: "terminal",
        params: { program: "env", args: [`CLAUDE_CONFIG_DIR=${ACCOUNT_FOLDER}/claude-main`, "claude"], role: "reviewer", directory: "/work/project" },
        size: SIZE,
        env: [{ name: "MOAI_KEY", value: SECRET }],
        deferred: true,
        input: CLAUDE_INPUT,
      },
    },
    { name: "core.session.start", params: { session: "s-1" } },
    { name: "core.session.send", params: { session: "s-1", text: "Review the plan" } },
  ]);
  const others = calls.filter((entry) => entry.name !== "core.session.open").map((entry) => JSON.stringify(entry.params));
  assert.equal(others.some((text) => text.includes(SECRET)), false);
  assert.equal(JSON.stringify(calls[1].params.params).includes(SECRET), false);
});

test("a member launch whose secret has no stored value refuses the start and opens no session", async () => {
  const launch = { args: [], env: {}, secrets: { MOAI_KEY: { plugin: "moai-plugin", key: "api-key" } } };
  const data = { ...DATA, definitions: { ...DEFINITIONS, reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } } };
  const { call, calls } = recorder((name) => (name === "core.settings.secret.read" ? { value: null } : {}));
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project" }, data),
    /secret moai-plugin\.api-key has no stored value/);
  assert.deepEqual(calls.map((entry) => entry.name), ["core.settings.secret.read"]);
});

test("a deferred session whose start is refused ends with that session, and the refusal names no secret value", async () => {
  const SECRET = "sk-test-a87-refused";
  const launch = { args: [], env: {}, secrets: { MOAI_KEY: { plugin: "moai-plugin", key: "api-key" } } };
  const data = { ...DATA, definitions: { ...DEFINITIONS, reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } } };
  const { call, calls } = recorder((name) => {
    if (name === "core.settings.secret.read") return { value: SECRET };
    if (name === "core.session.open") return { session: "s-3" };
    if (name === "core.session.start") throw new Error("session s-3 has no process to start");
    return {};
  });
  await assert.rejects(startSoulSession(call, { group: "alpha", definition: "reviewer", project: "/work/project", message: "Start" }, data),
    /session s-3 did not start: session s-3 has no process to start; session s-3 ended/);
  assert.deepEqual(calls.map((entry) => entry.name), ["core.settings.secret.read", "core.session.open", "core.session.start", "core.session.end"]);
  assert.equal(JSON.stringify(calls).includes(SECRET) && calls.filter((entry) => entry.name !== "core.session.open" && entry.name !== "core.settings.secret.read")
    .some((entry) => JSON.stringify(entry.params).includes(SECRET)), false);
});

// A soul session whose agent ended starts again as a new session of its definition with the resume arguments of its conversation, so the
// tab that showed it shows the resumed conversation (docs/spec/definitions.md#soul-sessions).
test("a soul session that ended starts again with the options of its start and the resume arguments of the conversation", async () => {
  const { call, calls } = recorder(opened("s-2"));
  const launches = new Map([["s-1", { group: "alpha", definition: "reviewer", project: "/work/project", acceptAll: true, agent: undefined }]]);
  const conversation = "0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab";
  assert.deepEqual(await resumeSoulSession(call, { session: "s-1", kind: "claude", conversation }, launches, DATA), { session: "s-2" });
  assert.deepEqual(calls.map(({ name }) => name), ["core.session.open", "core.session.start"], "no message is submitted");
  assert.deepEqual(calls[0].params.params, {
    program: "env", args: [HOME_VARIABLE, "claude", "--dangerously-skip-permissions", "--resume", conversation], role: "reviewer", directory: "/work/project",
  });
});

test("a resume of a session that the service did not start, or of a conversation of another kind, is refused before a session opens", async () => {
  const { call, calls } = recorder(opened("s-2"));
  const launches = new Map([["s-1", { group: "alpha", definition: "reviewer", project: "/work/project" }]]);
  await assert.rejects(resumeSoulSession(call, { session: "s-9", kind: "claude", conversation: "c" }, launches, DATA), /^Error: session s-9 was not started by agents$/);
  await assert.rejects(resumeSoulSession(call, { session: "s-1", kind: "codex", conversation: "c" }, launches, DATA), /^Error: session s-1 runs a claude account, not codex$/);
  await assert.rejects(resumeSoulSession(call, { session: "s-1", kind: "gemini", conversation: "c" }, launches, DATA), /cannot be resumed/);
  assert.deepEqual(calls, []);
});
