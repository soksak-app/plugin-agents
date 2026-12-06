// The progress of the write commands of the agent tabs (docs/spec/sessions.md#command-progress): each command that types keys into a tab,
// submit, respond, draft, clear and warnings, keeps its step, the keys and pastes that it sent, the screen state that it waits for and the
// last screen state that it read, so `agents.command.progress` shows where a command waits and what the screen shows while it runs. The
// progress only records; reading it acts on nothing.

// The number of sends that an entry keeps, the last ones.
const SENT_KEPT = 20;

/**
 * Creates the progress. Returns {begin(tab, command, kind), of(tab), value(), watch(listener)}: begin starts the entry of a command in
 * the tab and returns its handle, of(tab) is the handle of the command that runs in the tab or null, value() is the list of the entries,
 * the one of the last command of each tab, in the order of their start, and watch calls listener(value()) after each change of an entry,
 * as a status publishes its value, and returns the end of the watch. A listener that throws changes nothing of the command, whose
 * progress it only reads: report(error) gets its error.
 */
export function createProgress({ report = () => {} } = {}) {
  const listeners = new Set();
  const changed = () => {
    if (listeners.size === 0) return;
    const current = value();
    for (const listener of [...listeners]) {
      try {
        listener(current);
      } catch (error) {
        report(error);
      }
    }
  };
  // By tab: the entry of the last command, and the handle while it runs.
  const entries = new Map();
  const running = new Map();
  let count = 0;
  const value = () => [...entries.values()].map((entry) => structuredClone(entry));
  const begin = (tab, command, kind) => {
    // A command that runs inside another one of the same tab, such as the clear of a submit, adds its steps to that one.
    const current = running.get(tab);
    if (current !== undefined) return { ...current.handle, nested: true };
    count += 1;
    const entry = { id: count, tab, command, kind, state: "running", step: null, waiting: null, sent: [], screen: null, result: null, error: null, started: new Date().toISOString(), ended: null };
    entries.delete(tab);
    entries.set(tab, entry);
    const set = (values) => {
      if (entry.state !== "running") return;
      Object.assign(entry, values);
      changed();
    };
    const end = (values) => {
      if (entry.state !== "running") return;
      if (running.get(tab)?.entry === entry) running.delete(tab);
      Object.assign(entry, values, { waiting: null, ended: new Date().toISOString() });
      changed();
    };
    const handle = {
      kind,
      nested: false,
      // The step that the command is at, and the screen state that it waits for, or null.
      step: (step, waiting = null) => set({ step, waiting }),
      waiting: (waiting) => set({ waiting }),
      // Keys or a paste that the command typed into the tab.
      sent: (text) => set({ sent: [...entry.sent, { step: entry.step, text }].slice(-SENT_KEPT) }),
      // The last screen state that the command read (screenState).
      read: (screen) => set({ screen }),
      done: (result) => end({ state: "done", result }),
      failed: (error) => end({ state: "failed", error: error?.message ?? String(error) }),
    };
    running.set(tab, { entry, handle });
    changed();
    return handle;
  };
  return {
    begin,
    of: (tab) => running.get(tab)?.handle ?? null,
    value,
    watch: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/**
 * Runs run() as the command named command in the tab under the progress: the entry ends done with the result or failed with the error
 * of run. A command nested in a running one of the same tab leaves the end to that one.
 */
export async function withProgress(progress, tab, command, kind, run) {
  const handle = progress.begin(tab, command, kind);
  try {
    const result = await run();
    if (!handle.nested) handle.done(result);
    return result;
  } catch (error) {
    if (!handle.nested) handle.failed(error);
    throw error;
  }
}
