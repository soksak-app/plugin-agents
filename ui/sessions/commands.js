// The commands of the followed sessions (docs/spec/sessions.md#commands): a reader such as a GUI page reads the conversation and the meta
// values of a session, submits a line to it, answers the list that the program waits on, and resumes a past session. Writes go only
// through the terminal session of the tab: core.session.send, core.session.read and core.session.input of an owned session that the tab
// shows, and for another tab of the terminal plugin of the setting terminalPlugin the declared commands of that plugin on the surface of the
// tab. terminal is {plugin, command(name, params, surface), session(surface)}: the plugin of the setting, the run of its command on a
// surface, and the value of its status <plugin>.session on a surface; null while no terminal plugin is set.
import { emptyState } from "./model.js";
import { withProgress } from "./progress.js";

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

/**
 * The meta values of the session of the tab: the values of its panel and status line. Before the session file of the tab is read, such as
 * while a new claude asks whether the person trusts its folder, read is false and the values are those of a session without records: the
 * kind, the row and the wait that the screen shows still tell what the session waits for (sessionMetaOnScreen).
 */
export function sessionMeta(tracker, { tab }) {
  const row = tracker.row(tab);
  if (row === null) throw new Error(`tab ${tab} runs no agent of a known kind`);
  const read = tracker.stateOf(tab);
  const state = read ?? emptyState(row.kind, row.session);
  return {
    tab,
    read: read !== null,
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
 * The way to the terminal session of the tab of grid: {session, tab} of the owned session that it shows, else {surface, tab} for a tab of the
 * terminal plugin of terminal, whose commands run on the surface of the tab. Refused for another tab and for a tab that is not in the window.
 */
export function writeTarget(grid, tab, terminal) {
  for (const card of grid?.cards ?? []) {
    for (const entry of card.tabs ?? []) {
      if (entry.tab !== tab) continue;
      const session = entry.params?.session;
      if (typeof session === "string" && session !== "") return { session, tab };
      if (terminal === null || terminal === undefined) throw new Error(`tab ${tab} shows no owned session, and no terminal plugin is set to write to it; write in the tab`);
      if (entry.plugin === terminal.plugin) return { surface: tab, tab };
      throw new Error(`tab ${tab} shows no owned session and is not a tab of the terminal plugin ${terminal.plugin}; write in the tab`);
    }
  }
  throw new Error(`tab ${tab} is not in the window`);
}

/**
 * The target of writeTarget for a write command under the progress (ui/sessions/progress.js): with the kind of CLI of the tab, which the
 * read of the screen state needs, and progress, the handle of the command that runs in the tab, which typeInto and screenRows tell what
 * they sent and read, or null.
 */
function targetOf(grid, tab, terminal, progress) {
  let kind = null;
  try {
    kind = tabKind(grid, tab);
  } catch {
    // A tab without a known CLI has no screen state to read; the command itself refuses it.
  }
  return { ...writeTarget(grid, tab, terminal), kind, progress: progress?.of(tab) ?? null };
}

/** Runs run() as the write command named command of the tab under progress (withProgress), or as it is without a progress. */
function tracked(progress, grid, tab, command, run) {
  if (progress === undefined || progress === null) return run();
  let kind = null;
  try {
    kind = tabKind(grid, tab);
  } catch {
    // The command refuses the tab; the entry keeps the refusal.
  }
  return withProgress(progress, tab, command, kind, run);
}

/** Tells the progress of the command that runs on target its step and the screen state that it waits for, or null. */
const stepOf = (target, step, waiting = null) => target.progress?.step(step, waiting);

/**
 * Submits a line to the session of the tab and answers whether the agent took it (docs/spec/sessions.md#commands). It reads the screen as
 * draft does and refuses a screen that shows a question or no input line; it clears an input line that holds other text, such as a prompt
 * that the person recalled with Up, as clear does, pastes the line with bracketed paste and waits until the input line draws it, and then
 * types Enter. It answers {tab, taken: true} when the session gives the line as a prompt after Enter: the relayed prompt of claude, a prompt
 * of the session file or the rollout, or a prompt that claude queued while it works; and for a command line, which starts with /, when the
 * input line no longer holds it, also when the CLI shows a box or another screen in place of the input line, such as the panel of /status,
 * which {tab, taken: true, screen: {title, question}} names. It answers {tab, taken: false, reason} when a change after Enter shows the program idle while the input
 * line still holds the line: a report of the program state after Enter is idle, such as the end of the turn of a program that worked at
 * Enter, and a read of the screen after that report still shows the line. The state known before Enter decides nothing, because the
 * screen and the program state arrive as two statuses in either order. After a line that is not a command, a change that shows a question
 * or another screen in place of the input line decides nothing until a report after Enter is idle, and then refuses the command; a question
 * box that the screen shows after Enter, changed from the screen that Enter was typed on, while a report after Enter is blocked, is a question
 * about the work of the line, which is then taken with the box named. It waits on events only: the changes of the screen and of the program state of
 * the tab, and the prompts that the tracker reads (prompts: {read(tab), watch(fn)}); the end of the tab or its agent ends the wait. follow
 * is the follow of the screens of the window (followScreen).
 */
export async function submitSession(call, grid, { tab, text }, terminal = null, { follow, prompts, progress } = {}) {
  if (typeof text !== "string" || text === "") throw new Error("text must be a non-empty text");
  if (LINE_BREAK.test(text)) throw new Error("text must not contain CR or LF");
  // A submit of the same line into the same tab while one runs is that submit: the line is pasted and entered once.
  const key = `${tab}\u0000${flatText(text)}`;
  const running = SUBMITS.get(key);
  if (running !== undefined) return running;
  const submit = tracked(progress, grid, tab, "submit", () => submitLine(call, grid, { tab, text }, terminal, { follow, prompts, progress }));
  SUBMITS.set(key, submit);
  try {
    return await submit;
  } finally {
    SUBMITS.delete(key);
  }
}

// The submits that run, by tab and line.
const SUBMITS = new Map();

async function submitLine(call, grid, { tab, text }, terminal, { follow, prompts, progress }) {
  const target = targetOf(grid, tab, terminal, progress);
  const kind = tabKind(grid, tab);
  if (prompts === undefined || prompts === null) throw new Error(`the window reads no prompts of the session of tab ${tab}, so it cannot tell whether the agent took the line`);
  const line = ({ rows, width, cells }) => {
    if (waitScreen(rows, kind, { width }) !== null) throw new Error(`tab ${tab} shows a question; answer it before the line`);
    const value = inputValue(rows, kind, { width, cells });
    if (value === null) throw new Error(`the session of tab ${tab} shows no input line of ${kind}`);
    return value.text;
  };
  // Whether the input line draws the line, also where the CLI wrapped it inside a word.
  const drawn = ({ rows, width, cells }, now) => inputHolds(rows, kind, text, { width, cells }) || PASTED.test(now);
  stepOf(target, "read the input line");
  const before = await screenRows(call, target, terminal);
  // A line that the input line already holds, such as the paste of a submit that ended before its Enter, is entered without a paste.
  const held = drawn(before, line(before));
  if (!held && line(before) !== "") await clearSession(call, grid, { tab }, terminal, { follow, progress });
  // The prompts that the session gave so far: a later one of the same text is the line.
  const same = (value) => typeof value === "string" && sameDraft(value, text);
  const counts = () => {
    const given = prompts.read(tab);
    return given === null ? [0, 0] : [given.items.filter(same).length + given.queue.filter(same).length, given.relayed.filter(same).length];
  };
  const [said, relayed] = counts();
  const taken = () => {
    const [nowSaid, nowRelayed] = counts();
    return nowSaid > said || nowRelayed > relayed;
  };
  const screen = followScreen(call, target, terminal, follow, { program: programOf(grid, tab)?.state ?? null });
  const stopPrompts = prompts.watch(() => screen.changed());
  try {
    // Enter follows the draw of the line, so the CLI takes it on the line that it drew; claude may draw a long paste as a mark.
    // The screen that Enter is typed on: a box after Enter is one that the line led to only when the screen changed from it.
    let typed = before.rows;
    if (!held) {
      stepOf(target, "paste the line", `the input line reads ${JSON.stringify(text)}`);
      await typeInto(call, target, terminal, `${PASTE_START}${text}${PASTE_END}`);
      await screen.until((current) => {
        const now = line(current);
        typed = current.rows;
        if (drawn(current, now)) return true;
        // A line that is not a part of the line drawn so far cannot become the line.
        if (!drawing(now, text)) throw new Error(`the input line of tab ${tab} reads ${JSON.stringify(now)} after the paste, not the line`);
        return undefined;
      });
    }
    // Only a report that arrives after Enter is a state after it: the screen and the program state are two statuses, so a draw that
    // still shows the line can arrive before the report that the program works.
    const entered = screen.reports();
    stepOf(target, "enter the line", "the session gives the line as a prompt, or a report after Enter is idle while the input line holds the line");
    await typeInto(call, target, terminal, "\r");
    const command = text.trimStart().startsWith("/");
    return await screen.until(({ rows, width, cells }, program) => {
      if (taken()) return { tab, taken: true };
      const box = waitScreen(rows, kind, { width });
      const value = box === null ? inputValue(rows, kind, { width, cells }) : null;
      if (value === null) {
        // A box or another screen shows in place of the input line. The CLI took a command line that opened it, such as the panel of
        // /status or /config; after another line it decides once a report after Enter tells that the program does not work on it.
        const shown = box === null ? { title: screenTitle(rows), question: null } : { title: box.title, question: box.question };
        if (command) return { tab, taken: true, screen: shown };
        // A question that the program asks while it reports blocked after Enter, such as a permission question of a tool, is asked about
        // the work of the line, because a screen with a question before the line refuses the command: the line is taken.
        const changed = rows.length !== typed.length || rows.some((row, index) => row !== typed[index]);
        if (box !== null && changed && program.reports > entered && program.state === "blocked") return { tab, taken: true, screen: shown };
        if (program.reports > entered && program.state === "idle") {
          throw new Error(`tab ${tab} shows ${JSON.stringify(shown.title)} in place of the input line of ${kind} after the line, and ${kind} is idle; read the screen of the tab`);
        }
        return undefined;
      }
      const holds = drawn({ rows, width, cells }, value.text);
      if (command && !holds) return { tab, taken: true };
      if (holds && program.reports > entered && program.state === "idle") return { tab, taken: false, reason: `${kind} stays idle and the input line of tab ${tab} still holds ${JSON.stringify(text)}` };
      return undefined;
    }, { changed: true });
  } finally {
    stopPrompts?.();
    screen.stop();
  }
}

/** The name of a screen without an input line: its first row with text below the last rule, or its first row with text. */
function screenTitle(rows) {
  const trimmed = rows.map((row) => row.trim());
  const rule = trimmed.findLastIndex((row) => /^[─━▔▁-]{8,}$/u.test(row));
  return trimmed.slice(rule + 1).find((row) => row !== "") ?? trimmed.find((row) => row !== "") ?? null;
}

/** Types the text into the session of the tab, as keys of the person: core.session.input, or the input command of the terminal plugin. */
async function typeInto(call, target, terminal, text) {
  target.progress?.sent(text);
  if (target.session !== undefined) await call("core.session.input", { session: target.session, text });
  else await terminal.command(`${terminal.plugin}.input`, { bytes: text }, target.surface);
}

// The cursor marks of the selection lists that agent CLIs draw.
const CURSOR = /^(\s*)[❯›>](\s+)(\S.*)$/u;
// A row of a numbered choice, with or without the cursor mark.
const NUMBERED_ROW = /^\s*(?:[❯›>]\s+)?\d+[.)]\s/u;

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
  // A rule between two numbered choices, such as the one that claude draws above `4. Chat about this` of a question, separates the choices
  // of one list and does not end it.
  const numberedRow = (row) => row !== undefined && NUMBERED_ROW.test(row);
  const kept = rows.filter((row, index) => !(RULE.test(row) && numberedRow(rows.slice(0, index).findLast((above) => above.trim() !== ""))
    && numberedRow(rows.slice(index + 1).find((below) => below.trim() !== ""))));
  const trimmed = kept.map((row) => row.replace(/\s+$/u, ""));
  // default: rows of a screen are as long as its columns when the reader keeps their trailing spaces.
  const columns = width ?? Math.max(0, ...kept.map((row) => row.length));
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
 * wherever the person scrolled the viewport. Returns {rows, width, cells}: cells is the list of the cells of each row that
 * <plugin>.screen.rows, and core.session.read and core.tab.read of a core with F1926, give with the text, or undefined for a read that
 * gives text alone.
 */
async function screenRows(call, target, terminal) {
  const screen = await readRows(call, target, terminal);
  if (target.progress !== undefined && target.progress !== null && target.kind !== null) target.progress.read(screenState(screen.rows, target.kind, screen));
  return screen;
}

async function readRows(call, target, terminal) {
  if (target.session !== undefined) {
    const reply = await call("core.session.read", { session: target.session });
    if (!Array.isArray(reply?.rows) || reply.rows.some((row) => typeof row !== "string")) throw new Error(`core.session.read rows of ${target.session} are not a list of texts`);
    return { rows: reply.rows, width: undefined, cells: rowCells(reply.cells, reply.rows) };
  }
  // The view of the tab registers its statuses and commands a moment after it mounts; the read waits for them (terminal.available). A tab
  // that its card does not show since the window loaded has no view: its program runs in the background session of the tab, whose screen
  // core reads (core docs/spec/plugins.md#background-sessions).
  try {
    await terminal.available?.(target.surface);
  } catch (refused) {
    let reply;
    try {
      reply = await call("core.tab.read", { tab: target.surface });
    } catch (error) {
      throw new Error(`${refused.message}, and ${error?.message ?? error}`);
    }
    if (!Array.isArray(reply?.rows) || reply.rows.some((row) => typeof row !== "string")) throw new Error(`core.tab.read rows of tab ${target.surface} are not a list of texts`);
    return { rows: reply.rows, width: undefined, cells: rowCells(reply.cells, reply.rows) };
  }
  const state = await terminal.session(target.surface);
  if (!Number.isInteger(state?.rows) || state.rows < 1) throw new Error(`${terminal.plugin}.session of tab ${target.surface} has no rows`);
  const alternate = state.alternate?.active === true;
  const kept = alternate ? state.alternate : state.scrollback;
  if (!Number.isInteger(kept?.history) || !Number.isInteger(kept?.dropped)) throw new Error(`${terminal.plugin}.session of tab ${target.surface} has no history of its screen`);
  const reply = await terminal.command(`${terminal.plugin}.screen.rows`, { screen: alternate ? "alternate" : "primary", from: kept.dropped + kept.history, count: Math.min(state.rows, SCREEN_ROWS) }, target.surface);
  if (!Array.isArray(reply?.text) || reply.text.some((row) => typeof row !== "string")) throw new Error(`${terminal.plugin}.screen.rows of tab ${target.surface} gave no text rows`);
  return { rows: reply.text, width: Number.isInteger(state.cols) ? state.cols : undefined, cells: rowCells(reply.rows, reply.text) };
}

// The cells of the text rows rows, a list of a list of cells for each row, or undefined for a read that gives none or a list that does not
// match the rows. The cells keep the style that the text loses, such as the dim text that a CLI draws on its empty input line.
const rowCells = (cells, rows) => (Array.isArray(cells) && cells.length === rows.length && cells.every(Array.isArray) ? cells : undefined);

/** The rows of the screen of the session of the tab of grid, as screenRows reads them. Returns {rows, width, cells}. */
export async function tabScreenRows(call, grid, tab, terminal = null) {
  return screenRows(call, writeTarget(grid, tab, terminal), terminal);
}

/**
 * Follows the screen of the session of target from now on, so a command that types keys reads the screen when the program draws it and not
 * at an interval (docs/spec/sessions.md#commands). follow(target, {change, end}) of the window calls change() after each change of that
 * screen and end(reason) when no change can come any more, such as when its program ended or its tab closed, and returns its stop.
 * Returns {until(test), stop()}: until reads the screen once, and again after each change, until test({rows, width}) returns a value that
 * is not undefined or false, which it resolves with; test refuses a screen that cannot lead to the one it waits for by throwing. A change
 * during a read is read after it, so the last read follows the last change. After end, until reads the screen once more and refuses with
 * the reason when test still waits.
 */
export function followScreen(call, target, terminal, follow, { program = null } = {}) {
  if (typeof follow !== "function") throw new Error("the window gives no changes of the screen to follow");
  let changes = 0;
  let ended = null;
  let wake = null;
  let state = program;
  // The reports of the program state that the follow received, so that a wait tells the state that a report after a point gave from the
  // state that it knew before.
  let reports = 0;
  const changed = () => {
    changes += 1;
    wake?.();
  };
  const stop = follow(target, {
    change: changed,
    end: (reason) => {
      ended ??= reason;
      wake?.();
    },
    // The program state of the tab. The terminal tells it apart from the screen, so it can arrive before or after a draw that the program
    // made after its report.
    program: (next) => {
      state = next;
      reports += 1;
      changed();
    },
  });
  return {
    // With {changed: true} the first read waits for a change after the call, such as the first change after a key. test(screen, program)
    // gets the screen and {state, reports}, the program state and the count of its reports as they were before that screen was read, so
    // the screen is a read after each report that program counts.
    async until(test, { changed: first = false } = {}) {
      let waitFirst = first;
      for (;;) {
        if (waitFirst) {
          const seen = changes;
          while (changes === seen && ended === null) await new Promise((resolve) => { wake = resolve; });
          wake = null;
          waitFirst = false;
        }
        const seen = changes;
        const last = ended;
        const program = { state, reports };
        const value = test(await screenRows(call, target, terminal), program);
        if (value !== undefined && value !== false) return value;
        if (last !== null) throw new Error(last);
        if (changes === seen && ended === null) await new Promise((resolve) => { wake = resolve; });
        wake = null;
      }
    },
    // Another event that a wait reads the screen again at, such as a prompt that the session gave.
    changed,
    // The count of the reports of the program state so far.
    reports: () => reports,
    stop: () => stop?.(),
  };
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

// A rule of the input box of claude: a row of box lines from the first column, or the rule that claude draws with its label, such as
// `─── History 1/1 ───…` over a prompt that the person recalled with Up.
const RULE = /^(?:─{3} \S[^─]* )?─{20,}\s*$/u;
// The prompt mark of the input line of each kind.
const PROMPT = { claude: /^❯(?:\s|$)/u, codex: /^›(?:\s|$)/u };

/**
 * The input line of the agent CLI of kind on the screen rows: {text, rows}, or null when the screen shows none. claude draws its input line
 * between the last two rules of the screen, from a row that starts with ❯; codex draws its composer at the row nearest the bottom that
 * starts with ›, above the rows of its status, because the prompts of its history start with the same mark. The rows below the first row
 * that start with two spaces belong to the line; text joins the rows of the line without their marks and indents with a space, and rows is
 * the number of rows of the line. With cells, the cells of each row as screenRows gives them, text holds only what the person typed: claude
 * and codex draw the text that they offer on an empty line dim, a placeholder such as `Try "…"` or `Ask Codex to do anything` and a
 * suggested next prompt that Tab accepts, and a dim cell reads as a blank. Without cells such a text reads as its text.
 */
export function inputLine(rows, kind, { cells } = {}) {
  const line = lineRows(rows, kind, { cells });
  return line === null ? null : { text: line.text, rows: line.rows };
}

// The input line of inputLine with the rows that it reads: first, the index of its first row, trimmed, the rows of the screen without the
// blanks at their end, and parts, the text of each row of the line without its mark and indent.
function lineRows(rows, kind, { cells } = {}) {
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
  const typed = Array.isArray(cells) && cells.length === rows.length ? trimmed.map((row, index) => (index >= first && index < end ? typedText(cells[index]) : row)) : trimmed;
  const parts = typed.slice(first, end).map((row, index) => (index === 0 ? row.replace(PROMPT[kind], "") : row).trim());
  return { text: parts.filter((part) => part !== "").join(" "), rows: end - first, first, trimmed, parts };
}

/**
 * The pattern of the text of the input line of the agent CLI of kind on the screen rows, or null without an input line: a text that the line
 * draws matches it, its line breaks and runs of white space read as one space. The rows of the line join as inputLines tells them apart:
 * after a row that ends a line the text has a space, and where the CLI wrapped the line onto the next row, at the columns of width (by
 * default the length of the longest row), it has one space or none, because the CLI wraps a long word, such as a path, inside the word.
 */
function linePattern(rows, kind, { width, cells } = {}) {
  const line = lineRows(rows, kind, { cells });
  if (line === null) return null;
  const escape = (value) => flatText(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return lineJoints(line, rows, width).map(({ part, joint }) => (joint === null ? "" : joint === "line" ? " " : " ?") + escape(part)).join("");
}

/**
 * The parts of the input line line of lineRows that hold text, each {part, joint}: joint is null for the first, "line" where the row above
 * ends a line, because it would hold the first word of this row in the columns of width (by default the length of the longest row), and
 * "wrap" where the CLI wrapped the line onto this row; "word" for a wrap inside a word, where the row above ends with a character after
 * which the CLI breaks a word, such as the `/` of a path or the `-` of a name, or fills the columns.
 */
function lineJoints(line, rows, width) {
  const columns = width ?? Math.max(0, ...rows.map((row) => row.length));
  const joints = [];
  let last = null;
  line.parts.forEach((part, index) => {
    if (part === "") return;
    let joint = null;
    if (last !== null) {
      const above = line.trimmed[line.first + last];
      if (last !== index - 1 || above.length + 1 + part.split(/\s/u)[0].length <= columns) joint = "line";
      else joint = /[^\s][/-]$/u.test(above) || above.length >= columns ? "word" : "wrap";
    }
    joints.push({ part, joint });
    last = index;
  });
  return joints;
}

// A text with its line breaks and runs of white space as one space, without white space at its ends.
const flatText = (value) => value.replace(/\s+/gu, " ").trim();

/** Whether the input line of the agent CLI of kind on the screen rows draws text (linePattern). */
export function inputHolds(rows, kind, text, { width, cells } = {}) {
  const pattern = linePattern(rows, kind, { width, cells });
  return pattern !== null && new RegExp(`^${pattern}$`, "u").test(flatText(text));
}

/**
 * The text of a row of cells as the person typed it: the text of the row by the rule of the rows of the terminal, each cell of a width other
 * than 0 its character and a cell without one a space, in which a dim cell reads as a space.
 */
function typedText(cells) {
  return cells.filter((cell) => cell?.width !== 0).map((cell) => (cell?.dim === true || typeof cell?.ch !== "string" || cell.ch === "" ? " " : cell.ch)).join("").replace(/\s+$/u, "");
}

// The key that erases the input line of claude and codex, as the person presses Ctrl+U: claude erases one row of the line with each press,
// codex the whole line. Escape is not used, because on an empty line it can open another screen of the CLI.
const ERASE = "\u0015";
// The key that empties the composer of codex while it holds text, which Ctrl+U empties only one line of.
const COMPOSER_CLEAR = "\u0003";

/**
 * The number of lines of the input line of the agent CLI of kind on the screen rows, as the person typed them: a row of the line that holds
 * the first word of the next row in width columns ends a line, and else the CLI wrapped the line onto the next row. width is the number of
 * columns of the screen, by default the length of its longest row; 0 without an input line.
 */
export function inputLines(rows, kind, { width } = {}) {
  const line = inputLine(rows, kind);
  if (line === null) return 0;
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const first = kind === "claude" ? trimmed.flatMap((row, index) => (RULE.test(row) ? [index] : [])).at(-2) + 1 : trimmed.findLastIndex((row) => PROMPT.codex.test(row));
  const part = trimmed.slice(first, first + line.rows);
  const columns = width ?? Math.max(0, ...rows.map((row) => row.length));
  let lines = 1;
  for (let at = 1; at < part.length; at += 1) {
    const word = part[at].trim().split(/\s/u)[0];
    if (word !== "" && part[at - 1].length + 1 + word.length <= columns) lines += 1;
  }
  return lines;
}

/**
 * Clears the input line of the agent CLI of the tab, such as the prompt that claude puts back into it after an interrupt, so that the next
 * submitted line is not appended to it. It reads the screen as choices does, refuses a screen that shows a list or no input line of the
 * kind, and types nothing into an empty line or a line that shows the placeholder of an empty line. Else it types one key and waits until
 * the program draws the line changed, before the next key, until the line reads empty: Ctrl+U, which erases a row of claude and the line of
 * codex, and for a codex line of several lines, of which Ctrl+U erases only the last, Ctrl+C, which empties the composer while it holds
 * text; a codex that works and holds several lines is refused before any key, because Ctrl+C would stop its turn. A line that still reads
 * text after one key more than three for each row is refused. Returns {cleared, text}: cleared tells that it removed text, and text is the
 * removed text, else "". follow is the follow of the screens of the window (followScreen).
 */
export async function clearSession(call, grid, { tab }, terminal = null, { follow, progress } = {}) {
  return tracked(progress, grid, tab, "clear", () => clearLine(call, grid, { tab }, terminal, { follow, progress }));
}

async function clearLine(call, grid, { tab }, terminal, { follow, progress }) {
  const target = targetOf(grid, tab, terminal, progress);
  const kind = tabKind(grid, tab);
  const lineOf = ({ rows, width, cells }) => {
    // A question box is a list with its row of keys; the rows of an input line of several lines, indented under its prompt mark, are not.
    if (waitScreen(rows, kind, { width }) !== null) throw new Error(`the session of tab ${tab} shows a list, not its input line`);
    const line = inputLine(rows, kind, { cells });
    if (line === null) throw new Error(`the session of tab ${tab} shows no input line of ${kind}`);
    return { rows: line.rows, text: typedValue(line, kind), lines: inputLines(rows, kind, { width }) };
  };
  stepOf(target, "read the input line to clear");
  const start = lineOf(await screenRows(call, target, terminal));
  if (start.text === "") return { cleared: false, text: "" };
  if (kind === "codex" && start.lines > 1 && programOf(grid, tab)?.state === "working") {
    throw new Error(`the input line of tab ${tab} reads ${JSON.stringify(start.text)} on ${start.lines} lines; codex works, and Ctrl+C, which empties them, would stop its turn`);
  }
  const screen = followScreen(call, target, terminal, follow);
  try {
    let line = start;
    for (let keys = 0; line.text !== ""; keys += 1) {
      if (keys > 3 * start.rows) throw new Error(`the input line of tab ${tab} still reads ${JSON.stringify(line.text)} after the erase keys`);
      const before = `${line.rows}\u0000${line.text}`;
      stepOf(target, "erase the input line", `the input line changes from ${JSON.stringify(line.text)}`);
      await typeInto(call, target, terminal, kind === "codex" && line.lines > 1 ? COMPOSER_CLEAR : ERASE);
      // The next key waits for the draw of the line that this key changed, so the CLI takes it on the line that it drew.
      line = await screen.until((now) => {
        const next = lineOf(now);
        return `${next.rows}\u0000${next.text}` === before ? undefined : next;
      });
    }
  } finally {
    screen.stop();
  }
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
 * (core.session.send for the owned session that the tab shows, else <plugin>.submit of the terminal plugin on the surface of the tab), so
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
    await call("core.session.send", { session: target.session, text });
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
export async function sessionWarnings(call, grid, { tab }, terminal = null, { follow, progress } = {}) {
  return tracked(progress, grid, tab, "warnings", () => readWarnings(call, grid, { tab }, terminal, { follow, progress }));
}

async function readWarnings(call, grid, { tab }, terminal, { follow, progress }) {
  const target = targetOf(grid, tab, terminal, progress);
  const kind = tabKind(grid, tab);
  if (kind !== "codex") throw new Error(`tab ${tab} runs ${kind}, which has no warnings panel; its warnings are items of its conversation`);
  const state = programOf(grid, tab)?.state ?? null;
  if (state === "working") throw new Error(`the codex of tab ${tab} works; read its warnings when it is idle`);
  if (state === "blocked") throw new Error(`the codex of tab ${tab} waits for an answer; read its warnings after the answer`);
  const rows = async () => (await screenRows(call, target, terminal)).rows;
  const before = await rows();
  const line = inputLine(before, kind);
  if (line === null || warningsPanel(before) !== null) throw new Error(`the screen of tab ${tab} shows no input line of codex`);
  // Each key waits for the draw of the screen that it shows; a question that codex shows meanwhile ends the read.
  const follower = followScreen(call, target, terminal, follow);
  const until = (test, what) => {
    stepOf(target, "read the warnings panel", `the screen ${what}`);
    return follower.until(({ rows: current, width }) => {
    if (waitScreen(current, kind, { width }) !== null) throw new Error(`the codex of tab ${tab} shows a question ${what}; look at the tab`);
    return test(current) ? current : undefined;
    });
  };
  try {
    return await readPanel({ tab, kind, line, until, type: (key) => typeInto(call, target, terminal, key) });
  } finally {
    follower.stop();
  }
}

// The pages of the warnings panel of codex, which F2 opens: each warning with → and ←, then F2 again, which closes the panel.
async function readPanel({ tab, kind, line, until, type }) {
  await type(PANEL_KEY);
  let screen = await until((current) => warningsPanel(current) !== null, "instead of the warnings panel after F2");
  const warnings = new Map();
  let page = warningsPanel(screen);
  const turn = async (key, index) => {
    await type(key);
    return warningsPanel(await until((current) => warningsPanel(current)?.index === index, `before warning ${index} of the warnings panel`));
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
  await type(PANEL_KEY);
  await until((current) => warningsPanel(current) === null && inputLine(current, kind)?.text === line.text, "after F2 closed the warnings panel");
  return { tab, warnings: [...warnings.values()].sort((a, b) => a.index - b.index).map(({ index, category, text }) => ({ index, category, text })) };
}

/** The program that the tab of grid reports, or null. */
function programOf(grid, tab) {
  for (const card of grid?.cards ?? []) for (const entry of card.tabs ?? []) if (entry.tab === tab) return entry.program ?? null;
  return null;
}

// The row of keys that a question of claude or codex draws under its choices, such as `Esc to cancel · Tab to amend · ctrl+x r to report
// unwanted prompt` of a permission question of claude, `Enter to select · ↑/↓ to navigate · Esc to cancel` of a question of AskUserQuestion
// `Press enter to confirm or esc to cancel` of an approval of codex, `enter confirm · esc skip` of a question of codex about its hooks,
// `enter/esc confirm · ⌃c quit` of its model question, where both keys take the choice of the cursor, and
// `Enter to view · Esc to close`, `Enter to select · Esc to go back` and `Enter to submit · Esc to go back` of the MCP menu of claude.
// codex draws its footer on the same row after a run of spaces.
const KEYS_ROW = /(?:^|\s)(?:(?:Press )?[Ee]nter (?:to )?(?:select|confirm|continue|view|submit)|enter\/esc confirm|[Ee]sc (?:to )?(?:cancel|skip|close|go back))(?:\s|$)/u;
// The border that claude draws above a menu, such as the MCP menu that /mcp opens.
const BOX_TOP = /^▔{20,}\s*$/u;
// A rule of a question box of claude, and a row of dashes that frames the command of a permission question.
const BOX_LINE = /^\s*[─╌]{3,}\s*$/u;
// The text that claude draws in the choice of a question of AskUserQuestion that takes a text of the person.
const TEXT_PLACEHOLDER = "Type something.";
// The placeholder of the field that Tab opens on the choice Yes or No of a permission question of claude.
const AMEND_PLACEHOLDER = /^and tell Claude what to do (?:next|differently)$/u;
// The choice of an approval of codex that declines the call and asks the person what to do instead, which codex takes as the next prompt.
const CODEX_DECLINE = /^\d+\. No, and tell Codex what to do differently\b/u;

// The keys that an action of a question types, by the names of its row of keys.
// The function keys that a row of keys may name, such as `f6 to decline` of a form of codex.
const F_KEYS = { f1: "\u001bOP", f2: "\u001bOQ", f3: "\u001bOR", f4: "\u001bOS", f5: "\u001b[15~", f6: "\u001b[17~", f7: "\u001b[18~", f8: "\u001b[19~", f9: "\u001b[20~", f10: "\u001b[21~", f11: "\u001b[23~", f12: "\u001b[24~" };

function keyBytes(name) {
  const named = { enter: "\r", esc: "\u001b", tab: "\t", space: " ", up: "\u001b[A", down: "\u001b[B", right: "\u001b[C", left: "\u001b[D", ...F_KEYS };
  return name.split(" ").map((part) => {
    const lower = part.toLowerCase();
    if (Object.hasOwn(named, lower)) return named[lower];
    const control = /^ctrl\+([a-z])$/u.exec(lower);
    if (control !== null) return String.fromCharCode(control[1].charCodeAt(0) - 96);
    if (part.length === 1) return part;
    throw new Error(`the key ${name} cannot be typed`);
  }).join("");
}

/** The actions of the row of keys of a question: {action, key, label} for choose (Enter), cancel (Esc), amend (Tab) and every other key. */
export function keyActions(row) {
  const actions = [];
  // The footer that codex draws after a run of spaces is not part of the row.
  for (const part of row.trim().split(/\s{3,}/u)[0].split(/ · | \| | or /u)) {
    const text = part.trim().replace(/^Press /u, "").replace(/^enter\/esc /u, "enter ");
    const named = /^(enter|esc|tab) (?:to )?(.+)$/iu.exec(text);
    if (named !== null) {
      const key = named[1].toLowerCase();
      actions.push({ action: { enter: "choose", esc: "cancel", tab: "amend" }[key], key, label: named[2] });
      continue;
    }
    const other = /^((?:ctrl|alt|shift)\+\S+(?: \S)?|f\d{1,2}) to (.+)$/u.exec(text);
    if (other !== null) actions.push({ action: "key", key: other[1], label: other[2] });
    // codex writes a control key as ⌃c, without `to`.
    const control = /^⌃([a-z]) (.+)$/u.exec(text);
    if (control !== null) actions.push({ action: "key", key: `ctrl+${control[1]}`, label: control[2] });
  }
  return actions;
}

// The question that an MCP server asks through claude (elicitation): `MCP server “<name>” requests your input` above its message, a row
// per field, `Name*:      Type something…` with a star for a required field and its description below, and the buttons `Accept` and
// `Decline`; or `MCP server “<name>” wants to open a URL` above its message and address with the same buttons, which ←/→ switch.
const CLAUDE_ASKS = /^MCP server “.+” (?:requests your input|wants to open a URL)$/u;
const FORM_BUTTONS = /^\s*(❯\s+)?Accept\s+(❯\s+)?Decline$/u;
const FORM_FIELD = /^\s*(❯\s+)?([^\s:◯◉●▸▾][^:]*?)(\*)?:\s{2,}(\S.*)$/u;
const FORM_OPTION = /^\s+(❯\s+)?[◯◉●]\s+(.+)$/u;
const FORM_EMPTY = "Type something…";
const FORM_UNSET = "not set";

/**
 * The form or address that an MCP server asks through claude, or null for another box: {title, question, choices, form}. A form gives
 * form {fields, buttons}: each field {index, label, required, value, current, kind, options, description}, value "" for an empty text
 * field and null for a field that is not set; kind is text for a field that shows `Type something…` or under the cursor shows no other
 * key, choice for a field that shows ▸ or ▾ or whose keys name `→ to expand` or `Space to select`, toggle for a field whose keys name
 * `Space to toggle`, else null, because claude tells the kind of a field that is not set only when the cursor is on it; options are the
 * rows of an open choice, {text, current}. buttons is {current}, Accept or Decline under the cursor, or null. An address gives its buttons as
 * the choices Accept and Decline, and form null.
 */
function claudeForm(body, keyRow) {
  const rows = body.filter((row) => row.trim() !== "" && !BOX_LINE.test(row));
  if (rows.length === 0 || !CLAUDE_ASKS.test(rows[0].trim())) return null;
  const buttons = rows.findIndex((row) => FORM_BUTTONS.test(row));
  if (buttons < 0) return null;
  const [, onAccept, onDecline] = FORM_BUTTONS.exec(rows[buttons]);
  const button = onAccept !== undefined ? "Accept" : onDecline !== undefined ? "Decline" : null;
  const title = rows[0].trim();
  if (title.endsWith("wants to open a URL")) {
    return { title, question: rows[1]?.trim() ?? null, choices: [{ index: 0, text: "Accept", current: button === "Accept", amend: false }, { index: 1, text: "Decline", current: button === "Decline", amend: false }], form: null };
  }
  const fields = [];
  for (const row of rows.slice(1, buttons)) {
    const option = FORM_OPTION.exec(row);
    const field = option === null ? FORM_FIELD.exec(row) : null;
    if (field !== null) {
      const [, cursor, label, star, shown] = field;
      const raw = shown.trim();
      const marked = /^[▸▾]/u.test(raw);
      const value = raw.replace(/^[▸▾]\s*/u, "");
      const current = cursor !== undefined;
      const kind = raw === FORM_EMPTY ? "text"
        : marked || (current && /→ to expand|Space to select/u.test(keyRow)) ? "choice"
          : current && /Space to toggle/u.test(keyRow) ? "toggle" : current ? "text" : null;
      fields.push({ index: fields.length, label: label.trim(), required: star !== undefined, value: raw === FORM_EMPTY ? "" : value === FORM_UNSET || value === "" ? null : value, current, kind, options: raw.startsWith("▾") ? [] : null, description: null });
    } else if (option !== null && fields.length > 0 && fields.at(-1).options !== null) {
      fields.at(-1).options.push({ text: option[2].trim(), current: option[1] !== undefined });
    } else if (fields.length > 0 && fields.at(-1).description === null) {
      fields.at(-1).description = row.trim();
    } else if (fields.length === 0 && row !== rows[1]) {
      return null;
    }
  }
  return { title, question: rows[1] !== undefined && rows[1] !== rows[buttons] && !FORM_FIELD.test(rows[1]) ? rows[1].trim() : null, choices: [], form: { fields, buttons: { current: button }, position: null } };
}

// The form of an MCP server that codex asks one field at a time: `Field <i>/<n> (<k> required unanswered)`, `Server: <name>`, the message,
// the label of the field, its description, and the numbered choices of a choice field or `› <text>` of a text field, `Type your answer`
// while it is empty. An approval of a tool of an MCP server has the same rows without the server.
const CODEX_FIELD = /^Field (\d+)\/(\d+)(?: \((\d+) required unanswered\))?$/u;
const CODEX_EMPTY = "Type your answer";

/**
 * The form of an MCP server that codex shows, or null for another box: {title, question, choices, form}, with title the row of the server,
 * question its message, the choices of a choice field as choices reads them, and form {fields, buttons: null, position: {field, total,
 * unanswered}} with the one field that codex shows, current.
 */
function codexForm(body) {
  const rows = body.filter((row) => row.trim() !== "").map((row) => row.trim());
  const at = rows.findIndex((row) => CODEX_FIELD.test(row));
  if (at < 0 || !/^Server: /u.test(rows[at + 1] ?? "")) return null;
  const [, field, total, unanswered] = CODEX_FIELD.exec(rows[at]);
  const rest = rows.slice(at + 2);
  const firstInput = rest.findIndex((row) => /^› /u.test(row) || NUMBERED_ROW.test(row));
  if (firstInput < 2) return null;
  const [question, label, description = null] = rest.slice(0, firstInput);
  const choices = screenChoices(body.slice(body.findIndex((row) => row.trim() === label) + 1), {}).map((choice) => ({ ...choice, amend: false }));
  const typed = choices.length === 0 ? (/^› (.*)$/u.exec(rest[firstInput])?.[1] ?? "") : null;
  return {
    title: rows[at + 1],
    question,
    choices,
    form: {
      fields: [{ index: Number(field) - 1, label, required: null, value: typed === null ? null : typed === CODEX_EMPTY ? "" : typed, current: true, kind: choices.length > 0 ? "choice" : "text", options: choices.length > 0 ? choices.map((choice) => ({ text: choice.text.replace(/^\d+[.)]\s+/u, ""), current: choice.current })) : null, description }],
      buttons: null,
      position: { field: Number(field), total: Number(total), unanswered: unanswered === undefined ? 0 : Number(unanswered) },
    },
  };
}

/**
 * The addresses that the rows of a box show, each whole: a row filled to the last column, as a CLI breaks a long address itself, or a row
 * longer than width / 2 that the next row continues without a space, is joined to the next row. width is the number of columns, by default
 * the length of the longest row.
 */
function linksOf(rows, width) {
  const columns = width ?? Math.max(0, ...rows.map((row) => row.length));
  const joined = [];
  let full = false;
  for (const row of rows) {
    const text = row.replace(/\s+$/u, "");
    if (joined.length > 0 && full) joined[joined.length - 1] += text;
    else joined.push(text);
    full = text.length >= columns && columns > 0;
  }
  return [...new Set(joined.flatMap((row) => row.match(/https?:\/\/[^\s<>"'`]+/gu) ?? []))];
}

// The sign-in of an MCP server through claude: `Authenticate with <server>`, a row that waits for the browser, the address of the sign-in
// page, and a field `> ` for the address of the page that the browser reached, when that page shows a connection error.
const SIGN_IN_TITLE = /^Authenticate with \S/u;
// The row of the field `> ` of the sign-in box, empty or with the start of its text.
const FIELD_ROW = /^\s*>(?:\s|$)/u;

/**
 * The sign-in box of an MCP server that claude shows, or null for another box: {title, question, input}, question being the row that
 * waits, without its spinner, and input {kind: "text", index: null, placeholder: null, text} the field `> `, whose text is the address
 * typed or pasted there, joined over the rows that it wraps onto, up to the blank row above the keys.
 */
function claudeSignIn(body, width) {
  const rows = body.filter((row) => row.trim() !== "").map((row) => row.replace(/\s+$/u, ""));
  if (rows.length === 0 || !SIGN_IN_TITLE.test(rows[0].trim())) return null;
  const waiting = rows.find((row) => /Waiting for you to sign in/u.test(row));
  // The field wraps a long address onto the rows below it, up to the blank row above its keys.
  const all = body.map((row) => row.replace(/\s+$/u, ""));
  const field = all.findIndex((row) => FIELD_ROW.test(row));
  let text = field < 0 ? "" : all[field].replace(/^\s*>\s?/u, "");
  for (let at = field + 1; field >= 0 && at < all.length && all[at].trim() !== "" && !KEYS_ROW.test(all[at]); at += 1) text += all[at].trim();
  return {
    title: rows[0].trim(),
    question: waiting === undefined ? null : waiting.trim().replace(/^\S\s+/u, ""),
    input: field < 0 ? null : { kind: "text", index: null, placeholder: null, text: text.trim() },
  };
}

// The rows of an item of the MCP menu of claude: a mark of its state and the name of the server, under the headings of its sections.
const MENU_ITEM = /^\s*(❯\s+)?([✔◯⚠✘△●])\s+(\S.*)$/u;

/** The MCP menu that /mcp opens in claude, or null for another box: {title, choices}, each item of every section a choice. */
function claudeMenu(body) {
  const rows = body.filter((row) => row.trim() !== "");
  if (rows.length === 0 || rows[0].trim() !== "MCP servers") return null;
  const choices = rows.flatMap((row) => {
    const item = MENU_ITEM.exec(row);
    return item === null ? [] : [{ text: `${item[2]} ${item[3].replace(/\s{2,}/gu, " ")}`, current: item[1] !== undefined }];
  }).map((choice, index) => ({ index, ...choice, amend: false }));
  return { title: "MCP servers", choices };
}

/** The buttons of a row that holds two or more of them apart by runs of spaces, the one under the cursor marked ❯, or null. */
function rowButtons(row) {
  if (!/❯/u.test(row)) return null;
  const parts = row.trim().split(/\s{2,}/u).filter((part) => part !== "");
  if (parts.length < 2 || parts.some((part) => /^\d+[.)]\s/u.test(part.replace(/^❯\s+/u, "")))) return null;
  return parts.map((part, index) => ({ index, text: part.replace(/^❯\s+/u, ""), current: part.startsWith("❯"), amend: false }));
}

/**
 * The question box that the agent CLI of kind shows on the screen rows, or null when it shows none: {title, question, lines, choices, input,
 * actions}. The box ends at the row of its keys. claude draws it below a rule, the rule above the box whose next row is not a choice,
 * because a rule also separates the last choice of a question; codex draws its rows indented by two spaces. lines are the rows of the box
 * without its rules and blank rows; question is the first row before the choices that ends with `?`, title the row above it that starts the
 * box, without the mark of a question. Each choice tells with amend whether it takes a text with its answer: the choice Yes or No of a
 * permission question of claude, which Tab turns into a field, and the choice of an approval of codex that declines and asks what to do
 * instead. input is {kind: "text", index, placeholder, text} while a choice is a field: the choice `Type something.` of a question of
 * AskUserQuestion under the cursor, whose row of keys names ctrl+g, and the field that Tab opened; else {kind: "choice"}, and null without
 * choices. actions are the keys of the row of keys (keyActions).
 */
export function waitScreen(rows, kind, { width } = {}) {
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const keys = trimmed.findLastIndex((row) => KEYS_ROW.test(row));
  if (keys < 0) return null;
  let top = -1;
  if (kind === "claude") {
    for (let index = keys - 1; index >= 0 && top < 0; index -= 1) {
      if (!RULE.test(trimmed[index]) && !BOX_TOP.test(trimmed[index])) continue;
      const next = trimmed.slice(index + 1, keys).find((row) => row.trim() !== "");
      if (next !== undefined && !NUMBERED_ROW.test(next)) top = index;
    }
    if (top < 0) return null;
  } else if (kind === "codex") {
    top = keys;
    // The rows of the approval are indented, its wrapped rows deeper; a row of the history above it starts with a mark, such as `▸ Running`.
    // The cursor row of a form of codex, such as `  › Type your answer`, is indented too.
    const inBox = (row) => row === "" || /^› \d+[.)]\s/u.test(row) || /^ {2,}› /u.test(row) || (/^ {2,}\S/u.test(row) && !/^\s*[▸•■✗└⎿›]/u.test(row));
    while (top > 0 && inBox(trimmed[top - 1])) top -= 1;
    top -= 1;
  } else {
    return null;
  }
  const body = trimmed.slice(top + 1, keys);
  const keyRow = trimmed[keys];
  const actions = keyActions(keyRow);
  const lines = body.filter((row) => row.trim() !== "" && !BOX_LINE.test(row)).map((row) => row.trim());
  const links = linksOf(body, width);
  const asked = kind === "claude" ? claudeForm(body, keyRow) : codexForm(body);
  if (asked !== null) return { title: asked.title, question: asked.question, lines, links, choices: asked.choices, input: { kind: "form" }, form: asked.form, actions };
  const signIn = kind === "claude" ? claudeSignIn(body, width) : null;
  if (signIn !== null) return { ...signIn, lines, links, choices: [], form: null, actions };
  const menu = kind === "claude" ? claudeMenu(body) : null;
  if (menu !== null) return { title: menu.title, question: null, lines, links, choices: menu.choices, input: { kind: "choice" }, form: null, actions };
  // Buttons on one row, which ←/→ switch, such as `❯ Reopen URL    Skip confirmation` of claude while an MCP server completes a sign-in.
  if (/←\/→ to switch/u.test(keyRow)) {
    const buttons = body.map((row) => rowButtons(row)).find((found) => found !== null);
    if (buttons !== undefined) {
      const rows = body.filter((row) => row.trim() !== "" && !BOX_LINE.test(row) && rowButtons(row) === null).map((row) => row.trim());
      // Reopen URL of the box that waits for completion opens the address again and keeps the box: stays tells a choice that its box
      // keeps showing after the answer.
      const waiting = /— waiting for completion$/u.test(rows[0] ?? "");
      const choices = buttons.map((button) => ({ ...button, stays: waiting && button.text === "Reopen URL" }));
      return { title: rows[0] ?? null, question: rows[1] ?? null, lines, links, choices, input: { kind: "choice" }, form: null, actions };
    }
  }
  const choices = screenChoices(body, { width });
  const firstChoice = body.findIndex((row) => NUMBERED_ROW.test(row) || CURSOR.test(row));
  const head = (firstChoice < 0 ? body : body.slice(0, firstChoice)).filter((row) => row.trim() !== "" && !BOX_LINE.test(row)).map((row) => row.trim());
  const askedAt = head.findIndex((row) => row.endsWith("?"));
  const question = askedAt < 0 ? null : head[askedAt];
  const title = askedAt > 0 ? head[0].replace(/^[☐☒✔]\s+/u, "") : askedAt < 0 && head.length > 0 ? head[0].replace(/^[☐☒✔]\s+/u, "") : null;
  // A question of AskUserQuestion names Enter in its row of keys; a permission question of claude does not, and offers Tab on Yes and No.
  const permission = kind === "claude" && !actions.some((entry) => entry.action === "choose");
  const rest = (choice) => choice.text.replace(/^\d+[.)]\s+/u, "");
  const last = choices.length - 1;
  const amendable = (choice) => (kind === "codex"
    ? CODEX_DECLINE.test(choice.text)
    : permission && ((choice.index === 0 && /^Yes(?:,|$)/u.test(rest(choice))) || (choice.index === last && /^No(?:,|$)/u.test(rest(choice)))));
  const current = choices.find((choice) => choice.current);
  let input = choices.length === 0 ? null : { kind: "choice" };
  if (kind === "claude" && current !== undefined) {
    if (!permission && actions.some((entry) => entry.key === "ctrl+g")) {
      const placeholder = rest(current) === TEXT_PLACEHOLDER;
      input = { kind: "text", index: current.index, placeholder: placeholder ? TEXT_PLACEHOLDER : null, text: placeholder ? "" : rest(current) };
    } else if (amendable(current) && !actions.some((entry) => entry.action === "amend")) {
      const field = /^(?:Yes|No), (.*)$/u.exec(rest(current));
      if (field !== null) {
        const placeholder = AMEND_PLACEHOLDER.test(field[1]);
        input = { kind: "text", index: current.index, placeholder: placeholder ? field[1] : null, text: placeholder ? "" : field[1] };
      }
    }
  }
  return {
    title,
    question,
    lines,
    links,
    choices: choices.map((choice) => ({ ...choice, amend: amendable(choice) })),
    input,
    form: null,
    actions,
  };
}

/**
 * What the session waits for: the relayed wait {kind, tool, message, time}, or null, with the question box that its screen shows
 * (waitScreen). A box without a relayed wait is a wait of the kind that its box tells: mcp for the MCP menu of claude, the view of a server
 * and its sign-in, elicitation for a form or an address of an MCP server,
 * question for a question of AskUserQuestion, permission
 * for a permission question of claude and an approval of codex, else other. Without a box the values of the box are empty.
 */
export function waitOf(relayed, box) {
  if (box === null) return relayed === null ? null : { ...relayed, title: null, question: null, lines: [], links: [], choices: [], input: null, form: null, actions: [] };
  const told = /^Authenticate with /u.test(box.title ?? "") || box.title === "MCP servers" || box.lines[1] === "MCP server" ? "mcp"
    : box.form !== null || /wants to open a URL$|— waiting for completion$/u.test(box.title ?? "") ? "elicitation"
    : box.actions.some((entry) => entry.key === "ctrl+g") || box.lines.some((row) => /^[☐☒]/u.test(row))
    ? "question"
    : /^(?:Do you want to|Would you like to run|Allow the .+ MCP server to run tool)/u.test(box.question ?? "") ? "permission" : "other";
  return { kind: told, tool: null, message: null, time: null, ...(relayed ?? {}), ...box };
}

/**
 * The meta values of the session of the tab (sessionMeta) whose wait holds the question box that the screen of the tab shows (waitOf), and
 * screenError null. A tab whose screen cannot be read, such as a tab that cannot be written or a tab without a mounted surface, gives the
 * relayed wait with empty values of the box and the refusal of the read as screenError.
 */
export async function sessionMetaOnScreen(call, grid, tracker, { tab }, terminal = null) {
  const meta = sessionMeta(tracker, { tab });
  let screen;
  try {
    // A read of a terminal tab waits until its view registered the screen, such as right after a reload of the window.
    screen = await screenRows(call, writeTarget(grid, tab, terminal), terminal);
  } catch (error) {
    return { ...meta, wait: waitOf(meta.wait, null), input: null, screenError: error?.message ?? String(error) };
  }
  const options = { width: screen.width };
  return { ...meta, wait: waitOf(meta.wait, waitScreen(screen.rows, meta.kind, options)), input: inputValue(screen.rows, meta.kind, { ...options, cells: screen.cells }), screenError: null };
}

const ACTIONS = ["choose", "amend", "text", "form", "cancel", "key"];

// The text that a field shows for a value: a toggle of claude shows Yes or No, a choice of codex True or False for a boolean.
const shownAs = (value, kind) => (typeof value === "boolean" ? (kind === "toggle" ? (value ? "Yes" : "No") : (value ? "True" : "False")) : value);
const sameText = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * Fills the form of an MCP server that claude shows and presses its button, as the person does: for each field with a value it moves the
 * cursor to the field with ↑/↓ and reads its kind there; a text field takes the text when it is empty, a choice field opens with →, moves to
 * the option and takes it with Enter, and a toggle field takes Space until it shows Yes or No. Then it moves to Accept or Decline, below the
 * last field, and types Enter. Each step reads the screen until it shows what the step did, else the command is refused saying so.
 */
async function fillClaudeForm({ read, until, sameUntil, type, stepTo, tab }, box, values, submit) {
  const labels = box.form.fields.map((field) => field.label);
  for (const label of Object.keys(values)) if (!labels.includes(label)) throw new Error(`the form of tab ${tab} has no field ${label}`);
  for (const field of box.form.fields) {
    if (field.required && (field.value === null || field.value === "") && !Object.hasOwn(values, field.label) && submit === "accept") {
      throw new Error(`the form of tab ${tab} needs a value for ${field.label}`);
    }
  }
  // The position of the cursor: a field, then Accept and Decline below the last field.
  const position = (now) => {
    const at = now.form.fields.findIndex((field) => field.current);
    if (at >= 0) return at;
    return now.form.buttons.current === "Accept" ? labels.length : now.form.buttons.current === "Decline" ? labels.length + 1 : -1;
  };
  let now = box;
  const go = async (to) => {
    const from = position(now);
    if (from < 0) throw new Error(`the form of tab ${tab} shows no cursor`);
    const name = to < labels.length ? labels[to] : to === labels.length ? "Accept" : "Decline";
    stepTo(`move to ${name}`, `the cursor of the form is on ${name}`);
    if (from !== to) await type((to > from ? "\u001b[B" : "\u001b[A").repeat(Math.abs(to - from)));
    // The row of keys names the kind of a field a moment after the cursor reaches it, so the field is read until its kind is drawn; claude
    // takes the next key with the focus that the drawn screen shows.
    await sameUntil((next) => next.form !== null && position(next) === to && (to >= labels.length || next.form.fields[to].kind !== null),
      `before the cursor of its form reached ${to < labels.length ? labels[to] : to === labels.length ? "Accept" : "Decline"}`);
    now = await read();
    return now;
  };
  // The text that each field shows for its value.
  const wantedOf = {};
  for (const [at, label] of labels.entries()) {
    if (!Object.hasOwn(values, label)) continue;
    const field = (await go(at)).form.fields[at];
    const wanted = shownAs(values[label], field.kind);
    wantedOf[label] = wanted;
    if (sameText(field.value, wanted)) continue;
    stepTo(`set field ${label}`, `field ${label} reads ${JSON.stringify(wanted)}`);
    if (field.kind === "text") {
      if (typeof values[label] !== "string") throw new Error(`field ${label} of tab ${tab} takes a text`);
      if (field.value !== "" && field.value !== null) throw new Error(`field ${label} of tab ${tab} reads ${JSON.stringify(field.value)}, not ${JSON.stringify(wanted)}`);
      await type(values[label]);
    } else if (field.kind === "choice") {
      await type("\u001b[C");
      await sameUntil((next) => next.form?.fields[at]?.options?.length > 0, `before field ${label} opened its choices`);
      const options = (await read()).form.fields[at].options;
      const target = options.findIndex((option) => sameText(option.text, String(wanted)));
      if (target < 0) throw new Error(`field ${label} of tab ${tab} has no choice ${JSON.stringify(wanted)}; it offers ${options.map((option) => option.text).join(", ")}`);
      const from = options.findIndex((option) => option.current);
      if (target !== from) await type((target > from ? "\u001b[B" : "\u001b[A").repeat(Math.abs(target - from)));
      await sameUntil((next) => next.form?.fields[at]?.options?.[target]?.current === true, `before the cursor of field ${label} reached ${wanted}`);
      await type("\r");
    } else if (field.kind === "toggle") {
      if (typeof values[label] !== "boolean") throw new Error(`field ${label} of tab ${tab} takes true or false`);
      for (let press = 0; press < 2 && !sameText((await read()).form.fields[at].value, wanted); press += 1) {
        const before = (await read()).form.fields[at].value;
        await type(" ");
        await sameUntil((next) => next.form?.fields[at]?.value !== before, `before field ${label} changed`);
      }
    }
    await sameUntil((next) => sameText(next.form?.fields[at]?.value, wanted), `before field ${label} read ${JSON.stringify(wanted)}`);
    now = await read();
  }
  await go(submit === "accept" ? labels.length : labels.length + 1);
  // The values that the form shows when its button takes it, as the screen reads them.
  const shown = Object.fromEntries((await read()).form.fields.filter((field) => Object.hasOwn(values, field.label)).map((field) => [field.label, field.value]));
  for (const [label, value] of Object.entries(shown)) {
    if (!sameText(value, wantedOf[label])) {
      throw new Error(`field ${label} of tab ${tab} reads ${JSON.stringify(value)} before ${submit === "accept" ? "Accept" : "Decline"}, not the value`);
    }
  }
  stepTo(submit === "accept" ? "accept the form" : "decline the form", "the form is no longer shown");
  await type("\r");
  await until((next) => !sameQuestion(box, next));
  return submit === "accept" ? shown : {};
}

/**
 * Answers the form of an MCP server that codex shows one field at a time, as the person does: for each field that codex shows it takes the
 * value of its label, moves to the option of a choice field or pastes into an empty text field, and types Enter, which takes the answer and
 * shows the next field, or on the last field sends the form; decline types f6, as the row of keys names it. A field without a value is
 * refused, because codex sends the form only from its last field.
 */
async function fillCodexForm({ read, until, sameUntil, same, type, stepTo, tab }, box, values, submit) {
  if (submit === "decline") {
    stepTo("decline the form", "the form is no longer shown");
    await type(F_KEYS.f6);
    await until((next) => !same(next));
    return {};
  }
  // The value that each field showed when Enter took it, as the screen read it.
  const taken = {};
  let now = box;
  for (let step = 0; step < box.form.position.total; step += 1) {
    const field = now.form.fields[0];
    if (!Object.hasOwn(values, field.label)) throw new Error(`the form of tab ${tab} asks ${field.label}; give it a value`);
    const wanted = shownAs(values[field.label], field.kind);
    if (field.kind === "choice") {
      const target = field.options.findIndex((option) => sameText(option.text, String(wanted)));
      if (target < 0) throw new Error(`field ${field.label} of tab ${tab} has no choice ${JSON.stringify(wanted)}; it offers ${field.options.map((option) => option.text).join(", ")}`);
      const from = field.options.findIndex((option) => option.current);
      if (target !== from) {
        stepTo(`move to ${wanted} in field ${field.label}`, `the cursor of field ${field.label} is on ${wanted}`);
        await type((target > from ? "\u001b[B" : "\u001b[A").repeat(Math.abs(target - from)));
        await sameUntil((next) => next.form?.fields[0]?.options?.[target]?.current === true, `before the cursor of field ${field.label} reached ${wanted}`);
      }
    } else {
      if (typeof values[field.label] !== "string") throw new Error(`field ${field.label} of tab ${tab} takes a text`);
      if (field.value !== "" && field.value !== wanted) throw new Error(`field ${field.label} of tab ${tab} reads ${JSON.stringify(field.value)}, not ${JSON.stringify(wanted)}`);
      // The text is pasted between the marks of bracketed paste: codex takes no Enter right after characters that arrive together, which
      // leaves the field as it is and draws nothing (scenarios/codex-form-typed.json), and takes the Enter after a paste.
      stepTo(`enter the text of field ${field.label}`, `field ${field.label} reads ${JSON.stringify(wanted)}`);
      if (field.value === "") await type(`\u001b[200~${wanted}\u001b[201~`);
      await sameUntil((next) => next.form?.fields[0]?.value === wanted, `before field ${field.label} read ${JSON.stringify(wanted)}`);
    }
    // The field is read once more before Enter: the value that Enter takes is the one that the screen shows.
    const shown = (await read())?.form?.fields[0];
    const value = shown === undefined ? null : shown.kind === "choice" ? shown.options.find((option) => option.current)?.text ?? null : shown.value;
    if (!sameText(value, String(wanted))) throw new Error(`field ${field.label} of tab ${tab} reads ${JSON.stringify(value)} before Enter, not ${JSON.stringify(wanted)}`);
    taken[field.label] = value;
    const at = now.form.position.field;
    stepTo(`take field ${field.label}`, at < now.form.position.total ? `field ${at + 1} of the form, or the form is no longer shown` : "the form is no longer shown");
    await type("\r");
    await until((next) => !same(next) || next.form?.position?.field !== at);
    now = await read();
    if (!same(now)) return taken;
  }
  throw new Error(`the question of tab ${tab} is still shown after form`);
}

/**
 * Whether the box now shows the same question as box: the same title, question and rows above the choices, such as the command of a
 * permission question, so the next question with the same words for another command is another question. The rows above the choices end
 * at the first numbered row, the first row that reads a choice, as the unnumbered choices of the trust question of claude, an item of the
 * MCP menu, or the row of the buttons of an address; a form is the same while its title and message are, because its rows change while it is filled.
 */
export function sameQuestion(box, now) {
  const headOf = (value) => {
    if (value.form !== null) return "";
    const plain = (row) => row.replace(/^[❯›>]\s+/u, "").replace(/\s{2,}/gu, " ");
    // A field outside the choices, such as the field of the sign-in box, ends the head too: its rows change while it is filled.
    const field = value.input?.kind === "text" && value.input.index === null;
    // The head ends at the first choice, which a row of buttons holds too, as its cursor moves along the row.
    const first = value.lines.findIndex((row) => NUMBERED_ROW.test(row) || FORM_BUTTONS.test(row) || MENU_ITEM.test(row) || rowButtons(row) !== null || value.choices.some((choice) => plain(row) === choice.text) || (field && FIELD_ROW.test(row)));
    // The row of the question reads as the question, without the spinner that the CLI turns in front of it while it waits.
    const asked = (row) => (value.question !== null && row.endsWith(value.question) ? value.question : row);
    return JSON.stringify((first < 0 ? value.lines : value.lines.slice(0, first)).map(asked));
  };
  return now !== null && now !== undefined && now.title === box.title && now.question === box.question && headOf(now) === headOf(box);
}

/**
 * Answers the question that the session of the tab shows, as the person answers it in the terminal (docs/spec/sessions.md#commands):
 * action choose {index, text?} moves the cursor to the choice and types Enter; amend {index, text} answers a choice that takes a text with
 * it: for claude it moves to the choice, types Tab, which turns the choice into a field, types the text, reads it back and types Enter, and
 * for codex, whose choice declines the call and asks what to do instead, it chooses the choice, reads the screen until the approval is gone
 * and the composer is drawn, and submits the text as the next prompt; text {text, index?} types the text into the field `Type something.`
 * of a question of AskUserQuestion and Enter; cancel types Esc when the row of keys offers it; key {key} types a key that the row of keys
 * names. expect {title, question} is the question that the reader drew: another question on the screen is refused. Every action but key
 * reads the screen until the question is gone. Returns {tab, action, done: true, screen: {title, question}} of the answered question.
 */
export async function respondSession(call, grid, params, terminal = null, { follow, progress } = {}) {
  return tracked(progress, grid, params.tab, "respond", () => respondLine(call, grid, params, terminal, { follow, progress }));
}

async function respondLine(call, grid, params, terminal, { follow, progress }) {
  if (!ACTIONS.includes(params.action)) throw new Error(`action must be one of ${ACTIONS.join(", ")}`);
  const target = targetOf(grid, params.tab, terminal, progress);
  const kind = tabKind(grid, params.tab);
  const read = async () => {
    const { rows, width } = await screenRows(call, target, terminal);
    return waitScreen(rows, kind, { width });
  };
  const box = await read();
  if (box === null) throw new Error(`tab ${params.tab} shows no question to answer`);
  // Each key waits for the draw of the screen that it leads to, from the screen changes that the follow of the window gives.
  const screen = followScreen(call, target, terminal, follow);
  try {
    return await respondTo({ call, grid, target, terminal, kind, read, box, screen }, params);
  } finally {
    screen.stop();
  }
}

async function respondTo({ call, target, terminal, kind, read, box, screen }, { tab, action, index, text, key, expect, values, submit }) {
  // until resolves with true once test(box, rows) holds for a drawn screen; a test refuses a screen that cannot lead there by throwing.
  const until = (test) => screen.until(({ rows, width }) => (test(waitScreen(rows, kind, { width }), rows) ? true : undefined));
  // A box without choices, form or field still takes the keys of its row of keys, such as Esc.
  if (box.choices.length === 0 && box.form === null && box.input?.kind !== "text" && action !== "cancel" && action !== "key") throw new Error(`tab ${tab} shows no question to answer`);
  if (expect !== undefined && expect !== null && (expect.title !== box.title || expect.question !== box.question)) {
    throw new Error(`the question of tab ${tab} changed before the answer; read it again`);
  }
  const same = (now) => sameQuestion(box, now);
  // A wait for a change of the question refuses a screen that no longer shows the question, such as another question or the prompt.
  const sameUntil = (test, what) => until((now, rows) => {
    if (!same(now)) throw new Error(`the question of tab ${tab} is no longer shown ${what}`);
    return test(now, rows);
  });
  const choiceAt = (at) => {
    const choice = box.choices.find((entry) => entry.index === at);
    if (choice === undefined) throw new Error(`tab ${tab} has no choice ${at}`);
    return choice;
  };
  const lineOf = (value) => {
    if (typeof value !== "string" || value === "") throw new Error("text must be a non-empty text");
    if (LINE_BREAK.test(value)) throw new Error("text must not contain CR or LF");
    return value;
  };
  // Buttons that lie on one row, such as those of an address that an MCP server asks claude to open, are switched with ←/→.
  const across = box.choices.length > 1 && box.lines.some((row) => box.choices.every((choice) => row.includes(choice.text)) && row.includes("❯"));
  const moveTo = async (choice) => {
    const from = box.choices.find((entry) => entry.current).index;
    const [forward, back] = across ? ["\u001b[C", "\u001b[D"] : ["\u001b[B", "\u001b[A"];
    const arrows = choice.index > from ? forward.repeat(choice.index - from) : back.repeat(from - choice.index);
    if (arrows === "") return;
    stepOf(target, "move to the choice", `the cursor is on choice ${choice.index}`);
    await typeInto(call, target, terminal, arrows);
    // A CLI reads a key with the focus that it had before the screen moved, so Enter waits until the cursor is drawn on the choice.
    await sameUntil((now) => now.choices.find((entry) => entry.current)?.index === choice.index, `before its cursor reached choice ${choice.index}`);
  };
  const fieldAt = (at) => {
    stepOf(target, "open the text field", `choice ${at} draws its text field`);
    return sameUntil((now) => now.input?.kind === "text" && now.input.index === at, `before choice ${at} drew its text field`);
  };
  const typeText = async (at, value) => {
    stepOf(target, "type the text", `the text field reads ${JSON.stringify(value)}`);
    await typeInto(call, target, terminal, value);
    await sameUntil((now) => now.input?.kind === "text" && now.input.index === at && now.input.text === value, "before its text field read the text");
  };
  const offers = (name) => box.actions.find((entry) => entry.action === name);
  if (action === "choose") {
    const choice = choiceAt(index);
    if (typeof text === "string" && choice.text !== text) throw new Error(`choice ${index} of tab ${tab} reads ${JSON.stringify(choice.text)}`);
    await moveTo(choice);
    await typeInto(call, target, terminal, "\r");
    // A choice that its box keeps, such as Reopen URL, is answered by its Enter; the box does not change.
    if (choice.stays === true) return { tab, action, done: true, screen: { title: box.title, question: box.question } };
  } else if (action === "amend") {
    const value = lineOf(text);
    const choice = choiceAt(index);
    if (!choice.amend) throw new Error(`choice ${index} of tab ${tab} takes no text`);
    if (kind === "codex") {
      await moveTo(choice);
      await typeInto(call, target, terminal, "\r");
      // codex declines the call and gives the person the composer: the text is the next prompt.
      await until((now, rows) => !same(now) && inputLine(rows, "codex") !== null);
      if (target.session !== undefined) await call("core.session.send", { session: target.session, text: value });
      else await terminal.command(`${terminal.plugin}.submit`, { text: value }, target.surface);
      return { tab, action, done: true, screen: { title: box.title, question: box.question } };
    }
    await moveTo(choice);
    if (!(box.input?.kind === "text" && box.input.index === choice.index)) await typeInto(call, target, terminal, "\t");
    await fieldAt(choice.index);
    const now = await read();
    if (now.input.text !== "") throw new Error(`the text field of tab ${tab} reads ${JSON.stringify(now.input.text)}, not the text`);
    await typeText(choice.index, value);
    await typeInto(call, target, terminal, "\r");
  } else if (action === "text" && box.input?.kind === "text" && box.input.index === null) {
    // A field outside the choices, such as the field of the sign-in of an MCP server for the address that the browser reached.
    const value = lineOf(text);
    if (index !== undefined) throw new Error(`choice ${index} of tab ${tab} takes no text`);
    if (box.input.text !== "" && box.input.text !== value) throw new Error(`the text field of tab ${tab} reads ${JSON.stringify(box.input.text)}, not the text`);
    if (box.input.text === "") await typeText(null, value);
    await typeInto(call, target, terminal, "\r");
  } else if (action === "text") {
    const value = lineOf(text);
    const field = box.input?.kind === "text" && !box.choices[box.input.index].amend
      ? box.choices[box.input.index]
      : box.choices.find((choice) => choice.text.replace(/^\d+[.)]\s+/u, "") === TEXT_PLACEHOLDER);
    if (kind !== "claude" || field === undefined) throw new Error(`the question of tab ${tab} offers no text`);
    if (index !== undefined && index !== field.index) throw new Error(`choice ${index} of tab ${tab} takes no text`);
    await moveTo(field);
    await fieldAt(field.index);
    const now = await read();
    if (now.input.text !== "" && now.input.text !== value) throw new Error(`the text field of tab ${tab} reads ${JSON.stringify(now.input.text)}, not the text`);
    if (now.input.text === "") await typeText(field.index, value);
    await typeInto(call, target, terminal, "\r");
  } else if (action === "form") {
    if (box.form === null) throw new Error(`the question of tab ${tab} offers no form`);
    if (values === null || typeof values !== "object" || Array.isArray(values)) throw new Error("values must be an object of the labels of the fields");
    if (submit !== "accept" && submit !== "decline") throw new Error("submit must be accept or decline");
    for (const value of Object.values(values)) if (typeof value !== "boolean" && typeof value !== "string") throw new Error("a value of a field must be a text or a boolean");
    for (const value of Object.values(values)) if (typeof value === "string" && LINE_BREAK.test(value)) throw new Error("a value of a field must not contain CR or LF");
    const form = { read, until, sameUntil, same, type: (bytes) => typeInto(call, target, terminal, bytes), stepTo: (step, waiting) => stepOf(target, step, waiting), tab };
    const measured = kind === "claude" ? await fillClaudeForm(form, box, values, submit) : await fillCodexForm(form, box, values, submit);
    return { tab, action, done: true, screen: { title: box.title, question: box.question }, values: measured };
  } else if (action === "cancel") {
    const cancel = offers("cancel");
    if (cancel === undefined) throw new Error(`the question of tab ${tab} offers no cancel`);
    await typeInto(call, target, terminal, keyBytes(cancel.key));
  } else {
    const named = box.actions.find((entry) => entry.action === "key" && entry.key === key);
    if (named === undefined) throw new Error(`the question of tab ${tab} offers no key ${key}`);
    await typeInto(call, target, terminal, keyBytes(named.key));
    return { tab, action, done: true, screen: { title: box.title, question: box.question } };
  }
  stepOf(target, "wait for the answer", "the question is no longer shown");
  await until((now) => !same(now));
  return { tab, action, done: true, screen: { title: box.title, question: box.question } };
}

// The placeholder that each CLI draws on an empty input line: claude a suggestion `Try "…"`, or `Press up to edit queued messages` while it
// holds a queued prompt, and codex `Ask Codex to do anything`. Both draw it dim, which a read of cells sees; a read of text alone knows
// the placeholder by this text, and a suggested next prompt of claude, which has no fixed text, reads as typed text there.
const INPUT_PLACEHOLDER = { claude: /^(?:Try ".*"|Press up to edit queued messages)$/u, codex: /^Ask Codex to do anything$/u };
// Pasted text between the marks of bracketed paste, which claude and codex take as one paste that keeps its line breaks.
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";
// The mark that claude draws in place of a long paste.
const PASTED = /\[Pasted text #\d+/u;
// Whether the input line reads a start of text, as while the CLI draws a paste: its characters other than white space start those of text.
const drawing = (now, text) => text.replace(/\s+/gu, "").startsWith(now.replace(/\s+/gu, ""));
const sameDraft = (a, b) => a.replace(/\s+/gu, " ").trim() === b.replace(/\s+/gu, " ").trim();

/**
 * The text of the input line of the agent CLI of kind on the screen rows (docs/spec/sessions.md#commands): {text}, or null while the
 * screen shows a question box or no input line of the kind. The rows of the line are joined with a space, as inputLine joins them, so a
 * line break of the draft reads as a space; the dim text of an empty line, with cells, and the placeholder of an empty line read as "".
 */
export function inputValue(rows, kind, { width, cells } = {}) {
  if (waitScreen(rows, kind, { width }) !== null) return null;
  const line = lineRows(rows, kind, { cells });
  if (line === null) return null;
  const text = lineJoints(line, rows, width).map(({ part, joint }) => (joint === null || joint === "word" ? "" : " ") + part).join("");
  return { text: typedValue({ text }, kind) };
}

/** The typed text of the input line line of inputLine: its text, unless that is the placeholder of an empty line. */
function typedValue(line, kind) {
  return INPUT_PLACEHOLDER[kind]?.test(line.text) ? "" : line.text;
}

/**
 * Replaces the text of the input line of the agent CLI of the tab with text without submitting it, so a page and the terminal share one
 * draft: it refuses a screen that shows a question or no input line, and, with expect {text}, a line that no longer reads expect.text; then
 * it clears the line as clear does, pastes text between the marks of bracketed paste, which keeps its line breaks, and reads the screen
 * until the line reads text, its line breaks and runs of spaces read as one space, else refuses. Returns {tab, text}, the text that the
 * line reads.
 */
export async function draftSession(call, grid, { tab, text, expect }, terminal = null, { follow, progress } = {}) {
  return tracked(progress, grid, tab, "draft", () => draftLine(call, grid, { tab, text, expect }, terminal, { follow, progress }));
}

async function draftLine(call, grid, { tab, text, expect }, terminal, { follow, progress }) {
  if (typeof text !== "string") throw new Error("text must be a text");
  const target = targetOf(grid, tab, terminal, progress);
  const kind = tabKind(grid, tab);
  const read = async () => {
    const { rows, width, cells } = await screenRows(call, target, terminal);
    if (waitScreen(rows, kind, { width }) !== null) throw new Error(`tab ${tab} shows a question; answer it before the draft`);
    const value = inputValue(rows, kind, { width, cells });
    if (value === null) throw new Error(`the session of tab ${tab} shows no input line of ${kind}`);
    return value;
  };
  const before = await read();
  if (expect !== undefined && expect !== null && !sameDraft(before.text, expect.text ?? "")) {
    throw new Error(`the input line of tab ${tab} changed: it reads ${JSON.stringify(before.text)}`);
  }
  const wanted = text.replace(/\r\n?/gu, "\n");
  if (before.text === wanted) return { tab, text: before.text };
  if (before.text !== "") await clearSession(call, grid, { tab }, terminal, { follow, progress });
  if (wanted === "") return { tab, text: "" };
  const screen = followScreen(call, target, terminal, follow);
  try {
    stepOf(target, "paste the draft", `the input line reads ${JSON.stringify(wanted)}`);
    await typeInto(call, target, terminal, `${PASTE_START}${wanted}${PASTE_END}`);
    // The line is read when the CLI draws it; a paste that claude shows as a mark in place of its text is refused.
    return await screen.until(({ rows, width, cells }) => {
      if (waitScreen(rows, kind, { width }) !== null) throw new Error(`tab ${tab} shows a question; answer it before the draft`);
      const value = inputValue(rows, kind, { width, cells });
      if (value === null) throw new Error(`the session of tab ${tab} shows no input line of ${kind}`);
      if (PASTED.test(value.text)) throw new Error(`the input line of tab ${tab} reads ${JSON.stringify(value.text)}, not the draft`);
      if (inputHolds(rows, kind, wanted, { width, cells })) return { tab, text: value.text };
      if (!drawing(value.text, wanted)) throw new Error(`the input line of tab ${tab} reads ${JSON.stringify(value.text)} after the paste, not the draft`);
      return undefined;
    });
  } finally {
    screen.stop();
  }
}

/**
 * The values of the screen of a tab that the rows of agents.session.list give: input, the input line (inputValue), and wait, the identity
 * of the question box that the screen shows, {kind, title, question}, or null, so any change of the box changes the row. cells are the
 * cells of the rows, as screenRows gives them.
 */
export function screenValues(rows, kind, { width, cells } = {}) {
  const box = waitScreen(rows, kind, { width });
  const told = box === null ? null : waitOf(null, box);
  return { input: inputValue(rows, kind, { width, cells }), wait: told === null ? null : { kind: told.kind, title: told.title, question: told.question } };
}

/**
 * The screen state that the progress of a write command keeps of each read of the screen (ui/sessions/progress.js): box, the question box
 * that the screen shows, {title, question, focus, position, fields}, or null, and input, the text of the input line (inputValue), or null
 * while the screen shows a box or no input line. focus is the text of the choice or the label of the field under the cursor, or null;
 * position is the position of a codex form, {field, total, unanswered}, or null; fields are the fields of a form, {label, kind, value,
 * current}, value being the option under the cursor of an open choice when the field shows no value, or null for a box without a form.
 */
export function screenState(rows, kind, { width, cells } = {}) {
  const box = waitScreen(rows, kind, { width });
  if (box === null) return { box: null, input: inputValue(rows, kind, { width, cells })?.text ?? null };
  const fields = box.form?.fields.map(({ label, kind: field, value, current, options }) => ({ label, kind: field, value: value ?? options?.find((option) => option.current)?.text ?? null, current })) ?? null;
  const focus = fields?.find((field) => field.current)?.label ?? box.form?.buttons?.current ?? box.choices.find((choice) => choice.current)?.text ?? null;
  return { box: { title: box.title, question: box.question, focus, position: box.form?.position ?? null, fields }, input: null };
}
