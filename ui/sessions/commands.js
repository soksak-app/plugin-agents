// The commands of the followed sessions (docs/spec/sessions.md#commands): a reader such as a GUI page reads the conversation and the meta
// values of a session, submits a line to it, answers the list that the program waits on, and resumes a past session. Writes go only
// through the terminal session of the tab: core.session.submit, core.session.read and core.session.input of an owned session that the tab
// shows, and for another tab of the terminal plugin of the setting terminalPlugin the declared commands of that plugin on the surface of the
// tab. terminal is {plugin, command(name, params, surface), session(surface)}: the plugin of the setting, the run of its command on a
// surface, and the value of its status <plugin>.session on a surface; null while no terminal plugin is set.

const LINE_BREAK = /[\r\n]/;
const PAGE = 300;

function followed(tracker, tab) {
  const state = tracker.stateOf(tab);
  const row = tracker.row(tab);
  if (row === null) throw new Error(`tab ${tab} runs no agent of a known kind`);
  if (state === null) throw new Error(`the session of tab ${tab} is not read yet`);
  return { state, row };
}

/**
 * The page of the conversation of the session of the tab from the item index from: {tab, kind, session, title, total, from, next, items,
 * tools}, where tools holds the calls of the items of the page and every running call, by identifier.
 */
export function readSession(tracker, { tab, from = 0, count = PAGE }) {
  if (!Number.isInteger(from) || from < 0) throw new Error("from must be a non-negative integer");
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error("count must be an integer from 1 to 1000");
  const { state, row } = followed(tracker, tab);
  const items = state.items.slice(from, from + count);
  const tools = {};
  for (const item of items) if (item.kind === "tool" && state.tools[item.id] !== undefined) tools[item.id] = state.tools[item.id];
  for (const tool of Object.values(state.tools)) if (tool.state === "running") tools[tool.id] = tool;
  return { tab, kind: row.kind, session: row.session, title: row.title, total: state.items.length, from, next: from + items.length, items, tools };
}

/** The meta values of the session of the tab: the values of its panel and status line. */
export function sessionMeta(tracker, { tab }) {
  const { state, row } = followed(tracker, tab);
  return {
    tab,
    kind: row.kind,
    session: row.session,
    home: row.home,
    title: row.title,
    state: row.state,
    cwd: state.cwd,
    branch: state.branch,
    environment: state.environment,
    model: state.model,
    permissionMode: state.permissionMode,
    context: state.context,
    cost: state.cost,
    compactions: state.compactions,
    connectors: state.connectors,
    files: Object.values(state.files),
    prs: Object.values(state.prs),
    tasks: Object.values(state.tasks),
    queue: state.queue.filter((text) => text !== "" && !text.startsWith("<")),
    turn: state.turn,
    turns: state.turns,
    recap: state.recap,
    // The relayed values (docs/spec/sessions.md#relay): the last status line input and what the session waits for; null without the relay.
    status: state.status,
    wait: state.wait,
    unknown: state.unknown,
  };
}

/** The owned session that the tab of grid, a core.grid value, shows; refused for a tab that shows none. */
export function shownSession(grid, tab) {
  const target = writeTarget(grid, tab, null);
  return target.session;
}

/**
 * The way to the terminal session of the tab of grid: {session} of the owned session that it shows, else {surface} for a tab of the terminal
 * plugin of terminal, whose commands run on the surface of the tab. Refused for another tab and for a tab that is not in the window.
 */
export function writeTarget(grid, tab, terminal) {
  for (const card of grid?.cards ?? []) {
    for (const entry of card.tabs ?? []) {
      if (entry.tab !== tab) continue;
      const session = entry.params?.session;
      if (typeof session === "string" && session !== "") return { session };
      if (terminal === null || terminal === undefined) throw new Error(`tab ${tab} shows no owned session, and no terminal plugin is set to write to it; write in the tab`);
      if (entry.plugin === terminal.plugin) return { surface: tab };
      throw new Error(`tab ${tab} shows no owned session and is not a tab of the terminal plugin ${terminal.plugin}; write in the tab`);
    }
  }
  throw new Error(`tab ${tab} is not in the window`);
}

/** Submits a line to the session of the tab. */
export async function submitSession(call, grid, { tab, text }, terminal = null) {
  if (typeof text !== "string" || text === "") throw new Error("text must be a non-empty text");
  if (LINE_BREAK.test(text)) throw new Error("text must not contain CR or LF");
  const target = writeTarget(grid, tab, terminal);
  if (target.session !== undefined) await call("core.session.submit", { session: target.session, text });
  else await terminal.command(`${terminal.plugin}.submit`, { text }, target.surface);
  return null;
}

