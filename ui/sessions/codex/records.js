// The events of the session model (../model.js) that one record of a Codex rollout gives (docs/spec/sessions.md#codex). A rollout holds
// one JSON record per line: session_meta names the thread, turn_context the model and the sandbox of a turn, response_item the items that
// the model sees (messages, calls and their outputs), event_msg the events of the thread (the completed items, the end of a turn, the token
// counts) and compacted a compaction. A prompt, an answer and the reasoning are read from their completed items, which hold the text without
// the context that Codex adds to a prompt; a call is read from its response item. In code mode the model calls one tool, exec, whose
// JavaScript calls the tools of Codex; the completed items of the commands, file changes and subagents that the code runs come between the
// call and its output and fill its result.
import { interruptEvents, messageEvents, sokMessage } from "../claude/records.js";
import { codexRateLimits } from "../rate-limits.js";

// The kind of each tool of Codex. A tool of a namespace is named <namespace>__<tool>, and a tool of an MCP server mcp__<server>__<tool>.
const KINDS = {
  exec_command: "bash", write_stdin: "bash", shell: "bash", shell_command: "bash", local_shell: "bash", unified_exec: "bash",
  apply_patch: "edit",
  read_file: "read", view_image: "read",
  list_dir: "search", grep_files: "search", file_search: "search", tool_search: "search", ALL_TOOLS: "search",
  web_search: "web", web_fetch: "web",
  update_plan: "todo",
  create_goal: "plan", update_goal: "plan", get_goal: "plan",
  spawn_agent: "agent", send_input: "agent", wait_agent: "agent", wait: "agent", close_agent: "agent", resume_agent: "agent",
  list_agents: "agent", followup_task: "agent", stop_agent: "agent",
  request_user_input: "question",
};
export function toolKind(name) {
  if (name.startsWith("mcp__")) return "mcp";
  const tool = name.includes("__") ? name.slice(name.lastIndexOf("__") + 2) : name;
  return KINDS[tool] ?? "other";
}

// The records and events that hold nothing that the session model draws.
const SILENT = new Set(["world_state", "token_usage_record"]);
const SILENT_EVENTS = new Set(["task_started", "thread_settings_applied", "item_started", "user_message", "agent_message", "agent_reasoning", "thread_name_updated"]);
const SILENT_ITEMS = new Set(["ContextCompaction"]);

const clip = (text, max) => (typeof text === "string" && text.length > max ? `${text.slice(0, max)}…` : text);

// The text of the content of a message or an item: its text parts, joined.
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part) => typeof part?.text === "string").map((part) => part.text).join("\n");
}

// The value of a string argument of the code of a call, such as cmd:"ls"; null when the code names none.
function argument(code, name) {
  const found = new RegExp(`\\b${name}\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`, "u").exec(code);
  if (found === null) return null;
  try {
    return JSON.parse(found[1]);
  } catch {
    return null;
  }
}

