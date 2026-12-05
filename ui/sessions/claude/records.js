// The events of the session model (../model.js) that one record of a Claude Code session file gives (docs/spec/sessions.md#claude).
// A session file holds one JSON record per line. recordEvents reads one parsed record and returns its events in order; a record of a
// type that the plugin does not draw gives no event, and a record of a type that the plugin does not know gives one unknown event, so a
// reader can count what a new release of the agent writes.

// The kind of each tool of the agent. A tool of an MCP server is named mcp__<server>__<tool>.
const KINDS = {
  Bash: "bash", BashOutput: "bash", KillShell: "bash", Monitor: "bash",
  Read: "read", NotebookRead: "read",
  Write: "edit", Edit: "edit", MultiEdit: "edit", NotebookEdit: "edit",
  Grep: "search", Glob: "search", LS: "search", ToolSearch: "search",
  WebFetch: "web", WebSearch: "web",
  Agent: "agent", Task: "agent",
  TodoWrite: "todo", TaskCreate: "todo", TaskUpdate: "todo", TaskList: "todo", TaskGet: "todo",
  ExitPlanMode: "plan", EnterPlanMode: "plan",
  AskUserQuestion: "question",
  SendMessage: "message",
  Skill: "skill",
};
export function toolKind(name) {
  if (name.startsWith("mcp__")) return "mcp";
  return KINDS[name] ?? "other";
}

// The tools whose call writes a file of the project.
const WRITERS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

// The records that hold nothing that the session model draws.
const SILENT = new Set([
  "file-history-snapshot", "file-history-delta", "api-request-blob", "api-request-route", "api-request-shape", "data-flow-records",
  "atis-latch", "data-flow-incomplete", "session-owner", "last-prompt", "tools-used", "derived-from", "mode", "summary", "bridge-session", "frame-link",
]);
const SILENT_ATTACHMENTS = new Set([
  "hook_success", "hook_additional_context", "deferred_tools_record", "agent_listing_delta", "skill_listing", "auto_mode", "instructions",
  "session_context", "date", "credential_org", "prompt_snapshot", "nested_memory", "compact_file_reference", "file", "invoked_skills",
  "thinking_drop", "silent_turn_reminder", "command_permissions", "total_tokens_reminder", "plan_file_reference", "edited_text_file",
  "remote_session_change", "session_cron_carry", "auto_mode_exit", "hook_cancelled", "critical_system_reminder", "todo_reminder", "task_reminder", "output_style",
]);
const SILENT_SYSTEM = new Set(["stop_hook_summary", "bridge_status"]);

const TAG = (name, text) => {
  const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return found === null ? null : found[1].trim();
};

// The text of a content value: a string, or the text blocks of a list.
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n");
}

const TASK_STATES = { running: "running", pending: "running", completed: "completed", failed: "failed", killed: "stopped", stopped: "stopped" };
const taskState = (status) => TASK_STATES[status] ?? "running";

// The events of a task notification, the text that the agent receives when a background task ends.
function notification(text, time) {
  const id = TAG("task-id", text);
  if (id === null) return [];
  const events = [{ type: "task", id, state: taskState(TAG("status", text)), time }];
  const summary = TAG("summary", text);
  events.push({ type: "system", subtype: "task", time, text: summary, data: { task: id, state: events[0].state } });
  return events;
}

// The events of the text of a user record: a prompt of the person, a command, the output of a command, or a notification.
// The attribute of an opening tag.
const ATTRIBUTE = (tag, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return found === null ? null : found[1];
};

const SOKSAK_MESSAGE = /^\[soksak message from (.*) \((\/[^()]*)\): [^\]]*\]\s*/u;
const SOKSAK_REPORT = /\s*\(When done, report the result with sok message send --reply \S+ --answers (\S+) "<report>"\)\s*$/u;

/**
 * The events of a text that another session or the application gave the session, or null for a text of the person: a message of another
 * Claude session (cross-session-message), a message of an agent of soksak ([soksak message from <title> (<folder>): …]), a request of the
 * application ([soksak request]) and a notice of the delivery of a message that the session sent.
 */
