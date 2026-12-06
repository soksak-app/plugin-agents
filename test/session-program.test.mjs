// Checks the session programs (bin/session.mjs): locate finds the session of a process in a home, read pages the records of a session
// file from an offset and leaves out what the model draws nothing of, and watch exits at a change of a session of a running process; the
// codex modes do the same for the threads of a codex home.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const PROGRAM = fileURLToPath(new URL("../bin/session.mjs", import.meta.url));
// The folders that the checks make, removed when the checks of the file end, also when one fails.
const made = [];
const folderOf = (prefix) => {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  made.push(folder);
  return folder;
};
after(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });
const run = (...args) => execFileSync(process.execPath, [PROGRAM, ...args], { encoding: "utf8" });

function home() {
  const folder = folderOf("agents-session-");
  mkdirSync(join(folder, "sessions"));
  mkdirSync(join(folder, "projects", "-work-app"), { recursive: true });
  writeFileSync(join(folder, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: "/work/app", status: "busy", name: "fixer", startedAt: 1, version: "9.9.9" }));
  return folder;
}

test("locate names the session, the place and the session file of a process of the home, and null for another process", () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  writeFileSync(file, "");
  assert.deepEqual(JSON.parse(run("locate", "4242", folder)), { pid: 4242, home: folder, session: "s1", cwd: "/work/app", status: "busy", name: "fixer", started: 1, version: "9.9.9", file });
  assert.equal(JSON.parse(run("locate", "4243", folder)), null);
});

test("read returns the records from the offset without the dropped records and members, then the next offset", () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  const lines = [
    { type: "user", uuid: "a", message: { content: "hi" }, rendered: [{ content: "big" }] },
    { type: "file-history-snapshot", snapshot: {} },
    { type: "user", uuid: "b", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] }, toolUseResult: { filePath: "/x", originalFile: "old", structuredPatch: [] } },
  ].map((value) => JSON.stringify(value));
  writeFileSync(file, `${lines.join("\n")}\n{"type":"user","uuid":"c"`);
  const out = run("read", file, "0").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(out[0], { type: "user", uuid: "a", message: { content: "hi" } });
  assert.deepEqual(out[1].toolUseResult, { filePath: "/x", structuredPatch: [] });
  const tail = out[2];
  assert.equal(tail.next, Buffer.byteLength(`${lines.join("\n")}\n`));
  assert.equal(tail.restarted, false);
  appendFileSync(file, ',"message":{"content":"later"}}\n');
  const more = run("read", file, String(tail.next)).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(more[0].uuid, "c");
  assert.equal(more[1].next, more[1].size);
});

test("read starts again from the start of a file that is shorter than the offset", () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  writeFileSync(file, '{"type":"user","uuid":"a"}\n');
  const out = run("read", file, "999").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(out[0].uuid, "a");
  assert.equal(out[1].restarted, true);
});

// The time of the last read of a caller: every file that the test made before is older, and every change after it is newer, so the watch
// reports the change whether it is made before or after its watchers start.
const lastRead = () => String(Date.now() + 1);
const watchRun = (...args) => new Promise((resolve, reject) => execFile(process.execPath, [PROGRAM, "watch", ...args], (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout)))));

test("watch exits at once for a change after since, and else at the next append to a session file of a running process", async () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  writeFileSync(file, "x\n");
  const early = await watchRun(folder, "0");
  assert.ok(early.changed.includes(file));
  const exited = watchRun(folder, lastRead());
  setTimeout(() => appendFileSync(file, "y\n"), 300);
  assert.ok((await exited).changed.some((path) => path.endsWith("s1.jsonl")));
});

test("watch of a folder of homes follows each home inside it", async () => {
  const root = folderOf("agents-homes-");
  const account = home();
  const inside = join(root, "a1");
  execFileSync("mv", [account, inside]);
  const exited = watchRun(root, lastRead());
  setTimeout(() => writeFileSync(join(inside, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: "s2", cwd: "/work/app" })), 300);
  assert.ok((await exited).changed.some((path) => path.endsWith("4242.json")));
});

