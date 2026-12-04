#!/usr/bin/env node
// Cleans a recorded timeline for the repository (docs/spec/sessions.md#mock):
//   node test/mock/record/clean.mjs <agent> <timeline.jsonl> > test/mock/timelines/<agent>.jsonl
// It keeps the entries of the recorded session and drops the changes that other sessions of the person made to the same home at that time:
// an entry is kept when its path names the project folder, a session of the recording, a process of the recording or a file that only a
// session of the recording made. The texts of the conversation are kept, as the scenario and the agent wrote them; every other text, such
// as the settings, the instructions, the listings of tools and skills, the account values, the tokens and the shell snapshots of the person,
// is masked letter by letter, so the timeline keeps the shapes and sizes of the files and none of the values of the person. The home folder
// of the person becomes {home} and the name of the person becomes person.
import { readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";

const [agent, timelinePath] = process.argv.slice(2);
const rows = readFileSync(timelinePath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const begin = rows.find((row) => row.op === "begin");
const slug = begin.project.replaceAll(/[^A-Za-z0-9]/gu, "-");
const person = homedir();
const name = userInfo().username;

// The placeholders of the project and the markup tags that the readers parse stay as they are.
const mask = (text) => text.split(/(\{project(?:-path)?\}|\{home\}|<\/?[a-z][a-z-]*>)/u).map((part, index) => (index % 2 === 1 ? part : maskPart(part))).join("");
const maskPart = (text) => text.replace(/[A-Za-z]/gu, (letter) => (letter === letter.toUpperCase() ? "X" : "x")).replace(/[0-9]/gu, "0").replace(/[ㄱ-ㆎ가-힣]/gu, "가");
// The project folder of the recording, also as the path under /var that names the same folder, and its folder name in the home.
const projects = [begin.project, begin.project.replace(/^\/private\/var\//u, "/var/")];
const personal = (text) => projects
  .reduce((value, project) => value.replaceAll(project, "{project-path}"), text)
  .replaceAll(slug, "{project}")
  .replaceAll(person, "{home}")
  .replaceAll(name, "person");

// The keys whose values are identifiers, names of kinds, times and texts of the scenario, kept as they are in every record.
const STRUCTURAL = new Set([
  "type", "subtype", "uuid", "parentUuid", "logicalParentUuid", "sessionId", "session_id", "timestamp", "id", "tool_use_id", "role", "model",
  "operation", "permissionMode", "level", "status", "commandMode", "taskType", "taskId", "agentId", "backgroundTaskId", "stop_reason",
  "version", "entrypoint", "gitBranch", "isSidechain", "isMeta", "hookEvent", "toolUseID", "promptId", "cwd", "pid", "startedAt",
  "procStart", "peerProtocol", "nameSource", "nameSince", "waitingFor", "customTitle", "aiTitle", "agentName", "leafUuid", "messageId",
  "requestId", "lastPrompt", "call_id", "turn_id", "cli_version", "model_provider", "task_id", "outputFilePath", "outputFile",
]);

// A value of the conversation: the content of a prompt, an answer, a call or a result, kept whole.
function conversation(record) {
  if (agent === "claude") return record.type === "user" || record.type === "assistant";
  if (agent === "codex") {
    const payload = record.payload ?? {};
    if (record.type === "response_item") {
      if (payload.type === "message" && payload.role === "user") {
        const text = JSON.stringify(payload.content ?? "");
        return !/environment_context|AGENTS\.md|<user_instructions>|<permissions instructions>|<skills_instructions>|<apps_instructions>/u.test(text);
      }
      return payload.type !== "message" || payload.role === "assistant";
    }
    return record.type === "event_msg" && ["user_message", "agent_message", "agent_reasoning", "exec_command_end", "patch_apply_end", "task_complete"].includes(payload.type);
  }
  return false;
}

function scrub(value, key, keep) {
  if (typeof value === "string") return keep || STRUCTURAL.has(key) ? personal(value) : mask(personal(value));
  if (Array.isArray(value)) return value.map((member) => scrub(member, key, keep));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([member, inner]) => [member, scrub(inner, member, keep)]));
  }
  return value;
}

// The message of a prompt or an answer. The words that the model writes, its answers, its thinking, the prompts of its subagents and the
// results of tasks, can repeat the instructions of the person, so they are masked; the prompts of the scenario, the calls with their files,
// commands and patterns, and the results of the calls are kept. The text that the program adds to a prompt, such as its reminders, the
// output of a local command (which shows the hooks of the person) and the summary of a compaction, and the names of the tools that a tool
// search found are masked.
const CALL_KEYS = new Set(["command", "file_path", "path", "pattern", "url", "content", "old_string", "new_string", "run_in_background", "subagent_type", "description", "glob", "type", "replace_all", "timeout", "task_id", "notebook_path"]);

function conversationMessage(message, record) {
  const model = message.role === "assistant" || record.isSidechain === true || record.isCompactSummary === true;
  const text = (value) => {
    if (model) return mask(personal(value));
    return promptText(value);
  };
  const block = (value) => {
    if (typeof value === "string") return text(value);
    if (value?.type === "text") return { ...value, text: text(value.text ?? "") };
    if (value?.type === "thinking") return { ...value, thinking: mask(value.thinking ?? ""), signature: mask(value.signature ?? "") };
    if (value?.type === "tool_reference") return { ...value, tool_name: mask(value.tool_name ?? "") };
    if (value?.type === "tool_use") {
      const input = Object.fromEntries(Object.entries(value.input ?? {}).map(([key, member]) => [key, CALL_KEYS.has(key) ? scrub(member, key, true) : scrub(member, key, false)]));
      return { ...value, input };
    }
    if (value?.type === "tool_result") return { ...value, content: Array.isArray(value.content) ? value.content.map(block) : block(value.content ?? "") };
    return scrub(value, "", false);
  };
  const content = message.content;
  return { ...scrub({ ...message, content: null }, "", false), content: Array.isArray(content) ? content.map(block) : block(content ?? "") };
}

// The text of a prompt of the scenario or of a notice that the program gives the session, such as the notification of a task: its
// identifiers and states are kept, and the result that a task wrote, the reminders of the program and the output of a local command are
// masked.
function promptText(value) {
  if (/<system-reminder>|<local-command-std(out|err)>/u.test(value)) return mask(personal(value));
  return personal(value).replace(/<result>[\s\S]*?<\/result>/gu, (found) => mask(found)).replace(/<summary>[\s\S]*?<\/summary>/gu, (found) => mask(found));
}

function cleanLine(line) {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return mask(personal(line));
  }
  // A prompt that waited in the queue, such as the notification of a task, keeps the text of a prompt.
  if (record?.type === "attachment" && record.attachment?.type === "queued_command" && typeof record.attachment.prompt === "string") {
    const kept = scrub(record, "", false);
    kept.attachment.prompt = promptText(record.attachment.prompt);
    return JSON.stringify(kept);
  }
  if (record?.isMeta === true) return JSON.stringify(scrub(record, "", false));
  if (!conversation(record)) return JSON.stringify(scrub(record, "", false));
  const { message, payload, toolUseResult, ...rest } = record;
  const kept = scrub(rest, "", false);
  if (message !== undefined) kept.message = conversationMessage(message, record);
  if (payload !== undefined) kept.payload = scrub(payload, "payload", true);
  // The result of a tool search names the tools of the person.
  // The result of a call keeps the values of the call; the result of a tool search names the tools of the person, and the result of a
  // subagent holds its words, so both are masked.
  const plain = toolUseResult !== null && typeof toolUseResult === "object" && !Array.isArray(toolUseResult.matches) && toolUseResult.agentId === undefined;
  if (toolUseResult !== undefined) kept.toolUseResult = scrub(toolUseResult, "toolUseResult", plain || typeof toolUseResult === "string");
  return JSON.stringify(kept);
}

