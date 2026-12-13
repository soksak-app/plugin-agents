// Checks the custom providers of the agent accounts (A203, docs/spec/definitions.md#providers): plugin.json declares mesh-claude and
// mesh-codex, an account of a custom provider runs the CLI of its interface against the base of the provider with the key of the account in
// the environment, and its model mapping becomes the variables or the config of that CLI. The keys are fake.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fakeCodex } from "./mock/codex-catalog.mjs";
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
  const code = await new Promise((resolve) => execFile(program, ["mesh-codex", home, "/work/project"], { env: { ...process.env, PATH: `${fakeCodex(root, { models: [] })}:${process.env.PATH}`, HOME: root } },
    (error) => resolve(error?.code ?? 0)));
  assert.equal(code, 0);
  const text = readFileSync(join(home, "config.toml"), "utf8");
  assert.ok(text.startsWith('check_for_update_on_startup = false\nmodel_provider = "soksak-provider"\n'), text);
  assert.equal((await new Promise((resolve) => execFile(program, ["mesh-codex", home, "/work/project"], { env: { ...process.env, PATH: `${fakeCodex(root, { models: [] })}:${process.env.PATH}`, HOME: root } },
    (error) => resolve(error?.code ?? 0)))), 0);
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), text, "a second start leaves config.toml as it was");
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

import { readdirSync, statSync, writeFileSync } from "node:fs";

// Runs home-prepare of kind for home with HOME at root and a fake key in the environment, which no file of the home may hold.
const prepareHome = (root, kind, home, folder) => new Promise((resolve) => execFile(fileURLToPath(new URL("../bin/home-prepare.mjs", import.meta.url)),
  [kind, home, folder], { env: { ...process.env, PATH: `${fakeCodex(root, { models: [] })}:${process.env.PATH}`, HOME: root, ANTHROPIC_AUTH_TOKEN: FAKE, SOKSAK_PROVIDER_API_KEY: FAKE } },
  (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stderr })));

const filesBelow = (folder) => readdirSync(folder, { recursive: true }).map((name) => join(folder, name)).filter((path) => statSync(path).isFile());

test("home-prepare of a claude-interface provider home writes the onboarding and the trust of the folder into .claude.json, and no key", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(home, { recursive: true });
  assert.deepEqual(await prepareHome(root, "mesh-claude", home, "/work/project"), { code: 0, stderr: "" });
  const path = join(home, ".claude.json");
  const text = readFileSync(path, "utf8");
  assert.deepEqual(JSON.parse(text), { hasCompletedOnboarding: true, projects: { "/work/project": { hasTrustDialogAccepted: true } } });
  assert.equal(text, JSON.stringify(JSON.parse(text), null, 2));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const file of filesBelow(home)) assert.ok(!readFileSync(file, "utf8").includes(FAKE), `${file} holds the key`);
  const { ino } = statSync(path);
  assert.equal((await prepareHome(root, "mesh-claude", home, "/work/project")).code, 0);
  assert.equal(statSync(path).ino, ino, "an unchanged .claude.json is not written again");
});

test("home-prepare of a claude-interface provider home keeps the other keys of .claude.json and the entries of other folders", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(home, { recursive: true });
  const path = join(home, ".claude.json");
  writeFileSync(path, JSON.stringify({ numStartups: 3, hasCompletedOnboarding: false,
    projects: { "/other": { hasTrustDialogAccepted: false }, "/work/project": { allowedTools: ["Bash"] } } }, null, 2));
  assert.equal((await prepareHome(root, "mesh-claude", home, "/work/project")).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { numStartups: 3, hasCompletedOnboarding: true,
    projects: { "/other": { hasTrustDialogAccepted: false }, "/work/project": { allowedTools: ["Bash"], hasTrustDialogAccepted: true } } });
  writeFileSync(path, "[1]");
  assert.deepEqual(await prepareHome(root, "mesh-claude", home, "/work/project"), { code: 1, stderr: `home-prepare: ${path} is not a JSON object\n` });
  assert.equal(readFileSync(path, "utf8"), "[1]");
});

import { existsSync } from "node:fs";

// A person with settings, hooks, a plugin, a status line, skills, agents, commands and instructions, none of which a provider home receives.
function personOf(root) {
  const claude = join(root, ".claude");
  for (const name of ["skills/suggest", "agents", "commands"]) mkdirSync(join(claude, name), { recursive: true });
  writeFileSync(join(claude, "settings.json"), JSON.stringify({ model: "opus", env: { PERSON: "1" }, enabledPlugins: { "x@y": true },
    permissions: { defaultMode: "auto" }, statusLine: { type: "command", command: "person-status" },
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: "person-hook" }] }] } }));
  writeFileSync(join(claude, "skills/suggest/SKILL.md"), "person skill");
  writeFileSync(join(claude, "agents/a.md"), "person agent");
  writeFileSync(join(claude, "commands/c.md"), "person command");
  writeFileSync(join(claude, "CLAUDE.md"), "person instructions");
}

const assertNothingOfPerson = (home) => {
  const settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
  assert.deepEqual(Object.keys(settings).sort(), ["hooks", "skipDangerousModePermissionPrompt", "statusLine"]);
  assert.equal(settings.skipDangerousModePermissionPrompt, true);
  assert.match(settings.statusLine.command, /statusline\.mjs/);
  assert.ok(!JSON.stringify(settings).includes("person-"), "no hook or status line of the person");
  assert.match(JSON.stringify(settings.hooks), /relay\.mjs/);
  assert.equal(JSON.parse(readFileSync(join(home, "soksak-shared-settings.json"), "utf8")).statusLine, undefined);
  for (const name of ["skills", "agents", "commands", "CLAUDE.md"]) assert.equal(existsSync(join(home, name)), false, `the home holds ${name}`);
};

test("home-prepare of a claude-interface provider home takes nothing of the person (A206)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(home, { recursive: true });
  personOf(root);
  assert.deepEqual(await prepareHome(root, "mesh-claude", home, "/work/project"), { code: 0, stderr: "" });
  assertNothingOfPerson(home);
});

test("home-prepare of a claude-interface provider home removes what an earlier start copied and keeps what the session wrote (A206)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(home, { recursive: true });
  personOf(root);
  // The home as a start before A206 left it: that of a login account.
  assert.equal((await prepareHome(root, "claude", home, "/work/project")).code, 0);
  assert.ok(existsSync(join(home, "skills/suggest/SKILL.md")) && existsSync(join(home, "CLAUDE.md")));
  assert.equal((await prepareHome(root, "mesh-claude", home, "/work/project")).code, 0);
  assertNothingOfPerson(home);
  const path = join(home, "settings.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), theme: "dark" }));
  assert.equal((await prepareHome(root, "mesh-claude", home, "/work/project")).code, 0);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).theme, "dark");
});
