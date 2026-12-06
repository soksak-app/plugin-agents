// The sessions of the agent tabs of a window (docs/spec/sessions.md#tracker). The tracker follows each tab whose program state names the
// app of an adapter: it finds the session of the foreground process of the tab with the program session locate in each home of the kind,
// reads the session file in pages with session read, and folds the records into the model. A change of the program state of the tab,
// which the terminal reports through core.grid, starts the next read; while it follows a tab, it also runs session watch for each root of
// the homes, which exits at the next change of a session of a running process, and reads again then. The tracker runs no timer. A turn that
// ends while the tab is not the shown tab of its card leaves the session unread until the tab is shown. After the session file, it reads the
// relayed input of the session with session relay (docs/spec/sessions.md#relay): the status line input and the hooks. A session whose
// tab is hidden gives a notice when it starts to wait for the person and when its turn ends (docs/spec/sessions.md#notices).
import { createReader as claudeReader } from "./claude/records.js";
import { hookEvents as claudeHooks, hookPrompt as claudePrompt, hookTurn as claudeTurn, statusEvent as claudeStatus } from "./claude/relay.js";
import { createReader as codexReader } from "./codex/records.js";
import { apply, continuesTurn, emptyState, endInterrupted, reopenTurn, rowState, subtitleOf, titleFallbackOf, titleOf } from "./model.js";
import { verbOf } from "./verbs.js";

