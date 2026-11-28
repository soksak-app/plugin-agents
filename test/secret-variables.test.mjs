// Checks the secret variables of a maker group (A75, docs/spec/makers.md#variables): a variable whose value is {secret: key} keeps its value
// out of env, args and the stored record; the record holds the plugin that contributes the group and the setting key, and the value is read
// at launch (docs/spec/definitions.md#secrets).
import assert from "node:assert/strict";
import test from "node:test";
import { launchOf, parseMakerGroup } from "../ui/makers.js";
import { defineDefinition, parseDefinitions, resolveDefinition } from "../ui/definition-records.js";

const CLAUDE = { id: "claude", kind: "claude" };
const ACCOUNTS = [{ id: "claude", kind: "claude" }];
const group = (variables) => parseMakerGroup({
  id: "moai",
  name: "MoAI",
  plugin: "plugin",
  clis: ["claude"],
  agents: [{ name: "Backend Expert", path: ".claude/agents/backend.md", cli: "claude", port: 4100, model: "opus" }],
  variables,
  folders: [".moai/"],
  rules: ["Plans go to .moai/plans/."],
}, "moai");
const CONTRIBUTOR = "moai-plugin";

test("launchOf keeps a secret variable out of env and args and returns its plugin and key", () => {
  const moai = group({ MOAI_HOME: "{home}/.moai", MOAI_KEY: { secret: "api-key" } });
  assert.deepEqual(launchOf(moai, moai.agents[0], { maker: "/m", home: "/h", account: "claude", personHome: null, contributor: CONTRIBUTOR }), {
    args: ["--plugin-dir", "/m", "--add-dir", "/m"],
    env: { MOAI_HOME: "/h/.moai" },
    secrets: { MOAI_KEY: { plugin: CONTRIBUTOR, key: "api-key" } },
  });
});

test("launchOf refuses a secret variable without the plugin that contributes the group", () => {
  const moai = group({ MOAI_KEY: { secret: "api-key" } });
  assert.throws(
    () => launchOf(moai, moai.agents[0], { maker: "/m", home: "/h", account: "claude", personHome: null, contributor: null }),
    /group moai variable MOAI_KEY needs the plugin that contributes the group/,
  );
});

test("a secret variable names its key with a text, and the refusal names the variable only", () => {
  for (const value of [{ secret: "" }, { secret: 7 }, { secret: "api-key", extra: "sk-live-41c9" }]) {
    assert.throws(
      () => group({ MOAI_KEY: value }),
      /group moai variable MOAI_KEY must be a variable name with a text value or \{secret: setting key\}/,
      `value ${JSON.stringify(value)}`,
    );
  }
});

test("a definition stores the secret reference and resolves it without a value in args", () => {
  const moai = group({ MOAI_KEY: { secret: "api-key" } });
  const launch = launchOf(moai, moai.agents[0], { maker: "/m", home: "/h", account: "claude", personHome: null, contributor: CONTRIBUTOR });
  const definitions = defineDefinition({}, ACCOUNTS, { id: "reviewer", name: "Reviewer", account: "claude", plugin: "terminal", cwd: "/work/project", maker: "moai", launch });
  assert.deepEqual(definitions.reviewer.launch.secrets, { MOAI_KEY: { plugin: CONTRIBUTOR, key: "api-key" } });
  const resolved = resolveDefinition(definitions, [CLAUDE], "/config/plugin-data/agents/accounts", "reviewer");
  assert.deepEqual(resolved.secrets, [{ name: "MOAI_KEY", plugin: CONTRIBUTOR, key: "api-key" }]);
  assert.ok(!resolved.args.some((arg) => arg.startsWith("MOAI_KEY=")), JSON.stringify(resolved.args));
});

test("a stored launch of the earlier form {args, env} is refused", () => {
  const earlier = { reviewer: { name: "Reviewer", account: "claude", plugin: "terminal", role: "reviewer", cwd: "/work/project", maker: "moai", launch: { args: [], env: {} } } };
  assert.throws(() => parseDefinitions(earlier), /launch must be \{args, env, secrets\}/);
});
