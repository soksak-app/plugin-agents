// The agent accounts (A70 in docs/features.md): the plugin key accounts in the form that core defines, a list of {id, kind} with the
// kind claude or codex, and the plugin key account-folder, the folder of their homes (docs/spec/definitions.md#keys). Core stores the
// records and creates and removes each home; the plugin reads them.

const ACCOUNT_ID = /^[a-z0-9_-]{1,40}$/;
const MEMBERS = ["id", "kind"];
// The variable through which each kind reads its configuration home, and the label of the kind in plugin.json.
export const KINDS = { claude: { variable: "CLAUDE_CONFIG_DIR", label: "Claude Code" }, codex: { variable: "CODEX_HOME", label: "Codex" } };
const WHERE = "plugin-data.json plugins.agents.accounts";

// Throws with the text of the rule when the value is not a list of {id, kind} with no repeated identifier. The list keeps the order in
// which the accounts were added.
export function parseAccounts(value) {
  if (!Array.isArray(value)) throw new Error(`${WHERE}: the value is not a list of accounts`);
  const ids = new Set();
  value.forEach((account, index) => {
    const keys = account !== null && typeof account === "object" && !Array.isArray(account) ? Object.keys(account).sort() : null;
    if (keys === null || keys.length !== MEMBERS.length || keys.some((key, i) => key !== MEMBERS[i])) {
      throw new Error(`${WHERE}: account ${index} must be {id, kind}`);
    }
    if (typeof account.id !== "string" || !ACCOUNT_ID.test(account.id)) throw new Error(`${WHERE}: account ${index} id ${JSON.stringify(account.id)} must match ${ACCOUNT_ID.source}`);
    if (!Object.hasOwn(KINDS, account.kind)) throw new Error(`${WHERE}: account ${index} kind ${JSON.stringify(account.kind)} must be claude or codex`);
    if (ids.has(account.id)) throw new Error(`${WHERE}: account identifier ${account.id} repeats`);
    ids.add(account.id);
  });
  return value;
}

// The parameters of core.accounts.add for the account that a listing creates for a cli: the identifier is the name of the cli
// (docs/spec/definitions.md#accounts-created-by-a-listing).
export const accountAddOf = (cli) => ({ plugin: "agents", id: cli, kind: cli });

// Throws when the stored account-folder is neither null nor an absolute folder.
export function parseAccountFolder(value) {
  if (value === null) return null;
  if (typeof value !== "string" || !value.startsWith("/")) throw new Error(`plugin-data.json plugins.agents.account-folder: ${JSON.stringify(value)} is not null or an absolute folder`);
  return value;
}

// The folder of the homes of the accounts for the data folder of the plugin.
export function accountFolderOf(dataFolder) {
  if (typeof dataFolder !== "string" || !dataFolder.startsWith("/")) throw new Error("the data folder of the plugin must be an absolute path");
  return `${dataFolder}/accounts`;
}

// The home of the account with the identifier, {variable, folder}; a resolution before account-folder is stored is refused.
export function homeOf(account, accountFolder) {
  if (accountFolder === null) throw new Error("agents account-folder is not stored yet");
  return { variable: KINDS[account.kind].variable, folder: `${accountFolder}/${account.id}` };
}
