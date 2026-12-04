// The sessions of the agent tabs of a window (docs/spec/sessions.md#tracker). The tracker follows each tab whose program state names the
// app of an adapter: it finds the session of the foreground process of the tab with the program session locate in each home of the kind,
// reads the session file in pages with session read, and folds the records into the model. A change of the program state of the tab,
// which the terminal reports through core.grid, starts the next read, so the tracker runs no timer. A turn that ends while the tab is not
// the shown tab of its card leaves the session unread until the tab is shown.
import { createReader as claudeReader } from "./claude/records.js";
import { apply, emptyState, rowState, subtitleOf, titleOf } from "./model.js";
import { verbOf } from "./verbs.js";

// The adapters by the app that the terminal reports: the account kind, which names the homes, and the reader of the session file.
export const ADAPTERS = { "claude-code": { kind: "claude", reader: claudeReader } };

const lines = (stdout) => stdout.split("\n").filter((line) => line !== "");

/**
 * Creates the tracker. run(args) runs the declared program session with the arguments and resolves to its stdout, rejecting with the
 * text of a failed run; homes(kind) resolves to the absolute home folders of the kind, the person's first; changed() is called after
 * each change of a session.
 */
export function createSessionTracker({ run, homes, changed }) {
  // By tab: {tab, pid, app, located, file, offset, reader, state, program, unread, shown, busy, again, error}.
  const tabs = new Map();

  async function locate(entry) {
    const adapter = ADAPTERS[entry.app];
    for (const home of await homes(adapter.kind)) {
      const found = JSON.parse(await run(["locate", String(entry.pid), home]));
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
      }
      for (const line of out) for (const event of entry.reader(JSON.parse(line))) apply(entry.state, event);
      const done = tail.next === entry.offset || tail.next >= tail.size;
      entry.offset = tail.next;
      if (done) return;
    }
  }

  // Brings the session of the tab up to date; a call while one runs asks for one more run after it.
  async function refresh(entry) {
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
          }
          entry.located = found;
          await readMore(entry);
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
    const seen = new Set();
    for (const card of grid.cards) {
      for (const tab of card.tabs) {
        const program = tab.program;
        if (program === null || typeof program?.app !== "string" || !Object.hasOwn(ADAPTERS, program.app) || !Number.isInteger(program.pid)) continue;
        seen.add(tab.tab);
        const shown = tab.active === true;
        let entry = tabs.get(tab.tab);
        if (entry === undefined || entry.pid !== program.pid || entry.app !== program.app) {
          entry = { tab: tab.tab, pid: program.pid, app: program.app, located: null, file: null, offset: 0, reader: null, state: null, program, unread: false, shown, busy: false, again: false, error: null };
          tabs.set(tab.tab, entry);
          refresh(entry);
          continue;
        }
        const ended = entry.program.state === "working" && program.state !== "working";
        if (ended && !shown) entry.unread = true;
        if (shown) entry.unread = false;
        const moved = entry.program.state !== program.state;
        entry.program = program;
        entry.shown = shown;
        if (moved) refresh(entry);
      }
    }
    for (const id of [...tabs.keys()]) if (!seen.has(id)) tabs.delete(id);
    changed();
  }

  /** Reads the session of the tab again, as a change of its program state does. */
  function reread(tab) {
    const entry = tabs.get(tab);
    if (entry === undefined) throw new Error(`tab ${tab} runs no agent of a known kind`);
    refresh(entry);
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
      title: state === null ? null : titleOf(state) ?? entry.located?.name ?? null,
      subtitle: state === null ? null : subtitleOf(state, entry.program, verbOf),
      state: rowState(entry.program, entry.unread),
      wait: entry.program.state === "blocked" ? "person" : null,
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

  return { sync, reread, seen, row, rows, stateOf };
}
