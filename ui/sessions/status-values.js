// The values of the statuses that the service follows on the surfaces of tabs. The view runtime keeps one subscription for each status
// and surface, and a listener that joins an existing subscription receives only the values that follow, not the current one. So the
// service follows each status and surface through this one place, which keeps the last value that each subscription delivered, and a
// read of a value that a follower already watches resolves with that value at once.

/**
 * Creates the values over watch(name, fn, {surface}) of the view runtime. Returns {watch(name, surface, fn), once(name, surface)}:
 * watch follows the status on the surface and returns its stop; once resolves with the current value of the status on the surface, and
 * rejects with the refusal of the watch.
 */
export function createStatusValues(watch) {
  // By name and surface: {stop, listeners, has, value}.
  const subscriptions = new Map();

  const subscribe = (name, surface) => {
    const key = `${name}\u0000${surface}`;
    let entry = subscriptions.get(key);
    if (entry !== undefined) return [key, entry];
    entry = { listeners: new Set(), has: false, value: undefined, stop: null, ready: null };
    subscriptions.set(key, entry);
    const current = entry;
    entry.stop = watch(name, (value) => {
      current.has = true;
      current.value = value;
      for (const fn of [...current.listeners]) fn(value);
    }, { surface });
    entry.ready = Promise.resolve(entry.stop?.ready);
    // A refused watch, such as of a surface whose view has not registered the status yet, leaves the place: a later read or watch of the
    // status watches it again, and the followers of the refused watch read the refusal from its ready.
    entry.ready.catch(() => { if (subscriptions.get(key) === current) subscriptions.delete(key); });
    return [key, entry];
  };

  const release = (key, entry, fn) => {
    entry.listeners.delete(fn);
    if (entry.listeners.size > 0) return;
    if (subscriptions.get(key) === entry) subscriptions.delete(key);
    entry.stop?.();
  };

  return {
    watch(name, surface, fn) {
      const [key, entry] = subscribe(name, surface);
      entry.listeners.add(fn);
      if (entry.has) queueMicrotask(() => { if (entry.listeners.has(fn)) fn(entry.value); });
      const stop = () => release(key, entry, fn);
      stop.ready = entry.ready;
      return stop;
    },
    once(name, surface) {
      const [key, entry] = subscribe(name, surface);
      return new Promise((resolve, reject) => {
        const fn = (value) => {
          release(key, entry, fn);
          resolve(value);
        };
        entry.listeners.add(fn);
        if (entry.has) fn(entry.value);
        entry.ready.catch((error) => {
          if (!entry.listeners.has(fn)) return;
          release(key, entry, fn);
          reject(error);
        });
      });
    },
  };
}
