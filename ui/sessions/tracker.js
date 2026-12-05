// The sessions of the agent tabs of a window (docs/spec/sessions.md#tracker). The tracker follows each tab whose program state names the
// app of an adapter: it finds the session of the foreground process of the tab with the program session locate in each home of the kind,
// reads the session file in pages with session read, and folds the records into the model. A change of the program state of the tab,
// which the terminal reports through core.grid, starts the next read; while it follows a tab, it also runs session watch for each root of
// the homes, which exits at the next change of a session of a running process, and reads again then. The tracker runs no timer. A turn that
// ends while the tab is not the shown tab of its card leaves the session unread until the tab is shown. After the session file, it reads the
// relayed input of the session with session relay (docs/spec/sessions.md#relay): the status line input and the hooks. A session whose
// tab is hidden gives a notice when it starts to wait for the person and when its turn ends (docs/spec/sessions.md#notices). A tab of
// another plugin may declare that it shows the session of a tab; while it is the shown tab of its card, the session counts as shown
// (docs/spec/sessions.md#views).
import { createReader as claudeReader } from "./claude/records.js";
import { hookEvents as claudeHooks, hookTurn as claudeTurn, statusEvent as claudeStatus } from "./claude/relay.js";
import { createReader as codexReader } from "./codex/records.js";
import { apply, continuesTurn, emptyState, endInterrupted, reopenTurn, rowState, subtitleOf, titleOf } from "./model.js";
import { verbOf } from "./verbs.js";

// The adapters by the app that the terminal reports: the account kind, which names the homes, the reader of the session file, and the modes
// of the program session that locate the session of a process and watch the sessions of a root. relay names the readers of the relayed
// input of a kind whose homes relay it, {status, hooks, turn}.
export const ADAPTERS = {
  "claude-code": { kind: "claude", reader: claudeReader, locate: "locate", watch: "watch", relay: { status: claudeStatus, hooks: claudeHooks, turn: claudeTurn } },
  codex: { kind: "codex", reader: codexReader, locate: "codex-locate", watch: "codex-watch" },
};

const lines = (stdout) => stdout.split("\n").filter((line) => line !== "");

/**
 * Creates the tracker. run(args, {signal}) runs the declared program session with the arguments and resolves to its stdout, rejecting with
 * the text of a failed run, and a signal that aborts cancels the run; homes(kind) resolves to the absolute home folders of the kind, the
 * person's first; roots(kind) resolves to the folders that session watch follows for the kind, each a home or a folder of homes; changed()
 * is called after each change of a session.
 */
