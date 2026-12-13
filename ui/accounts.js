// The agent accounts (A70 in docs/features.md): the plugin key accounts in the form that core defines, a list of {id, kind} with the
// kind claude or codex, and {id, kind, models} with a custom provider as kind (A203), and the plugin key account-folder, the folder of their homes
// (docs/spec/definitions.md#keys). Core stores the records and creates each home in its shared root, which every soksak application uses
// and a removal keeps; the plugin reads them.

const ACCOUNT_ID = /^[a-z0-9_-]{1,40}$/;
const MEMBERS = ["id", "kind"];
const PROVIDER_MEMBERS = ["id", "kind", "models"];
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

// The custom providers of plugin.json (A203, docs/spec/definitions.md#providers): each runs the CLI of its interface against the gateway at
// base with the key of the account in place of a login. The AI Mesh gateway serves the Anthropic Messages and the OpenAI Responses
// interfaces at one address, so it is declared once per interface. plugin.json holds the same table, which a test compares.
const MESH = "https://ai-mesh.24x365.online";
export const PROVIDERS = {
  "mesh-claude": { label: "AI Mesh (Claude Code)", interface: "claude", base: MESH },
  "mesh-codex": { label: "AI Mesh (Codex)", interface: "codex", base: MESH },
  // The Anthropic API with a key of the person (A209). models is the first mapping of a new account, with ids that its model list gave.
  "claude-api": {
    label: "Claude API", interface: "claude", base: "https://api.anthropic.com",
    models: [
      { alias: "opus", model: "claude-opus-5-5" }, { alias: "sonnet", model: "claude-sonnet-5-5" },
      { alias: "haiku", model: "claude-haiku-5-5" }, { alias: "fast", model: "claude-haiku-5-5" },
    ],
  },
  // The Anthropic Messages address of Z.AI (A213), whose model list names these ids.
  glm: {
    label: "GLM (Claude Code)", interface: "claude", base: "https://api.z.ai/api/anthropic",
    models: [
      { alias: "opus", model: "glm-5.4" }, { alias: "sonnet", model: "glm-5.4" },
      { alias: "haiku", model: "glm-5.3-flash" }, { alias: "fast", model: "glm-5.3-flash" },
    ],
  },
};
// The aliases of Claude Code and the variable that names the model of each on another address.
export const CLAUDE_ALIASES = { opus: "ANTHROPIC_DEFAULT_OPUS_MODEL", sonnet: "ANTHROPIC_DEFAULT_SONNET_MODEL", haiku: "ANTHROPIC_DEFAULT_HAIKU_MODEL", fast: "ANTHROPIC_SMALL_FAST_MODEL" };
// The variables of a claude-interface provider that name its address and carry its key.
const CLAUDE_BASE_VARIABLE = "ANTHROPIC_BASE_URL";
const CLAUDE_KEY_VARIABLE = "ANTHROPIC_AUTH_TOKEN";
// The variables of Claude Code that the provider does not set and that pick another model or cloud, or carry headers for another address.
const OTHER_ROUTES = ["ANTHROPIC_MODEL", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];
const ROUTES = new Set([CLAUDE_BASE_VARIABLE, CLAUDE_KEY_VARIABLE, ...Object.values(CLAUDE_ALIASES), ...OTHER_ROUTES]);

/**
 * Whether a variable in env of the settings of the person would route a session of a claude-interface provider away from its provider. Claude
 * Code prefers env of settings.json to the variables of its process, so the key of the account would go to the address of the person (A206).
 */
export const routesOfPerson = (name) => ROUTES.has(name);
// The provider table of a codex home and the variable through which codex reads the key (env_key), which config.toml names and never holds.
export const CODEX_PROVIDER = "soksak-provider";
export const CODEX_KEY_VARIABLE = "SOKSAK_PROVIDER_API_KEY";
const WORD = /^\S+$/u;

/** The CLI that runs an account: its kind, or the interface of its custom provider. */
export function interfaceOf(account) {
  return Object.hasOwn(PROVIDERS, account.kind) ? PROVIDERS[account.kind].interface : account.kind;
}

/** The label of an account in a select: its identifier and the label of its kind or of its provider. */
export function accountLabel(account) {
  const label = Object.hasOwn(PROVIDERS, account.kind) ? PROVIDERS[account.kind].label : KINDS[account.kind].label;
  return `${account.id} (${label})`;
}

/** The homes of the accounts whose CLI is cli, its own kind or the interface of their provider, in the order of the accounts. */
export function homesOfKind(accounts, folder, cli) {
  return accounts.filter((account) => interfaceOf(account) === cli).map((account) => `${folder}/${account.id}`);
}

/** Whether the account is an account of a custom provider, which holds a key and no login. */
export const isProviderAccount = (account) => Object.hasOwn(PROVIDERS, account.kind);

