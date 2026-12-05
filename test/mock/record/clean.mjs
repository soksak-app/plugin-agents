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
  "rowSource", "interruptedMessageId", "querySource", "effort",
]);

// A value of the conversation: the content of a prompt, an answer, a call or a result, kept whole.
function conversation(record) {
  if (agent === "claude") return record.type === "user" || record.type === "assistant";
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

// The records of a Codex rollout. The prompts of the scenario, the calls with their code, commands, patches and paths, and the results of
// the calls are kept; the words of the model (its answers, its reasoning, the prompts and answers of its subagents, the texts it gives a
// goal or a plan), the instructions, the environment, the settings, the listings of tools and the account values are masked. A kept text
// has the letters of Hangul masked, because the model answers in the language of the instructions of the person.
const CODEX_STRUCTURAL = new Set([
  "thread_id", "parent_thread_id", "root_turn_id", "phase", "originator", "source", "thread_source", "history_mode", "turn_trigger", "effort",
  "tool", "sender_thread_id", "receiver_thread_ids", "agent_nickname", "collaboration_mode_kind", "window_id",
]);
const hangul = (text) => text.replace(/[ㄱ-ㆎ가-힣]/gu, "가");
const codexKept = (text) => hangul(personal(text));

function codexScrub(value, key) {
  if (typeof value === "string") return STRUCTURAL.has(key) || CODEX_STRUCTURAL.has(key) ? personal(value) : mask(personal(value));
  if (Array.isArray(value)) return value.map((member) => codexScrub(member, key));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([member, inner]) => [personal(member), codexScrub(inner, member)]));
  return value;
}

function codexKeep(value) {
  if (typeof value === "string") return codexKept(value);
  if (Array.isArray(value)) return value.map(codexKeep);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([member, inner]) => [personal(member), codexKeep(inner)]));
  return value;
}

// The arguments of the code of a call whose strings the model writes as words: the message and prompt of a subagent, the objective of a
// goal, the explanation and steps of a plan.
const PROSE_ARGUMENTS = /\b(message|prompt|objective|explanation|step|description|reason)(\s*:\s*)("(?:[^"\\]|\\.)*")/gu;
const codeText = (code) => codexKept(code).replace(PROSE_ARGUMENTS, (found, name, colon, literal) => {
  let text;
  try {
    text = JSON.parse(literal);
  } catch {
    return `${name}${colon}${mask(literal)}`;
  }
  return `${name}${colon}${JSON.stringify(mask(text))}`;
});

// The calls of the recording by identifier, and whether a call lists the tools of the person, whose result is then masked.
const codexCalls = new Map();

// The output of a call that lists the tools of the person: its first line, the state of the script, is kept, and the listing is masked.
function listingOutput(output) {
  if (!Array.isArray(output)) return codexScrub(output, "output");
  return output.map((part, index) => (index === 0 && /^Script /u.test(part?.text ?? "") ? codexKeep(part) : codexScrub(part, "output")));
}

function codexItem(item) {
  switch (item?.type) {
    case "UserMessage":
      return { ...codexScrub({ ...item, content: null }, ""), content: codexKeep(item.content) };
    case "CommandExecution":
    case "FileChange":
    case "McpToolCall":
    case "WebSearch":
      return codexKeep(item);
    case "CollabAgentToolCall":
      return { ...codexKeep({ ...item, prompt: null, agents_states: null }), prompt: codexScrub(item.prompt ?? null, "prompt"), agents_states: codexScrub(item.agents_states ?? null, "agents_states") };
    default:
      return codexScrub(item, "");
  }
}

// The rollouts of subagents, whose prompts the model wrote, so they are masked as its words are.
const subagentFiles = new Set();

