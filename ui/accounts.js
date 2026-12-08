// The agent accounts (A70 in docs/features.md): the plugin key accounts in the form that core defines, a list of {id, kind} with the
// kind claude or codex, and the plugin key account-folder, the folder of their homes (docs/spec/definitions.md#keys). Core stores the
// records and creates each home in its shared root, which every soksak application uses and a removal keeps; the plugin reads them.

const ACCOUNT_ID = /^[a-z0-9_-]{1,40}$/;
const MEMBERS = ["id", "kind"];
// The variable through which each kind reads its configuration home, and the label of the kind in plugin.json.
export const KINDS = { claude: { variable: "CLAUDE_CONFIG_DIR", label: "Claude Code" }, codex: { variable: "CODEX_HOME", label: "Codex" } };
// The table of CLI interfaces (A189, docs/spec/definitions.md#cli-interfaces): one entry for each agent CLI, keyed by the base name of its
// program, as the kind of an account names it. input is the input that core.session.open takes: steer, the bytes typed after a pasted
// text to deliver it into the running work at its next point, and sendNow, the bytes that deliver it at once. Claude Code steers with
// Enter and sends now with Ctrl+X Ctrl+S (chat:sendNow); Codex steers with Enter and has no separate key, so Enter sends now as well.
export const INTERFACES = {
  claude: { input: { steer: "\r", sendNow: "\u0018\u0013" } },
  codex: { input: { steer: "\r", sendNow: "\r" } },
};

// The input of a program in the table of CLI interfaces, by the base name of the program; undefined for a program without an entry.
export function programInput(program) {
  const base = String(program).split(/[\\/]/u).pop();
  return Object.hasOwn(INTERFACES, base) ? { ...INTERFACES[base].input } : undefined;
}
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

// The folder of the homes of the accounts: the start value accountsFolder of a view of the plugin, <shared root>/agents, which core gives
// from 0.0.78 (core docs/spec/plugins.md#account-homes). A start without it is refused, because no other folder holds the homes that core
// names to the account programs.
export function accountFolderOf(start) {
  const folder = start?.accountsFolder;
  if (typeof folder !== "string" || !folder.startsWith("/")) throw new Error(`the start value accountsFolder is ${JSON.stringify(folder)}, not an absolute folder; core 0.0.78 gives it`);
  return folder;
}

// The home of the account with the identifier, {variable, folder}; a resolution before account-folder is stored is refused.
export function homeOf(account, accountFolder) {
  if (accountFolder === null) throw new Error("agents account-folder is not stored yet");
  return { variable: KINDS[account.kind].variable, folder: `${accountFolder}/${account.id}` };
}
