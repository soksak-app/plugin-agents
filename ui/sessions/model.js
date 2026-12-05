// The session model that every agent kind shares (docs/spec/sessions.md#model). An adapter turns the records of its agent into the
// events below; apply folds them into one plain state object, which the section and the commands of the plugin read. The state holds
// no function and no class, so a page can store it in tab state and a command can return it.

// The kinds of a tool call. An adapter names the kind of each tool of its agent; a reader draws every kind the same way for every agent.
export const TOOL_KINDS = ["bash", "read", "edit", "search", "web", "mcp", "agent", "todo", "plan", "question", "message", "skill", "other"];

// The states of a tool call.
export const TOOL_STATES = ["waiting", "running", "done", "failed", "stopped", "denied"];

// The states of a background task.
export const TASK_STATES = ["running", "completed", "failed", "stopped"];

export function emptyState(agent, session) {
  return {
    agent,
    session,
    titles: {},
    cwd: null,
    branch: null,
    environment: null,
    model: null,
    permissionMode: null,
    items: [],
    tools: {},
    tasks: {},
    queue: [],
    files: {},
    prs: {},
    connectors: { pending: [], failed: [], connected: [] },
    cost: null,
    context: null,
    compactions: 0,
    turn: null,
    turns: 0,
    firstPrompt: null,
    lastPrompt: null,
    lastAnswer: null,
    lastMessage: null,
    recap: null,
    status: null,
    wait: null,
    // The keys of the notices of the screen that the session holds as warnings (docs/spec/sessions.md#screen-notices).
    noticed: {},
    // The generation of the items: the items only grow while it stays, and it changes when items before the end change, so a reader that
    // holds the items up to a count reads them again from the start (docs/spec/sessions.md#commands).
    generation: 0,
    lastTime: null,
    unknown: {},
  };
}

/**
 * Ends the open turn of the state with an interrupt of the person that the session file does not name: the system event interrupt with
 * {reason: "interrupted", message: null} and turn.end, as an interrupt record gives them (docs/spec/sessions.md#interrupts). Returns the
 * mark that reopenTurn takes, or null when no turn is open.
 */
export function endInterrupted(state, time) {
  if (state.turn === null) return null;
  const mark = { at: state.items.length, turn: state.turn, turns: state.turns };
  apply(state, { type: "system", subtype: "interrupt", time, text: null, data: { reason: "interrupted", message: null } });
  apply(state, { type: "turn.end", time, durationMs: null });
  return mark;
}

/** Takes back the interrupt that endInterrupted gave, so the records of the same turn that the session file writes later end it once. */
export function reopenTurn(state, mark) {
  state.items.splice(mark.at, 2);
  state.generation += 1;
  state.turn = mark.turn;
  state.turns = mark.turns;
}

/**
 * Whether an event of the session file belongs to the turn that a provisional interrupt ended: an answer, a call, a result, an interrupt
 * record or the end of that turn. A prompt of the person starts the next turn and keeps the interrupt.
 */
export function continuesTurn(event) {
  return event.type === "assistant" || event.type === "tool.call" || event.type === "tool.result" || event.type === "turn.end"
    || (event.type === "system" && event.subtype === "interrupt");
}

const later = (a, b) => (a === null || (b !== null && b > a) ? b : a);

function push(state, item) {
  state.items.push(item);
}

