// Checks the agent accounts of the plugin (docs/spec/definitions.md#accounts): one value per plugin key accounts, a list of {id, name, kind}
// with the kind claude or codex, and the plugin key account-folder. The rules are those of ui/accounts.js; the literal values are the
// expectations (docs/spec/definitions.md#account-homes).
import assert from "node:assert/strict";
import test from "node:test";
import { KINDS, accountFolderOf, byName, homeOf, parseAccountFolder, parseAccounts } from "../ui/accounts.js";

const DATA = "/config/plugin-data/agents";
const ACCOUNTS_FOLDER = `${DATA}/accounts`;
const CLAUDE = { id: "claude-main", name: "Work Claude", kind: "claude" };
const CODEX = { id: "codex-main", name: "Work Codex", kind: "codex" };

test("KINDS names the configuration variable and the label of claude and codex", () => {
  assert.deepEqual(KINDS, {
    claude: { variable: "CLAUDE_CONFIG_DIR", label: "Claude Code" },
    codex: { variable: "CODEX_HOME", label: "Codex" },
  });
});

test("accountFolderOf gives the accounts folder under the data folder of the plugin and refuses a relative data folder", () => {
  assert.equal(accountFolderOf(DATA), ACCOUNTS_FOLDER);
  assert.throws(() => accountFolderOf("relative"), /the data folder of the plugin must be an absolute path/);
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

test("parseAccounts refuses an account whose members are not exactly id, name and kind", () => {
  const form = /plugin-data\.json plugins\.agents\.accounts: account 0 must be \{id, name, kind\}/;
  assert.throws(() => parseAccounts([{ id: "a", name: "A" }]), form);
  assert.throws(() => parseAccounts([{ ...CLAUDE, extra: true }]), form);
  assert.throws(() => parseAccounts([{ id: "a", name: "A", kind: "claude", cli: "claude", args: [], env: [], home: null }]), form);
  assert.throws(() => parseAccounts(["claude-main"]), form);
  assert.throws(() => parseAccounts([[]]), form);
});

test("parseAccounts refuses an identifier outside the form of an identifier, with the text of the rule", () => {
  assert.throws(() => parseAccounts([{ ...CLAUDE, id: "Bad Id" }]), /account 0 id "Bad Id" must match/);
  assert.throws(() => parseAccounts([{ ...CLAUDE, id: "" }]), /account 0 id "" must match/);
});

test("parseAccounts refuses a name that is not a non-empty text", () => {
  assert.throws(() => parseAccounts([{ ...CLAUDE, name: "" }]), /account 0 name must be a text/);
  assert.throws(() => parseAccounts([{ ...CLAUDE, name: 1 }]), /account 0 name must be a text/);
});

test("parseAccounts refuses a kind other than claude or codex", () => {
  assert.throws(() => parseAccounts([{ ...CLAUDE, kind: "gemini" }]), /account 0 kind "gemini" must be claude or codex/);
  assert.throws(() => parseAccounts([{ ...CLAUDE, kind: "toString" }]), /account 0 kind "toString" must be claude or codex/);
});

test("parseAccounts refuses a repeated identifier and a repeated name", () => {
  assert.throws(() => parseAccounts([CLAUDE, { ...CODEX, id: "claude-main" }]), /plugin-data\.json plugins\.agents\.accounts: account identifier claude-main repeats/);
  assert.throws(() => parseAccounts([CLAUDE, { ...CODEX, name: "Work Claude" }]), /plugin-data\.json plugins\.agents\.accounts: account name Work Claude repeats/);
});

test("byName orders the accounts by name by code point and keeps the input unchanged", () => {
  const input = [CODEX, { id: "alpha", name: "Alpha", kind: "claude" }, CLAUDE];
  assert.deepEqual(byName(input).map((account) => account.name), ["Alpha", "Work Claude", "Work Codex"]);
  assert.deepEqual(input.map((account) => account.name), ["Work Codex", "Alpha", "Work Claude"]);
});
