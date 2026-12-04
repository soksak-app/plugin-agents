#!/usr/bin/env node
// The session programs of the plugin (docs/spec/sessions.md#programs), which the pages run because a page reads no file:
//   session.mjs locate <pid> <home>     the session of the agent process pid in a claude home: its registry entry and session file
//   session.mjs read <file> <offset>    the records of a session file from a byte offset, trimmed, then one line {"next", "size"}
//   session.mjs watch <root> <since>    exits when a session of a running process in the home root, or in each home inside root, changed
//                                       after the time since (milliseconds), or else at the next change of its entries or session files
// The output of a program run keeps 1048576 bytes, so read stops at a complete line before 900000 bytes and names the next offset.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, watch } from "node:fs";
import { basename, dirname, join } from "node:path";

const LIMIT = 900000;
const CHUNK = 1 << 20;

function fail(text) {
  process.stderr.write(`session: ${text}\n`);
  process.exit(1);
}

// The records that the session model draws nothing of, which read leaves out.
const DROPPED = new Set(["file-history-snapshot", "file-history-delta", "api-request", "api-request-blob", "api-request-shape", "data-flow-records", "data-flow-incomplete", "atis-latch", "session-owner", "tools-used", "derived-from"]);
// The members of a record that repeat file contents or request data, which read leaves out.
const RECORD_MEMBERS = ["rendered", "serverClassifierContext", "serverClassifierRequest", "textRewritten", "requestDigest"];
const RESULT_MEMBERS = ["originalFile", "content", "oldString", "newString", "prompt"];

function trim(record) {
  for (const member of RECORD_MEMBERS) delete record[member];
  const result = record.toolUseResult;
  if (result !== null && typeof result === "object" && !Array.isArray(result)) {
    for (const member of RESULT_MEMBERS) delete result[member];
    if (result.file !== null && typeof result.file === "object") delete result.file.content;
  }
  if (record.type === "attachment" && record.attachment !== null && typeof record.attachment === "object") {
    delete record.attachment.surfacedDefinitions;
    delete record.attachment.addedLines;
    delete record.attachment.systemPrompt;
  }
  return record;
}

function locate(pid, home) {
  const entry = join(home, "sessions", `${pid}.json`);
  if (!existsSync(entry)) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(entry, "utf8"));
  } catch (error) {
    fail(`${entry}: ${error.message}`);
  }
  if (typeof value?.sessionId !== "string") fail(`${entry} names no sessionId`);
  // The session file is <home>/projects/<folder>/<session>.jsonl, where the folder is named after the working folder; the program finds
  // it by its name rather than by the rule that names the folder.
  const projects = join(home, "projects");
  let file = null;
  if (existsSync(projects)) {
    for (const folder of readdirSync(projects)) {
      const path = join(projects, folder, `${value.sessionId}.jsonl`);
      if (existsSync(path)) {
        file = path;
        break;
      }
    }
  }
  return {
    pid: Number(pid),
    home,
    session: value.sessionId,
    cwd: value.cwd ?? null,
    status: value.status ?? null,
    name: value.name ?? null,
    started: value.startedAt ?? null,
    version: value.version ?? null,
    file,
  };
}

function read(file, offset) {
  // A session file is made at the first prompt of its session, after the entry of its process; until then it reads as empty.
  if (!existsSync(file)) {
    process.stdout.write(`${JSON.stringify({ next: 0, size: 0, restarted: offset > 0, missing: true })}\n`);
    return;
  }
  const size = statSync(file).size;
  const start = offset > size ? 0 : offset;
  const fd = openSync(file, "r");
  const out = [];
  let written = 0;
  let next = start;
  let carry = Buffer.alloc(0);
  try {
    for (let at = start; at < size; ) {
      const buffer = Buffer.alloc(Math.min(CHUNK, size - at));
      const count = readSync(fd, buffer, 0, buffer.length, at);
      if (count === 0) break;
      at += count;
      let data = Buffer.concat([carry, buffer.subarray(0, count)]);
      let end;
      while ((end = data.indexOf(10)) >= 0) {
        const line = data.subarray(0, end).toString("utf8");
        data = data.subarray(end + 1);
        const lineEnd = next + Buffer.byteLength(line, "utf8") + 1;
        let record = null;
        try {
          record = JSON.parse(line);
        } catch {
          // A line that is not JSON is left out; the agent writes whole lines, so it is a damaged line, not half of one.
        }
        if (record !== null && !DROPPED.has(record.type)) {
          const text = JSON.stringify(trim(record));
          if (written + text.length + 1 > LIMIT && out.length > 0) {
            process.stdout.write(`${out.join("\n")}\n${JSON.stringify({ next, size })}\n`);
            return;
          }
          out.push(text);
          written += text.length + 1;
        }
        next = lineEnd;
      }
      carry = data;
    }
  } finally {
    closeSync(fd);
  }
  // A last line without its newline is still being written; the next read starts at it.
  process.stdout.write(`${out.length > 0 ? `${out.join("\n")}\n` : ""}${JSON.stringify({ next, size, restarted: offset > size })}\n`);
}

