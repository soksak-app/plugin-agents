#!/usr/bin/env node
// The session programs of the plugin (docs/spec/sessions.md#programs), which the pages run because a page reads no file:
//   session.mjs locate <pid> <home>     the session of the agent process pid in a claude home: its registry entry and session file
//   session.mjs read <file> <offset>    the records of a session file from a byte offset, trimmed, then one line {"next", "size"}
//   session.mjs watch <roots> <since>   exits when a session of a running process in a home root, or in each home inside a root, changed
//                                       after the time since (milliseconds), or else at the next change of its entries, session files or
//                                       relayed input; <roots> is one absolute folder or several, each on a line of its own
//   session.mjs relay <folder> <offset> the relayed input of a session, <home>/soksak-sessions/<session> (relay.mjs): the hook records from
//                                       a byte offset of hooks.jsonl, then one line {"next", "size", "restarted", "status"}
//   session.mjs codex-history <home> <before> the past threads of a Codex home, as history lists the sessions of a claude home
//   session.mjs history <home> <before> the past sessions of a home, newest first, whose session file changed before the time before
//                                       (milliseconds, 0 for now): a page of HISTORY_PAGE entries, then one line {"next", "total"}
//   session.mjs codex-locate <pid> <home>   the thread of the codex process pid in a codex home: the thread whose lock the process holds
//   session.mjs codex-watch <roots> <since> as watch, for the threads of the running codex processes in the home roots or in each home inside
// The output of a program run keeps 1048576 bytes, so read stops at a complete line before 900000 bytes and names the next offset.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync, watch } from "node:fs";
import { basename, join } from "node:path";

const LIMIT = 900000;
const CHUNK = 1 << 20;
// The past sessions of one page of history, and the bytes that history reads at the head and at the tail of each session file.
const HISTORY_PAGE = 50;
const HISTORY_BYTES = 65536;

function fail(text) {
  process.stderr.write(`session: ${text}\n`);
  process.exit(1);
}

// The records that the session model draws nothing of, which read leaves out.
const DROPPED = new Set(["file-history-snapshot", "file-history-delta", "api-request-blob", "api-request-shape", "api-request-route", "data-flow-records", "data-flow-incomplete", "atis-latch", "session-owner", "tools-used", "derived-from"]);
// The members of a record that repeat file contents or request data, which read leaves out.
const RECORD_MEMBERS = ["rendered", "serverClassifierContext", "serverClassifierRequest", "textRewritten", "requestDigest"];
const RESULT_MEMBERS = ["originalFile", "content", "oldString", "newString", "prompt"];

// A request to the API, of which read keeps the model and the effort of a request of the main thread, the status of a session without
// the relay (docs/spec/sessions.md#claude); the messages, the tools and the account of the request are left out.
function request(record) {
  if (record.querySource !== "repl_main_thread") return null;
  const params = record.params ?? {};
  return { type: record.type, sessionId: record.sessionId, timestamp: record.timestamp, querySource: record.querySource, params: { model: params.model ?? null, output_config: { effort: params.output_config?.effort ?? null } } };
}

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
    throw new Error(`${entry}: ${error.message}`);
  }
  if (typeof value?.sessionId !== "string") throw new Error(`${entry} names no sessionId`);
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

// The records and members of a Codex rollout that the model draws nothing of: the instructions, the listings of tools, the state of the
// world that the agent sends, the token records of each request, the settings of a thread and the history that a compaction keeps.
const CODEX_DROPPED = new Set(["world_state", "token_usage_record"]);
function trimCodex(record) {
  const payload = record.payload;
  if (CODEX_DROPPED.has(record.type) || payload === null || typeof payload !== "object") return CODEX_DROPPED.has(record.type) ? null : record;
  if (record.type === "response_item" && (payload.type === "additional_tools" || (payload.type === "message" && payload.role === "developer"))) return null;
  if (record.type === "event_msg" && payload.type === "thread_settings_applied") return null;
  if (record.type === "response_item" && payload.type === "reasoning") delete payload.encrypted_content;
  if (record.type === "session_meta") delete payload.base_instructions;
  if (record.type === "compacted") {
    delete payload.replacement_history;
    delete payload.replacement_history_metadata;
    delete payload.retained_context;
  }
  return record;
}

const isRollout = (file) => /^rollout-.*\.jsonl$/u.test(basename(file));

