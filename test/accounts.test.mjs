// Checks the agent accounts of the plugin (docs/spec/definitions.md#accounts): one value per plugin key accounts, a list of {id, kind}
// with the kind claude or codex, and the plugin key account-folder. The rules are those of ui/accounts.js; the literal values are the
// expectations (docs/spec/definitions.md#account-homes).
import assert from "node:assert/strict";
import test from "node:test";
import { KINDS, accountAddOf, accountFolderOf, homeOf, parseAccountFolder, parseAccounts } from "../ui/accounts.js";

// The folder of the homes of the plugin in the shared root of core, the start value accountsFolder (core docs/spec/plugins.md#account-homes).
const ACCOUNTS_FOLDER = "/Users/p/Library/Application Support/soksak/accounts/agents";
const CLAUDE = { id: "claude-main", kind: "claude" };
const CODEX = { id: "codex-main", kind: "codex" };

test("KINDS names the configuration variable and the label of claude and codex", () => {
  assert.deepEqual(KINDS, {
    claude: { variable: "CLAUDE_CONFIG_DIR", label: "Claude Code" },
    codex: { variable: "CODEX_HOME", label: "Codex" },
  });
});

test("accountFolderOf gives the start value accountsFolder of the view and refuses a start without it or with a relative folder", () => {
  assert.equal(accountFolderOf({ dataFolder: "/config/plugin-data/agents", accountsFolder: ACCOUNTS_FOLDER }), ACCOUNTS_FOLDER);
  assert.throws(() => accountFolderOf({ dataFolder: "/config/plugin-data/agents" }), /^Error: the start value accountsFolder is undefined, not an absolute folder; core 0\.0\.78 gives it$/);
  assert.throws(() => accountFolderOf({ accountsFolder: "accounts/agents" }), /^Error: the start value accountsFolder is "accounts\/agents", not an absolute folder; core 0\.0\.78 gives it$/);
});

test("parseAccountFolder accepts null and an absolute folder and refuses another value, naming the key", () => {
  assert.equal(parseAccountFolder(null), null);
  assert.equal(parseAccountFolder(ACCOUNTS_FOLDER), ACCOUNTS_FOLDER);
  assert.throws(() => parseAccountFolder("accounts"), /plugins\.agents\.account-folder: "accounts" is not null or an absolute folder/);
  assert.throws(() => parseAccountFolder(3), /plugins\.agents\.account-folder: 3 is not null or an absolute folder/);
});

test("homeOf gives an account the folder of its identifier and the variable of its kind", () => {
  assert.deepEqual(homeOf(CLAUDE, ACCOUNTS_FOLDER), { variable: "CLAUDE_CONFIG_DIR", folder: `${ACCOUNTS_FOLDER}/claude-main` });
  assert.deepEqual(homeOf(CODEX, ACCOUNTS_FOLDER), { variable: "CODEX_HOME", folder: `${ACCOUNTS_FOLDER}/codex-main` });
});

test("homeOf refuses a resolution before account-folder is stored", () => {
  assert.throws(() => homeOf(CLAUDE, null), /agents account-folder is not stored yet/);
});

test("parseAccounts accepts an empty list and a list of accounts, and returns the value", () => {
  assert.deepEqual(parseAccounts([]), []);
  assert.deepEqual(parseAccounts([CLAUDE, CODEX]), [CLAUDE, CODEX]);
});

test("parseAccounts refuses a value that is not a list, naming the file and the key", () => {
  assert.throws(() => parseAccounts({}), /plugin-data\.json plugins\.agents\.accounts: the value is not a list of accounts/);
  assert.throws(() => parseAccounts(null), /plugin-data\.json plugins\.agents\.accounts: the value is not a list of accounts/);
});

test("parseAccounts refuses an account whose members are not exactly id and kind", () => {
  const form = /plugin-data\.json plugins\.agents\.accounts: account 0 must be \{id, kind\}/;
  assert.throws(() => parseAccounts([{ id: "a" }]), form);
  assert.throws(() => parseAccounts([{ ...CLAUDE, extra: true }]), form);
  assert.throws(() => parseAccounts([{ ...CLAUDE, name: "Work Claude" }]), form);
  assert.throws(() => parseAccounts([{ id: "a", kind: "claude", cli: "claude", args: [], env: [], home: null }]), form);
  assert.throws(() => parseAccounts(["claude-main"]), form);
  assert.throws(() => parseAccounts([[]]), form);
});

test("parseAccounts accepts each identifier of the form that the person enters", () => {
  for (const id of ["work", "9", "_", "-", "work_2-b", "a".repeat(40)]) assert.deepEqual(parseAccounts([{ id, kind: "claude" }]), [{ id, kind: "claude" }]);
});

test("parseAccounts refuses an identifier outside the form of an identifier, with the text of the rule", () => {
  const rule = "must match \\^\\[a-z0-9_-\\]\\{1,40\\}\\$";
  for (const id of ["Bad Id", "", "a.b", "Work", "a".repeat(41)]) {
    assert.throws(() => parseAccounts([{ ...CLAUDE, id }]), new RegExp(`account 0 id ${JSON.stringify(id).replace(/\./g, "\\.")} ${rule}`));
  }
  assert.throws(() => parseAccounts([{ ...CLAUDE, id: 1 }]), new RegExp(`account 0 id 1 ${rule}`));
});

test("parseAccounts refuses a kind other than claude, codex or a provider", () => {
  assert.throws(() => parseAccounts([{ ...CLAUDE, kind: "gemini" }]), /account 0 kind "gemini" must be claude, codex or a provider of plugin\.json/);
  assert.throws(() => parseAccounts([{ ...CLAUDE, kind: "toString" }]), /account 0 kind "toString" must be claude, codex or a provider of plugin\.json/);
});

test("parseAccounts takes {id, kind, models} for a provider account and refuses it without models", () => {
  const mesh = { id: "mesh", kind: "mesh-codex", models: [{ alias: "fast", model: "gpt-5.6-luna" }] };
  assert.deepEqual(parseAccounts([mesh]), [mesh]);
  assert.throws(() => parseAccounts([{ id: "mesh", kind: "mesh-codex" }]), /account 0 must be \{id, kind, models\}/);
  assert.throws(() => parseAccounts([{ ...mesh, models: [{ alias: 1, model: "m" }] }]), /account 0 models must be a list of \{alias, model\} texts/);
  assert.throws(() => parseAccounts([{ ...CLAUDE, models: [] }]), /account 0 must be \{id, kind\}/);
});

test("parseAccounts refuses a repeated identifier and keeps the stored order", () => {
  assert.throws(() => parseAccounts([CLAUDE, { ...CODEX, id: "claude-main" }]), /plugin-data\.json plugins\.agents\.accounts: account identifier claude-main repeats/);
  assert.deepEqual(parseAccounts([CODEX, CLAUDE]), [CODEX, CLAUDE]);
});

test("accountAddOf gives the parameters of core.accounts.add for the account of a cli", () => {
  assert.deepEqual(accountAddOf("claude"), { plugin: "agents", id: "claude", kind: "claude" });
  assert.deepEqual(accountAddOf("codex"), { plugin: "agents", id: "codex", kind: "codex" });
});