// The handlers of the events, by type. Each changes the state in place; apply copies nothing, so a caller that keeps an older state
// passes a copy (structuredClone) of it.
const HANDLERS = {
  title(state, event) {
    state.titles[event.source] = event.text;
  },
  place(state, event) {
    if (event.cwd !== undefined) state.cwd = event.cwd;
    if (event.branch !== undefined) state.branch = event.branch;
  },
  environment(state, event) {
    state.environment = { cwd: event.cwd, isGitRepo: event.isGitRepo, isWorktree: event.isWorktree, directories: event.directories };
  },
  model(state, event) {
    state.model = event.model;
  },
  mode(state, event) {
    state.permissionMode = event.mode;
  },
  user(state, event) {
    push(state, { kind: "user", id: event.id, time: event.time, text: event.text, command: event.command ?? null, images: event.images ?? 0 });
    if (state.firstPrompt === null && event.command === undefined) state.firstPrompt = event.text;
    state.lastPrompt = event.text;
    if (state.turn === null) state.turn = { start: event.time, prompt: event.id };
  },
  message(state, event) {
    push(state, {
      kind: "message", id: event.id, time: event.time, direction: event.direction, channel: event.channel, from: event.from ?? null,
      name: event.name ?? null, text: event.text, answers: event.answers ?? null,
    });
    state.lastMessage = { name: event.name ?? event.from ?? null, text: event.text, time: event.time };
    if (state.turn === null) state.turn = { start: event.time, prompt: event.id };
  },
  assistant(state, event) {
    push(state, { kind: event.block, id: event.id, time: event.time, text: event.text, durationMs: event.durationMs ?? null, model: event.model ?? null });
    if (event.block === "text" && event.text.trim() !== "") state.lastAnswer = event.text;
  },
  "tool.call"(state, event) {
    state.tools[event.id] = {
      id: event.id,
      name: event.name,
      kind: event.kind,
      input: event.input,
      parent: event.parent ?? null,
      message: event.message ?? null,
      state: "running",
      start: event.time,
      end: null,
      result: null,
    };
    push(state, { kind: "tool", id: event.id, time: event.time });
  },
  "tool.result"(state, event) {
    const tool = state.tools[event.id];
    if (tool === undefined) {
      state.unknown["tool.result without call"] = (state.unknown["tool.result without call"] ?? 0) + 1;
      return;
    }
    tool.state = event.state;
    tool.end = event.time;
    tool.result = event.result;
  },
  "turn.end"(state, event) {
    if (state.turn !== null) push(state, { kind: "turn", time: event.time, durationMs: event.durationMs ?? null });
    state.turn = null;
    state.turns += 1;
  },
  system(state, event) {
    push(state, { kind: "system", subtype: event.subtype, time: event.time, text: event.text ?? null, data: event.data ?? null });
    if (event.subtype === "compact") state.compactions += 1;
    if (event.subtype === "recap") state.recap = event.text;
  },
  queue(state, event) {
    // An entry is queued with or without its text; a removal names the text, so it takes the entry with that text, else an entry
    // queued without one.
    if (event.op === "enqueue") state.queue.push(event.text);
    else if (event.op === "dequeue") state.queue.shift();
    else if (event.op === "remove") {
      let at = state.queue.indexOf(event.text);
      if (at < 0) at = state.queue.indexOf("");
      if (at >= 0) state.queue.splice(at, 1);
    } else if (event.op === "clear") state.queue = [];
  },
  task(state, event) {
    const before = state.tasks[event.id];
    state.tasks[event.id] = {
      id: event.id,
      kind: event.taskKind ?? before?.kind ?? "other",
      description: event.description ?? before?.description ?? null,
      state: event.state,
      start: before?.start ?? event.time,
      end: event.state === "running" ? null : event.time,
      output: event.output ?? before?.output ?? null,
      tool: event.tool ?? before?.tool ?? null,
    };
  },
  file(state, event) {
    const before = state.files[event.path];
    state.files[event.path] = { path: event.path, op: before?.op === "create" ? "create" : event.op, time: event.time, count: (before?.count ?? 0) + 1 };
  },
  pr(state, event) {
    state.prs[event.url] = { url: event.url, number: event.number, repository: event.repository, time: event.time };
  },
  connectors(state, event) {
    const { connectors } = state;
    connectors.pending = event.pending;
    connectors.failed = event.failed;
    for (const name of event.connected) if (!connectors.connected.includes(name)) connectors.connected.push(name);
    connectors.connected = connectors.connected.filter((name) => !event.failed.includes(name) && !event.pending.includes(name));
  },
  cost(state, event) {
    state.cost = event.cost;
  },
  context(state, event) {
    state.context = event.context;
  },
  // The status line input of the session, which only the relay gives (docs/spec/sessions.md#relay); each one replaces the last.
  // The status of the session: a status line input of claude names every member, and the records of codex name the effort and the rate
  // limits apart, so each status event changes the members that it names.
  // A request of the main thread of claude: its model and effort are the status of a session that no relay gives a status line, whose
  // input names both with the name of the model.
  request(state, event) {
    if ((state.status?.at ?? null) !== null) return;
    state.status = { ...(state.status ?? {}), ...(event.model === null ? {} : { model: { id: event.model, name: null } }), ...(event.effort === null ? {} : { effort: event.effort }) };
  },
  status(state, event) {
    const { type, ...status } = event;
    state.status = { ...(state.status ?? {}), ...status };
  },
  // What the session waits for, from its hooks: a permission, a question, an elicitation or a notification; the wait ends at the next
  // prompt, at the end of the turn or of the session.
  wait(state, event) {
    state.wait = { kind: event.kind, tool: event.tool ?? null, message: event.message ?? null, time: event.time ?? null };
  },
  "wait.end"(state) {
    state.wait = null;
  },
  unknown(state, event) {
    state.unknown[event.key] = (state.unknown[event.key] ?? 0) + 1;
  },
};