/** Types the text into the session of the tab, as keys of the person: core.session.input, or the input command of the terminal plugin. */
async function typeInto(call, target, terminal, text) {
  if (target.session !== undefined) await call("core.session.input", { session: target.session, text });
  else await terminal.command(`${terminal.plugin}.input`, { bytes: text }, target.surface);
}

// The cursor marks of the selection lists that agent CLIs draw.
const CURSOR = /^(\s*)[❯›>](\s+)(\S.*)$/u;

/**
 * The choices of the cursor list on the screen rows: {index, text, current}; none when the screen shows no list. The list is the one of the
 * cursor row nearest the bottom of the screen that has at least two choices, because the rows above it, such as the prompts of the person,
 * start with the same marks. A choice starts at the text column of the cursor row; a row indented deeper continues the choice above it: it
 * is a wrap of that choice when its first word did not fit on the row above in width columns, and its text is joined to the choice,
 * directly after a row that ends with / or -, else with a space; another deeper row, such as a description, is not part of the text. A
 * row that starts with a number such as `2.` at the text column of a numbered list is a choice. A blank row or a row that starts before the
 * text column ends the list. width is the number of columns of the screen, by default the
 * length of its longest row.
 */
export function screenChoices(rows, { width } = {}) {
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  // default: rows of a screen are as long as its columns when the reader keeps their trailing spaces.
  const columns = width ?? Math.max(0, ...rows.map((row) => row.length));
  const firstWord = (row) => row.trim().split(/\s/u)[0];
  const wraps = (above, row) => above.length + 1 + firstWord(row).length > columns;
  for (let at = trimmed.length - 1; at >= 0; at -= 1) {
    const match = CURSOR.exec(trimmed[at]);
    if (match === null) continue;
    const column = match[1].length + 1 + match[2].length;
    const blankBefore = (row, end) => /^\s*$/u.test(row.slice(0, end));
    const inList = (row) => row !== undefined && row.length > column && blankBefore(row, column);
    let first = at;
    while (first > 0 && inList(trimmed[first - 1]) && !CURSOR.test(trimmed[first - 1])) first -= 1;
    let last = at;
    while (last + 1 < trimmed.length && inList(trimmed[last + 1]) && !CURSOR.test(trimmed[last + 1])) last += 1;
    // A list whose cursor row is numbered starts a choice at each numbered row of the text column, however long the row above it is.
    const NUMBERED = /^\d+[.)]\s/u;
    const numbered = NUMBERED.test(match[3]);
    const choices = [];
    // continuing tells whether the deeper rows after the last choice row are wraps of its text.
    let continuing = true;
    for (let index = first; index <= last; index += 1) {
      const row = trimmed[index];
      const starts = index === at || /\S/u.test(row[column]);
      const above = index > first ? trimmed[index - 1] : null;
      const numberedStart = numbered && NUMBERED.test(row.slice(column));
      if (!numberedStart && above !== null && choices.length > 0 && wraps(above, row) && (continuing || index === at)) {
        const choice = choices.at(-1);
        choice.text += /[/-]$/u.test(choice.text) ? row.trim() : ` ${row.trim()}`;
        if (index === at) choice.current = true;
        continue;
      }
      if (starts) {
        choices.push({ index: choices.length, text: row.slice(column).trim(), current: index === at });
        continuing = true;
      } else {
        continuing = false;
      }
    }
    if (choices.length >= 2) return choices;
  }
  return [];
}

// The most rows that a read of the kept rows of the terminal returns.
const SCREEN_ROWS = 200;

/**
 * The rows of the screen of the session of the target: the rows of core.session.read, or for a terminal tab the rows that the terminal keeps
 * for the screen that it shows now, below the history of that screen, which <plugin>.screen.rows reads without input to the program and
 * wherever the person scrolled the viewport. Returns {rows, width}.
 */