export function messageEvents(text, id, time, origin = null) {
  const trimmed = text.trimStart();
  if (origin?.kind === "peer" && typeof origin.body === "string") {
    return [{ type: "message", id, time, direction: "in", channel: "session", from: origin.from ?? null, name: origin.name ?? null, text: origin.body }];
  }
  const cross = /<cross-session-message\b([^>]*)>([\s\S]*?)<\/cross-session-message>/u.exec(text);
  if (cross !== null) {
    return [{ type: "message", id, time, direction: "in", channel: "session", from: ATTRIBUTE(cross[1], "from"), name: ATTRIBUTE(cross[1], "from-name"), text: cross[2].trim() }];
  }
  const soksak = SOKSAK_MESSAGE.exec(trimmed);
  if (soksak !== null) {
    const body = trimmed.slice(soksak[0].length);
    const report = SOKSAK_REPORT.exec(body);
    return [{
      type: "message", id, time, direction: "in", channel: "soksak", from: soksak[2], name: soksak[1],
      text: report === null ? body.trim() : body.slice(0, report.index).trim(), answers: report === null ? null : report[1],
    }];
  }
  if (trimmed.startsWith("[soksak request]")) {
    return [{ type: "system", subtype: "request", time, text: trimmed.slice("[soksak request]".length).trim() }];
  }
  if (trimmed.startsWith("[Cross-session delivery notice]")) {
    const recipient = /recipient: ([^;)]+)/u.exec(trimmed);
    const held = /was held|NOT delivered/u.test(trimmed);
    return [{ type: "system", subtype: "delivery", time, text: trimmed.slice("[Cross-session delivery notice]".length).trim(), data: { to: recipient?.[1] ?? null, delivered: !held } }];
  }
  return null;
}

// The words of a shell command line, with its quotes removed; null for a line that the split does not read.
function shellWords(line) {
  const words = [];
  const pattern = /'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/gu;
  for (const found of line.matchAll(pattern)) {
    if (found[1] !== undefined) words.push(found[1]);
    else if (found[2] !== undefined) words.push(found[2].replace(/\\(.)/gu, "$1"));
    else words.push(found[3]);
  }
  return words;
}

/** The message that a shell command sends with sok message send: {channel, to, text, reply, answers}, or null. */
export function sokMessage(command) {
  if (typeof command !== "string") return null;
  const line = command.split(/\n|&&|;/u).map((part) => part.trim()).find((part) => /^sok\s+message\s+send\b/u.test(part));
  if (line === undefined) return null;
  const words = shellWords(line).slice(3);
  let reply = false;
  let answers = null;
  const rest = [];
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] === "--reply") reply = true;
    else if (words[index] === "--answers") answers = words[++index] ?? null;
    else rest.push(words[index]);
  }
  if (rest.length < 2) return null;
  return { channel: "soksak", to: rest[0], text: rest.slice(1).join(" "), reply, answers };
}

// The text that Claude Code writes as a user record of the harness (rowSource harness) when the person interrupts a turn, with the
// identifier of the message that it stopped in interruptedMessageId: [Request interrupted by user], read with any words before its bracket.
const INTERRUPT = /^\[Request interrupted by user[^\]]*\]$/u;

/** The events of an interrupt: the system event interrupt and the end of the turn that it stopped. */
export function interruptEvents(time, { reason = "interrupted", message = null, durationMs = null } = {}) {
  return [{ type: "system", subtype: "interrupt", time, text: null, data: { reason, message } }, { type: "turn.end", time, durationMs }];
}

function userText(record, text) {
  const time = record.timestamp;
  if (INTERRUPT.test(text.trim())) return interruptEvents(time, { message: record.interruptedMessageId ?? null });
  if (text.includes("<task-notification>")) return notification(text, time);
  const message = messageEvents(text, record.uuid, time, record.origin);
  if (message !== null) return message;
  const command = TAG("command-name", text);
  if (command !== null) return [{ type: "user", id: record.uuid, time, text: `${command} ${TAG("command-args", text) ?? ""}`.trim(), command }];
  const output = TAG("local-command-stdout", text) ?? TAG("local-command-stderr", text);
  if (output !== null) return [{ type: "system", subtype: "command-output", time, text: output }];
  const bash = TAG("bash-input", text);
  if (bash !== null) return [{ type: "user", id: record.uuid, time, text: bash, command: "!" }];
  const bashOut = TAG("bash-stdout", text);
  if (bashOut !== null) return [{ type: "system", subtype: "command-output", time, text: [bashOut, TAG("bash-stderr", text) ?? ""].filter(Boolean).join("\n") }];
  return [{ type: "user", id: record.uuid, time, text }];
}

