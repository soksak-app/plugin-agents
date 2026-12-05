#!/usr/bin/env node
// Records the timeline of a real session of an agent CLI (docs/spec/sessions.md#mock): it runs the CLI in a terminal of its own in a new
// project folder, types the steps of a scenario, and writes each change that the session makes to the files of its home and of its task
// folder, in the order and at the time it happens:
//   node test/mock/record/record.mjs <scenario.json> <timeline.jsonl>
// The scenario names the agent: {agent: {program, home, ignored, answers}, steps}. program is the path of the CLI, home its home folder
// relative to the home of the person (.claude, .codex), ignored a pattern of the paths of the home that hold no state of a session, and
// answers a list of {pattern, keys} that answer the questions of the CLI that a scenario does not test, such as the trust of the folder.
// A line of the timeline is {t, path, op, ...}: t is milliseconds from the start, path is relative to the root it is under (home:, tasks:
// or project:), and op is mkdir, create, append (with the appended lines), write (with the new text of a small file), truncate or remove.
// A step of the scenario is {type: "text", text} to type a line and Enter, {type: "keys", keys} to type keys, {type: "sleep", ms}, {type: "exit"} to end the process, and
// {type: "start", args} to start the CLI again in the same folder, and {type: "idle"} to wait until the program reports the end of a turn after working.
// The reports of the Program Status Protocol are written as {op: "program", pid, record}.
// With agent.relay true, each start also gets the status line and the hooks of the relay of the plugin (bin/relay.mjs) through --settings,
// with SOKSAK_CONFIG_DIR set as inside soksak, so the relay records its input in the home as it does for a session of soksak; the timeline
// names the arguments of the scenario without the added settings.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, statSync, watch, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { withRelayHooks } from "../../../bin/relay.mjs";

const [scenarioPath, timelinePath] = process.argv.slice(2);
const scenario = JSON.parse((await import("node:fs")).readFileSync(scenarioPath, "utf8"));
const agent = scenario.agent;
const home = join(homedir(), agent.home);
const project = realpathSync(mkdtempSync(join(tmpdir(), "mock-session-")));
// A CLI may keep the output of background tasks under /tmp; agent.tasks is the start of their paths there, with {uid} and {project} for
// the user identifier and the project folder with each character other than a letter or a digit as "-", such as Claude Code's
// claude-{uid}/{project}.
const tasks = realpathSync("/tmp");
const start = Date.now();
writeFileSync(timelinePath, "");

// The paths that hold no state of a session.
const IGNORED = new RegExp(agent.ignored, "u");
const sizes = new Map();
const texts = new Map();
const kinds = new Map();
let pending = Promise.resolve();

function root(path) {
  if (path.startsWith(`${project}/`) || path === project) return `project:${relative(project, path)}`;
  if (path.startsWith(`${home}/`)) return `home:${relative(home, path)}`;
  return `tasks:${relative(tasks, path)}`;
}

function write(entry) {
  appendFileSync(timelinePath, `${JSON.stringify({ t: Date.now() - start, ...entry })}\n`);
}

function readRange(path, from, to) {
  const length = to - from;
  const buffer = Buffer.alloc(length);
  const handle = openSync(path, "r");
  try {
    readSync(handle, buffer, 0, length, from);
  } finally {
    closeSync(handle);
  }
  return buffer.toString("utf8");
}

