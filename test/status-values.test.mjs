// Checks the values of the statuses that the service follows on the surfaces of tabs (ui/sessions/status-values.js): the runtime keeps
// one subscription for each status and surface, and a listener that joins an existing subscription receives only the later values, so a
// read of the value while another follower holds the subscription takes the last value that the subscription delivered.
import assert from "node:assert/strict";
import test from "node:test";
import { createStatusValues } from "../ui/sessions/status-values.js";

// A runtime watch as the view runtime gives it: the first listener of a key subscribes and receives the current value, and a later
// listener of the same key receives only the values that follow.
function runtimeWatch(current) {
  const listeners = new Map();
  const watch = (name, fn, { surface }) => {
    const key = `${name}@${surface}`;
    if (!listeners.has(key)) {
      listeners.set(key, new Set([fn]));
      queueMicrotask(() => fn(current[key]));
    } else {
      listeners.get(key).add(fn);
    }
    const stop = () => {
      listeners.get(key)?.delete(fn);
      if (listeners.get(key)?.size === 0) listeners.delete(key);
    };
    stop.ready = Promise.resolve();
    return stop;
  };
  const emit = (key, value) => { current[key] = value; for (const fn of listeners.get(key) ?? []) fn(value); };
  return { watch, emit };
}

test("a read of a status that a follower already watches resolves with the last value of the subscription", async () => {
  const runtime = runtimeWatch({ "terminal.session@t": { exited: false } });
  const values = createStatusValues(runtime.watch);
  const seen = [];
  values.watch("terminal.session", "t", (value) => seen.push(value));
  await new Promise((resolve) => setImmediate(resolve));
  runtime.emit("terminal.session@t", { exited: true });
  assert.deepEqual(await values.once("terminal.session", "t"), { exited: true });
  assert.deepEqual(seen, [{ exited: false }, { exited: true }]);
});

test("a read of a status that no follower watches subscribes and resolves with its first value", async () => {
  const runtime = runtimeWatch({ "terminal.state@t": { state: "idle" } });
  const values = createStatusValues(runtime.watch);
  assert.deepEqual(await values.once("terminal.state", "t"), { state: "idle" });
});

// A watch of a surface that has not registered the status is refused, as for a tab whose view starts after a reload of the window; a
// follower that stays does not keep that refusal for the later reads, which watch again once the view registered the status.
test("a refused watch is not kept: a later read watches the status again and takes its value", async () => {
  let registered = false;
  const watch = (name, fn, { surface }) => {
    const stop = () => {};
    if (!registered) {
      stop.ready = Promise.reject(Object.assign(new Error(`view call runtime.status.watch surface ${surface} is not a surface of terminal`), { code: -32000 }));
      stop.ready.catch(() => {});
      return stop;
    }
    queueMicrotask(() => fn({ rows: 38 }));
    stop.ready = Promise.resolve();
    return stop;
  };
  const values = createStatusValues(watch);
  const refused = values.watch("terminal.session", "t", () => {});
  await assert.rejects(refused.ready, /is not a surface of terminal/u);
  registered = true;
  assert.deepEqual(await values.once("terminal.session", "t"), { rows: 38 });
});