// The agent makes the entry of its process empty and writes it a moment later; a watch that sees the empty entry keeps watching.
test("watch keeps watching while an entry of a process is made and not written yet, and reports the relayed input of its session", async () => {
  const folder = home();
  writeFileSync(join(folder, "sessions", "4343.json"), "");
  const exited = watchRun(folder, lastRead());
  setTimeout(() => {
    mkdirSync(join(folder, "soksak-sessions", "s1"), { recursive: true });
    appendFileSync(join(folder, "soksak-sessions", "s1", "hooks.jsonl"), "{}\n");
  }, 400);
  assert.ok((await exited).changed.some((path) => path.endsWith("soksak-sessions") || path.endsWith("hooks.jsonl")));
  const later = watchRun(folder, lastRead());
  setTimeout(() => appendFileSync(join(folder, "soksak-sessions", "s1", "hooks.jsonl"), "{}\n"), 400);
  assert.ok((await later).changed.some((path) => path.endsWith("s1/hooks.jsonl")));
});

// A watcher of a loaded machine starts late and reports nothing of a change made before it started; the watch still reports the change.
const SILENT = fileURLToPath(new URL("./mock/silent-watch.mjs", import.meta.url));
const silentRun = (...args) => new Promise((resolve, reject) => {
  // A watch that misses the change would run on; it is ended after 5 s, which fails the check.
  const child = execFile(process.execPath, ["--import", SILENT, PROGRAM, "watch", ...args], (error, stdout) => {
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(JSON.parse(stdout));
  });
  const timer = setTimeout(() => child.kill(), 5000);
});

test("watch whose watchers report nothing reports an append, a gone entry and a new home by the times of its files", async () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  writeFileSync(file, "x\n");
  const appended = silentRun(folder, lastRead());
  setTimeout(() => appendFileSync(file, "y\n"), 600);
  assert.deepEqual((await appended).changed, [file]);
  const gone = silentRun(folder, lastRead());
  setTimeout(() => rmSync(join(folder, "sessions", "4242.json")), 600);
  assert.deepEqual((await gone).changed, [join(folder, "sessions", "4242.json")]);
  const root = folderOf("agents-homes-");
  const made = silentRun(root, lastRead());
  setTimeout(() => {
    const account = home();
    execFileSync("mv", [account, join(root, "a1")]);
    writeFileSync(join(root, "a1", "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: "s2", cwd: "/work/app" }));
  }, 600);
  assert.ok((await made).changed.includes(join(root, "a1", "sessions", "4242.json")));
});

test("the programs refuse arguments of another form", () => {
  assert.throws(() => run("locate", "0", "/home"), /locate needs a process id/);
  assert.throws(() => run("read", "/a.txt", "0"), /read needs the absolute path of a session file/);
  assert.throws(() => run("other"), /the mode is locate, read, watch, relay, history, codex-locate, codex-watch or codex-history/);
  assert.throws(() => run("codex-locate", "x", "/home"), /codex-locate needs a process id/);
  assert.throws(() => run("codex-watch", "home", "0"), /codex-watch needs absolute folders, one on each line/);
});

// A codex home with the rollouts of three threads of one process: its first thread, a subagent of it, and the thread that /new started.
const THREADS = { first: "01a24009-f32d-72d2-afdb-7d717013ca6f", agent: "01a2400a-e17b-7763-9436-156a562074e8", fresh: "01a2400b-6a5c-7243-9268-4b54f0fb6aac" };
function codexHome() {
  const folder = folderOf("agents-codex-");
  mkdirSync(join(folder, "thread-writer-locks"));
  const day = (id) => {
    const time = new Date(Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16));
    const pad = (value) => String(value).padStart(2, "0");
    const path = join(folder, "sessions", String(time.getFullYear()), pad(time.getMonth() + 1), pad(time.getDate()));
    mkdirSync(path, { recursive: true });
    return path;
  };
  const rollout = (id, meta) => {
    const file = join(day(id), `rollout-2026-12-04T16-52-03-${id}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload: { id, cwd: "/work/app", cli_version: "0.174.0", timestamp: "t", base_instructions: { text: "long" }, ...meta } })}\n`);
    return file;
  };
  return { folder, first: rollout(THREADS.first, {}), agent: rollout(THREADS.agent, { parent_thread_id: THREADS.first }) };
}