function observe(path) {
  const name = root(path);
  if (!existsSync(path)) {
    live.delete(path);
    if (kinds.has(path)) {
      kinds.delete(path);
      sizes.delete(path);
      write({ path: name, op: "remove" });
    }
    return;
  }
  const info = statSync(path);
  if (info.isDirectory()) {
    if (!kinds.has(path)) {
      kinds.set(path, "folder");
      write({ path: name, op: "mkdir" });
    }
    return;
  }
  const before = sizes.get(path);
  // A small file that is not a session file is written again whole, often with the same size, so its text is compared.
  if (!path.endsWith(".jsonl") && info.size <= 256 * 1024) {
    const text = readRange(path, 0, info.size);
    if (texts.get(path) === text && kinds.has(path)) return;
    texts.set(path, text);
  } else if (before === info.size && kinds.has(path)) return;
  live.add(path);
  const created = !kinds.has(path);
  kinds.set(path, "file");
  sizes.set(path, info.size);
  if (created) write({ path: name, op: "create", mode: info.mode & 0o777 });
  if (path.endsWith(".jsonl") && before !== undefined && info.size > before) {
    write({ path: name, op: "append", text: readRange(path, before, info.size) });
  } else if (path.endsWith(".jsonl") && before === undefined) {
    if (info.size > 0) write({ path: name, op: "append", text: readRange(path, 0, info.size) });
  } else if (before !== undefined && info.size < before && path.endsWith(".jsonl")) {
    write({ path: name, op: "truncate", text: readRange(path, 0, info.size) });
  } else if (info.size <= 256 * 1024 && !readRange(path, 0, info.size).includes("\u0000")) {
    write({ path: name, op: "write", text: readRange(path, 0, info.size) });
  } else {
    write({ path: name, op: "write", size: info.size });
  }
}

// A CLI that keeps a file open while it appends, such as Codex with its rollout, is not reported by the watcher at each write, so every file
// that the recording saw made or changed is also read again every 100 ms.
const live = new Set();
setInterval(() => {
  for (const path of live) pending = pending.then(() => observe(path)).catch((error) => write({ path: root(path), op: "error", text: String(error) }));
}, 100).unref();

function track(base, filter) {
  watch(base, { recursive: true }, (_, file) => {
    if (file === null) return;
    const path = join(base, file.toString());
    if (!filter(relative(base, path))) return;
    pending = pending.then(() => observe(path)).catch((error) => write({ path: root(path), op: "error", text: String(error) }));
  });
}

// The files that exist before the session are its baseline; only their later changes are recorded.
function baseline(base, filter) {
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (!filter(relative(base, path))) continue;
      if (entry.isDirectory()) {
        kinds.set(path, "folder");
        walk(path);
      } else if (entry.isFile()) {
        kinds.set(path, "file");
        sizes.set(path, statSync(path).size);
      }
    }
  };
  walk(base);
}

const homeFilter = (path) => !IGNORED.test(path);
const slug = (path) => path.replaceAll(/[^A-Za-z0-9]/gu, "-");
const taskStart = (agent.tasks ?? "").replaceAll("{uid}", String(process.getuid())).replaceAll("{project}", slug(project));
const taskFilter = (path) => taskStart !== "" && (path.startsWith(taskStart) || taskStart.startsWith(`${path}/`));
baseline(home, homeFilter);
track(home, homeFilter);
track(tasks, taskFilter);
track(project, () => true);
write({ op: "begin", project, home, version: scenario.version ?? null });

let child = null;
let screen = "";
let programState = null;

// The settings of the relay for a start of the CLI.
const relaySettings = () => JSON.stringify({
  statusLine: { type: "command", command: JSON.stringify(fileURLToPath(new URL("../../../bin/statusline.mjs", import.meta.url))) },
  hooks: withRelayHooks({}),
});

