// The definition records of the definitions section (A5 in docs/features.md): one value per project under the key definitions
// (plugin.json data), an object of definition identifier to {name, account, plugin, role, cwd}. role is the core role identifier,
// equal to the definition identifier. plugin is the value of the setting terminalPlugin when the definition is made. program and
// args are not stored: they are resolved from the account and the account-folder (docs/spec/definitions.md#resolution), so a change of
// the account applies to every definition that names it.
// maker is optional: the identifier of the maker group whose listing stored the definition (docs/spec/makers.md#listing), and launch,
// present exactly with maker, is {args, env}: the arguments and variables of a session of the maker folder. A definition the person defines
// has neither.

import { PROVIDERS, homeOf, interfaceOf, isProviderAccount, keyVariablesOf, modelArgumentsOf, otherAddressOf, parseAccountFolder, parseAccounts, plainEnvOf } from "./accounts.js";

const WHERE = "projects.json plugins.agents.definitions";
const PLUGIN_ID = /^[a-z][a-z0-9-]{0,39}$/;
const MEMBERS = ["account", "cwd", "name", "plugin", "role"];
const OPTIONAL_MEMBERS = ["maker", "launch"];

// The terminal plugin of a new definition: the value of the setting terminalPlugin, a plugin of the category terminal that core gives
// (docs/spec/definitions.md#terminal-plugin). A missing or empty value is refused, because no default names a plugin.
export function parseTerminalPlugin(value) {
  if (typeof value !== "string" || value === "") throw new Error("setting terminalPlugin names no terminal plugin; choose one in the settings tab");
  return value;
}
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const NAME_MAX = 40;

