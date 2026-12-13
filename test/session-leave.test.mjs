// Checks that the service stops reading the screen of a session that it ends (A207, docs/spec/definitions.md#soul-sessions): leave(tab) of
// the input lines and of the screen reads drops the tab, resolves once its running read settled, and reports no failure of that read.
import assert from "node:assert/strict";
import test from "node:test";
import { createInputLines } from "../ui/sessions/input-lines.js";
import { createScreenReads } from "../ui/sessions/screen-reads.js";

const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

for (const [name, create, row] of [
  ["input lines", (ports) => createInputLines({ ...ports, changed: () => {} }), { tab: "t", kind: "codex" }],
  ["screen reads", (ports) => createScreenReads({ ...ports, take: () => {} }), { tab: "t", kind: "codex", program: { pid: 1, state: "idle" } }],
]) {
  test(`leave of the ${name} waits for the running read, starts no other and reports nothing of it`, async () => {
    const watchers = new Map();
    const reported = [];
    const gate = Promise.withResolvers();
    let reads = 0;
    const reader = create({
      watch: (tab, fn) => { watchers.set(tab, fn); return () => watchers.delete(tab); },
      read: async () => { reads += 1; await gate.promise; },
      report: (error) => reported.push(error.message),
    });
    reader.sync([row]);
    await settle();
    watchers.get("t")?.();
    let left = false;
    const leaving = reader.leave("t").then(() => { left = true; });
    await settle();
    assert.equal(left, false, "the running read holds the leave");
    assert.equal(watchers.size, 0);
    gate.reject(new Error("session o1 is not open"));
    await leaving;
    await settle();
    assert.deepEqual([reads, reported], [1, []]);
    await reader.leave("other");
  });
}
