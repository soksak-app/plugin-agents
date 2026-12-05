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