// The state of a tool call from its result block and the result value of the record.
function resultState(block, value) {
  const text = textOf(block.content);
  if (value !== null && typeof value === "object" && value.interrupted === true) return "stopped";
  if (block.is_error === true) {
    if (/doesn't want to proceed|was rejected|denied|permission/i.test(text)) return "denied";
    if (/interrupted/i.test(text)) return "stopped";
    return "failed";
  }
  return "done";
}

const clip = (text, max) => (typeof text === "string" && text.length > max ? `${text.slice(0, max)}…` : text);

// The result that the model keeps for a tool call: the fields that a reader draws, without the file contents that the agent repeats.
function resultOf(name, block, value) {
  const text = clip(textOf(block.content), 20000);
  if (value === null || typeof value !== "object") return { text };
  if (name === "Bash") {
    return { stdout: clip(value.stdout, 20000), stderr: clip(value.stderr, 20000), interrupted: value.interrupted === true, background: value.backgroundTaskId ?? null, text };
  }
  if (name === "Edit" || name === "MultiEdit" || name === "Write" || name === "NotebookEdit") {
    return { path: value.filePath ?? null, op: value.type === "create" ? "create" : "update", patch: Array.isArray(value.structuredPatch) ? value.structuredPatch : [], text: null };
  }
  if (name === "Read") return { path: value.file?.filePath ?? null, lines: value.file?.numLines ?? null, total: value.file?.totalLines ?? null, text: null };
  if (name === "Agent" || name === "Task") {
    return {
      agent: value.agentId ?? null,
      status: value.status ?? null,
      background: value.isAsync === true || value.status === "async_launched",
      model: value.resolvedModel ?? null,
      tokens: value.totalTokens ?? null,
      tools: value.totalToolUseCount ?? null,
      durationMs: value.totalDurationMs ?? null,
      output: value.outputFile ?? null,
      text,
    };
  }
  return { text };
}

// The events of the tool results of a user record.
function toolResults(record, calls) {
  const events = [];
  const value = record.toolUseResult ?? null;
  for (const block of record.message.content) {
    if (block?.type !== "tool_result") continue;
    const name = calls.get(block.tool_use_id) ?? null;
    const state = resultState(block, value);
    const result = resultOf(name ?? "", block, value);
    events.push({ type: "tool.result", id: block.tool_use_id, time: record.timestamp, state, result });
    if (state !== "done" || value === null || typeof value !== "object") continue;
    if (name !== null && WRITERS.has(name) && typeof value.filePath === "string") {
      events.push({ type: "file", path: value.filePath, op: value.type === "create" ? "create" : "update", time: record.timestamp });
    }
    if (name === "Bash" && typeof value.backgroundTaskId === "string") {
      events.push({ type: "task", id: value.backgroundTaskId, taskKind: "bash", state: "running", time: record.timestamp, tool: block.tool_use_id });
    }
    if ((name === "Agent" || name === "Task") && result.background && typeof value.agentId === "string") {
      events.push({ type: "task", id: value.agentId, taskKind: "agent", description: value.description ?? null, state: "running", time: record.timestamp, output: value.outputFile ?? null, tool: block.tool_use_id });
    }
    if (name === "TaskStop" && typeof value.task_id === "string") {
      events.push({ type: "task", id: value.task_id, state: "stopped", time: record.timestamp });
    }
  }
  return events;
}

// The servers named by tool names of the form mcp__<server>__<tool>.
const servers = (names) => [...new Set((names ?? []).filter((name) => name.startsWith("mcp__")).map((name) => name.split("__")[1]))];

function attachmentEvents(record) {
  const value = record.attachment;
  const time = record.timestamp;
  switch (value.type) {
    case "environment": {
      const snapshot = value.snapshot ?? {};
      return [{ type: "environment", time, cwd: snapshot.workingDirectory ?? null, isGitRepo: snapshot.isGitRepo === true, isWorktree: snapshot.isWorktree === true, directories: snapshot.additionalWorkingDirectories ?? [] }];
    }
    case "model":
      return typeof value.identity?.modelId === "string" ? [{ type: "model", time, model: value.identity.modelId }] : [];
    case "deferred_tools_delta":
      return [{ type: "connectors", time, pending: value.pendingMcpServers ?? [], failed: value.failedMcpServers ?? [], connected: servers(value.addedNames) }];
    case "mcp_instructions_delta":
      return [{ type: "connectors", time, pending: [], failed: [], connected: value.addedNames ?? [] }];
    case "task_status":
      return [{ type: "task", id: value.taskId, taskKind: value.taskType === "local_agent" ? "agent" : value.taskType === "local_bash" ? "bash" : "other", description: value.description ?? null, state: taskState(value.status), time, output: value.outputFilePath ?? null }];
    case "queued_command":
      if (value.commandMode === "task-notification") return notification(value.prompt ?? "", time);
      return messageEvents(value.prompt ?? "", record.uuid, time, value.origin) ?? [{ type: "user", id: record.uuid, time, text: value.prompt ?? "", queued: true }];
    case "plan_mode":
      return [{ type: "system", subtype: "plan-mode", time, data: { plan: value.planFilePath ?? null } }];
    case "plan_mode_exit":
      return [{ type: "system", subtype: "plan-mode-exit", time, data: { plan: value.planFilePath ?? null } }];
    case "goal_status":
      return [{ type: "system", subtype: "goal", time, text: value.condition ?? null, data: { met: value.met === true } }];
    case "hook_blocking_error":
    case "hook_non_blocking_error":
      return [{ type: "system", subtype: "hook-error", time, text: clip(value.stderr ?? "", 4000), data: { hook: value.hookName ?? null, blocking: value.type === "hook_blocking_error", tool: value.toolUseID ?? null } }];
    default:
      return SILENT_ATTACHMENTS.has(value.type) ? [] : [{ type: "unknown", key: `attachment:${value.type}`, time }];
  }
}

function systemEvents(record) {
  const time = record.timestamp;
  switch (record.subtype) {
    case "turn_duration":
      return [{ type: "turn.end", time, durationMs: record.durationMs ?? null }];
    case "compact_boundary": {
      const meta = record.compactMetadata ?? {};
      return [{ type: "system", subtype: "compact", time, data: { trigger: meta.trigger ?? null, before: meta.preTokens ?? null, after: meta.postTokens ?? null } }];
    }
    case "away_summary":
      return [{ type: "system", subtype: "recap", time, text: record.content ?? "" }];
    case "local_command": {
      const text = record.content ?? "";
      const output = TAG("local-command-stdout", text) ?? TAG("local-command-stderr", text);
      if (output !== null) return [{ type: "system", subtype: "command-output", time, text: output }];
      const command = TAG("command-name", text);
      return command === null ? [] : [{ type: "user", id: record.uuid, time, text: `${command} ${TAG("command-args", text) ?? ""}`.trim(), command }];
    }
    case "api_error":
      return [{ type: "system", subtype: "error", time, text: record.error?.formatted ?? record.error?.message ?? null, data: { status: record.error?.status ?? null } }];
    case "informational":
      return record.isMeta === true ? [] : [{ type: "system", subtype: "notice", time, text: record.content ?? null }];
    case "scheduled_task_fire":
      return [{ type: "system", subtype: "scheduled", time, text: record.content ?? null, data: { task: record.taskId ?? null, kind: record.taskKind ?? null } }];
    default:
      return SILENT_SYSTEM.has(record.subtype) ? [] : [{ type: "unknown", key: `system:${record.subtype}`, time }];
  }
}

// The context that the last request of the agent used, from the usage of an assistant record: the input tokens with the cached ones.
function contextOf(usage) {
  if (usage === null || typeof usage !== "object" || typeof usage.input_tokens !== "number") return null;
  return { tokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) };
}