/**
 * The error text of each row of a model mapping of an interface, null for a row without one (core docs/spec/plugins.md#model-mapping): an
 * empty alias, an alias that an earlier row holds, a claude alias outside opus, sonnet, haiku and fast, and an empty model.
 */
export function modelErrors(models, cli) {
  const seen = new Set();
  return models.map(({ alias, model }) => {
    let error = null;
    if (alias === "") error = "별칭을 입력한다.";
    else if (seen.has(alias)) error = "이미 있는 별칭이다.";
    else if (cli === "claude" && !Object.hasOwn(CLAUDE_ALIASES, alias)) error = "opus, sonnet, haiku, fast 중 하나다.";
    else if (!WORD.test(alias)) error = "별칭에 공백을 쓸 수 없다.";
    else if (model === "" || !WORD.test(model)) error = "모델을 입력한다.";
    seen.add(alias);
    return error;
  });
}

/** Refuses an account whose model mapping has an error line, with the first error and its row counted from 1. */
function checkModels(account) {
  const errors = modelErrors(account.models, interfaceOf(account));
  const row = errors.findIndex((error) => error !== null);
  if (row !== -1) throw new Error(`account ${account.id} models row ${row + 1}: ${errors[row]}`);
}

/**
 * The variables of a session of the account besides its home: for a claude-interface provider the base, the key as auth token and the
 * variable of each alias of its mapping; for a codex-interface provider the key in the variable that config.toml names. An account of a
 * kind has none. The key is given here only to build the environment of the process; no record holds it.
 */
export function accountEnvOf(account, key) {
  if (!isProviderAccount(account)) return {};
  checkModels(account);
  const provider = PROVIDERS[account.kind];
  if (provider.interface === "codex") return { [CODEX_KEY_VARIABLE]: key };
  const env = { [CLAUDE_BASE_VARIABLE]: provider.base, [CLAUDE_KEY_VARIABLE]: key };
  for (const { alias, model } of account.models) env[CLAUDE_ALIASES[alias]] = model;
  return env;
}

/** The variable names of accountEnvOf of the account that carry its key, so the launch reads the key into them and names no value. */
export function keyVariablesOf(account) {
  if (!isProviderAccount(account)) return [];
  return PROVIDERS[account.kind].interface === "codex" ? [CODEX_KEY_VARIABLE] : [CLAUDE_KEY_VARIABLE];
}

/** The variables of accountEnvOf of the account that hold no key, which the arguments of env carry. */
export function plainEnvOf(account) {
  const keys = keyVariablesOf(account);
  return Object.fromEntries(Object.entries(accountEnvOf(account, "")).filter(([name]) => !keys.includes(name)));
}

/** The arguments of codex that pick the model of the first row of a codex-interface mapping, -m <model>; none without a row. */
export function modelArgumentsOf(account) {
  if (!isProviderAccount(account) || interfaceOf(account) !== "codex") return [];
  checkModels(account);
  return account.models.length === 0 ? [] : ["-m", account.models[0].model];
}

/**
 * The config.toml of a codex home of a provider account: model_provider names the table of the provider with base_url <base>/v1,
 * wire_api responses and env_key, the variable of the key, so the file never holds the key.
 */
export function codexProviderConfig(base) {
  return [
    `model_provider = "${CODEX_PROVIDER}"`,
    "",
    `[model_providers.${CODEX_PROVIDER}]`,
    `name = "${CODEX_PROVIDER}"`,
    `base_url = ${JSON.stringify(`${base}/v1`)}`,
    'wire_api = "responses"',
    `env_key = "${CODEX_KEY_VARIABLE}"`,
    "",
  ].join("\n");
}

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
    const provider = keys !== null && Object.hasOwn(PROVIDERS, account.kind);
    const members = provider ? PROVIDER_MEMBERS : MEMBERS;
    if (keys === null || keys.length !== members.length || keys.some((key, i) => key !== members[i])) {
      throw new Error(`${WHERE}: account ${index} must be ${provider ? "{id, kind, models}" : "{id, kind}"}`);
    }
    if (typeof account.id !== "string" || !ACCOUNT_ID.test(account.id)) throw new Error(`${WHERE}: account ${index} id ${JSON.stringify(account.id)} must match ${ACCOUNT_ID.source}`);
    if (!Object.hasOwn(KINDS, account.kind) && !provider) {
      throw new Error(`${WHERE}: account ${index} kind ${JSON.stringify(account.kind)} must be claude, codex or a provider of plugin.json`);
    }
    if (provider && (!Array.isArray(account.models) || !account.models.every((row) => row !== null && typeof row === "object"
      && Object.keys(row).sort().join() === "alias,model" && typeof row.alias === "string" && typeof row.model === "string"))) {
      throw new Error(`${WHERE}: account ${index} models must be a list of {alias, model} texts`);
    }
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
  return { variable: KINDS[interfaceOf(account)].variable, folder: `${accountFolder}/${account.id}` };
}
