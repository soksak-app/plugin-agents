// The input lines of the agent tabs (docs/spec/sessions.md#commands): the draft that the person types in the terminal of a tab is the
// input of its row in agents.session.list, so a page that shares the draft follows it. A tab is read after its screen changed, once the
// screen has been quiet for a moment, one read at a time; no timer reads a screen that does not change.

/**
 * Creates the input lines. watch(tab, fn) follows the changes of the screen of the tab and returns the end of that following; read(tab, kind)
 * resolves to the input value of the tab ({text} or null, inputValue); changed() tells that a value changed; report(error) reports a failed
 * read. Returns {sync(rows), get(tab)}, rows being [{tab, kind}] of the agent tabs of the window.
 */
export function createInputLines({ watch, read, changed, report, quiet = 150 }) {
  // By tab: {kind, value, stop, timer, running, again}.
  const tabs = new Map();

  const run = (tab) => {
    const entry = tabs.get(tab);
    if (entry === undefined) return;
    if (entry.running) {
      entry.again = true;
      return;
    }
    entry.running = true;
    entry.again = false;
    Promise.resolve().then(() => read(tab, entry.kind)).then((value) => {
      if (tabs.get(tab) !== entry) return;
      if (JSON.stringify(value) === JSON.stringify(entry.value)) return;
      entry.value = value;
      changed();
    }, report).finally(() => {
      entry.running = false;
      if (entry.again && tabs.get(tab) === entry) run(tab);
    });
  };

  // A change of the screen reads the tab once the screen has been quiet for a moment, as the person types several keys in a row.
  const later = (tab) => {
    const entry = tabs.get(tab);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => run(tab), quiet);
  };

  return {
    sync(rows) {
      const seen = new Set();
      for (const { tab, kind } of rows) {
        seen.add(tab);
        if (tabs.get(tab)?.kind === kind) continue;
        tabs.get(tab)?.stop?.();
        const entry = { kind, value: null, stop: null, timer: null, running: false, again: false };
        tabs.set(tab, entry);
        entry.stop = watch(tab, () => later(tab));
        run(tab);
      }
      for (const [tab, entry] of tabs) {
        if (seen.has(tab)) continue;
        clearTimeout(entry.timer);
        entry.stop?.();
        tabs.delete(tab);
        changed();
      }
    },
    get: (tab) => tabs.get(tab)?.value ?? null,
  };
}
