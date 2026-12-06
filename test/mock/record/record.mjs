#!/usr/bin/env node
// Records the timeline of a real session of an agent CLI (docs/spec/sessions.md#mock): it runs the CLI in a terminal of its own in a new
// project folder, types the steps of a scenario, and writes each change that the session makes to the files of its home and of its task
// folder, in the order and at the time it happens:
//   node test/mock/record/record.mjs <scenario.json> <timeline.jsonl>
// The scenario names the agent: {agent: {program, home, ignored, answers}, steps}. program is the path of the CLI, home its home folder
// relative to the home of the person (.claude, .codex), ignored a pattern of the paths of the home that hold no state of a session, and
// answers a list of {pattern, keys} that answer the questions of the CLI, such as the trust of the folder; a question that none answers
// stops the recording.
// A line of the timeline is {t, path, op, ...}: t is milliseconds from the start, path is relative to the root it is under (home:, tasks:
// or project:), and op is mkdir, create, append (with the appended lines), write (with the new text of a small file), truncate or remove.
// A step of the scenario is {type: "text", text} to type a line and Enter, {type: "keys", keys} to type keys, {type: "sleep", ms}, {type: "exit"} to end the process, and
// {type: "visit", pattern, query?, paste?} to open the address that the screen shows, as a browser does (with paste true, the address of the
// callback that it redirects to is typed into the field of the CLI with Enter instead of opened), {type: "start", args} to start the CLI again in the same folder, and {type: "idle"} to wait until the program reports the end of a turn after working.
// The reports of the Program Status Protocol are written as {op: "program", pid, record}.
// With agent.relay true, each start also gets the status line and the hooks of the relay of the plugin (bin/relay.mjs) through --settings,
// with SOKSAK_CONFIG_DIR set as inside soksak, so the relay records its input in the home as it does for a session of soksak; the timeline
// names the arguments of the scenario without the added settings.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, statSync, watch, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { withRelayHooks } from "../../../bin/relay.mjs";
import { answerOf, KEYS_LINE, showsLine } from "./answers.mjs";
import { removeTraces } from "./traces.mjs";
import xterm from "@xterm/headless";

const [scenarioPath, timelinePath] = process.argv.slice(2);
const scenario = JSON.parse((await import("node:fs")).readFileSync(scenarioPath, "utf8"));
const agent = scenario.agent;
const home = join(homedir(), agent.home);
const project = realpathSync(mkdtempSync(join(tmpdir(), "mock-session-")));
// A CLI may keep the output of background tasks under /tmp; agent.tasks is the start of their paths there, with {uid} and {project} for
// the user identifier and the project folder with each character other than a letter or a digit as "-", such as Claude Code's
// claude-{uid}/{project}.
const tasks = realpathSync("/tmp");
// The processes of the CLI that run now, by the identifier that pty.py gives.
const running = new Set();
// The end of the recorder, whether it ends, stops or fails, ends the CLI first, so it writes nothing after, and removes the traces of the
// project folder outside the timeline (traces.mjs).
process.on("exit", () => {
  for (const pid of running) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  removeTraces({ project, person: homedir(), uid: process.getuid() });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));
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
let programState = null;
// The screen that the CLI draws, in a terminal of the size of its own: a question is read from what the screen shows now, not from the
// bytes since a key, because a CLI redraws only the cells that change.
let terminal = null;
const drawn = () => {
  if (terminal === null) return "";
  const buffer = terminal.buffer.active;
  return Array.from({ length: terminal.rows }, (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? "").join("\n").replace(/ +/gu, " ");
};
// The rows of the screen with each row that the terminal wrapped, or that follows a row filled to the last column, joined to the row above
// it, so an address keeps all its characters.
const joined = () => {
  if (terminal === null) return "";
  const buffer = terminal.buffer.active;
  const rows = [];
  let full = false;
  for (let y = 0; y < terminal.rows; y += 1) {
    const line = buffer.getLine(buffer.viewportY + y);
    const text = line?.translateToString(true) ?? "";
    // A CLI that breaks a long address itself fills each row to the last column.
    if (rows.length > 0 && (line?.isWrapped || full)) rows[rows.length - 1] += text;
    else rows.push(text);
    full = text.length === terminal.cols;
  }
  return rows.join("\n");
};
const draw = (chunk) => new Promise((done) => (terminal === null ? done() : terminal.write(chunk, done)));
let drawing = Promise.resolve();

// The settings of the relay for a start of the CLI.
const relaySettings = () => JSON.stringify({
  statusLine: { type: "command", command: JSON.stringify(fileURLToPath(new URL("../../../bin/statusline.mjs", import.meta.url))) },
  hooks: withRelayHooks({}),
});

// An argument of a start may name {mock}, the folder test/mock of the repository, such as for the MCP server of test/mock/mcp, and
// {timeline}, the timeline of the recording, such as for a log beside it.
const MOCK = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/u, "");
const BROWSER_SHIM = fileURLToPath(new URL("./browser/open", import.meta.url));
const placed = (arg) => arg.replaceAll("{mock}", MOCK).replaceAll("{timeline}", timelinePath);