export function createSessionTracker({ run, homes, roots = homes, changed, notify = () => {}, answered = () => {} }) {
  // By tab: {tab, pid, app, located, file, offset, reader, state, program, unread, shown, busy, again, error}.
  const tabs = new Map();
  // The views of the sessions: by the tab of the view, the followed tab whose session it shows. A view lives while its tab is in core.grid.
  const views = new Map();
  // The last core.grid value that sync received.
  let lastGrid = null;

  async function locate(entry) {
    const adapter = ADAPTERS[entry.app];
    for (const home of await homes(adapter.kind)) {
      const found = JSON.parse(await run([adapter.locate, String(entry.pid), home]));
      if (found !== null) return found;
    }
    return null;
  }

  async function readMore(entry) {
    if (entry.file === null) return;
    for (;;) {
      const out = lines(await run(["read", entry.file, String(entry.offset)]));
      const tail = JSON.parse(out.pop());
      if (tail.restarted) {
        entry.reader = ADAPTERS[entry.app].reader();
        entry.state = emptyState(ADAPTERS[entry.app].kind, entry.located.session);
        entry.interrupted = null;
      }
      for (const line of out) {
        for (const event of entry.reader(JSON.parse(line))) {
          // A record of the turn that a provisional interrupt ended takes the interrupt back, so the turn ends once, by its records.
          if (entry.interrupted !== null && continuesTurn(event)) {
            reopenTurn(entry.state, entry.interrupted);
            entry.interrupted = null;
            // The reopened turn is open in the relay again, so it ends by its records, else by an interrupt when the program is idle.
            if (entry.relayTurn === null) entry.relayTurn = "open";
          } else if (entry.interrupted !== null && (event.type === "user" || event.type === "message")) entry.interrupted = null;
          apply(entry.state, event);
        }
      }
      const done = tail.next === entry.offset || tail.next >= tail.size;
      entry.offset = tail.next;
      if (done) return;
    }
  }

  // Reads the relayed input of the session from the last offset of its hooks; a status line input that differs from the last one read is
  // applied. A home without the relay gives no hook and no status.
  async function readRelay(entry) {
    const relay = ADAPTERS[entry.app].relay;
    if (relay === undefined || entry.located === null) return;
    const folder = `${entry.located.home}/soksak-sessions/${entry.located.session}`;
    for (;;) {
      const out = lines(await run(["relay", folder, String(entry.relayOffset)]));
      const tail = JSON.parse(out.pop());
      for (const line of out) {
        const input = JSON.parse(line);
        for (const event of relay.hooks(input)) apply(entry.state, event);
        entry.relayTurn = relay.turn(input) ?? entry.relayTurn;
      }
      const status = JSON.stringify(tail.status);
      if (tail.status !== null && status !== entry.relayStatus) {
        const event = relay.status(tail.status);
        if (event !== null) apply(entry.state, event);
      }
      entry.relayStatus = status;
      const done = tail.next === entry.relayOffset || tail.next >= tail.size;
      entry.relayOffset = tail.next;
      if (done) return;
    }
  }

  // A turn that the person interrupted before the agent wrote any record of it has no interrupt record and no Stop hook: the relay opened
  // it with UserPromptSubmit and closed it with neither Stop nor StopFailure, and the program of the tab left working for idle. The tracker
  // ends it with an interrupt, which a later record of the same turn takes back (docs/spec/sessions.md#interrupts).
  function endUnansweredTurn(entry) {
    if (entry.relayTurn !== "open" || entry.program.state !== "idle" || entry.state.turn === null) return;
    entry.interrupted = endInterrupted(entry.state, new Date().toISOString());
    entry.relayTurn = null;
  }

  // The reads that run now; settled waits until none runs.
  const running = new Set();

  // Brings the session of the tab up to date; a call while one runs asks for one more run after it.
  function refresh(entry) {
    const work = refreshEntry(entry);
    running.add(work);
    work.finally(() => running.delete(work));
    return work;
  }

  async function refreshEntry(entry) {
    entry.readAt = Date.now();
    if (entry.busy) {
      entry.again = true;
      return;
    }
    entry.busy = true;
    try {
      do {
        entry.again = false;
        const found = await locate(entry);
        if (found === null) {
          entry.located = null;
          entry.error = null;
        } else {
          if (entry.located?.session !== found.session || entry.file !== found.file) {
            entry.file = found.file;
            entry.offset = 0;
            entry.reader = ADAPTERS[entry.app].reader();
            entry.state = emptyState(ADAPTERS[entry.app].kind, found.session);
            entry.relayOffset = 0;
            entry.relayStatus = null;
            entry.relayTurn = null;
            entry.interrupted = null;
          }
          entry.located = found;
          // A kind whose home names the title of a session apart from its file, such as the name that Codex gives a thread, gives it as
          // the title of the agent.
          if (typeof found.title === "string" && found.title !== "" && entry.state.titles.agent !== found.title) apply(entry.state, { type: "title", source: "agent", text: found.title });
          await readMore(entry);
          await readRelay(entry);
          endUnansweredTurn(entry);
          entry.error = null;
        }
        changed();
      } while (entry.again);
    } catch (error) {
      entry.error = error?.message ?? String(error);
      changed();
    } finally {
      entry.busy = false;
    }
  }

  /**
   * Follows the tabs of grid, a core.grid value: starts following each new agent tab, reads again a tab whose program state changed,
   * marks a session unread when its turn ended while its tab was hidden, and drops the tabs that left.
   */
  function sync(grid) {
    lastGrid = grid;
    const seen = new Set();
    // The tabs of the window and the shown tab of each card. A view whose tab left the window ended with it.
    const present = new Set();
    const active = new Set();
    for (const card of grid.cards) for (const tab of card.tabs) {
      present.add(tab.tab);
      if (tab.active === true) active.add(tab.tab);
    }
    for (const viewer of [...views.keys()]) if (!present.has(viewer)) views.delete(viewer);
    const viewed = new Set([...views].filter(([viewer]) => active.has(viewer)).map(([, tab]) => tab));
    for (const card of grid.cards) {
      for (const tab of card.tabs) {
        const program = tab.program;
        if (program === null || typeof program?.app !== "string" || !Object.hasOwn(ADAPTERS, program.app) || !Number.isInteger(program.pid)) continue;
        seen.add(tab.tab);
        // The session is shown while its tab or a view of it is the shown tab of its card.
        const shown = tab.active === true || viewed.has(tab.tab);
        let entry = tabs.get(tab.tab);
        if (entry === undefined || entry.pid !== program.pid || entry.app !== program.app) {
          entry = { tab: tab.tab, pid: program.pid, app: program.app, located: null, file: null, offset: 0, relayOffset: 0, relayStatus: null, relayTurn: null, interrupted: null, reader: null, state: null, program, unread: false, shown, busy: false, again: false, error: null };
          tabs.set(tab.tab, entry);
          refresh(entry);
          continue;
        }
        const ended = entry.program.state === "working" && program.state !== "working";
        const blocked = entry.program.state !== "blocked" && program.state === "blocked";
        if (ended && !shown) entry.unread = true;
        // A hidden tab tells the person that its session waits for them or ended its turn; a shown tab does not.
        if (!shown && (blocked || (ended && program.state !== "blocked"))) {
          const reason = blocked ? "waiting" : "turn";
          Promise.resolve().then(() => notify({ tab: tab.tab, card: card.id, kind: ADAPTERS[entry.app].kind, reason, title: row(tab.tab)?.title ?? null })).catch(() => {});
        }
        // The wait of the session ends when the person answered it, in the tab or through a command, so its notice is withdrawn.
        if (entry.program.state === "blocked" && program.state !== "blocked") {
          Promise.resolve().then(() => answered({ tab: tab.tab, card: card.id })).catch(() => {});
        }
        if (shown) entry.unread = false;
        const moved = entry.program.state !== program.state;
        entry.program = program;
        entry.shown = shown;
        if (moved) refresh(entry);
      }
    }
    for (const id of [...tabs.keys()]) if (!seen.has(id)) tabs.delete(id);
    for (const [viewer, tab] of [...views]) if (!tabs.has(tab)) views.delete(viewer);
    unfollow();
    for (const kind of new Set([...tabs.values()].map((entry) => ADAPTERS[entry.app].kind))) {
      follow(kind).catch((error) => {
        for (const entry of tabs.values()) entry.error = `watch: ${error?.message ?? error}`;
        changed();
      });
    }
    changed();
  }

  /** Reads the session of the tab again, as a change of its program state does. */
  function reread(tab) {
    const entry = tabs.get(tab);
    if (entry === undefined) throw new Error(`tab ${tab} runs no agent of a known kind`);
    refresh(entry);
  }

  /**
   * Declares that the tab viewer, a tab of the window and the surface that called agents.session.view, shows the session of the followed
   * tab, or no session for null; a declaration replaces the last one of the viewer. The view ends when the viewer or the tab leaves
   * core.grid, and the session counts as shown only while the viewer is the shown tab of its card.
   */
  function view(viewer, tab) {
    const present = lastGrid?.cards.some((card) => card.tabs.some((entry) => entry.tab === viewer)) === true;
    if (!present) throw new Error(`the calling surface ${viewer} is not a tab of the window`);
    if (tab === null) {
      views.delete(viewer);
      return;
    }
    if (!tabs.has(tab)) throw new Error(`tab ${tab} runs no agent of a known kind`);
    views.set(viewer, tab);
    sync(lastGrid);
  }

  /** Marks the session of the tab seen. */
  function seen(tab) {
    const entry = tabs.get(tab);
    if (entry === undefined) throw new Error(`tab ${tab} runs no agent of a known kind`);
    entry.unread = false;
    changed();
  }

  /** The row of the session of the tab: its kind, session, title, second line, state, place and unread mark; null for another tab. */
  function row(tab) {
    const entry = tabs.get(tab);
    if (entry === undefined) return null;
    const state = entry.state;
    return {
      tab,
      kind: ADAPTERS[entry.app].kind,
      session: entry.located?.session ?? null,
      file: entry.file,
      // The home of the session, which a resume of the session needs.
      home: entry.located?.home ?? null,
      title: state === null ? null : titleOf(state) ?? entry.located?.name ?? null,
      subtitle: state === null ? null : subtitleOf(state, entry.program, verbOf),
      state: rowState(entry.program, entry.unread),
      // The kind of the wait comes from the relayed hooks: permission, question, elicitation or a notification; person without them.
      wait: entry.program.state === "blocked" ? state?.wait?.kind ?? "person" : null,
      cwd: state?.cwd ?? entry.located?.cwd ?? null,
      branch: state?.branch ?? null,
      prs: state === null ? [] : Object.values(state.prs).map(({ url, number, repository }) => ({ url, number, repository })),
      unread: entry.unread,
      last: state?.lastTime ?? null,
      error: entry.error,
    };
  }

  /** The rows of all followed tabs, in the order they were first seen. */
  function rows() {
    return [...tabs.keys()].map(row);
  }

  /** The model state of the session of the tab, or null before its first read. */
  function stateOf(tab) {
    return tabs.get(tab)?.state ?? null;
  }

  // The watch of each root while the tracker follows a tab of its kind: a run of session watch that exits at a change after the earliest
  // start of the last reads, then a read of every followed tab. A watch whose kind no followed tab has any more is cancelled.
  const watches = new Map();
  let closed = false;

  async function follow(kind) {
    const mode = Object.values(ADAPTERS).find((adapter) => adapter.kind === kind).watch;
    for (const root of await roots(kind)) {
      if (closed) return;
      // The homes of the accounts of every kind share one folder, so a watch is kept by its kind and its root.
      const key = `${kind}:${root}`;
      // A watch that was cancelled, such as when the last tab of its kind left a moment before a new one came, is replaced at once.
      if (watches.has(key) && !watches.get(key).control.signal.aborted) continue;
      const control = new AbortController();
      const watch = { kind, control };
      watches.set(key, watch);
      (async () => {
        try {
          while (!control.signal.aborted) {
            const entries = [...tabs.values()].filter((entry) => ADAPTERS[entry.app].kind === kind);
            if (entries.length === 0) break;
            const since = Math.min(...entries.map((entry) => entry.readAt ?? 0));
            await run([mode, root, String(since)], { signal: control.signal });
            for (const entry of tabs.values()) if (ADAPTERS[entry.app].kind === kind) refresh(entry);
            await settled();
          }
        } catch (error) {
          if (!control.signal.aborted) {
            for (const entry of tabs.values()) if (ADAPTERS[entry.app].kind === kind) entry.error = `watch ${root}: ${error?.message ?? error}`;
            changed();
          }
        } finally {
          if (watches.get(key) === watch) watches.delete(key);
        }
      })();
    }
  }

  function unfollow() {
    const kinds = new Set([...tabs.values()].map((entry) => ADAPTERS[entry.app].kind));
    for (const watch of watches.values()) if (!kinds.has(watch.kind)) watch.control.abort();
  }

  /** Cancels every watch, as the section does when it closes; a follow that was on its way when it closed starts none. */
  function close() {
    closed = true;
    for (const watch of watches.values()) watch.control.abort();
  }

  /** Resolves when no read of a session runs, such as after a sync that started reads. */
  async function settled() {
    while (running.size > 0) await Promise.all([...running]);
  }

  return { sync, reread, seen, view, row, rows, stateOf, settled, close };
}