// The homes of a root: the root when it holds the entries of processes, else each folder inside it that holds them, such as the folder
// of the account homes.
function homesOf(root) {
  if (existsSync(join(root, "sessions"))) return [root];
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "sessions")))
    .map((entry) => join(root, entry.name));
}

// The paths that tell a change of the sessions of the running processes of a home: the entries of the processes, and the session file of
// each entry with the session files of its subagents.
function watched(home) {
  const paths = [];
  const folder = join(home, "sessions");
  if (!existsSync(folder)) return paths;
  for (const name of readdirSync(folder)) {
    if (!/^[0-9]+\.json$/.test(name)) continue;
    paths.push(join(folder, name));
    const found = locate(name.slice(0, -5), home);
    if (!found?.file) continue;
    paths.push(found.file);
    const subagents = join(found.file.slice(0, -6), "subagents");
    if (existsSync(subagents)) for (const file of readdirSync(subagents)) if (file.endsWith(".jsonl")) paths.push(join(subagents, file));
  }
  return paths;
}

function changedSince(paths, since) {
  const changed = [];
  for (const path of paths) {
    try {
      if (statSync(path).mtimeMs > since) changed.push(path);
    } catch {
      // A path that is gone tells no change; its entry names it no more.
    }
  }
  return changed;
}

function watchRoot(root, since) {
  const homes = homesOf(root);
  const report = (changed) => {
    process.stdout.write(`${JSON.stringify({ changed, time: Date.now() })}\n`);
    process.exit(0);
  };
  // A change made after since and before the watchers below started is found here, so a caller that passes the time of its last read
  // misses no change.
  const before = changedSince(homes.flatMap(watched), since);
  if (before.length > 0) report(before);
  const changed = new Set();
  let timer = null;
  const note = (path) => {
    changed.add(path);
    // The writes of one step of the agent come together; they are reported as one change.
    if (timer === null) timer = setTimeout(() => report([...changed]), 30);
  };
  for (const home of homes) {
    for (const folder of ["sessions", "projects"]) {
      const path = join(home, folder);
      if (!existsSync(path)) continue;
      watch(path, { recursive: true }, (event, name) => {
        if (name === null) return;
        const relative = name.toString();
        // Only the entries of processes and the session files tell a change of a session; the keys and the other files do not.
        if (folder === "sessions" ? /^[0-9]+\.json$/.test(relative) : relative.endsWith(".jsonl")) note(join(path, relative));
      });
    }
  }
  // A home that is made later, such as the first home of an account in a folder of homes, is seen when the root changes.
  if (homes[0] !== root && existsSync(root)) watch(root, (event, name) => { if (name !== null) note(join(root, name.toString())); });
}

const [mode, first, second] = process.argv.slice(2);
if (mode === "locate") {
  if (!/^[1-9][0-9]*$/.test(first ?? "")) fail("locate needs a process id");
  if (typeof second !== "string" || !second.startsWith("/")) fail("locate needs an absolute home folder");
  process.stdout.write(`${JSON.stringify(locate(first, second))}\n`);
} else if (mode === "read") {
  if (typeof first !== "string" || !first.startsWith("/") || !first.endsWith(".jsonl")) fail("read needs the absolute path of a session file");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("read needs a byte offset");
  read(first, Number(second));
} else if (mode === "watch") {
  if (typeof first !== "string" || !first.startsWith("/")) fail("watch needs an absolute folder");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("watch needs a time in milliseconds");
  watchRoot(first, Number(second));
} else {
  fail("the mode is locate, read or watch");
}