// A process that holds the files open, as the codex process holds the locks of its threads; it answers ok when they are open.
function holder(paths) {
  const child = spawn(process.execPath, ["-e", `for (const path of ${JSON.stringify(paths)}) require("fs").openSync(path, "r"); console.log("ok"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "ignore"] });
  return new Promise((resolve) => child.stdout.once("data", () => resolve(child)));
}

test("codex-locate names the newest thread whose lock the process holds, without its subagents, and null for another process", async () => {
  const { folder, first } = codexHome();
  const lock = (id) => {
    const path = join(folder, "thread-writer-locks", `${id}.lock`);
    writeFileSync(path, "");
    return path;
  };
  writeFileSync(join(folder, "session_index.jsonl"), `${JSON.stringify({ id: THREADS.first, thread_name: "old" })}\n${JSON.stringify({ id: THREADS.first, thread_name: "Notes" })}\n`);
  const process1 = await holder([lock(THREADS.first), lock(THREADS.agent)]);
  try {
    assert.deepEqual(JSON.parse(run("codex-locate", String(process1.pid), folder)), {
      pid: process1.pid, home: folder, session: THREADS.first, cwd: "/work/app", status: null, name: null, title: "Notes", started: "t", version: "0.174.0", file: first,
    });
    assert.equal(JSON.parse(run("codex-locate", String(process.pid), folder)), null);
  } finally {
    process1.kill();
  }
  // After /new the process holds the lock of a thread that has no rollout until its first prompt.
  const process2 = await holder([join(folder, "thread-writer-locks", `${THREADS.first}.lock`), lock(THREADS.fresh)]);
  try {
    const found = JSON.parse(run("codex-locate", String(process2.pid), folder));
    assert.equal(found.session, THREADS.fresh);
    assert.equal(found.file, null);
  } finally {
    process2.kill();
  }
});

test("read leaves out the instructions, the tool listings, the world state and the token records of a rollout", () => {
  const { first } = codexHome();
  appendFileSync(first, [
    { type: "world_state", payload: { full: true } },
    { type: "response_item", payload: { type: "additional_tools", tools: [] } },
    { type: "response_item", payload: { type: "message", role: "developer", content: [] } },
    { type: "response_item", payload: { type: "reasoning", summary: [], encrypted_content: "big" } },
    { type: "token_usage_record", payload: {} },
  ].map((value) => `${JSON.stringify(value)}\n`).join(""));
  const out = run("read", first, "0").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(out.slice(0, -1).map((record) => [record.type, record.payload.type ?? null]), [["session_meta", null], ["response_item", "reasoning"]]);
  assert.equal(out[0].payload.base_instructions, undefined);
  assert.equal(out[1].payload.encrypted_content, undefined);
});

test("codex-watch exits at an append to the rollout of a running thread and at the end of a thread", async () => {
  const { folder, first } = codexHome();
  const lock = join(folder, "thread-writer-locks", `${THREADS.first}.lock`);
  writeFileSync(lock, "");
  const watchCodex = (since) => new Promise((resolve, reject) => execFile(process.execPath, [PROGRAM, "codex-watch", folder, String(since)], (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout)))));
  const appended = watchCodex(Date.now() + 1000);
  setTimeout(() => appendFileSync(first, "{}\n"), 1300);
  assert.ok((await appended).changed.includes(first));
  const ended = watchCodex(Date.now() + 1000);
  setTimeout(() => rmSync(lock), 1300);
  assert.ok((await ended).changed.includes(join(folder, "thread-writer-locks")));
});
