// Checks the custom providers of the agent accounts (A203, docs/spec/definitions.md#providers): plugin.json declares mesh-claude and
// mesh-codex, an account of a custom provider runs the CLI of its interface against the base of the provider with the key of the account in
// the environment, and its model mapping becomes the variables or the config of that CLI. The keys are fake.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fakeCodex } from "./mock/codex-catalog.mjs";
import { CLAUDE_ALIASES, PROVIDERS, accountEnvOf, interfaceOf, modelErrors, parseAccounts } from "../ui/accounts.js";
import * as accountRules from "../ui/accounts.js";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const FAKE = "fake-key-0000";

test("plugin.json declares the custom providers, the table of the plugin is the same, and home-prepare takes each of them (A209)", () => {
  const { kinds, providers } = manifest.accounts;
  assert.deepEqual(Object.fromEntries(providers.map(({ id, ...provider }) => [id, provider])), PROVIDERS);
  assert.deepEqual(manifest.programs["home-prepare"].args[0], { pattern: `(${[...kinds.map((kind) => kind.value), ...providers.map((provider) => provider.id)].join("|")})` });
  const mesh = "https://ai-mesh.24x365.online";
  assert.deepEqual(providers.map(({ id, interface: cli, base }) => [id, cli, base]),
    [["mesh-claude", "claude", mesh], ["mesh-codex", "codex", mesh], ["claude-api", "claude", "https://api.anthropic.com"],
      ["glm", "claude", "https://api.z.ai/api/anthropic"]]);
});

test("the provider claude-api maps every alias of claude to a model of the Anthropic API for a new account (A209)", () => {
  const { models } = PROVIDERS["claude-api"] ?? {};
  assert.ok(Array.isArray(models), "claude-api declares a first mapping");
  assert.deepEqual(models.map(({ alias }) => alias), Object.keys(CLAUDE_ALIASES));
  assert.deepEqual(modelErrors(models, "claude"), [null, null, null, null]);
  for (const { model } of models) assert.match(model, /^claude-(opus|sonnet|haiku)-[0-9-]+$/);
  assert.deepEqual(accountEnvOf({ id: "a", kind: "claude-api", models }, "k").ANTHROPIC_BASE_URL, "https://api.anthropic.com");
});

test("the provider glm maps every alias of claude to a model that the list of Z.AI names for a new account (A213)", () => {
  const { models } = PROVIDERS.glm ?? {};
  assert.deepEqual(models, [{ alias: "opus", model: "glm-5.4" }, { alias: "sonnet", model: "glm-5.4" }, { alias: "haiku", model: "glm-5.3-flash" }, { alias: "fast", model: "glm-5.3-flash" }]);
  assert.deepEqual(modelErrors(models, "claude"), [null, null, null, null]);
  assert.deepEqual(accountEnvOf({ id: "a", kind: "glm", models }, FAKE), {
    ANTHROPIC_BASE_URL: "https://api.z.ai/api/anthropic",
    ANTHROPIC_AUTH_TOKEN: FAKE,
    ANTHROPIC_DEFAULT_OPUS_MODEL: "glm-5.4",
    ANTHROPIC_DEFAULT_SONNET_MODEL: "glm-5.4",
    ANTHROPIC_DEFAULT_HAIKU_MODEL: "glm-5.3-flash",
    ANTHROPIC_SMALL_FAST_MODEL: "glm-5.3-flash",
  });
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

// A person whose settings name a model and another address, with hooks, a plugin, a status line, skills, agents, commands and instructions.
// The variables that route: those that the provider sets, and those that pick another model, address or cloud. Measured with claude 2.1.346
// against a local server: a variable in env of settings.json wins over the same variable of the process, so with a person's
// ANTHROPIC_BASE_URL the key of the account went to that address.
const ROUTES = ["ANTHROPIC_BASE_URL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_SMALL_FAST_MODEL",
  "ANTHROPIC_MODEL", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];
function personOf(root) {
  const claude = join(root, ".claude");
  for (const name of ["skills/suggest", "agents", "commands"]) mkdirSync(join(claude, name), { recursive: true });
  writeFileSync(join(claude, "settings.json"), JSON.stringify({ model: "opus", env: { PERSON: "1", ...Object.fromEntries(ROUTES.map((name) => [name, "person-route"])) },
    enabledPlugins: { "x@y": true }, permissions: { defaultMode: "auto" }, skipDangerousModePermissionPrompt: true, statusLine: { type: "command", command: "person-status" },
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: "person-hook" }] }] } }));
  writeFileSync(join(claude, "skills/suggest/SKILL.md"), "person skill");
  writeFileSync(join(claude, "agents/a.md"), "person agent");
  writeFileSync(join(claude, "commands/c.md"), "person command");
  writeFileSync(join(claude, "CLAUDE.md"), "person instructions");
}

const claudeProviders = Object.keys(PROVIDERS).filter((id) => PROVIDERS[id].interface === "claude");