function codexRecord(record, path) {
  const payload = record.payload ?? {};
  const rest = codexScrub({ ...record, payload: null }, "");
  if (record.type === "session_meta" && typeof payload.parent_thread_id === "string") subagentFiles.add(path);
  const subagent = subagentFiles.has(path);
  if (record.type === "response_item") {
    const kinds = payload.internal_chat_message_metadata_passthrough?.content_item_kinds ?? [];
    if (!subagent && payload.type === "message" && payload.role === "user" && kinds.length > 0 && kinds.every((kind) => kind === "user.text")) {
      return { ...rest, payload: { ...codexScrub({ ...payload, content: null }, ""), content: codexKeep(payload.content) } };
    }
    if (payload.type === "custom_tool_call" || payload.type === "function_call") {
      const code = payload.input ?? payload.arguments ?? "";
      codexCalls.set(payload.call_id, /ALL_TOOLS/u.test(code));
      const kept = { ...codexScrub({ ...payload, input: null, arguments: null }, ""), name: payload.name };
      if (payload.input !== undefined) kept.input = codeText(payload.input);
      if (payload.arguments !== undefined) kept.arguments = codeText(payload.arguments);
      return { ...rest, payload: kept };
    }
    if ((payload.type === "custom_tool_call_output" || payload.type === "function_call_output") && codexCalls.has(payload.call_id)) {
      const listing = codexCalls.get(payload.call_id);
      return { ...rest, payload: { ...codexScrub({ ...payload, output: null }, ""), output: listing ? listingOutput(payload.output) : codexKeep(payload.output) } };
    }
    return { ...rest, payload: codexScrub(payload, "") };
  }
  if (record.type === "event_msg") {
    // The end of an interrupted turn holds identifiers, its reason and its times.
    if (payload.type === "turn_aborted") return { ...rest, payload: codexKeep(payload) };
    // The error of a failed turn is the text that Codex writes for the refusal of the service, not words of the model; the last answer of
    // the turn is masked as the words of the model are.
    if (payload.type === "task_complete" && payload.error !== undefined && payload.error !== null) {
      return { ...rest, payload: { ...codexScrub({ ...payload, error: null }, ""), error: codexKeep(payload.error) } };
    }
    if (payload.type === "item_completed" || payload.type === "item_started") return { ...rest, payload: { ...codexScrub({ ...payload, item: null }, ""), item: subagent && payload.item?.type === "UserMessage" ? codexScrub(payload.item, "") : codexItem(payload.item) } };
    if (payload.type === "user_message") return { ...rest, payload: { ...codexScrub({ ...payload, message: null }, ""), message: codexKept(payload.message ?? "") } };
  }
  return { ...rest, payload: codexScrub(payload, "") };
}

// A line of the shared files of a Codex home, history.jsonl and session_index.jsonl: kept when it names a thread of the recording, with the
// prompt of the scenario and the name that the agent gave the thread.
function codexShared(text) {
  return text.split("\n").filter((line) => {
    if (line === "") return true;
    try {
      const value = JSON.parse(line);
      return sessions.has(value.session_id ?? value.id);
    } catch {
      return false;
    }
  }).map((line) => {
    if (line === "") return line;
    const value = JSON.parse(line);
    return JSON.stringify(Object.fromEntries(Object.entries(value).map(([key, member]) => [key, typeof member === "string" ? codexKept(member) : member])));
  }).join("\n");
}

function cleanLine(line, path) {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return mask(personal(line));
  }
  if (agent === "codex") return JSON.stringify(codexRecord(record, path));
  // A prompt that waited in the queue, such as the notification of a task, keeps the text of a prompt.
  if (record?.type === "attachment" && record.attachment?.type === "queued_command" && typeof record.attachment.prompt === "string") {
    const kept = scrub(record, "", false);
    kept.attachment.prompt = promptText(record.attachment.prompt);
    return JSON.stringify(kept);
  }
  if (record?.isMeta === true) return JSON.stringify(scrub(record, "", false));
  // A prompt that the person typed while the agent worked is queued with its text, a prompt of the scenario, which is kept as a prompt.
  if (record.type === "queue-operation" && typeof record.content === "string") {
    return JSON.stringify({ ...scrub({ ...record, content: null }, "", false), content: promptText(record.content) });
  }
  if (!conversation(record)) return JSON.stringify(scrub(record, "", false));
  // The refusal of a request, which Claude Code writes as an assistant message with isApiErrorMessage, is a text of the program, not
  // words of the model, so it is kept with its error.
  if (record.type === "assistant" && record.isApiErrorMessage === true) {
    const { message: refusal, ...others } = record;
    return JSON.stringify({ ...scrub(others, "", false), error: record.error, isApiErrorMessage: true, message: { ...scrub({ ...refusal, content: null }, "", false), content: scrub(refusal.content, "content", true) } });
  }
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