// Throws with the text of the rule when the value is not an object of definition identifier to the five members above, with the optional
// member maker, and names the file and the key so the person can find the stored value.
export function parseDefinitions(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${WHERE}: the value is not an object of definition identifier to {name, account, plugin, role, cwd}`);
  }
  for (const [id, record] of Object.entries(value)) {
    const keys = record !== null && typeof record === "object" && !Array.isArray(record) ? Object.keys(record) : null;
    const allowed = keys !== null && keys.every((key) => MEMBERS.includes(key) || OPTIONAL_MEMBERS.includes(key));
    const texts = allowed && keys.filter((key) => key !== "launch").every((key) => typeof record[key] === "string");
    if (!allowed || !MEMBERS.every((key) => keys.includes(key)) || !texts || keys.includes("maker") !== keys.includes("launch")) {
      throw new Error(`${WHERE}: definition ${id} must have the members account, cwd, name, plugin and role, and maker with launch or neither`);
    }
    if (keys.includes("launch")) checkLaunch(record.launch, `${WHERE}: definition ${id}`);
  }
  return value;
}

// Throws unless the value is {args, env}: args a list of text and env an object of variable name to text.
function checkLaunch(launch, where) {
  const shaped = launch !== null && typeof launch === "object" && !Array.isArray(launch)
    && Object.keys(launch).sort().join(",") === "args,env,secrets" && Array.isArray(launch.args) && launch.args.every((arg) => typeof arg === "string")
    && launch.env !== null && typeof launch.env === "object" && !Array.isArray(launch.env)
    && Object.entries(launch.env).every(([name, value]) => VARIABLE.test(name) && typeof value === "string")
    && launch.secrets !== null && typeof launch.secrets === "object" && !Array.isArray(launch.secrets)
    && Object.entries(launch.secrets).every(([name, reference]) => VARIABLE.test(name) && reference !== null && typeof reference === "object"
      && Object.keys(reference).sort().join(",") === "key,plugin" && typeof reference.plugin === "string" && typeof reference.key === "string");
  if (!shaped) {
    throw new Error(`${where} launch must be {args, env, secrets} with args a list of text, env an object of variable name to text and secrets an object of variable name to {plugin, key} texts`);
  }
}

// Returns a new object with the record of the identifier added, or replaced. The account must be one of the accounts, and the
// plugin, name and cwd are checked with the text of each rule. maker and launch are stored when given, else the record of the identifier
// keeps the maker and the launch it has. The input is unchanged.
export function defineDefinition(definitions, accounts, { id, name, account, plugin, cwd, maker, launch }) {
  parseDefinitions(definitions);
  if (typeof id !== "string" || id.length === 0) throw new Error("definition identifier must be a non-empty text");
  if (maker !== undefined && (typeof maker !== "string" || maker === "")) throw new Error("definition maker must be a non-empty text");
  if ((maker === undefined) !== (launch === undefined)) throw new Error("definition maker and launch are given together");
  if (launch !== undefined) checkLaunch(launch, "definition");
  const trimmed = typeof name === "string" ? name.trim() : "";
  if ([...trimmed].length < 1 || [...trimmed].length > NAME_MAX) throw new Error(`definition name must be 1 to ${NAME_MAX} characters`);
  if (!accounts.some((entry) => entry.id === account)) throw new Error(`account ${account} is not defined`);
  if (typeof plugin !== "string" || !PLUGIN_ID.test(plugin)) throw new Error(`definition plugin ${plugin} must be a plugin identifier`);
  if (typeof cwd !== "string" || !(cwd.startsWith("/") && !cwd.split("/").includes(".."))) {
    throw new Error("definition cwd must be an absolute path");
  }
  const earlier = Object.hasOwn(definitions, id) ? definitions[id] : undefined;
  const kept = maker === undefined ? earlier : { maker, launch };
  const record = { name: trimmed, account, plugin, role: id, cwd };
  if (kept?.maker !== undefined) Object.assign(record, { maker: kept.maker, launch: kept.launch });
  return { ...definitions, [id]: record };
}

// Returns a new object without the record of the identifier. An identifier that the object does not hold is refused with the text of the rule.
export function removeDefinition(definitions, id) {
  parseDefinitions(definitions);
  if (!Object.hasOwn(definitions, id)) throw new Error(`definition ${id} is not defined`);
  const next = { ...definitions };
  delete next[id];
  return next;
}

// The identifiers of the definitions that name the account, in the order of the object.
export function definitionsUsingAccount(definitions, accountId) {
  parseDefinitions(definitions);
  return Object.keys(definitions).filter((id) => definitions[id].account === accountId);
}

// The definition with program and args of its account (docs/spec/definitions.md#resolution): the start values of an agent session. The program
// is env, and its arguments are the home variable of the account, the variables of launch sorted by name, the kind of the account as the
// program, and the arguments of launch. Refuses a missing definition, a definition whose account the accounts do not define, and an
// account-folder that is not stored yet.
export function resolveDefinition(definitions, accounts, accountFolder, id) {
  parseDefinitions(definitions);
  parseAccounts(accounts);
  parseAccountFolder(accountFolder);
  if (!Object.hasOwn(definitions, id)) throw new Error(`definition ${id} is not defined`);
  const record = definitions[id];
  const account = accounts.find((entry) => entry.id === record.account);
  if (account === undefined) throw new Error(`definition ${id} uses account ${record.account} that is not defined`);
  const home = homeOf(account, accountFolder);
  // An account of a custom provider adds the variables of its provider that hold no key, and names the key by account (A203); its CLI is
  // the CLI of its interface.
  const provided = plainEnvOf(account);
  if (isProviderAccount(account) && interfaceOf(account) === "claude") {
    const other = otherAddressOf(PROVIDERS[account.kind], { ...record.launch?.secrets, ...record.launch?.env });
    if (other !== null) throw new Error(`definition ${id} launch sets ${other} to another address than the provider of account ${account.id}, which would receive its key`);
  }
  const variables = [
    `${home.variable}=${home.folder}`,
    ...Object.keys(provided).map((name) => `${name}=${provided[name]}`),
    ...Object.keys(record.launch?.env ?? {}).sort().map((name) => `${name}=${record.launch.env[name]}`),
  ];
  const args = [...variables, interfaceOf(account), ...modelArgumentsOf(account), ...(record.launch?.args ?? [])];
  // The secrets are resolved at launch: each names the plugin that contributes the group and the setting key, and no value is stored.
  const secrets = [
    ...keyVariablesOf(account).map((name) => ({ name, plugin: "agents", account: account.id })),
    ...Object.keys(record.launch?.secrets ?? {}).sort().map((name) => ({ name, ...record.launch.secrets[name] })),
  ];
  return { id, name: record.name, account: record.account, plugin: record.plugin, program: "env", args, role: record.role, cwd: record.cwd, secrets };
}
