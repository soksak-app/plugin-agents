// The reads of the screens of the agent tabs for the notices that a CLI shows only on its screen (docs/spec/sessions.md#screen-notices). A
// tab is read when the state that its program reports changes, which a CLI reports after it drew its start, a turn or a question, one read
// at a time; a change during a read reads the tab once more after it. No timer reads a screen.

/**
 * Creates the reads. read(tab) resolves to the rows of the screen of the tab; take(tab, kind, rows) takes them; report(error) reports a
 * failed read. Returns {sync(rows), leave(tab)}, where rows are [{tab, kind, program}] of the agent tabs of the window; leave drops the tab,
 * whose session is about to end, and resolves once its running read settled, whose failure is no longer reported.
 */
export function createScreenReads({ read, take, report }) {
  // By tab: {kind, signature, running, again}, running being the promise of the running read or null.
  const tabs = new Map();

  const run = (tab) => {
    const entry = tabs.get(tab);
    if (entry === undefined) return;
    if (entry.running) {
      entry.again = true;
      return;
    }
    entry.again = false;
    entry.running = Promise.resolve().then(() => read(tab)).then((rows) => {
      if (tabs.get(tab) === entry) take(tab, entry.kind, rows);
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
      for (const { tab, kind, program } of rows) {
        seen.add(tab);
        const signature = JSON.stringify([kind, program?.pid ?? null, program?.state ?? null, program?.kind ?? null]);
        let entry = tabs.get(tab);
        if (entry === undefined || entry.kind !== kind) {
          entry = { kind, signature: null, running: null, again: false };
          tabs.set(tab, entry);
        }
        if (entry.signature === signature) continue;
        entry.signature = signature;
        run(tab);
      }
      for (const tab of [...tabs.keys()]) if (!seen.has(tab)) tabs.delete(tab);
    },
    async leave(tab) {
      const entry = tabs.get(tab);
      if (entry === undefined) return;
      tabs.delete(tab);
      await entry.running;
    },
  };
}
