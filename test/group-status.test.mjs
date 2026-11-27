// Checks the status agents.groups of a page (A77, docs/spec/makers.md#status): the value is the sorted identifiers of the maker groups that
// the page last read or stored, null before its first read, and each change reaches the subscribers once.
import assert from "node:assert/strict";
import test from "node:test";
import { createGroupStatus } from "../ui/group-status.js";

test("the status reads null before the first publish", () => {
  assert.equal(createGroupStatus().read(), null);
});

test("publish stores the sorted identifiers of the groups and notifies each subscriber", () => {
  const status = createGroupStatus();
  const seen = [];
  status.subscribe((value) => seen.push(value));
  status.publish({ moai: {}, harness: {} });
  assert.deepEqual(status.read(), ["harness", "moai"]);
  assert.deepEqual(seen, [["harness", "moai"]]);
});

test("publish of the same identifiers notifies nobody", () => {
  const status = createGroupStatus();
  const seen = [];
  status.publish({ moai: {} });
  status.subscribe((value) => seen.push(value));
  status.publish({ moai: {} });
  assert.deepEqual(seen, []);
});

test("an empty group object is a value of no groups, not the no-value null", () => {
  const status = createGroupStatus();
  status.publish({});
  assert.deepEqual(status.read(), []);
});

test("an unsubscribed listener receives no later change", () => {
  const status = createGroupStatus();
  const seen = [];
  const stop = status.subscribe((value) => seen.push(value));
  stop();
  status.publish({ moai: {} });
  assert.deepEqual(seen, []);
});