function assistantEvents(record, calls) {
  const events = [];
  const time = record.timestamp;
  const { message } = record;
  if (typeof message.model === "string" && message.model !== "<synthetic>") events.push({ type: "model", time, model: message.model });
  for (const [index, block] of (message.content ?? []).entries()) {
    const id = `${record.uuid}:${index}`;
    if (block.type === "text") events.push({ type: "assistant", block: "text", id, time, text: block.text ?? "" });
    else if (block.type === "thinking") events.push({ type: "assistant", block: "thinking", id, time, text: block.thinking ?? "", durationMs: record.thinkingDurationMs ?? null });
    else if (block.type === "tool_use") {
      calls.set(block.id, block.name);
      const input = block.input ?? {};
      // A message that the session sends: SendMessage to another session, or sok message send in a shell command.
      const sent = block.name === "SendMessage"
        ? { channel: "session", to: input.to ?? null, text: input.message ?? "", summary: input.summary ?? null }
        : block.name === "Bash" ? sokMessage(input.command) : null;
      events.push({ type: "tool.call", id: block.id, name: block.name, kind: sent === null ? toolKind(block.name) : "message", input, time, ...(sent === null ? {} : { message: sent }) });
    }
  }
  const context = contextOf(message.usage);
  if (context !== null && record.isSidechain !== true) events.push({ type: "context", time, context });
  return events;
}

