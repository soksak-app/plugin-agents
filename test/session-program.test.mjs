// Checks the session programs (bin/session.mjs): locate finds the session of a process in a home, read pages the records of a session
// file from an offset and leaves out what the model draws nothing of, and watch exits at a change of a session of a running process.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PROGRAM = fileURLToPath(new URL("../bin/session.mjs", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [PROGRAM, ...args], { encoding: "utf8" });

function home() {
  const folder = mkdtempSync(join(tmpdir(), "agents-session-"));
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

const watchRun = (...args) => new Promise((resolve, reject) => execFile(process.execPath, [PROGRAM, "watch", ...args], (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout)))));

test("watch exits at once for a change after since, and else at the next append to a session file of a running process", async () => {
  const folder = home();
  const file = join(folder, "projects", "-work-app", "s1.jsonl");
  writeFileSync(file, "x\n");
  const early = await watchRun(folder, "0");
  assert.ok(early.changed.includes(file));
  const exited = watchRun(folder, String(Date.now() + 1000));
  setTimeout(() => appendFileSync(file, "y\n"), 300);
  assert.ok((await exited).changed.some((path) => path.endsWith("s1.jsonl")));
});

test("watch of a folder of homes follows each home inside it", async () => {
  const root = mkdtempSync(join(tmpdir(), "agents-homes-"));
  const account = home();
  const inside = join(root, "a1");
  execFileSync("mv", [account, inside]);
  const exited = watchRun(root, String(Date.now() + 1000));
  setTimeout(() => writeFileSync(join(inside, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: "s2", cwd: "/work/app" })), 300);
  assert.ok((await exited).changed.some((path) => path.endsWith("4242.json")));
});

test("the programs refuse arguments of another form", () => {
  assert.throws(() => run("locate", "0", "/home"), /locate needs a process id/);
  assert.throws(() => run("read", "/a.txt", "0"), /read needs the absolute path of a session file/);
  assert.throws(() => run("other"), /the mode is locate, read or watch/);
});