// The input that the relay of the plugin keeps for a session (bin/relay.mjs): the names of the events, the identifiers, the modes, the
// model, the folders and the prompts of the scenario are kept, the arguments of a call by the rule of the calls of the conversation, and
// every other text, such as the last answer of a turn, the suggestions of a permission and the folders outside the project, is masked.
const RELAY_KEYS = new Set([
  "time", "session_id", "transcript_path", "agent_transcript_path", "cwd", "current_dir", "project_dir", "hook_event_name", "source", "reason",
  "permission_mode", "tool_name", "notification_type", "message", "title", "prompt_id", "prompt", "agent_id", "agent_type", "level", "id",
  "display_name", "model", "version", "name", "session_name", "ttl", "mcp_server_name", "mode", "branch", "path", "original_cwd", "url",
]);

function relayValue(value, key, call) {
  if (typeof value === "string") return (call ? CALL_KEYS.has(key) : RELAY_KEYS.has(key)) ? personal(value) : mask(personal(value));
  if (Array.isArray(value)) return value.map((member) => relayValue(member, key, call));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([member, inner]) => [member, relayValue(inner, member, call || member === "tool_input")]));
  }
  return value;
}

function relayText(text) {
  const clean = (line) => {
    try {
      return JSON.stringify(relayValue(JSON.parse(line), "", false));
    } catch {
      return mask(personal(line));
    }
  };
  return text.split("\n").map((line) => (line === "" ? "" : clean(line))).join("\n");
}

function cleanText(path, text) {
  if (path.startsWith("home:soksak-sessions/")) return relayText(text);
  if (path.endsWith(".jsonl")) return text.split("\n").map((line) => (line === "" ? "" : cleanLine(line, path))).join("\n");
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
  // A Codex thread names its working folder in the first record of its rollout.
  if (agent === "codex" && row.op === "append" && /^home:sessions\/.*rollout-[^/]*\.jsonl$/u.test(row.path ?? "")) {
    for (const line of row.text.split("\n")) {
      try {
        const value = JSON.parse(line);
        if (value.type === "session_meta" && value.payload?.cwd === begin.project) sessions.add(value.payload.id);
      } catch {
        // A line that is not whole names nothing.
      }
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

// The files of a Codex home that every thread of the person appends to.
const SHARED = /^home:(history|session_index)\.jsonl$/u;

const kept = [];
for (const row of rows) {
  if (row.path === undefined) {
    if (row.op === "begin") kept.push({ ...row, project: "/mock/project", home: "/mock/home" });
    else if (row.op === "stopped") kept.push({ ...row, screen: mask(personal(row.screen ?? "")) });
    else kept.push(row);
    continue;
  }
  if (agent === "codex" && SHARED.test(row.path)) {
    if (row.op !== "append") continue;
    const text = codexShared(row.text);
    if (text.replaceAll("\n", "") === "") continue;
    kept.push({ ...row, text });
    continue;
  }
  if (!ours(row.path)) continue;
  const path = personal(row.path);
  const entry = { ...row, path };
  if (typeof row.text === "string") entry.text = cleanText(row.path, row.text);
  kept.push(entry);
}
for (const row of kept) process.stdout.write(`${JSON.stringify(row)}\n`);