// A reader of one session file: it keeps the names of the tool calls it has read, because a result names only the identifier of its
// call. Each line goes through read once, in file order.
export function createReader() {
  const calls = new Map();
  let place = { cwd: null, branch: null };
  return function read(record) {
    if (record === null || typeof record !== "object" || typeof record.type !== "string") return [{ type: "unknown", key: "not a record" }];
    const events = [];
    if (typeof record.cwd === "string" && (record.cwd !== place.cwd || (record.gitBranch ?? null) !== place.branch)) {
      place = { cwd: record.cwd, branch: record.gitBranch ?? null };
      events.push({ type: "place", cwd: place.cwd, branch: place.branch });
    }
    switch (record.type) {
      case "custom-title":
        return [...events, { type: "title", source: "person", text: record.customTitle ?? "" }];
      case "ai-title":
        return [...events, { type: "title", source: "agent", text: record.aiTitle ?? "" }];
      case "agent-name":
        return [...events, { type: "title", source: "name", text: record.agentName ?? "" }];
      case "permission-mode":
        return [...events, { type: "mode", mode: record.permissionMode ?? null }];
      case "queue-operation":
        return [...events, { type: "queue", op: record.operation === "popAll" ? "clear" : record.operation, text: record.content ?? "", time: record.timestamp }];
      case "pr-link":
        return [...events, { type: "pr", url: record.prUrl, number: record.prNumber, repository: record.prRepository ?? null, time: record.timestamp }];
      case "api-request": {
        // A request of the main thread names the model and the effort that the session asks for; a subagent and a compaction ask apart.
        if (record.querySource !== "repl_main_thread") return events;
        const params = record.params ?? {};
        const model = typeof params.model === "string" && params.model !== "" ? params.model : null;
        const effort = typeof params.output_config?.effort === "string" && params.output_config.effort !== "" ? params.output_config.effort : null;
        return model === null && effort === null ? events : [...events, { type: "request", model, effort }];
      }
      case "cost-state":
        return [...events, { type: "cost", cost: { usd: record.totalCostUSD ?? null, linesAdded: record.totalLinesAdded ?? null, linesRemoved: record.totalLinesRemoved ?? null, durationMs: record.totalDuration ?? null, apiDurationMs: record.totalAPIDuration ?? null } }];
      case "attachment":
        return [...events, ...attachmentEvents(record)];
      case "system":
        return [...events, ...systemEvents(record)];
      case "assistant":
        // A request that the service refused, such as one for a model that does not exist or that the account does not serve, is written
        // as an assistant message with isApiErrorMessage: its text is the refusal, not an answer, and the turn ends with it.
        if (record.isApiErrorMessage === true) {
          const time = record.timestamp;
          return [...events, { type: "system", subtype: "error", time, text: textOf(record.message?.content) || null, data: { status: record.apiErrorStatus ?? null } },
            { type: "turn.end", time, durationMs: null }];
        }
        return [...events, ...assistantEvents(record, calls)];
      case "user": {
        if (record.isMeta === true) return events;
        const content = record.message?.content;
        if (Array.isArray(content) && content.some((block) => block?.type === "tool_result")) {
          // The text that the person wrote in the field of an approval, such as `Yes, then list the files` of a permission question, is a
          // text block of the record of the result, after the result: it is a line of the person.
          const said = textOf(content);
          return [...events, ...toolResults(record, calls), ...(said === "" ? [] : userText(record, said))];
        }
        const text = textOf(content);
        const images = Array.isArray(content) ? content.filter((block) => block?.type === "image").length : 0;
        if (text === "" && images === 0) return events;
        const found = userText(record, text);
        if (images > 0 && found[0]?.type === "user") found[0].images = images;
        return [...events, ...found];
      }
      default:
        return SILENT.has(record.type) ? events : [...events, { type: "unknown", key: record.type }];
    }
  };
}