function launch(given) {
  const args = given.map(placed);
  terminal = new xterm.Terminal({ cols: 120, rows: 40, allowProposedApi: true, scrollback: 0 });
  const added = agent.relay === true ? ["--settings", relaySettings()] : [];
  // pty.py gives the CLI a terminal; its input is typed through the pipe.
  const wrapper = spawn("python3", ["-I", new URL("./pty.py", import.meta.url).pathname, "120", "40", agent.program.replace(/^~/u, homedir()), ...args, ...added], {
    cwd: project,
    // The variables of an agent session that runs the recorder mark the CLI as its child, which then saves no transcript; they are left out.
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|CODEX_(?!HOME$)|SOKSAK_)/u.test(name))),
      ...(agent.relay === true ? { SOKSAK_CONFIG_DIR: "/mock/soksak" } : {}),
      // No browser of the person opens: an address that the CLI asks to open goes to the capturing browser, which writes it beside the
      // timeline, whether the CLI runs BROWSER or open from PATH.
      BROWSER: BROWSER_SHIM, BROWSER_CAPTURE_FILE: `${timelinePath}.browser`, PATH: `${dirname(BROWSER_SHIM)}:${process.env.PATH}`,
      COLUMNS: "120", LINES: "40", TERM: "xterm-256color",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child = wrapper;
  child.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    // The reports of the Program Status Protocol are the program state that the terminal gives core.grid.
    for (const found of text.matchAll(/\u001b\]7501;([^?\u0007\u001b][^\u0007\u001b]*)(?:\u0007|\u001b\\)/gu)) {
      const record = Object.fromEntries(found[1].split(":").map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
      write({ op: "program", pid: child.pid, record });
      if (typeof record.state === "string") programState = record.state;
    }
    drawing = drawing.then(() => draw(chunk));
    appendFileSync(`${timelinePath}.screen`, chunk);
  });
  // pty.py writes the process identifier of the CLI first on its standard error.
  child.stderr.once("data", (chunk) => {
    const found = /^pid (\d+)/u.exec(chunk.toString("utf8"));
    write({ op: "process", pid: found === null ? null : Number(found[1]), args: given });
    if (found !== null) {
      const pid = Number(found[1]);
      running.add(pid);
      // pty.py ends after the CLI ends.
      wrapper.on("close", () => running.delete(pid));
    }
  });
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Stops the recording at a screen that it cannot go on from, such as a question that no answer of the scenario knows.
function stop(reason, plain) {
  write({ op: "stopped", reason, screen: plain });
  child.kill("SIGKILL");
  process.exit(2);
}

