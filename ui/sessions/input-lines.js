// The input lines of the agent tabs (docs/spec/sessions.md#commands): the draft that the person types in the terminal of a tab is the
// input of its row in agents.session.list, so a page that shares the draft follows it. A tab is read at each change of its screen, one read
// at a time: the changes during a read give one read after it, which reads the last screen. A read that finds the line it found before
// tells nothing, and no timer reads a screen.

/**
 * Creates the input lines. watch(tab, fn) follows the changes of the screen of the tab and returns the end of that following; read(tab, kind)
 * resolves to the input value of the tab ({text} or null, inputValue); changed() tells that a value changed; report(error) reports a failed
 * read. Returns {sync(rows), get(tab), leave(tab)}, rows being [{tab, kind}] of the agent tabs of the window; leave drops the tab, whose
 * session is about to end, and resolves once its running read settled, whose failure is no longer reported.
 */
export function createInputLines({ watch, read, changed, report }) {
  // By tab: {kind, value, stop, running, again}, running being the promise of the running read or null.
  const tabs = new Map();

  const run = (tab) => {
    const entry = tabs.get(tab);
    if (entry === undefined) return;
    if (entry.running) {
      entry.again = true;
      return;
    }
    entry.again = false;
    entry.running = Promise.resolve().then(() => read(tab, entry.kind)).then((value) => {
      if (tabs.get(tab) !== entry) return;
      if (JSON.stringify(value) === JSON.stringify(entry.value)) return;
      entry.value = value;
      changed();
    }, (error) => {
      if (tabs.get(tab) === entry) report(error);
    }).finally(() => {
      entry.running = null;
      if (entry.again && tabs.get(tab) === entry) run(tab);
    });
  };

  return {
    sync(rows) {
      const seen = new Set();
      for (const { tab, kind } of rows) {
        seen.add(tab);
        if (tabs.get(tab)?.kind === kind) continue;
        tabs.get(tab)?.stop?.();
        const entry = { kind, value: null, stop: null, running: null, again: false };
        tabs.set(tab, entry);
        entry.stop = watch(tab, () => run(tab));
        run(tab);
      }
      for (const [tab, entry] of tabs) {
        if (seen.has(tab)) continue;
        entry.stop?.();
        tabs.delete(tab);
        changed();
      }
    },
    get: (tab) => tabs.get(tab)?.value ?? null,
    async leave(tab) {
      const entry = tabs.get(tab);
      if (entry === undefined) return;
      tabs.delete(tab);
      entry.stop?.();
      await entry.running;
    },
  };
}
