// The events of the session model (../model.js) that the relayed input of a Claude Code session gives (docs/spec/sessions.md#relay): the
// status line input, which bin/relay.mjs keeps as status.json of the session, and the hook inputs, which it appends to hooks.jsonl. The
// session file holds neither the size of the context window, the rate limits, the effort and the worktree, which only the status line
// names, nor what a session waits for, which only the hooks name.

import { claudeRateLimits } from "../rate-limits.js";

const text = (value) => (typeof value === "string" && value !== "" ? value : null);
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The status event of a status line input: the model, the effort, the context window, the cost, the rate limits and the place. */
export function statusEvent(input) {
  if (input === null || typeof input !== "object") return null;
  const window = input.context_window ?? {};
  const cost = input.cost ?? {};
  return {
    type: "status",
    at: text(input.time),
    model: input.model ? { id: text(input.model.id), name: text(input.model.display_name) } : null,
    effort: text(input.effort?.level),
    thinking: typeof input.thinking?.enabled === "boolean" ? input.thinking.enabled : null,
    fastMode: typeof input.fast_mode === "boolean" ? input.fast_mode : null,
    outputStyle: text(input.output_style?.name),
    version: text(input.version),
    name: text(input.session_name),
    contextWindow: input.context_window === undefined ? null : {
      size: number(window.context_window_size),
      usedPercentage: number(window.used_percentage),
      remainingPercentage: number(window.remaining_percentage),
      inputTokens: number(window.total_input_tokens),
      outputTokens: number(window.total_output_tokens),
    },
    cost: input.cost === undefined ? null : {
      usd: number(cost.total_cost_usd),
      durationMs: number(cost.total_duration_ms),
      apiDurationMs: number(cost.total_api_duration_ms),
      linesAdded: number(cost.total_lines_added),
      linesRemoved: number(cost.total_lines_removed),
    },
    rateLimits: claudeRateLimits(input.rate_limits),
    workspace: input.workspace ? { cwd: text(input.workspace.current_dir), project: text(input.workspace.project_dir), added: Array.isArray(input.workspace.added_dirs) ? input.workspace.added_dirs : [] } : null,
    // A session in a worktree and a session of a pull request name them in the status line input; they are kept as given.
    worktree: input.worktree ?? null,
    pr: input.pr ?? null,
  };
}

// The line of a call that waits for a permission: the tool with its command, its file or its address.
function callLine(name, input) {
  const subject = text(input?.command) ?? text(input?.file_path) ?? text(input?.path) ?? text(input?.url) ?? text(input?.pattern);
  return subject === null ? name : `${name}: ${subject}`;
}

// The kind of a wait by the type of a notification of Claude Code.
const NOTIFICATIONS = { permission_prompt: "permission", idle_prompt: "idle", elicitation_dialog: "question", auth_success: null };

// The hook events after which the session no longer waits for the person.
const ENDS = new Set(["UserPromptSubmit", "Stop", "StopFailure", "SessionEnd", "ElicitationResult"]);

/**
 * The events of one relayed hook input: a wait {kind, tool, message} for a permission request, a question, a notification and an
 * elicitation, and the end of the wait for a prompt, the end of a turn, an elicitation result and the end of the session.
 */
export function hookEvents(input) {
  if (input === null || typeof input !== "object") return [];
  const time = text(input.time);
  const event = input.hook_event_name;
  if (event === "PermissionRequest") {
    const tool = text(input.tool_name);
    if (tool === "AskUserQuestion") {
      const question = Array.isArray(input.tool_input?.questions) ? text(input.tool_input.questions[0]?.question) : null;
      return [{ type: "wait", time, kind: "question", tool, message: question }];
    }
    return [{ type: "wait", time, kind: "permission", tool, message: tool === null ? null : callLine(tool, input.tool_input) }];
  }
  if (event === "Notification") {
    const kind = NOTIFICATIONS[input.notification_type] === undefined ? "notice" : NOTIFICATIONS[input.notification_type];
    return kind === null ? [] : [{ type: "wait", time, kind, tool: null, message: text(input.message) }];
  }
  if (event === "Elicitation") return [{ type: "wait", time, kind: "elicitation", tool: text(input.mcp_server_name), message: text(input.message) }];
  if (ENDS.has(event)) return [{ type: "wait.end", time }];
  return [];
}

// The hook events that open a turn, and those that end it or the session. Claude Code runs Stop or StopFailure at the end of each turn
// that it answers, and none for a turn that the person interrupted.
const OPENS = new Set(["UserPromptSubmit"]);
const CLOSES = new Set(["Stop", "StopFailure", "SessionEnd"]);

/** Whether the relayed hook input opens a turn ("open"), ends it ("closed"), or neither (null). */
export function hookTurn(input) {
  const event = input?.hook_event_name;
  if (OPENS.has(event)) return "open";
  if (CLOSES.has(event)) return "closed";
  return null;
}

/** The prompt that the relayed hook input gives, the text that the person submitted with UserPromptSubmit, or null. */
export function hookPrompt(input) {
  return input?.hook_event_name === "UserPromptSubmit" && typeof input.prompt === "string" ? input.prompt : null;
}