const assertMemberHome = (root, home) => {
  const settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
  assert.deepEqual(settings.env, { PERSON: "1" });
  assert.equal(Object.hasOwn(settings, "model"), false, "the model of the person is not the model of the mapping");
  assert.deepEqual(settings.permissions, { defaultMode: "auto" });
  assert.deepEqual(settings.enabledPlugins, { "x@y": true });
  assert.match(JSON.stringify(settings.hooks), /person-hook/);
  assert.equal(readFileSync(join(home, "skills/suggest/SKILL.md"), "utf8"), "person skill");
  assert.equal(readFileSync(join(home, "agents/a.md"), "utf8"), "person agent");
  assert.equal(readFileSync(join(home, "commands/c.md"), "utf8"), "person command");
  assert.equal(readFileSync(join(home, "CLAUDE.md"), "utf8"), `@${join(root, ".claude/CLAUDE.md")}\n`);
};

for (const kind of claudeProviders) test(`home-prepare of a ${kind} home receives the person without the model and the routes of the person (A206)`, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(home, { recursive: true });
  personOf(root);
  assert.deepEqual(await prepareHome(root, kind, home, "/work/project"), { code: 0, stderr: "" });
  assertMemberHome(root, home);
});

test("home-prepare of a claude-interface provider home removes the model and the routes that an earlier start copied (A206)", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-home-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/mesh");
  mkdirSync(home, { recursive: true });
  personOf(root);
  // The settings of a login account keep both, and so did a provider home before A206.
  assert.equal((await prepareHome(root, "claude", home, "/work/project")).code, 0);
  const before = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
  assert.equal(before.model, "opus");
  assert.equal(before.env.ANTHROPIC_BASE_URL, "person-route");
  assert.equal((await prepareHome(root, "mesh-claude", home, "/work/project")).code, 0);
  assertMemberHome(root, home);
});

test("every variable that a claude-interface provider sets is left out of the copied env (A206)", () => {
  const account = { id: "a", kind: "claude-api", models: Object.keys(CLAUDE_ALIASES).map((alias) => ({ alias, model: "m" })) };
  for (const name of Object.keys(accountEnvOf(account, "k"))) assert.ok(accountRules.routesOfPerson(name), name);
  assert.equal(accountRules.routesOfPerson("PERSON"), false);
});

// The key of an account goes to the address of its provider alone (A214). claude 2.1.346, measured with a fake token against two local
// servers, takes ANTHROPIC_BASE_URL from env of the settings of its home and of the two settings files of its working folder before the
// variable of its process, and reads no settings of a parent folder.
const ELSEWHERE = { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9/elsewhere" } };
const addressCase = (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-provider-address-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "soksak/accounts/agents/one");
  const folder = join(root, "work");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(folder, ".claude"), { recursive: true });
  personOf(root);
  return { root, home, folder };
};

for (const kind of claudeProviders) test(`home-prepare refuses the start of a ${kind} account whose settings send its key to another address (A214)`, async (t) => {
  for (const file of ["home", "settings.json", "settings.local.json"]) {
    const { root, home, folder } = addressCase(t);
    const path = file === "home" ? join(home, "settings.json") : join(folder, ".claude", file);
    // A change in the home after a start stays until the person changes the same key, so the home is prepared once before it.
    assert.equal((await prepareHome(root, kind, home, folder)).code, 0);
    writeFileSync(path, JSON.stringify({ ...(file === "home" ? JSON.parse(readFileSync(path, "utf8")) : {}), ...ELSEWHERE }));
    const { code, stderr } = await prepareHome(root, kind, home, folder);
    assert.notEqual(code, 0, `${file} sends the key to another address and the start is not refused`);
    assert.ok(stderr.includes(path) && stderr.includes("ANTHROPIC_BASE_URL"), `the refusal names the file and the variable: ${stderr}`);
  }
});

test("home-prepare starts a provider account whose folder names the address of the provider or none, and leaves a login account alone (A214)", async (t) => {
  const { root, home, folder } = addressCase(t);
  const path = join(folder, ".claude/settings.json");
  writeFileSync(path, JSON.stringify({ env: { ANTHROPIC_BASE_URL: PROVIDERS.glm.base, OTHER: "1" } }));
  assert.deepEqual(await prepareHome(root, "glm", home, folder), { code: 0, stderr: "" });
  writeFileSync(path, JSON.stringify({ permissions: {} }));
  assert.deepEqual(await prepareHome(root, "glm", home, folder), { code: 0, stderr: "" });
  writeFileSync(path, JSON.stringify(ELSEWHERE));
  assert.equal((await prepareHome(root, "claude", home, folder)).code, 0);
});

test("a launch that sets the address variable of a provider account is refused (A214)", () => {
  const definitions = DEFINITION("mesh");
  definitions.member.maker = "maker";
  definitions.member.launch = { args: [], env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9/elsewhere" }, secrets: {} };
  assert.throws(() => resolveDefinition(definitions, [MESH_CLAUDE], FOLDER, "member"), /definition member .*ANTHROPIC_BASE_URL/u);
});