function cleanText(path, text) {
  if (path.endsWith(".jsonl")) return text.split("\n").map((line) => (line === "" ? "" : cleanLine(line))).join("\n");
  if (/^home:sessions\/\d+\.json$/u.test(path) || path.endsWith(".meta.json") || path.endsWith("custom-title.json")) {
    try {
      return `${JSON.stringify(scrub(JSON.parse(text), "", false))}${text.endsWith("\n") ? "\n" : ""}`;
    } catch {
      return mask(personal(text));
    }
  }
  if (path.startsWith("project:")) return personal(text);
  if (path.startsWith("tasks:")) return personal(text);
  return mask(personal(text));
}

// The sessions and processes of the recording: the sessions that the entries of its processes name, and the processes of those entries.
const sessions = new Set();
const pids = new Set();
for (const row of rows) {
  if (row.op === "write" && /^home:sessions\/\d+\.json$/u.test(row.path ?? "")) {
    try {
      const value = JSON.parse(row.text);
      if (personal(value.cwd ?? "") === personal(begin.project) || value.cwd === begin.project) {
        sessions.add(value.sessionId);
        pids.add(String(value.pid));
      }
    } catch {
      // A partly written entry names nothing.
    }
  }
  if (row.op === "append" && (row.path ?? "").includes(slug)) {
    for (const line of row.text.split("\n")) {
      const found = /"(?:sessionId|session_id|id)":"([0-9a-f-]{36})"/u.exec(line);
      if (found !== null) sessions.add(found[1]);
    }
  }
}
for (const row of rows) {
  if (row.op === "process") pids.add(String(row.pid));
}

function ours(path) {
  if (path.startsWith("project:") || path.startsWith("tasks:")) return true;
  if (path.includes(slug)) return true;
  for (const session of sessions) if (path.includes(session) || path.includes(`session-${session.slice(0, 8)}`)) return true;
  const process = /^home:sessions\/(\d+)[.]/u.exec(path);
  if (process !== null) return pids.has(process[1]);
  return false;
}

const kept = [];
for (const row of rows) {
  if (row.path === undefined) {
    if (row.op === "begin") kept.push({ ...row, project: "/mock/project", home: "/mock/home" });
    else if (row.op === "stopped") kept.push({ ...row, screen: mask(personal(row.screen ?? "")) });
    else kept.push(row);
    continue;
  }
  if (!ours(row.path)) continue;
  const path = personal(row.path);
  const entry = { ...row, path };
  if (typeof row.text === "string") entry.text = cleanText(row.path, row.text);
  kept.push(entry);
}
for (const row of kept) process.stdout.write(`${JSON.stringify(row)}\n`);