// The call of the code of exec: the first tool that the code calls, and the input that a reader draws of it.
function codeCall(code) {
  const tool = /\btools\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/u.exec(code)?.[1] ?? (/\bALL_TOOLS\b/u.test(code) ? "ALL_TOOLS" : "exec");
  const input = { code };
  const command = argument(code, "cmd") ?? argument(code, "command");
  if (command !== null) input.command = command;
  const file = /\*\*\* (?:Add|Update|Delete) File: ([^\n\\"]+)/u.exec(code);
  if (file !== null) input.path = file[1].trim();
  const message = argument(code, "message");
  if (message !== null && toolKind(tool) === "agent") input.description = message.split("\n")[0];
  return { name: tool, input };
}

// The call of a function call: its name and its arguments.
function functionCall(payload) {
  let input;
  try {
    input = typeof payload.arguments === "string" ? JSON.parse(payload.arguments) : payload.arguments ?? {};
  } catch {
    input = { arguments: payload.arguments };
  }
  if (input === null || typeof input !== "object" || Array.isArray(input)) input = { arguments: input };
  if (Array.isArray(input.command)) input = { ...input, command: input.command.join(" ") };
  else if (typeof input.cmd === "string" && input.command === undefined) input = { ...input, command: input.cmd };
  return { name: payload.name ?? "function", input };
}

// The state of a call from the first line of its output: the script of exec completed, failed or was terminated.
function outputState(text, payload) {
  if (/^Script (failed|error)/u.test(text)) return "failed";
  if (/^Script terminated|^aborted by user/u.test(text)) return "stopped";
  if (payload.output !== null && typeof payload.output === "object" && payload.output.success === false) return "failed";
  return "done";
}

const FILE_OPS = { add: "create", update: "update", delete: "delete" };
const TASK_STATES = { completed: "completed", errored: "failed", failed: "failed", shutdown: "stopped", interrupted: "stopped", not_found: "failed" };

// The events of the states of subagents, {thread: state}, where a final state is an object {completed: text} or {errored: text}.
function agentStates(states, time) {
  const events = [];
  for (const [id, value] of Object.entries(states ?? {})) {
    if (value === null || typeof value !== "object") continue;
    const [status, text] = Object.entries(value)[0] ?? [];
    if (TASK_STATES[status] === undefined) continue;
    events.push({ type: "task", id, taskKind: "agent", state: TASK_STATES[status], time, output: typeof text === "string" ? clip(text, 20000) : null });
  }
  return events;
}

/**
 * A reader of one rollout: it keeps the calls that it has read and the call whose code runs now, because an output names only the
 * identifier of its call and the items of the code come before it. Each line goes through read once, in file order.
 */
export function createReader() {
  const calls = new Map();
  let open = null;
  let place = { cwd: null, branch: null };
  let model = null;
  let mode = null;
  let effort = null;

  function placeEvents(cwd, branch) {
    if (typeof cwd !== "string" || (cwd === place.cwd && branch === place.branch)) return [];
    place = { cwd, branch };
    return [{ type: "place", cwd, branch }];
  }

  // The events of an item that the code of the open call ran, or that the thread ran by itself.
  function nestedItem(item, time) {
    const call = open === null ? null : calls.get(open);
    const events = [];
    switch (item.type) {
      case "CommandExecution": {
        const command = Array.isArray(item.command) ? item.command.at(-1) : item.command ?? null;
        const run = { command, exitCode: item.exit_code ?? null, output: clip(item.aggregated_output ?? "", 20000) };
        if (call !== null) call.commands.push(run);
        else {
          events.push({ type: "tool.call", id: item.id, name: "exec_command", kind: "bash", input: { command }, time });
          events.push({ type: "tool.result", id: item.id, time, state: item.status === "failed" ? "failed" : "done", result: { stdout: run.output, exitCode: run.exitCode, text: run.output } });
        }
        return events;
      }
      case "FileChange": {
        const ok = item.status === "completed";
        for (const [path, change] of Object.entries(item.changes ?? {})) {
          const op = FILE_OPS[change?.type] ?? "update";
          if (call !== null) call.files.push({ path, op });
          if (ok) events.push({ type: "file", path, op, time });
        }
        return events;
      }
      case "CollabAgentToolCall": {
        if (item.tool === "spawn_agent") {
          for (const id of item.receiver_thread_ids ?? []) {
            events.push({ type: "task", id, taskKind: "agent", description: typeof item.prompt === "string" ? item.prompt.split("\n")[0] : null, state: "running", time, tool: open });
            if (call !== null) call.agents.push(id);
          }
          return events;
        }
        return agentStates(item.agents_states, time);
      }
      default:
        return [{ type: "unknown", key: `item:${item.type}`, time }];
    }
  }

  function itemEvents(item, time) {
    if (item === null || typeof item !== "object") return [];
    switch (item.type) {
      case "UserMessage": {
        const text = textOf(item.content);
        return messageEvents(text, item.id, time) ?? [{ type: "user", id: item.id, time, text }];
      }
      case "AgentMessage":
        return [{ type: "assistant", block: "text", id: item.id, time, text: textOf(item.content) }];
      case "Reasoning": {
        const text = (item.summary_text ?? []).join("\n");
        const durationMs = Number.isFinite(item.completed_at_ms - item.started_at_ms) ? item.completed_at_ms - item.started_at_ms : null;
        return text === "" ? [] : [{ type: "assistant", block: "thinking", id: item.id, time, text, durationMs }];
      }
      default:
        return SILENT_ITEMS.has(item.type) ? [] : nestedItem(item, time);
    }
  }

  function callEvents(payload, time) {
    const { name, input } = payload.type === "custom_tool_call" && payload.name === "exec" ? codeCall(payload.input ?? "") : payload.type === "custom_tool_call" ? { name: payload.name, input: { input: payload.input } } : functionCall(payload);
    calls.set(payload.call_id, { name, commands: [], files: [], agents: [] });
    open = payload.call_id;
    const kind = toolKind(name);
    const sent = kind === "bash" ? sokMessage(input.command) : null;
    return [{ type: "tool.call", id: payload.call_id, name, kind: sent === null ? kind : "message", input, time, ...(sent === null ? {} : { message: sent }) }];
  }

  function outputEvents(payload, time) {
    const call = calls.get(payload.call_id);
    if (call === undefined) return [];
    if (open === payload.call_id) open = null;
    const output = payload.output;
    const parts = Array.isArray(output) ? output : null;
    const text = parts !== null ? textOf(parts) : typeof output === "string" ? output : textOf(output?.content ?? output?.body ?? "");
    const state = outputState(parts?.[0]?.text ?? text, payload);
    const result = { text: clip(text, 20000) };
    const first = call.commands[0];
    if (first !== undefined) {
      result.stdout = first.output;
      result.exitCode = first.exitCode;
      result.commands = call.commands;
    }
    if (call.files.length > 0) result.files = call.files;
    if (call.agents.length > 0) result.agents = call.agents;
    return [{ type: "tool.result", id: payload.call_id, time, state, result }];
  }

  // The text of a message of the thread to the model: the notice of a subagent that ended, the context that Codex adds, or a prompt.
  function userMessage(payload, time) {
    const text = textOf(payload.content);
    const notice = /<subagent_notification>([\s\S]*?)<\/subagent_notification>/u.exec(text);
    if (notice === null) return [];
    try {
      const value = JSON.parse(notice[1]);
      const events = agentStates({ [value.agent_path]: value.status }, time);
      const output = events[0]?.output ?? null;
      return [...events, { type: "system", subtype: "task", time, text: output, data: { task: value.agent_path ?? null, state: events[0]?.state ?? null } }];
    } catch {
      return [{ type: "unknown", key: "subagent_notification", time }];
    }
  }

  return function read(record) {
    if (record === null || typeof record !== "object" || typeof record.type !== "string") return [{ type: "unknown", key: "not a record" }];
    const payload = record.payload ?? {};
    const time = record.timestamp;
    switch (record.type) {
      case "session_meta":
        return placeEvents(payload.cwd, payload.git?.branch ?? null);
      case "turn_context": {
        const events = placeEvents(payload.cwd, place.branch);
        if (typeof payload.model === "string" && payload.model !== model) {
          model = payload.model;
          events.push({ type: "model", time, model });
        }
        // The reasoning effort of the turn, which the footer of codex shows beside the model.
        if (typeof payload.effort === "string" && payload.effort !== "" && payload.effort !== effort) {
          effort = payload.effort;
          events.push({ type: "status", effort });
        }
        const next = payload.sandbox_policy?.type ?? (typeof payload.approval_policy === "string" ? payload.approval_policy : null);
        if (next !== null && next !== mode) {
          mode = next;
          events.push({ type: "mode", mode });
        }
        return events;
      }
      case "compacted":
        return [{ type: "system", subtype: "compact", time, data: { trigger: null, before: null, after: null } }];
      case "response_item":
        switch (payload.type) {
          case "custom_tool_call":
          case "function_call":
            return callEvents(payload, time);
          case "custom_tool_call_output":
          case "function_call_output":
            return outputEvents(payload, time);
          case "message":
            return payload.role === "user" ? userMessage(payload, time) : [];
          case "reasoning":
          case "additional_tools":
            return [];
          default:
            return [{ type: "unknown", key: `response_item:${payload.type}`, time }];
        }
      case "event_msg":
        switch (payload.type) {
          case "item_completed":
            return itemEvents(payload.item, time);
          // A turn that failed, such as one whose model the account does not serve, ends with the error that Codex writes in place of
          // its answer; the error is the system item error that a refusal of the service gives in every kind.
          case "task_complete": {
            const end = { type: "turn.end", time, durationMs: payload.duration_ms ?? null };
            if (payload.error === null || payload.error === undefined) return [end];
            return [{ type: "system", subtype: "error", time, text: payload.error.message ?? null, data: { status: null } }, end];
          }
          // A turn that the person interrupted, or that another turn replaced, ends without its streamed answer, which Codex does not write.
          case "turn_aborted":
            return interruptEvents(time, { reason: payload.reason ?? "interrupted", durationMs: payload.duration_ms ?? null });
          case "token_count": {
            const events = [];
            const limits = codexRateLimits(payload.rate_limits);
            if (limits !== null) events.push({ type: "status", rateLimits: limits });
            const usage = payload.info?.last_token_usage;
            if (typeof usage?.input_tokens === "number") {
              events.push({ type: "context", time, context: { tokens: usage.input_tokens, window: payload.info.model_context_window ?? null } });
            }
            return events;
          }
          case "error":
            return [{ type: "system", subtype: "error", time, text: payload.message ?? null, data: { status: null } }];
          default:
            return SILENT_EVENTS.has(payload.type) ? [] : [{ type: "unknown", key: `event_msg:${payload.type}`, time }];
        }
      default:
        return SILENT.has(record.type) ? [] : [{ type: "unknown", key: record.type, time }];
    }
  };
}
