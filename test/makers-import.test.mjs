// Checks the listing of a maker group (A17-3, A35, A37, docs/spec/makers.md#listing). listGroup plans the stored records and the roles of
// the group and writes no file into the project.
import assert from "node:assert/strict";
import test from "node:test";
import { listGroup, storedChanges } from "../ui/makers-import.js";

const group = (overrides = {}) => ({
  id: "moai",
  name: "MoAI",
  plugin: "plugin",
  clis: ["claude"],
  agents: [{ name: "Backend Expert", path: ".claude/agents/backend.md", cli: "claude", port: 4100, model: "opus" }],
  variables: {},
  folders: [".moai/"],
  rules: ["Plans go to .moai/plans/."],
  ...overrides,
});

const DATA = "/config/plugin-data/agents";
const ACCOUNT_FOLDER = `${DATA}/accounts`;
const CLAUDE = { id: "claude", name: "claude", kind: "claude" };
const EMPTY = { groups: {}, definitions: {}, accounts: [CLAUDE] };
const listed = (overrides = {}) => listGroup({ group: group(), stored: EMPTY, folder: "/config/plugins/moai/0.0.6", personHome: null, accountFolder: ACCOUNT_FOLDER, plugin: "terminal", root: "/work/project", ...overrides });

test("listGroup plans the definitions with their maker and launch, the group record and the roles, and no missing cli", () => {
  const stored = listed();
  assert.deepEqual(stored.missing, []);
  assert.deepEqual(stored.groups, { moai: { name: "MoAI", members: ["moai-backend-expert"], leader: "moai-backend-expert" } });
  assert.deepEqual(stored.definitions, { "moai-backend-expert": { name: "Backend Expert", account: "claude", plugin: "terminal", role: "moai-backend-expert", cwd: "/work/project", maker: "moai", launch: { args: ["--plugin-dir", "/config/plugins/moai/0.0.6/plugin", "--add-dir", "/config/plugins/moai/0.0.6/plugin"], env: {} } } });
  assert.deepEqual(stored.roles.map((role) => role.files), [["/config/plugins/moai/0.0.6/plugin/.claude/agents/backend.md"]]);
});

test("listGroup names the cli that has no account and plans no stored value for it", () => {
  assert.deepEqual(listed({ stored: { groups: {}, definitions: {}, accounts: [] } }), { missing: ["claude"], definitions: null, groups: null, roles: [] });
});

test("a listing of a group refuses before it stores any value when the group or the project root is refused", () => {
  const empty = group({ agents: [{ name: "!!!", path: ".claude/agents/backend.md", cli: "claude" }] });
  assert.throws(() => listed({ group: empty }), /agent !!! has an empty identifier slug/);
  assert.throws(() => listed({ root: "work/project" }), /project root must be an absolute path/);
});

test("a second listing of an equal group stores equal values, and keeps a definition that the person added to the group", () => {
  const first = listed();
  assert.deepEqual(storedChanges(first, listed({ stored: { groups: first.groups, definitions: first.definitions, accounts: [CLAUDE] } })), []);
  const mine = { name: "Mine", account: "claude", plugin: "terminal", role: "mine", cwd: "/work/project" };
  const again = listed({ stored: { groups: { moai: { name: "MoAI", members: ["mine"], leader: "mine" } }, definitions: { mine }, accounts: [CLAUDE] } });
  assert.deepEqual(again.groups.moai.members, ["mine", "moai-backend-expert"]);
  assert.deepEqual(again.definitions.mine, mine);
});

test("storedChanges names only the groups and definitions whose stored value a listing changes, and an equal listing names none", () => {
  const first = listed();
  assert.deepEqual(storedChanges(EMPTY, first), ["groups", "definitions"]);
  assert.deepEqual(storedChanges(first, { ...first, groups: { moai: { name: "Renamed", members: ["moai-backend-expert"], leader: "moai-backend-expert" } } }), ["groups"]);
  assert.deepEqual(storedChanges({ groups: {}, definitions: {}, accounts: [] }, { groups: {}, definitions: {}, accounts: [CLAUDE] }), []);
});
