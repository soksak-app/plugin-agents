// The registrations of the surfaces of the tabs (core docs/spec/exposure.md, core.surfaces): a terminal view registers its statuses and
// commands a moment after its surface mounts, and again after each reload of its page, and a tab that its card does not show after a
// reload of the window has no surface until it is shown. The service reads the screen of a tab only through those registrations, so it
// waits for them by the value of core.surfaces, not by a timer, and it follows the screen of a tab again each time its view registers.

/**
 * Creates the registrations. surfaces(value) takes each value of core.surfaces and grid(value) each value of core.grid. Returns
 * {surfaces, grid, when(tab, entries), follow(tab, entries, fn)}, where entries are exposure entries as core.surfaces names them, such as
 * `status terminal.screen`:
 * - when resolves once the surface of the tab registered every entry. It waits while the shown surface mounts or its view starts, and
 *   it is refused when the surface does not hold the entries and its card does not show the tab, as a tab hidden since a reload of the
 *   window, and when the tab leaves the window.
 * - follow calls fn(true) each time the surface of the tab comes to hold every entry and fn(false) each time it stops holding them, and
 *   returns the end of that following.
 */
export function createSurfaceRegistrations() {
  // By surface: the set of its exposure entries; null before the first value of core.surfaces.
  let held = null;
  let tabs = null;
  const followers = new Set();
  const waiters = new Set();

  const has = (tab, entries) => {
    const exposes = held?.get(tab);
    return exposes !== undefined && entries.every((entry) => exposes.has(entry));
  };
  // Why the screen of the tab cannot be waited for, or null while it can: a tab that its card does not show has no view that would
  // register the entries, whether core lists no surface for it or a surface without them.
  const refusal = (tab) => {
    if (tabs === null || held === null) return null;
    const card = tabs.get(tab);
    if (card === undefined) return `tab ${tab} is not in the window`;
    if (card.active !== tab) {
      return `tab ${tab} is not mounted: its card does not show it since the window loaded, so its screen cannot be read until it is shown`;
    }
    return null;
  };
  const settle = () => {
    for (const waiter of [...waiters]) {
      if (has(waiter.tab, waiter.entries)) {
        waiters.delete(waiter);
        waiter.resolve();
        continue;
      }
      const reason = refusal(waiter.tab);
      if (reason !== null) {
        waiters.delete(waiter);
        waiter.reject(new Error(reason));
      }
    }
    for (const follower of followers) {
      const now = has(follower.tab, follower.entries);
      if (now === follower.holds) continue;
      follower.holds = now;
      follower.fn(now);
    }
  };

  return {
    surfaces(value) {
      if (!Array.isArray(value)) return;
      held = new Map(value.filter((entry) => typeof entry?.surface === "string")
        .map((entry) => [entry.surface, new Set(Array.isArray(entry.exposes) ? entry.exposes : [])]));
      settle();
    },
    grid(value) {
      if (value === null || typeof value !== "object") return;
      tabs = new Map((value.cards ?? []).flatMap((card) => (card.tabs ?? []).map((entry) => [entry.tab, card])));
      settle();
    },
    when(tab, entries) {
      if (has(tab, entries)) return Promise.resolve();
      const reason = refusal(tab);
      if (reason !== null) return Promise.reject(new Error(reason));
      return new Promise((resolve, reject) => { waiters.add({ tab, entries, resolve, reject }); });
    },
    follow(tab, entries, fn) {
      const follower = { tab, entries, fn, holds: false };
      followers.add(follower);
      if (has(tab, entries)) {
        follower.holds = true;
        queueMicrotask(() => { if (followers.has(follower) && follower.holds) fn(true); });
      }
      return () => { followers.delete(follower); };
    },
  };
}

/**
 * Follows the entries of the surface of the tab with start(), which begins a following of the surface and returns its end: start runs at
 * each registration of the entries, and its end runs when the surface stops holding them and at the end that followRegistered returns.
 */
export function followRegistered(registrations, tab, entries, start) {
  let stop = null;
  const end = registrations.follow(tab, entries, (holds) => {
    stop?.();
    stop = holds ? start() : null;
  });
  return () => {
    end();
    stop?.();
    stop = null;
  };
}