// Folds one event into the state. An event of another type is refused, because the adapters and the model release together.
export function apply(state, event) {
  const handler = HANDLERS[event.type];
  if (handler === undefined) throw new Error(`session event ${event.type} is not an event of the session model`);
  handler(state, event);
  if (typeof event.time === "string") state.lastTime = later(state.lastTime, event.time);
  return state;
}

// The title of the session: the title the person gave, then the title the agent gave, then the name of the agent of the session, then the
// first line of the first prompt, else null; the name of the working folder or of the live session is no title (titleFallbackOf).
const TITLE_ORDER = ["person", "agent", "name"];
export function titleOf(state) {
  for (const source of TITLE_ORDER) if (typeof state.titles[source] === "string" && state.titles[source] !== "") return state.titles[source];
  if (typeof state.firstPrompt === "string" && state.firstPrompt.trim() !== "") return firstLine(state.firstPrompt, 80);
  return null;
}

/**
 * A name for a session that has no title yet, which is not a title: {text, source}, source session-name for the name that claude gives
 * its live session in its pid file (located.name), folder for the last folder of its working folder; null without either.
 */
export function titleFallbackOf(state, located = null) {
  if (typeof located?.name === "string" && located.name !== "") return { text: located.name, source: "session-name" };
  if (typeof state.cwd === "string" && state.cwd !== "") return { text: state.cwd.split("/").filter(Boolean).pop() ?? state.cwd, source: "folder" };
  return null;
}

export function firstLine(text, max) {
  const line = text.trim().split("\n")[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// The tool calls that run now, in start order.
export function runningTools(state) {
  return Object.values(state.tools).filter((tool) => tool.state === "running" || tool.state === "waiting");
}

// The background tasks that run now, and the counts of the finished ones.
export function taskSummary(state) {
  const tasks = Object.values(state.tasks);
  return {
    running: tasks.filter((task) => task.state === "running"),
    finished: tasks.filter((task) => task.state !== "running").length,
    failed: tasks.filter((task) => task.state === "failed").length,
  };
}

// The state of the row of a session, from the program state of its tab, which the terminal reports, and the model: waiting with the kind
// of the wait, working, failed, unread (a turn ended while the person did not see the session) or idle.
export function rowState(program, unread) {
  if (program === null || program === undefined) return unread ? "unread" : "idle";
  if (program.state === "blocked") return "waiting";
  if (program.state === "working") return "working";
  if (program.state === "error") return "failed";
  return unread ? "unread" : "idle";
}

// The second line of the row of a session: the wait message while it waits, of the program state or else of the relayed hooks, the last running tool while it works, else the first line of
// the last answer or of the last prompt.
export function subtitleOf(state, program, verb) {
  if (program?.state === "blocked" && typeof program.message === "string" && program.message !== "") return firstLine(program.message, 100);
  if (program?.state === "blocked" && typeof state.wait?.message === "string" && state.wait.message !== "") return firstLine(state.wait.message, 100);
  if (program?.state === "working") {
    const tools = runningTools(state);
    if (tools.length > 0) return verb(tools[tools.length - 1]);
  }
  if (typeof state.recap === "string" && state.recap !== "") return firstLine(state.recap, 100);
  if (typeof state.lastAnswer === "string") return firstLine(state.lastAnswer, 100);
  if (typeof state.lastPrompt === "string") return firstLine(state.lastPrompt, 100);
  return null;
}
