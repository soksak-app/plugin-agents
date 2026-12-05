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
  return { tab, kind: row.kind, session: row.session, title: row.title, generation: state.generation, total: state.items.length, from, next: from + items.length, items, tools };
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

/** The rows of the screen of the session of the tab of grid, as screenRows reads them. Returns {rows, width}. */
export async function tabScreenRows(call, grid, tab, terminal = null) {
  return screenRows(call, writeTarget(grid, tab, terminal), terminal);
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

// The kind of agent CLI of the app that the terminal reports for the program of a tab: Claude Code reports claude-code.
const INPUT_KINDS = { "claude-code": "claude", claude: "claude", codex: "codex" };

/** The kind of agent CLI that the tab of grid runs, from the app of its program; refused for a tab that runs no CLI of a known kind. */
function tabKind(grid, tab) {
  for (const card of grid?.cards ?? []) {
    for (const entry of card.tabs ?? []) {
      if (entry.tab !== tab) continue;
      const kind = INPUT_KINDS[entry.program?.app];
      if (kind === undefined) throw new Error(`tab ${tab} runs no agent CLI of a known kind`);
      return kind;
    }
  }
  throw new Error(`tab ${tab} is not in the window`);
}

// A rule of the input box of claude: a row of box lines from the first column.
const RULE = /^─{20,}\s*$/u;
// The prompt mark of the input line of each kind.
const PROMPT = { claude: /^❯(?:\s|$)/u, codex: /^›(?:\s|$)/u };

/**
 * The input line of the agent CLI of kind on the screen rows: {text, rows}, or null when the screen shows none. claude draws its input line
 * between the last two rules of the screen, from a row that starts with ❯; codex draws its composer at the row nearest the bottom that
 * starts with ›, above the rows of its status, because the prompts of its history start with the same mark. The rows below the first row
 * that start with two spaces belong to the line; text joins the rows of the line without their marks and indents with a space, and rows is
 * the number of rows of the line. A placeholder that a CLI draws on an empty line, such as `Try "…"`, reads as its text.
 */
export function inputLine(rows, kind) {
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  let first;
  let end;
  if (kind === "claude") {
    const rules = trimmed.flatMap((row, index) => (RULE.test(row) ? [index] : []));
    if (rules.length < 2) return null;
    [first, end] = [rules.at(-2) + 1, rules.at(-1)];
    if (first >= end || !PROMPT.claude.test(trimmed[first])) return null;
  } else if (kind === "codex") {
    first = trimmed.findLastIndex((row) => PROMPT.codex.test(row));
    if (first < 0) return null;
    end = first + 1;
    while (end < trimmed.length && /^ {2}\S/u.test(trimmed[end])) end += 1;
  } else {
    return null;
  }
  const parts = trimmed.slice(first, end).map((row, index) => (index === 0 ? row.replace(PROMPT[kind], "") : row).trim());
  return { text: parts.filter((part) => part !== "").join(" "), rows: end - first };
}

// The key that erases the input line of claude and codex, as the person presses Ctrl+U: claude erases one row of the line with each press,
// codex the whole line. Escape is not used, because on an empty line it can open another screen of the CLI.
const ERASE = "\u0015";
// How often and how long clear reads the screen again after a key, until the line changes.
const ERASE_READS = 20;
const ERASE_PAUSE = 50;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Clears the input line of the agent CLI of the tab, such as the prompt that claude puts back into it after an interrupt, so that the next
 * submitted line is not appended to it. It reads the screen as choices does, refuses a screen that shows a list or no input line of the
 * kind, and types nothing into an empty line. Else it types the erase key and reads the screen again until the line changes, as long as
 * the line is not empty, at most once more than the rows of the line; a line that the key leaves as it is is the placeholder of an empty
 * line. Returns {cleared, text}: cleared tells that it removed text, and text is the removed text, else "". A line that still reads text
 * after the keys is refused. pause waits between the reads.
 */
export async function clearSession(call, grid, { tab }, terminal = null, { pause = sleep } = {}) {
  const target = writeTarget(grid, tab, terminal);
  const kind = tabKind(grid, tab);
  const read = async () => {
    const { rows, width } = await screenRows(call, target, terminal);
    if (screenChoices(rows, { width }).length > 0) throw new Error(`the session of tab ${tab} shows a list, not its input line`);
    const line = inputLine(rows, kind);
    if (line === null) throw new Error(`the session of tab ${tab} shows no input line of ${kind}`);
    return line;
  };
  const start = await read();
  if (start.text === "") return { cleared: false, text: "" };
  let line = start;
  let unchanged = false;
  for (let erase = 0; erase <= start.rows && line.text !== "" && !unchanged; erase += 1) {
    const before = line.text;
    await typeInto(call, target, terminal, ERASE);
    for (let reads = 0; reads < ERASE_READS && line.text === before; reads += 1) {
      await pause(ERASE_PAUSE);
      line = await read();
    }
    unchanged = line.text === before;
  }
  if (line.text !== "" && !unchanged) throw new Error(`the input line of tab ${tab} still reads ${JSON.stringify(line.text)} after the erase keys`);
  if (unchanged && line.text === start.text) return { cleared: false, text: "" };
  return { cleared: true, text: start.text };
}

// The resume arguments of each kind. Codex runs without its daemon, so the resumed process holds its own thread and its commands run in the
// terminal session (docs/spec/sessions.md#codex).
const RESUME = {
  claude: (session) => ({ program: "claude", args: ["--resume", session] }),
  codex: (session) => ({ program: "codex", args: ["--no-daemon", "resume", session] }),
};
const HOME_VARIABLES = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

/**
 * The program and the arguments that resume the session of the kind in the folder cwd with the home: the resume arguments of the kind,
 * through /usr/bin/env with the variable of the home before the program when home is not the default home of the person, which env runs
 * in place of itself. Refused for a kind without resume, an identifier that is not one and a folder or home that is not absolute.
 */
function resumeLaunch({ kind, session, cwd, home, defaultHome }) {
  if (!Object.hasOwn(RESUME, kind)) throw new Error(`a session of kind ${kind} cannot be resumed`);
  if (typeof session !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(session)) throw new Error("session must be the identifier of a session");
  if (typeof cwd !== "string" || !cwd.startsWith("/")) throw new Error("cwd must be an absolute folder");
  if (typeof home !== "string" || !home.startsWith("/")) throw new Error("home must be an absolute folder");
  const { program, args } = RESUME[kind](session);
  return home === defaultHome ? { program, args } : { program: "/usr/bin/env", args: [`${HOME_VARIABLES[kind]}=${home}`, program, ...args] };
}

// A word of a command line of a POSIX shell: itself when it holds only characters that no shell reads specially, else in single quotes,
// with each single quote closed, escaped and opened again.
const shellWord = (word) => (/^[A-Za-z0-9_\/.,:@%+=-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/**
 * Resumes a past session of the kind in the terminal plugin: opens a tab of the plugin in the current card whose program runs the resume
 * arguments in the working folder of the session. The terminal category takes program, args and directory, so for a home that is not the
 * default home of the person the program is /usr/bin/env with the variable of the home before the program, which env runs in place of
 * itself. The tab owns its terminal session, so the session ends with the tab and not with the page that resumed it. Returns {card, tab}.
 */
export async function resumeSession(call, { kind, session, cwd, home, defaultHome, plugin }, { grid = null, terminal = null } = {}) {
  if (typeof plugin !== "string" || plugin === "") throw new Error("no terminal plugin is set");
  const { program, args } = resumeLaunch({ kind, session, cwd, home, defaultHome });
  const params = { program, args, directory: cwd };
  const reply = await call("core.layout.open", { card: "current", plugin, params });
  if (typeof reply?.card !== "string" || typeof reply?.tab !== "string") throw new Error("core.layout.open reply has no tab");
  // core.layout.open selects the tab of the card whose parameters equal these, such as the tab of an earlier resume of the same session,
  // and starts nothing in it. A selected tab whose session ended, as the session of a tab whose program was the agent ends with it,
  // starts the resume again; a tab that the open made is not read, because its page has not served its statuses yet.
  const existed = (grid?.cards ?? []).some((card) => (card.tabs ?? []).some((entry) => entry.tab === reply.tab));
  if (existed && terminal !== null && terminal.plugin === plugin && (await terminal.session(reply.tab))?.exited === true) {
    await terminal.command(`${plugin}.session.restart`, params, reply.tab);
  }
  return { card: reply.card, tab: reply.tab };
}

/**
 * Resumes a past session of the kind in the terminal tab tab of grid whose agent ended, as the person does at the prompt of its shell:
 * types the command line `cd <cwd> && <program> <args>` of the resume, the words quoted for a POSIX shell, through the session of the tab
 * (core.session.submit for the owned session that the tab shows, else <plugin>.submit of the terminal plugin on the surface of the tab), so
 * the tab, and every page drawn over it, follows the resumed session. A tab whose session ended has no shell to type into: for a tab of
 * the terminal plugin, whose session ends with its program when the agent was that program, <plugin>.session.restart {program, args,
 * directory} on its surface starts the resume as the program of a new session in the same tab; for an owned session that ended, which
 * owned.open tells, owned.resume starts the definition of that session again with the resume as a new owned session, and
 * owned.restart makes the tab show it, and a refused restart ends that new session. Refused before anything is typed or started for a tab
 * that is not in the window or that cannot be written, a tab whose program is an agent app, a program state that works or waits, and a
 * shell that runs a command; a refusal of the terminal plugin or of the resume is the refusal of the command. Returns {card, tab} of the tab.
 */
export async function resumeSessionInTab(call, grid, { kind, session, cwd, home, tab, defaultHome }, terminal, owned = null) {
  const { program, args } = resumeLaunch({ kind, session, cwd, home, defaultHome });
  if (typeof tab !== "string" || tab === "") throw new Error("tab must be a tab identifier");
  const target = writeTarget(grid, tab, terminal);
  const card = grid.cards.find((entry) => (entry.tabs ?? []).some((each) => each.tab === tab));
  const shown = card.tabs.find((each) => each.tab === tab).program ?? null;
  if (typeof shown?.app === "string" && shown.app !== "") throw new Error(`tab ${tab} runs ${shown.app}; resume in a tab whose agent ended`);
  if (shown !== null && shown.state !== "idle") throw new Error(`tab ${tab} runs a program that is ${shown.state}; resume at the prompt of its shell`);
  const text = `cd ${shellWord(cwd)} && ${[program, ...args].map(shellWord).join(" ")}`;
  if (target.session !== undefined && owned?.open(target.session) === false) {
    // The owned session of the tab ended, as a soul session ends with its agent: the definition of that session starts again with the
    // resume arguments as a new owned session, and the tab shows it; a refused restart ends the new session.
    const reply = await owned.resume(target.session, kind, session);
    try {
      await owned.restart(card.tabs.find((each) => each.tab === tab).plugin, tab, reply.session);
    } catch (error) {
      try {
        await owned.end(reply.session);
      } catch (ended) {
        throw new Error(`${error.message}; the new session ${reply.session} did not end: ${ended.message}`);
      }
      throw error;
    }
  } else if (target.session !== undefined) {
    await call("core.session.submit", { session: target.session, text });
  } else if ((await terminal.session(target.surface))?.exited === true) {
    // The session of the tab ended with its program, as a tab whose program is the agent ends, so no shell reads a line: the terminal
    // plugin starts the resume as the program of a new session in the same tab.
    await terminal.command(`${terminal.plugin}.session.restart`, { program, args, directory: cwd }, target.surface);
  } else {
    if ((await terminal.state(target.surface))?.state === "running") throw new Error(`tab ${tab} runs a command; resume at the prompt of its shell`);
    await terminal.command(`${terminal.plugin}.submit`, { text }, target.surface);
  }
  return { card: card.id, tab };
}

// The warnings panel of codex, which F2 opens and closes over its input: a title row `Warnings · <i> of <n> · <category>`, the rows of
// warning i, and the row of its keys, `k keep & next · esc dismiss & close · ⌃o copy · ←/→ warning`. → and ← show the next and the
// previous warning. Esc and k dismiss or keep a warning, which changes the warnings of the session, so they are never typed.
const PANEL_KEY = "\u001bOQ";
const PANEL_NEXT = "\u001b[C";
const PANEL_PREVIOUS = "\u001b[D";
const PANEL_TITLE = /^\s*Warnings · (\d+) of (\d+)(?: · (.+))?$/u;
const PANEL_KEYS = /←\/→ warning/u;
// How often and how long the command reads the screen again after a key, until the screen that the key draws is drawn.
const PANEL_READS = 40;
const PANEL_PAUSE = 50;

/** The page of the warnings panel on the screen rows: {index, total, category, text}, or null when the panel is not drawn whole. */
export function warningsPanel(rows) {
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const title = trimmed.findLastIndex((row) => PANEL_TITLE.test(row));
  if (title < 0) return null;
  const keys = trimmed.findIndex((row, index) => index > title && PANEL_KEYS.test(row));
  if (keys < 0) return null;
  const [, index, total, category] = PANEL_TITLE.exec(trimmed[title]);
  const text = trimmed.slice(title + 1, keys).map((row) => row.trim()).filter((row) => row !== "").join(" ");
  return { index: Number(index), total: Number(total), category: category ?? null, text };
}

/**
 * Reads the warnings that the warnings panel of codex shows for the session of the tab, as the person reads them: types F2, reads each
 * warning of the panel with → and ←, and types F2 again, which closes the panel and leaves the input line as it was. It refuses a tab that
 * runs no codex, a program that works or waits, a screen without the input line of codex, and a panel that F2 does not draw; when the screen
 * does not come back to its input line with the same text, the refusal says so. Returns {tab, warnings: [{index, category, text}]}.
 */
export async function sessionWarnings(call, grid, { tab }, terminal = null, { pause = sleep } = {}) {
  const target = writeTarget(grid, tab, terminal);
  const kind = tabKind(grid, tab);
  if (kind !== "codex") throw new Error(`tab ${tab} runs ${kind}, which has no warnings panel; its warnings are items of its conversation`);
  const state = programOf(grid, tab)?.state ?? null;
  if (state === "working") throw new Error(`the codex of tab ${tab} works; read its warnings when it is idle`);
  if (state === "blocked") throw new Error(`the codex of tab ${tab} waits for an answer; read its warnings after the answer`);
  const rows = async () => (await screenRows(call, target, terminal)).rows;
  const before = await rows();
  const line = inputLine(before, kind);
  if (line === null || warningsPanel(before) !== null) throw new Error(`the screen of tab ${tab} shows no input line of codex`);
  const until = async (test) => {
    for (let read = 0; read < PANEL_READS; read += 1) {
      const screen = await rows();
      if (test(screen)) return screen;
      await pause(PANEL_PAUSE);
    }
    return null;
  };
  await typeInto(call, target, terminal, PANEL_KEY);
  let screen = await until((current) => warningsPanel(current) !== null);
  if (screen === null) {
    const now = await rows();
    if (inputLine(now, kind)?.text === line.text) throw new Error(`the codex of tab ${tab} drew no warnings panel for F2; it shows no warning`);
    throw new Error(`the codex of tab ${tab} drew no warnings panel for F2, and its screen changed; look at the tab`);
  }
  const warnings = new Map();
  let page = warningsPanel(screen);
  const turn = async (key, index) => {
    await typeInto(call, target, terminal, key);
    const next = await until((current) => warningsPanel(current)?.index === index);
    if (next === null) throw new Error(`the warnings panel of tab ${tab} did not show warning ${index}; it is still open`);
    return warningsPanel(next);
  };
  warnings.set(page.index, page);
  while (page.index > 1) {
    page = await turn(PANEL_PREVIOUS, page.index - 1);
    warnings.set(page.index, page);
  }
  while (page.index < page.total) {
    page = await turn(PANEL_NEXT, page.index + 1);
    warnings.set(page.index, page);
  }
  await typeInto(call, target, terminal, PANEL_KEY);
  const after = await until((current) => warningsPanel(current) === null && inputLine(current, kind)?.text === line.text);
  if (after === null) throw new Error(`the screen of tab ${tab} did not come back to its input line ${JSON.stringify(line.text)} after F2 closed the warnings panel`);
  return { tab, warnings: [...warnings.values()].sort((a, b) => a.index - b.index).map(({ index, category, text }) => ({ index, category, text })) };
}

/** The program that the tab of grid reports, or null. */
function programOf(grid, tab) {
  for (const card of grid?.cards ?? []) for (const entry of card.tabs ?? []) if (entry.tab === tab) return entry.program ?? null;
  return null;
}