function read(file, offset) {
  const codex = isRollout(file);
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
        if (record !== null && codex) record = trimCodex(record);
        else if (record !== null) record = DROPPED.has(record.type) ? null : record.type === "api-request" ? request(record) : trim(record);
        if (record !== null) {
          const text = JSON.stringify(record);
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
    let found;
    try {
      found = locate(name.slice(0, -5), home);
    } catch {
      // An entry that the agent has made and not written yet names no session; its own change is still watched.
      continue;
    }
    if (found === null) continue;
    // The relayed input of the session comes before its session file, from the start of the session.
    paths.push(join(home, "soksak-sessions", found.session, "hooks.jsonl"), join(home, "soksak-sessions", found.session, "status.json"));
    if (!found.file) continue;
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

// The folders of a home whose changes tell a change of a session, and the test of a path inside each: the entries of processes, the
// session files and the relayed input; the keys, the other files of the home and the temporary files of a write do not.
const WATCHED = {
  sessions: (relative) => /^[0-9]+\.json$/.test(relative),
  projects: (relative) => relative.endsWith(".jsonl"),
  "soksak-sessions": (relative) => /\/(hooks\.jsonl|status\.json)$/.test(relative),
};

// The watch of the session files of the homes of roots. One run watches every root of a kind, so the runs that stay open until a change are
// one per kind (docs/spec/service.md#programs).
function watchRoots(roots, since) {
  const report = (changed) => {
    process.stdout.write(`${JSON.stringify({ changed, time: Date.now() })}\n`);
    process.exit(0);
  };
  const changed = new Set();
  let timer = null;
  const note = (path) => {
    changed.add(path);
    // The writes of one step of the agent come together; they are reported as one change.
    if (timer === null) timer = setTimeout(() => report([...changed]), 30);
  };
  for (const root of roots) watchFolders(root, note);
  // A change made after since and before the watchers reported their first event is found here, so a caller that passes the time of
  // its last read misses no change. The watchers of the system start to report a moment after they are made, later still on a loaded
  // machine, and report nothing of a change made before they started, so the check runs every 250 ms while the watch lasts: a change that
  // no watcher reports is found by its time, and an entry that is gone by its absence, and a home made later by the next check.
  let entries = null;
  const check = () => {
    const paths = roots.flatMap(homesOf).flatMap(watched);
    const now = paths.filter((path) => /\/sessions\/[0-9]+\.json$/.test(path));
    const gone = entries === null ? [] : entries.filter((path) => !now.includes(path));
    entries = now;
    const before = [...changedSince(paths, since), ...gone];
    if (before.length > 0) report(before);
  };
  check();
  setInterval(check, 250);
}

// The system watchers of the homes of a root, which note each changed path that tells a change of a session.
function watchFolders(root, note) {
  const homes = homesOf(root);
  for (const home of homes) {
    const missing = [];
    for (const [folder, told] of Object.entries(WATCHED)) {
      const path = join(home, folder);
      if (!existsSync(path)) {
        missing.push(folder);
        continue;
      }
      watch(path, { recursive: true }, (event, name) => {
        if (name !== null && told(name.toString())) note(join(path, name.toString()));
      });
    }
    // A folder that the home makes later, such as the projects at the first prompt and the relayed input at the first input of the relay,
    // is seen when the home changes.
    if (missing.length > 0) watch(home, (event, name) => { if (missing.includes(name?.toString())) note(join(home, name.toString())); });
  }
  // A home that is made later, such as the first home of an account in a folder of homes, is seen when the root changes.
  if (homes[0] !== root && existsSync(root)) watch(root, (event, name) => { if (name !== null) note(join(root, name.toString())); });
}

// The relayed input of a session: the complete hook records of hooks.jsonl from the offset, below the limit of a program run, then the
// tail line with the status line input of status.json, or null before the first draw of the status line.
function relay(folder, offset) {
  let status = null;
  try {
    status = JSON.parse(readFileSync(join(folder, "status.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) fail(`${join(folder, "status.json")}: ${error.message}`);
  }
  const file = join(folder, "hooks.jsonl");
  const size = existsSync(file) ? statSync(file).size : 0;
  const start = offset > size ? 0 : offset;
  const out = [];
  let next = start;
  if (size > start) {
    const length = Math.min(size - start, LIMIT);
    const buffer = Buffer.alloc(length);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buffer, 0, length, start);
    } finally {
      closeSync(fd);
    }
    // Only complete lines are given; a record longer than the limit, which the relay does not write, is passed over.
    const end = buffer.lastIndexOf(10);
    if (end >= 0) {
      for (const line of buffer.subarray(0, end).toString("utf8").split("\n")) {
        try {
          out.push(JSON.stringify(JSON.parse(line)));
        } catch {
          // A damaged line is left out.
        }
      }
      next = start + end + 1;
    } else if (length === LIMIT) next = start + length;
  }
  process.stdout.write(`${out.length > 0 ? `${out.join("\n")}\n` : ""}${JSON.stringify({ next, size, restarted: offset > size, status })}\n`);
}

// Reads at most HISTORY_BYTES of a file from a position and returns the records of its complete lines; a cut line at either end is left out.
function records(fd, position, length, fromStart) {
  const buffer = Buffer.alloc(length);
  const count = readSync(fd, buffer, 0, length, position);
  let text = buffer.subarray(0, count).toString("utf8");
  if (!fromStart) text = text.slice(text.indexOf("\n") + 1);
  const lines = text.split("\n");
  lines.pop();
  return lines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

// The first prompt of the person among records: a user record of text that is not a note of the program, a command or a markup.
function promptOf(record) {
  if (record?.type !== "user" || record.isMeta === true || record.isSidechain === true) return null;
  const content = record.message?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.find((block) => block?.type === "text")?.text : null;
  if (typeof text !== "string" || text.trim() === "" || text.trimStart().startsWith("<")) return null;
  return text.trim().split("\n")[0].slice(0, 200);
}

// One past session from the head and the tail of its file: the title of the person, then of the agent, then the name of the agent, then
// the first prompt, then the last prompt; the working folder of its first record that names one.
function pastSession(home, file, info) {
  const fd = openSync(file, "r");
  let head;
  let tail;
  try {
    head = records(fd, 0, Math.min(HISTORY_BYTES, info.size), true);
    tail = info.size > HISTORY_BYTES ? records(fd, info.size - HISTORY_BYTES, HISTORY_BYTES, false) : [];
  } finally {
    closeSync(fd);
  }
  const all = [...head, ...tail];
  const last = (type, key) => all.findLast((record) => record?.type === type && typeof record[key] === "string" && record[key] !== "")?.[key] ?? null;
  const prompt = head.map(promptOf).find((text) => text !== null) ?? null;
  const title = last("custom-title", "customTitle") ?? last("ai-title", "aiTitle") ?? last("agent-name", "agentName") ?? prompt ?? last("last-prompt", "lastPrompt");
  return {
    kind: "claude",
    home,
    session: basename(file, ".jsonl"),
    file,
    cwd: all.find((record) => typeof record?.cwd === "string")?.cwd ?? null,
    title,
    prompt,
    last: new Date(info.mtimeMs).toISOString(),
    size: info.size,
  };
}

// The past sessions of a home: each session file <home>/projects/<folder>/<session>.jsonl by the time of its last change, newest first,
// before the time before. Only the page of HISTORY_PAGE files is opened, and of each only its head and its tail, so a home of thousands of
// sessions is listed in one pass of the folder entries.
function history(home, before) {
  const projects = join(home, "projects");
  const files = [];
  if (existsSync(projects)) {
    for (const folder of readdirSync(projects, { withFileTypes: true })) {
      if (!folder.isDirectory()) continue;
      for (const entry of readdirSync(join(projects, folder.name), { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const file = join(projects, folder.name, entry.name);
        try {
          const info = statSync(file);
          if (info.size > 0 && (before === 0 || info.mtimeMs < before)) files.push({ file, info });
        } catch {
          // A file removed while the folder is listed is no past session.
        }
      }
    }
  }
  files.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  const page = files.slice(0, HISTORY_PAGE);
  const out = page.map(({ file, info }) => JSON.stringify(pastSession(home, file, info)));
  // The time of the next page is a whole millisecond at or after the last session of the page, which the next page may repeat, so no
  // session of the same millisecond is passed over.
  const next = files.length > page.length ? Math.ceil(page.at(-1).info.mtimeMs) : null;
  process.stdout.write(`${out.length > 0 ? `${out.join("\n")}\n` : ""}${JSON.stringify({ next, total: files.length })}\n`);
}

// The past threads of a Codex home: each rollout <home>/sessions/<year>/<month>/<day>/rollout-<time>-<thread>.jsonl by the time of its last
// change, newest first, before the time before, without the threads of subagents. The first record of a rollout is its session_meta, which
// carries the instructions of the thread, so the head of a rollout is read up to CODEX_HEAD bytes; the title is the last name of the thread
// in <home>/session_index.jsonl, else its first prompt.
const CODEX_HEAD = 1 << 20;

function threadNames(home) {
  const names = new Map();
  const index = join(home, "session_index.jsonl");
  if (!existsSync(index)) return names;
  const size = statSync(index).size;
  const fd = openSync(index, "r");
  try {
    const length = Math.min(size, 8 * CHUNK);
    for (const record of records(fd, size - length, length, size === length)) {
      if (typeof record?.id === "string" && typeof record.thread_name === "string" && record.thread_name !== "") names.set(record.id, record.thread_name);
    }
  } finally {
    closeSync(fd);
  }
  return names;
}

function codexPast(home, file, info, names) {
  const fd = openSync(file, "r");
  let head;
  try {
    head = records(fd, 0, Math.min(CODEX_HEAD, info.size), true);
  } finally {
    closeSync(fd);
  }
  const meta = head.find((record) => record?.type === "session_meta")?.payload;
  if (meta === undefined || typeof meta.id !== "string") return null;
  if (meta.thread_source === "subagent" || typeof meta.parent_thread_id === "string") return null;
  const prompt = head.find((record) => record?.type === "event_msg" && record.payload?.type === "user_message" && typeof record.payload.message === "string")?.payload.message ?? null;
  return {
    kind: "codex",
    home,
    session: meta.id,
    file,
    cwd: typeof meta.cwd === "string" ? meta.cwd : null,
    title: names.get(meta.id) ?? prompt,
    prompt,
    last: new Date(info.mtimeMs).toISOString(),
    size: info.size,
  };
}

function codexHistory(home, before) {
  const root = join(home, "sessions");
  const files = [];
  const walk = (folder, depth) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory() && depth < 3) walk(path, depth + 1);
      else if (depth === 3 && entry.isFile() && entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl")) {
        try {
          const info = statSync(path);
          if (info.size > 0 && (before === 0 || info.mtimeMs < before)) files.push({ file: path, info });
        } catch {
          // A file removed while the folder is listed is no past thread.
        }
      }
    }
  };
  if (existsSync(root)) walk(root, 0);
  files.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  const names = threadNames(home);
  // A page holds HISTORY_PAGE threads; the rollouts of subagents are passed over and do not count.
  const out = [];
  let index = 0;
  for (; index < files.length && out.length < HISTORY_PAGE; index += 1) {
    const entry = codexPast(home, files[index].file, files[index].info, names);
    if (entry !== null) out.push(JSON.stringify(entry));
  }
  const next = index < files.length ? Math.ceil(files[index - 1].info.mtimeMs) : null;
  process.stdout.write(`${out.length > 0 ? `${out.join("\n")}\n` : ""}${JSON.stringify({ next, total: files.length })}\n`);
}

// Codex keeps no entry by process. A process holds open the lock thread-writer-locks/<thread>.lock of each thread that it writes, from the
// start of the thread or of its resume until the process ends: the thread of its session, a thread that /new started after it, and the
// thread of each subagent. The files that a process holds open are listed by the system (/proc/<pid>/fd, else lsof), so the threads of a
// process are known from the process itself; the thread of its session is the newest of them that is not a subagent.
const THREAD = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function heldFiles(pid) {
  const fds = `/proc/${pid}/fd`;
  if (existsSync(fds)) {
    return readdirSync(fds).map((fd) => {
      try {
        return readlinkSync(join(fds, fd));
      } catch {
        return null;
      }
    }).filter((path) => path !== null);
  }
  let out;
  try {
    out = execFileSync(existsSync("/usr/sbin/lsof") ? "/usr/sbin/lsof" : "lsof", ["-n", "-P", "-Fn", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 24 });
  } catch (error) {
    // lsof exits with 1 for a process that is gone or a file that it could not read, and prints what it found.
    if (error.status !== 1) fail(`lsof: ${error.message}`);
    out = typeof error.stdout === "string" ? error.stdout : "";
  }
  return out.split("\n").filter((line) => line.startsWith("n")).map((line) => line.slice(1));
}

// The time of a thread, from its identifier, a UUID version 7 whose first 48 bits are the milliseconds of its start; null for another form.
function threadTime(id) {
  if (id[14] !== "7") return null;
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

const pad = (value) => String(value).padStart(2, "0");

// The rollout of a thread: <home>/sessions/<year>/<month>/<day>/rollout-<time>-<thread>.jsonl, in the folder of the local day of its start.
// The day of the time of its identifier and the days around it are read, so a change of the time zone finds it too; a thread of another
// form of identifier is looked for in every day. Null while the thread has no rollout: Codex makes it at the first prompt.
function rolloutOf(home, id) {
  const sessions = join(home, "sessions");
  const time = threadTime(id);
  let days;
  if (time !== null) {
    days = [0, -1, 1].map((shift) => new Date(time + shift * 86400000)).map((day) => join(sessions, String(day.getFullYear()), pad(day.getMonth() + 1), pad(day.getDate())));
  } else {
    const below = (folder) => (existsSync(folder) ? readdirSync(folder).filter((name) => /^[0-9]+$/u.test(name)).sort().reverse().map((name) => join(folder, name)) : []);
    days = below(sessions).flatMap(below).flatMap(below);
  }
  for (const day of days) {
    if (!existsSync(day)) continue;
    const name = readdirSync(day).find((entry) => entry.startsWith("rollout-") && entry.endsWith(`-${id}.jsonl`));
    if (name !== undefined) return join(day, name);
  }
  return null;
}

// The first record of a rollout, session_meta, which names the thread, its folder, its version and the parent of a subagent.
function firstRecord(file) {
  const fd = openSync(file, "r");
  try {
    let data = Buffer.alloc(0);
    for (let at = 0; at < 1 << 24; ) {
      const buffer = Buffer.alloc(1 << 16);
      const count = readSync(fd, buffer, 0, buffer.length, at);
      if (count === 0) return null;
      at += count;
      data = Buffer.concat([data, buffer.subarray(0, count)]);
      const end = data.indexOf(10);
      if (end >= 0) return JSON.parse(data.subarray(0, end).toString("utf8"));
    }
    return null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

// The name that Codex gave a thread, the last entry of the thread in session_index.jsonl.
function threadName(home, id) {
  const index = join(home, "session_index.jsonl");
  if (!existsSync(index)) return null;
  let name = null;
  for (const line of readFileSync(index, "utf8").split("\n")) {
    if (!line.includes(id)) continue;
    try {
      const value = JSON.parse(line);
      if (value.id === id && typeof value.thread_name === "string") name = value.thread_name;
    } catch {
      // A line that is not whole names nothing.
    }
  }
  return name;
}

function codexLocate(pid, home) {
  const folder = join(home, "thread-writer-locks");
  if (!existsSync(folder)) return null;
  // The system names the files that a process holds by their real path.
  const real = `${realpathSync(folder)}/`;
  const threads = [];
  for (const path of heldFiles(pid)) {
    if (!path.startsWith(real) || !path.endsWith(".lock")) continue;
    const id = path.slice(real.length, -5);
    if (!THREAD.test(id)) continue;
    let born;
    try {
      const info = statSync(join(folder, `${id}.lock`));
      born = info.birthtimeMs > 0 ? info.birthtimeMs : info.ctimeMs;
    } catch {
      continue;
    }
    const file = rolloutOf(home, id);
    const first = file === null ? null : firstRecord(file);
    const meta = first?.type === "session_meta" ? first.payload ?? null : null;
    if (typeof meta?.parent_thread_id === "string" || (meta?.source !== null && typeof meta?.source === "object" && meta.source.subagent !== undefined)) continue;
    threads.push({ id, born, file, meta });
  }
  if (threads.length === 0) return null;
  threads.sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const { id, file, meta } = threads.at(-1);
  return {
    pid: Number(pid),
    home,
    session: id,
    cwd: meta?.cwd ?? null,
    status: null,
    name: null,
    title: threadName(home, id),
    started: meta?.timestamp ?? null,
    version: meta?.cli_version ?? null,
    file,
  };
}

// The codex homes of a root: the root when it holds thread locks, else each folder inside it that holds them.
function codexHomesOf(root) {
  if (existsSync(join(root, "thread-writer-locks"))) return [root];
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "thread-writer-locks")))
    .map((entry) => join(root, entry.name));
}

// The watch of the codex threads of the roots of a kind: the folder of the locks, whose time changes when a thread starts or its process ends, the locks
// of the running threads, the rollout of each and the names of the threads. A process that keeps its rollout open while it appends is not
// reported at each write by the file events of every system, so the watch reads the times of these few files every 100 ms; it exits at a
// change after since, or when a lock that it saw is gone.
function codexWatch(roots, since) {
  const rollouts = new Map();
  const paths = () => {
    const found = [];
    for (const home of roots.flatMap(codexHomesOf)) {
      found.push(join(home, "session_index.jsonl"));
      const folder = join(home, "thread-writer-locks");
      found.push(folder);
      for (const name of readdirSync(folder)) {
        if (!name.endsWith(".lock")) continue;
        found.push(join(folder, name));
        const id = name.slice(0, -5);
        if (!rollouts.get(id)) rollouts.set(id, rolloutOf(home, id));
        if (rollouts.get(id)) found.push(rollouts.get(id));
      }
    }
    return found;
  };
  const locks = (list) => list.filter((path) => path.endsWith(".lock"));
  const seen = new Set(locks(paths()));
  const check = () => {
    const now = paths();
    const gone = [...seen].filter((path) => !now.includes(path));
    const changed = [...changedSince(now, since), ...gone];
    if (changed.length > 0) {
      process.stdout.write(`${JSON.stringify({ changed, time: Date.now() })}\n`);
      process.exit(0);
    }
  };
  check();
  setInterval(check, 100);
}

// Whether text names one absolute folder or several, each on a line of its own.
const folders = (text) => typeof text === "string" && text.split("\n").every((line) => line.startsWith("/") && line.length > 1);

const [mode, first, second] = process.argv.slice(2);
if (mode === "locate") {
  if (!/^[1-9][0-9]*$/.test(first ?? "")) fail("locate needs a process id");
  if (typeof second !== "string" || !second.startsWith("/")) fail("locate needs an absolute home folder");
  let found;
  try {
    found = locate(first, second);
  } catch (error) {
    fail(error.message);
  }
  process.stdout.write(`${JSON.stringify(found)}\n`);
} else if (mode === "read") {
  if (typeof first !== "string" || !first.startsWith("/") || !first.endsWith(".jsonl")) fail("read needs the absolute path of a session file");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("read needs a byte offset");
  read(first, Number(second));
} else if (mode === "watch") {
  if (!folders(first)) fail("watch needs absolute folders, one on each line");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("watch needs a time in milliseconds");
  watchRoots(first.split("\n"), Number(second));
} else if (mode === "relay") {
  if (typeof first !== "string" || !/^\/.+\/soksak-sessions\/[A-Za-z0-9-]{1,128}$/.test(first)) fail("relay needs the absolute folder <home>/soksak-sessions/<session>");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("relay needs a byte offset");
  relay(first, Number(second));
} else if (mode === "codex-history") {
  if (typeof first !== "string" || !first.startsWith("/")) fail("codex-history needs an absolute home folder");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("codex-history needs a time in milliseconds");
  codexHistory(first, Number(second));
} else if (mode === "history") {
  if (typeof first !== "string" || !first.startsWith("/")) fail("history needs an absolute home folder");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("history needs a time in milliseconds");
  history(first, Number(second));
} else if (mode === "codex-locate") {
  if (!/^[1-9][0-9]*$/.test(first ?? "")) fail("codex-locate needs a process id");
  if (typeof second !== "string" || !second.startsWith("/")) fail("codex-locate needs an absolute home folder");
  process.stdout.write(`${JSON.stringify(codexLocate(first, second))}\n`);
} else if (mode === "codex-watch") {
  if (!folders(first)) fail("codex-watch needs absolute folders, one on each line");
  if (!/^(0|[1-9][0-9]*)$/.test(second ?? "")) fail("codex-watch needs a time in milliseconds");
  codexWatch(first.split("\n"), Number(second));
} else {
  fail("the mode is locate, read, watch, relay, history, codex-locate, codex-watch or codex-history");
}