// The adapters by the app that the terminal reports: the account kind, which names the homes, the reader of the session file, and the modes
// of the program session that locate the session of a process and watch the sessions of a root. relay names the readers of the relayed
// input of a kind whose homes relay it, {status, hooks, turn}.
export const ADAPTERS = {
  "claude-code": { kind: "claude", reader: claudeReader, locate: "locate", watch: "watch", relay: { status: claudeStatus, hooks: claudeHooks, turn: claudeTurn, prompt: claudePrompt } },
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

  async function locate(entry) {
    const adapter = ADAPTERS[entry.app];
    for (const home of await homes(adapter.kind)) {
      const found = JSON.parse(await run([adapter.locate, String(entry.pid), home]));
      if (found !== null) return found;
    }
    return null;
  }

  // A new state of the session of the entry, read again from the start of its file: its generation follows the generation of the state
  // that it replaces, so a reader of the tab reads its items again; the notices of the screen apply to it again.
  function nextState(entry, session) {
    const state = emptyState(ADAPTERS[entry.app].kind, session);
    if (entry.state !== null) state.generation = entry.state.generation + 1;
    return state;
  }

  async function readMore(entry) {
    if (entry.file === null) return;
    for (;;) {
      const out = lines(await run(["read", entry.file, String(entry.offset)]));
      const tail = JSON.parse(out.pop());
      if (tail.restarted) {
        entry.reader = ADAPTERS[entry.app].reader();
        entry.state = nextState(entry, entry.located.session);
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
        const prompt = relay.prompt?.(input) ?? null;
        if (prompt !== null) entry.relayPrompts.push(prompt);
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
          if (entry.located?.session === found.session && entry.file === null && found.file !== null) {
            // Claude names its session in its pid file before it writes the session file, at the first prompt: the state of the session,
            // whose items the screen may have given, reads the file from its start and keeps its items.
            entry.file = found.file;
            entry.offset = 0;
          } else if (entry.located?.session !== found.session || entry.file !== found.file) {
            entry.file = found.file;
            entry.offset = 0;
            entry.reader = ADAPTERS[entry.app].reader();
            entry.state = nextState(entry, found.session);
            entry.relayOffset = 0;
            entry.relayPrompts = [];
            entry.relayStatus = null;
            entry.relayTurn = null;
            entry.interrupted = null;
          }
          entry.located = found;
          // A kind whose home names the title of a session apart from its file, such as the name that Codex gives a thread, gives it as
          // the title of the agent.
          if (typeof found.title === "string" && found.title !== "" && entry.state.titles.agent !== found.title) apply(entry.state, { type: "title", source: "agent", text: found.title });
          await readMore(entry);
          applyScreen(entry);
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
    const seen = new Set();
    for (const card of grid.cards) {
      for (const tab of card.tabs) {
        const program = tab.program;
        if (program === null || typeof program?.app !== "string" || !Object.hasOwn(ADAPTERS, program.app) || !Number.isInteger(program.pid)) continue;
        seen.add(tab.tab);
        const shown = tab.active === true;
        let entry = tabs.get(tab.tab);
        if (entry === undefined || entry.pid !== program.pid || entry.app !== program.app) {
          entry = { tab: tab.tab, pid: program.pid, app: program.app, located: null, file: null, offset: 0, relayOffset: 0, relayPrompts: [], relayStatus: null, relayTurn: null, interrupted: null, reader: null, state: null, program, unread: false, shown, busy: false, again: false, error: null, screen: new Map() };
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
      // The title is a title of the session, its custom title, the title of the CLI or its first prompt, or null: a fallback name is not.
      title: state === null ? null : titleOf(state),
      titleFallback: state === null ? null : titleFallbackOf(state, entry.located),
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
  // Applies the notices that the screen of the tab showed to its session as warnings, each once in its session
  // (docs/spec/sessions.md#screen-notices). A notice seen before the session was found, such as the startup warning of codex, which writes
  // its rollout at the first prompt, waits for the session.
  function applyScreen(entry) {
    const state = entry.state;
    if (state === null) return;
    for (const [key, notice] of entry.screen) {
      if (state.noticed[key] === true) continue;
      state.noticed[key] = true;
      apply(state, { type: "system", subtype: "warning", time: notice.time, text: notice.text, data: notice.data });
    }
  }

  /**
   * Takes the notices that the screen of the tab shows at time, [{key, text, data}] of screenNotices, and the effort that it names, the
   * effort of a session whose status line no relay gives (screenEffort).
   */
  function screenNoticed(tab, notices, time, effort = null) {
    const entry = tabs.get(tab);
    if (entry === undefined) return;
    let added = false;
    const state = entry.state;
    // The status line of a relay names the effort when it relays the session, so the screen names it only for a session without one.
    if (effort !== null && state !== null && (state.status?.at ?? null) === null && state.status?.effort !== effort) {
      apply(state, { type: "status", effort });
      added = true;
    }
    for (const notice of notices) {
      if (entry.screen.has(notice.key)) continue;
      entry.screen.set(notice.key, { text: notice.text, data: notice.data, time });
      added = true;
    }
    if (!added) return;
    applyScreen(entry);
    changed();
  }

  function stateOf(tab) {
    return tabs.get(tab)?.state ?? null;
  }

  /**
   * The prompts that the session of the tab gave so far, or null before its session is read: items, the texts of the prompts of its
   * session file or rollout; queue, the texts that claude holds queued; relayed, the texts of the relayed UserPromptSubmit inputs. A read
   * of the session again from its start gives the same lists, so a later prompt of a text is one more of that text.
   */
  function prompts(tab) {
    const entry = tabs.get(tab);
    if (entry?.state === null || entry?.state === undefined) return null;
    return {
      items: entry.state.items.filter((item) => item.kind === "user" && typeof item.text === "string").map((item) => item.text),
      queue: entry.state.queue.filter((text) => typeof text === "string"),
      relayed: [...entry.relayPrompts],
    };
  }

  // The watch of each kind while the tracker follows a tab of the kind: a run of session watch over every root of the kind, which exits at a
  // change after the earliest start of the last reads, then a read of every followed tab. One run watches all roots of a kind, so the runs
  // that stay open until a change are at most one per kind (docs/spec/service.md#programs). A watch whose kind no followed tab has any more is
  // cancelled; a watch whose roots changed, such as after a new account, ends its round and watches the new roots at once.
  const watches = new Map();
  let closed = false;

  async function follow(kind) {
    const mode = Object.values(ADAPTERS).find((adapter) => adapter.kind === kind).watch;
    const folders = [...new Set(await roots(kind))];
    if (closed || folders.length === 0) return;
    const list = folders.join("\n");
    const current = watches.get(kind);
    // A watch that was cancelled, such as when the last tab of its kind left a moment before a new one came, is replaced at once.
    if (current !== undefined && !current.control.signal.aborted) {
      if (current.roots !== list) {
        current.roots = list;
        current.round?.abort();
      }
      return;
    }
    const control = new AbortController();
    const watch = { kind, control, roots: list, round: null };
    watches.set(kind, watch);
    (async () => {
      try {
        while (!control.signal.aborted) {
          const entries = [...tabs.values()].filter((entry) => ADAPTERS[entry.app].kind === kind);
          if (entries.length === 0) break;
          const since = Math.min(...entries.map((entry) => entry.readAt ?? 0));
          // Each round runs under its own signal, which the cancel of the watch and a change of the roots end.
          const round = new AbortController();
          const end = () => round.abort();
          watch.round = round;
          control.signal.addEventListener("abort", end, { once: true });
          try {
            await run([mode, watch.roots, String(since)], { signal: round.signal });
          } catch (error) {
            if (control.signal.aborted || !round.signal.aborted) throw error;
          } finally {
            control.signal.removeEventListener("abort", end);
            watch.round = null;
          }
          for (const entry of tabs.values()) if (ADAPTERS[entry.app].kind === kind) refresh(entry);
          await settled();
        }
      } catch (error) {
        if (!control.signal.aborted) {
          for (const entry of tabs.values()) if (ADAPTERS[entry.app].kind === kind) entry.error = `watch ${watch.roots.replaceAll("\n", ", ")}: ${error?.message ?? error}`;
          changed();
        }
      } finally {
        if (watches.get(kind) === watch) watches.delete(kind);
      }
    })();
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

  return { sync, reread, seen, row, rows, stateOf, prompts, screenNoticed, settled, close };
}