async function screenRows(call, target, terminal) {
  if (target.session !== undefined) {
    const reply = await call("core.session.read", { session: target.session });
    if (!Array.isArray(reply?.rows) || reply.rows.some((row) => typeof row !== "string")) throw new Error(`core.session.read rows of ${target.session} are not a list of texts`);
    return { rows: reply.rows, width: undefined };
  }
  const state = await terminal.session(target.surface);
  if (!Number.isInteger(state?.rows) || state.rows < 1) throw new Error(`${terminal.plugin}.session of tab ${target.surface} has no rows`);
  const alternate = state.alternate?.active === true;
  const kept = alternate ? state.alternate : state.scrollback;
  if (!Number.isInteger(kept?.history) || !Number.isInteger(kept?.dropped)) throw new Error(`${terminal.plugin}.session of tab ${target.surface} has no history of its screen`);
  const reply = await terminal.command(`${terminal.plugin}.screen.rows`, { screen: alternate ? "alternate" : "primary", from: kept.dropped + kept.history, count: Math.min(state.rows, SCREEN_ROWS) }, target.surface);
  if (!Array.isArray(reply?.text) || reply.text.some((row) => typeof row !== "string")) throw new Error(`${terminal.plugin}.screen.rows of tab ${target.surface} gave no text rows`);
  return { rows: reply.text, width: Number.isInteger(state.cols) ? state.cols : undefined };
}

async function readChoices(call, target, terminal) {
  const { rows, width } = await screenRows(call, target, terminal);
  return screenChoices(rows, { width });
}

/** The choices of the list that the session of the tab shows now. */
export async function sessionChoices(call, grid, { tab }, terminal = null) {
  return readChoices(call, writeTarget(grid, tab, terminal), terminal);
}

/**
 * Selects a choice of the list that the session of the tab shows: it reads the screen again, refuses a choice that the screen does not
 * show or whose text differs from expected, and types the arrow keys from the cursor to the choice and Enter.
 */
export async function answerSession(call, grid, { tab, index, text }, terminal = null) {
  const target = writeTarget(grid, tab, terminal);
  const choices = await readChoices(call, target, terminal);
  if (choices.length === 0) throw new Error(`the session of tab ${tab} shows no list to answer`);
  const choice = choices.find((entry) => entry.index === index);
  if (choice === undefined) throw new Error(`the list of tab ${tab} has no choice ${index}`);
  if (typeof text === "string" && choice.text !== text) throw new Error(`choice ${index} of tab ${tab} reads ${JSON.stringify(choice.text)}, not ${JSON.stringify(text)}`);
  const current = choices.find((entry) => entry.current).index;
  const keys = index > current ? "\u001b[B".repeat(index - current) : "\u001b[A".repeat(current - index);
  await typeInto(call, target, terminal, `${keys}\r`);
  return { index, text: choice.text };
}

// The key that stops the running turn of an agent CLI of every known kind: Escape, as the person presses it in the terminal.
const INTERRUPT = "\u001b";

/** Stops the running turn of the session of the tab: types Escape into the terminal session that the tab shows. Returns {tab}. */
export async function interruptSession(call, grid, { tab }, terminal = null) {
  await typeInto(call, writeTarget(grid, tab, terminal), terminal, INTERRUPT);
  return { tab };
}

// The resume arguments of each kind. Codex runs without its daemon, so the resumed process holds its own thread and its commands run in the
// terminal session (docs/spec/sessions.md#codex).
const RESUME = {
  claude: (session) => ({ program: "claude", args: ["--resume", session] }),
  codex: (session) => ({ program: "codex", args: ["--no-daemon", "resume", session] }),
};
const HOME_VARIABLES = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

/**
 * Resumes a past session of the kind in the terminal plugin: opens an owned session of the plugin with the resume arguments in the working
 * folder of the session, with the variable of the home when the home is not the default home of the person, and shows it in the current
 * card. Returns {session} of the new terminal session.
 */
export async function resumeSession(call, { kind, session, cwd, home, defaultHome, plugin, size }) {
  if (!Object.hasOwn(RESUME, kind)) throw new Error(`a session of kind ${kind} cannot be resumed`);
  if (typeof session !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(session)) throw new Error("session must be the identifier of a session");
  if (typeof cwd !== "string" || !cwd.startsWith("/")) throw new Error("cwd must be an absolute folder");
  if (typeof home !== "string" || !home.startsWith("/")) throw new Error("home must be an absolute folder");
  if (typeof plugin !== "string" || plugin === "") throw new Error("no terminal plugin is set");
  const env = home === defaultHome ? [] : [{ name: HOME_VARIABLES[kind], value: home }];
  const reply = await call("core.session.open", { plugin, params: { ...RESUME[kind](session), directory: cwd }, size, env });
  if (typeof reply?.session !== "string") throw new Error("core.session.open reply has no session");
  await call("core.layout.open", { card: "current", plugin, params: { session: reply.session } });
  return { session: reply.session };
}