// Answers a question of the CLI with the keys of the answer of the scenario whose pattern the screen shows, once the question has drawn the
// line of its keys; a drawn question that no answer knows stops the recording (answers.mjs). After the keys the screen must leave the
// question that the answer names, else the recording stops, so a question is never answered twice and the next key never reaches it.
async function answerQuestions() {
  await drawing;
  const answer = answerOf(drawn(), agent.answers, programState);
  if (answer === null) return;
  if (answer.stop !== undefined) stop(answer.stop, drawn());
  if (answer.wait === true) return;
  const { pattern } = answer;
  const keys = answer.writes === undefined ? answer.keys : answer.writes.join("");
  if (programState === "blocked") programState = "answered";
  // The question takes keys only after it has drawn itself and finished its terminal queries.
  await sleep(2500);
  if (answer.writes === undefined) {
    // Each key is typed apart, as a person types it; keys that arrive together are read as one sequence.
    for (const key of keys.match(/\u001b(?:\[[A-D]|O[P-S])|./gsu)) {
      child.stdin.write(key);
      await sleep(1500);
    }
  } else {
    // Each write is typed as one sequence, and the next one as soon as the screen drew a change after it, as a program that types into
    // the terminal and reads the screen back does.
    for (const [index, write] of answer.writes.entries()) {
      const before = drawn();
      child.stdin.write(write);
      if (index === answer.writes.length - 1) break;
      for (;;) {
        await sleep(5);
        await drawing;
        if (drawn() !== before) break;
      }
    }
    await sleep(1500);
  }
  write({ op: "answer", keys });
  const until = Date.now() + 10000;
  for (;;) {
    await sleep(300);
    await drawing;
    if (!new RegExp(pattern, "u").test(drawn())) break;
    if (Date.now() > until) stop("the question did not take the answer", drawn());
  }
  await sleep(1500);
}

// A step that types keys of the scenario goes on only while the screen shows no question, so no key of a later step reaches one.
async function noQuestion() {
  await answerQuestions();
  await drawing;
  if (answerOf(drawn(), agent.answers, programState)?.wait === true) stop("a question that a later step answers is still shown", drawn());
  if (KEYS_LINE.test(drawn()) && programState !== "working") stop("unknown question", drawn());
}

// Types a line, then Enter once the screen shows the whole line and a pause has passed, as a person types it: an Enter that the CLI reads
// together with the line, such as when the machine is slow, is read as part of a pasted line and sends nothing (answers.mjs).
async function typeLine(text) {
  child.stdin.write(text);
  const until = Date.now() + 10000;
  for (;;) {
    await sleep(300);
    await drawing;
    if (showsLine(drawn(), text)) break;
    if (Date.now() > until) stop("the screen did not show the typed line", drawn());
  }
  await sleep(1000);
  child.stdin.write("\r");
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
    // A line is typed only while the screen shows no question: a question that no answer of the scenario knows stops the recording, so
    // no typed key chooses for the person, such as an update of the CLI.
    await noQuestion();
    await typeLine(step.text);
  } else if (step.type === "idle") {
    // Waits until the program reports done, error or idle after it has reported working, as a person waits for the end of a turn.
    const until = Date.now() + (step.timeout ?? 180000);
    let worked = false;
    for (;;) {
      await answerQuestions();
      if (programState === "working") worked = true;
      // A turn ends at done, at error when it failed, or at idle when the program reports neither.
      if (worked && (programState === "done" || programState === "error" || programState === "idle")) break;
      // A turn that did not start or did not end is not the session of the scenario, so no later step is typed into it.
      if (Date.now() > until) stop(worked ? "the turn did not end" : "the turn did not start", drawn());
      await sleep(300);
    }
    await sleep(step.ms ?? 1500);
    write({ op: "idled", state: programState });
  } else if (step.type === "keys") {
    await noQuestion();
    child.stdin.write(step.keys);
  } else if (step.type === "visit") {
    // Opens the address that the screen shows, the first group of pattern, as the browser of the person opens it, with query added, and
    // follows its redirects, such as the sign-in page of a local server that sends the browser back to the callback of the CLI.
    const until = Date.now() + (step.timeout ?? 20000);
    let address = null;
    while (address === null) {
      await answerQuestions();
      await drawing;
      address = new RegExp(step.pattern, "u").exec(joined())?.[1] ?? null;
      if (address !== null) break;
      if (Date.now() > until) stop("the screen showed no address to visit", drawn());
      await sleep(300);
    }
    const target = step.query === undefined ? address : `${address}${address.includes("?") ? "&" : "?"}${step.query}`;
    if (step.paste === true) {
      // The browser reached a callback that it could not open: the person pastes the address of that page into the field of the CLI and
      // types Enter, as the field asks when the redirect page shows a connection error.
      const reply = await fetch(target, { redirect: "manual" });
      const callback = reply.headers.get("location");
      write({ op: "visit", status: reply.status, page: null });
      if (callback === null) stop("the address sent the browser to no callback", drawn());
      await typeLine(callback);
      continue;
    }
    let status = null;
    let page = null;
    try {
      const reply = await fetch(target, { redirect: "follow" });
      status = reply.status;
      page = (await reply.text()).replace(/<(style|script)[\s\S]*?<\/\1>/gu, " ").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 200);
    } catch (error) {
      status = String(error.cause?.code ?? error.message);
    }
    write({ op: "visit", status, page });
  } else if (step.type === "sleep") {
    const until = Date.now() + step.ms;
    while (Date.now() < until) {
      await answerQuestions();
      await sleep(500);
    }
  } else if (step.type === "exit") {
    await noQuestion();
    // The command is typed as a line; a program that does not end after it stops the recording.
    const closed = new Promise((done) => child.on("close", done));
    await typeLine((agent.exit ?? "/exit").replace(/\r$/u, ""));
    if (await Promise.race([closed.then(() => true), sleep(30000).then(() => false)]) === false) stop("the program did not exit", drawn());
  }
}
await sleep(3000);
await pending;
write({ op: "end" });
process.exit(0);
