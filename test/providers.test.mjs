// Checks the custom providers of the agent accounts (A203, docs/spec/definitions.md#providers): plugin.json declares mesh-claude and
// mesh-codex, an account of a custom provider runs the CLI of its interface against the base of the provider with the key of the account in
// the environment, and its model mapping becomes the variables or the config of that CLI. The keys are fake.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PROVIDERS, accountEnvOf, interfaceOf, parseAccounts } from "../ui/accounts.js";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const FAKE = "fake-key-0000";

test("plugin.json declares the custom providers mesh-claude and mesh-codex, and the table of the plugin is the same", () => {
  const base = "https://ai-mesh.24x365.online";
  assert.deepEqual(manifest.accounts.providers.map(({ id, interface: cli, base: address }) => ({ id, interface: cli, base: address })), [
    { id: "mesh-claude", interface: "claude", base },
    { id: "mesh-codex", interface: "codex", base },
  ]);
  assert.deepEqual(Object.keys(PROVIDERS), ["mesh-claude", "mesh-codex"]);
  for (const provider of manifest.accounts.providers) assert.equal(PROVIDERS[provider.id].base, provider.base);
});

test("an account of a claude-interface provider runs claude with the base, the key as auth token and the aliases of its mapping", () => {
  const account = { id: "mesh", kind: "mesh-claude", models: [{ alias: "haiku", model: "claude-haiku-4.5" }, { alias: "opus", model: "claude-opus-5.5" }] };
  parseAccounts([account]);
  assert.equal(interfaceOf(account), "claude");
  assert.deepEqual(accountEnvOf(account, FAKE), {
    ANTHROPIC_BASE_URL: "https://ai-mesh.24x365.online",
    ANTHROPIC_AUTH_TOKEN: FAKE,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4.5",
    ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5.5",
  });
});

test("an account of a built-in kind has no provider variables", () => {
  assert.deepEqual(accountEnvOf({ id: "claude", kind: "claude" }, null), {});
  assert.equal(interfaceOf({ id: "codex", kind: "codex" }), "codex");
});

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDefinition } from "../ui/definition-records.js";
import { startSoulSession } from "../ui/soul-session.js";

const FOLDER = "/Users/person/Library/Application Support/soksak/accounts/agents";
const MESH_CLAUDE = { id: "mesh", kind: "mesh-claude", models: [{ alias: "haiku", model: "claude-haiku-4.5" }] };
const MESH_CODEX = { id: "meshx", kind: "mesh-codex", models: [{ alias: "fast", model: "gpt-5.6-luna" }] };
const DEFINITION = (account) => ({ member: { name: "Member", account, plugin: "terminal", role: "member", cwd: "/work/project" } });

test("a definition of a claude-interface provider account starts claude with the base and the aliases in env, and names the key by account", () => {
  const resolved = resolveDefinition(DEFINITION("mesh"), [MESH_CLAUDE], FOLDER, "member");
  assert.deepEqual(resolved.args, [`CLAUDE_CONFIG_DIR=${FOLDER}/mesh`, "ANTHROPIC_BASE_URL=https://ai-mesh.24x365.online",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL=claude-haiku-4.5", "claude"]);
  assert.deepEqual(resolved.secrets, [{ name: "ANTHROPIC_AUTH_TOKEN", plugin: "agents", account: "mesh" }]);
});

test("a definition of a codex-interface provider account starts codex with -m of its first row and names the key variable by account", () => {
  const resolved = resolveDefinition(DEFINITION("meshx"), [MESH_CODEX], FOLDER, "member");
  assert.deepEqual(resolved.args, [`CODEX_HOME=${FOLDER}/meshx`, "codex", "-m", "gpt-5.6-luna"]);
  assert.deepEqual(resolved.secrets, [{ name: "SOKSAK_PROVIDER_API_KEY", plugin: "agents", account: "meshx" }]);
});

test("a provider account whose mapping has an error line is refused at its start with the row", () => {
  const broken = { ...MESH_CLAUDE, models: [{ alias: "haiku", model: "a" }, { alias: "haiku", model: "b" }] };
  assert.throws(() => resolveDefinition(DEFINITION("mesh"), [broken], FOLDER, "member"), /account mesh models row 2: 이미 있는 별칭이다\./);
});

test("a session of a provider account opens deferred, adds the key through core.session.secrets and never holds the key", async () => {
  const calls = [];
  const call = async (name, params) => { calls.push({ name, params }); return name === "core.session.open" ? { session: "s-1" } : {}; };
  const data = { groups: { g: { name: "G", members: ["member"], leader: "member" } }, definitions: DEFINITION("mesh"), accounts: [MESH_CLAUDE],
    accountFolder: FOLDER, terminals: ["terminal"], project: "/work/project", size: { width: 1, height: 1, scale: 1 }, prepare: async () => {} };
  await startSoulSession(call, { group: "g", project: "/work/project" }, data);
  assert.deepEqual(calls.map((item) => item.name), ["core.session.open", "core.session.secrets", "core.session.start"]);
  assert.equal(calls[0].params.deferred, true);
  assert.deepEqual(calls[1].params, { session: "s-1", secrets: [{ name: "ANTHROPIC_AUTH_TOKEN", plugin: "agents", account: "mesh" }] });
});

test("home-prepare of a codex-interface provider home writes the provider table and the trust, and no key", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/meshx");
  mkdirSync(home, { recursive: true });
  const program = fileURLToPath(new URL("../bin/home-prepare.mjs", import.meta.url));
  const code = await new Promise((resolve) => execFile(program, ["mesh-codex", home, "/work/project"], { env: { ...process.env, HOME: root } },
    (error) => resolve(error?.code ?? 0)));
  assert.equal(code, 0);
  const text = readFileSync(join(home, "config.toml"), "utf8");
  assert.ok(text.startsWith('model_provider = "soksak-provider"\n'), text);
  for (const line of ['[model_providers.soksak-provider]', 'base_url = "https://ai-mesh.24x365.online/v1"', 'wire_api = "responses"',
    'env_key = "SOKSAK_PROVIDER_API_KEY"', '[projects."/work/project"]', 'trust_level = "trusted"']) assert.ok(text.includes(line), `config.toml lacks ${line}`);
  assert.ok(!/fake-key|AUTH_TOKEN/.test(text));
});

import { accountLabel, homesOfKind } from "../ui/accounts.js";

test("the account select labels a provider account with its provider, and the homes of a CLI hold the provider accounts of its interface", () => {
  assert.equal(accountLabel({ id: "claude", kind: "claude" }), "claude (Claude Code)");
  assert.equal(accountLabel(MESH_CLAUDE), "mesh (AI Mesh (Claude Code))");
  assert.deepEqual(homesOfKind([{ id: "c", kind: "claude" }, MESH_CLAUDE, MESH_CODEX], FOLDER, "claude"), [`${FOLDER}/c`, `${FOLDER}/mesh`]);
  assert.deepEqual(homesOfKind([{ id: "c", kind: "claude" }, MESH_CLAUDE, MESH_CODEX], FOLDER, "codex"), [`${FOLDER}/meshx`]);
});
