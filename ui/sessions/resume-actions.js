// The resume action of an ended agent tab (docs/spec/sessions.md#resume-action). The service remembers the last session of each agent tab
// that it followed, {kind, session, cwd, home}, and keeps it in the project data, so a new service, after a reload of the service or a
// restart of the application, finds the session of a tab whose agent ended before it started. A tab whose session ended gets the action
// 재개 of the terminal plugin of the tab; a press resumes the session in the tab with agents.session.resume {tab}, and the action leaves
// when the tab runs again. A tab ended when `<plugin>.session` of its surface reports exited, or, for the tab of an owned session, when
// core.sessions no longer lists that session.

/** The id of the action, which begins with the id of the plugin. */
export const RESUME_ACTION = "agents.resume";
const LABEL = "재개";
const OWNER = "agents";

const isText = (value) => typeof value === "string" && value !== "";
const recordOf = (row) => (isText(row?.kind) && isText(row?.session) && isText(row?.cwd) && isText(row?.home)
  ? { kind: row.kind, session: row.session, cwd: row.cwd, home: row.home }
  : null);
const same = (a, b) => a.kind === b.kind && a.session === b.session && a.cwd === b.cwd && a.home === b.home;

/**
 * Creates the resume actions. read() resolves to the stored records by tab, or null where the window keeps no project data; write(change)
 * stores change(stored) of the stored records; command(name, params, surface) runs a declared command on the surface of a tab;
 * watch(name, surface, fn, {requires, lost}) follows a status of the surface of a tab from each registration of it by the view of the tab,
 * together with the exposure entries requires, calls lost() each time the view stops holding them, as at a reload of its page, and returns
 * its stop; resume(tab, record) resumes the session of the record in the tab; report(error) reports a failure that no caller receives.
 * Returns {start, remember, sync, dispose}.
 */
export function createResumeActions({ read, write, command, watch, resume, report }) {
  // The last session of each tab, by tab.
  const records = new Map();
  // The tabs that the actions follow, by tab: {plugin, owned, ended, shown, handled, stops}.
  const followed = new Map();
  let started = false;
  let stored = false;

  // Stores the change of the records of the tabs: a record, or null for a tab whose record leaves.
  const store = (changes) => {
    if (!stored || Object.keys(changes).length === 0) return;
    write((value) => {
      const next = { ...(value ?? {}) };
      for (const [tab, record] of Object.entries(changes)) {
        if (record === null) delete next[tab];
        else next[tab] = record;
      }
      return next;
    }).catch(report);
  };

  // Sets or clears the action of the tab as its session ended or runs. The page of the tab serves its actions once it registered the
  // commands of the action and gave the first value of <plugin>.actions after them, which a page that starts again after the service, or
  // after a reload of its own, does later; a set that the page refuses is set again at the next value.
  const apply = (tab) => {
    const entry = followed.get(tab);
    if (entry === undefined || !entry.ready) return;
    if (entry.ended && records.has(tab) && !entry.shown) {
      entry.shown = true;
      command(`${entry.plugin}.action.set`, { tab, id: RESUME_ACTION, label: LABEL, owner: OWNER }, tab).catch((error) => {
        entry.shown = false;
        report(error);
      });
    } else if (!entry.ended && entry.shown) {
      entry.shown = false;
      command(`${entry.plugin}.action.clear`, { tab, id: RESUME_ACTION }, tab).catch(report);
    }
  };

  // The presses of the action in a value of <plugin>.actions: each press of the action whose seq is above the last handled resumes once.
  // The tab is followed before its action is set, so the presses of the first value came before this follow and are not handled.
  const pressed = (tab, value) => {
    const entry = followed.get(tab);
    if (entry === undefined) return;
    if (value === null) {
      ended(entry);
      return;
    }
    if (!Array.isArray(value?.presses)) return;
    if (entry.handled === null) {
      entry.handled = Number.isInteger(value.sequence) ? value.sequence : 0;
      entry.ready = true;
      apply(tab);
      return;
    }
    for (const press of value.presses) {
      if (press?.id !== RESUME_ACTION || !(press.seq > entry.handled)) continue;
      entry.handled = press.seq;
      const record = records.get(tab);
      if (record !== undefined && entry.ended) resume(tab, record).catch(report);
    }
  };

  // The view of the tab ended, as at a reload of its page: its watches give null, which can come before core.surfaces lists the end of
  // its registrations. The new view holds no action of the old one and numbers its presses anew, so the action waits for its
  // registration and its first value again.
  const ended = (entry) => {
    entry.ready = false;
    entry.shown = false;
    entry.handled = null;
  };

  const follow = (tab, plugin, owned) => {
    const entry = { plugin, owned, ended: false, shown: false, ready: false, handled: null, stops: [] };
    followed.set(tab, entry);
    if (!owned) {
      entry.stops.push(watch(`${plugin}.session`, tab, (value) => {
        if (value === null) {
          ended(entry);
          return;
        }
        entry.ended = value?.exited === true;
        apply(tab);
      }));
    }
    entry.stops.push(watch(`${plugin}.actions`, tab, (value) => pressed(tab, value), {
      requires: [`command ${plugin}.action.set`, `command ${plugin}.action.clear`],
      lost: () => ended(entry),
    }));
  };

  const unfollow = (tab) => {
    const entry = followed.get(tab);
    if (entry === undefined) return;
    for (const stop of entry.stops) stop?.();
    followed.delete(tab);
  };

  return {
    /** Reads the stored records; a window without project data keeps them in memory only. */
    async start() {
      const value = await read();
      stored = value !== null;
      for (const [tab, record] of Object.entries(value ?? {})) {
        const checked = recordOf(record);
        if (checked !== null && !records.has(tab)) records.set(tab, checked);
      }
      started = true;
    },
    /** Remembers the session of each row of agents.session.list that names one. */
    remember(rows) {
      const changes = {};
      for (const row of rows ?? []) {
        const record = recordOf(row);
        if (record === null) continue;
        const before = records.get(row.tab);
        if (before !== undefined && same(before, record)) continue;
        records.set(row.tab, record);
        changes[row.tab] = record;
      }
      store(changes);
      for (const tab of Object.keys(changes)) apply(tab);
    },
    /**
     * Follows the tabs of grid that have a record, and judges the end of the tabs of owned sessions by sessions, the value of
     * core.sessions. The records of the tabs that the layout no longer holds leave.
     */
    sync(grid, sessions) {
      if (!started) return;
      const tabs = new Map();
      for (const card of grid?.cards ?? []) for (const entry of card.tabs ?? []) tabs.set(entry.tab, entry);
      const changes = {};
      for (const tab of [...records.keys()]) {
        if (tabs.has(tab)) continue;
        records.delete(tab);
        unfollow(tab);
        changes[tab] = null;
      }
      store(changes);
      for (const [tab, entry] of tabs) {
        if (!records.has(tab) || !isText(entry.plugin)) {
          unfollow(tab);
          continue;
        }
        const owned = isText(entry.params?.session);
        const current = followed.get(tab);
        if (current !== undefined && (current.plugin !== entry.plugin || current.owned !== owned)) unfollow(tab);
        if (!followed.has(tab)) follow(tab, entry.plugin, owned);
        if (owned && Array.isArray(sessions)) {
          followed.get(tab).ended = !sessions.some((item) => item?.session === entry.params.session);
          apply(tab);
        }
      }
    },
    dispose() {
      for (const tab of [...followed.keys()]) unfollow(tab);
    },
  };
}