function launch(args) {
  const added = agent.relay === true ? ["--settings", relaySettings()] : [];
  // pty.py gives the CLI a terminal; its input is typed through the pipe.
  child = spawn("python3", ["-I", new URL("./pty.py", import.meta.url).pathname, "120", "40", agent.program.replace(/^~/u, homedir()), ...args, ...added], {
    cwd: project,
    // The variables of an agent session that runs the recorder mark the CLI as its child, which then saves no transcript; they are left out.
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|CODEX_(?!HOME$)|SOKSAK_)/u.test(name))),
      ...(agent.relay === true ? { SOKSAK_CONFIG_DIR: "/mock/soksak" } : {}),
      COLUMNS: "120", LINES: "40", TERM: "xterm-256color",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    // The reports of the Program Status Protocol are the program state that the terminal gives core.grid.
    for (const found of text.matchAll(/\u001b\]7501;([^?\u0007\u001b][^\u0007\u001b]*)(?:\u0007|\u001b\\)/gu)) {
      const record = Object.fromEntries(found[1].split(":").map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
      write({ op: "program", pid: child.pid, record });
      if (typeof record.state === "string") programState = record.state;
    }
    screen = (screen + text).slice(-20000);
    appendFileSync(`${timelinePath}.screen`, chunk);
  });
  // pty.py writes the process identifier of the CLI first on its standard error.
  child.stderr.once("data", (chunk) => {
    const found = /^pid (\d+)/u.exec(chunk.toString("utf8"));
    write({ op: "process", pid: found === null ? null : Number(found[1]), args });
  });
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Answers the questions of the CLI: an answer of the scenario whose pattern the screen shows, else Enter, the first choice, while the program
// reports blocked.
async function answerQuestions() {
  const plain = screen.replace(/\u001b\[[0-9;?<>]*[A-Za-z~]/gu, " ").replace(/\u001b\][^\u0007]*\u0007/gu, "").replace(/ +/gu, " ").slice(-3000);
  let keys = null;
  for (const answer of agent.answers ?? []) {
    if (new RegExp(answer.pattern, "u").test(plain)) {
      keys = answer.keys;
      break;
    }
  }
  if (keys === null && programState === "blocked") keys = "\r";
  else if (/Do you want to (proceed|make this edit|create)/u.test(plain) && /Esc to cancel/u.test(plain)) keys = "\r";
  if (keys === null) return;
  if (programState === "blocked") programState = "answered";
  // The question takes keys only after it has drawn itself and finished its terminal queries.
  await sleep(2500);
  screen = "";
  // Each key is typed apart, as a person types it; keys that arrive together are read as one sequence.
  for (const key of keys.match(/\u001b\[[A-D]|./gsu)) {
    child.stdin.write(key);
    await sleep(1500);
  }
  write({ op: "answer", keys });
  await sleep(1500);
}

for (const step of scenario.steps) {
  write({ op: "step", step });
  if (step.type === "start") {
    launch(step.args ?? []);
    const until = Date.now() + (step.ms ?? 4000);
    while (Date.now() < until) {
      await answerQuestions();
      await sleep(300);
    }
  } else if (step.type === "text") {
    await answerQuestions();
    // A line is typed only while the screen shows no question: a question that no answer of the scenario knows stops the recording, so
    // no typed key chooses for the person, such as an update of the CLI.
    const plain = screen.replace(/\u001b\[[0-9;?<>]*[A-Za-z~]/gu, " ").replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/gu, "").replace(/\s+/gu, " ").slice(-1500);
    if (/(enter|Enter) (to )?(confirm|continue)|esc (to )?(skip|cancel)/u.test(plain) && programState !== "working") {
      write({ op: "stopped", reason: "unknown question", screen: plain });
      child.kill("SIGKILL");
      process.exit(2);
    }
    child.stdin.write(step.text);
    await sleep(300);
    child.stdin.write("\r");
  } else if (step.type === "idle") {
    // Waits until the program reports done, error or idle after it has reported working, as a person waits for the end of a turn.
    const until = Date.now() + (step.timeout ?? 180000);
    let worked = false;
    while (Date.now() < until) {
      await answerQuestions();
      if (programState === "working") worked = true;
      // A turn ends at done, at error when it failed, or at idle when the program reports neither.
      if (worked && (programState === "done" || programState === "error" || programState === "idle")) break;
      await sleep(300);
    }
    await sleep(step.ms ?? 1500);
    write({ op: "idled", state: programState });
  } else if (step.type === "keys") {
    child.stdin.write(step.keys);
  } else if (step.type === "sleep") {
    const until = Date.now() + step.ms;
    while (Date.now() < until) {
      await answerQuestions();
      await sleep(500);
    }
  } else if (step.type === "exit") {
    // The command is typed, then Enter after a pause, as a person types it; keys that arrive together read as a paste.
    child.stdin.write((agent.exit ?? "/exit").replace(/\r$/u, ""));
    await sleep(500);
    child.stdin.write("\r");
    await new Promise((done) => child.on("close", done));
  }
}
await sleep(3000);
await pending;
write({ op: "end" });
process.exit(0);
