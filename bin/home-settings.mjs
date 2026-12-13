// The shared settings of a claude home (docs/spec/definitions.md#shared-settings), which account-login writes after a finished login:
// copies the settings of the person, $HOME/.claude/settings.json, into the settings of the home, without the keys of authentication and
// the secret variables, with the status line and the relay hooks of the plugin. The values copied last stay in soksak-shared-settings.json of the home, so a
// key of the home is replaced only when the person changed it. No library reads and writes a JSON settings file with this rule of changed
// keys, so the rule is written here.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withRelayHooks } from "./relay.mjs";

const AUTHENTICATION = new Set(["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "forceLoginMethod", "forceLoginOrgUUID"]);
const SECRET_VARIABLE = /KEY|TOKEN|SECRET|PASSWORD/i;

function fail(text) {
  throw new Error(text);
}

// The status line of the plugin, which records the usage of the home and runs the status line of the person (#usage-of-claude).
const STATUS_LINE = { type: "command", command: JSON.stringify(fileURLToPath(new URL("./statusline.mjs", import.meta.url))) };

// The JSON object of the file at path, or empty when the file is absent.
function readObject(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    fail(`${path}: ${error.message}`);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    fail(`${path} is not a JSON object`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${path} is not a JSON object`);
  return value;
}

// Writes the value as a new file with mode 0600 and renames it over path, so a reader never finds half a file.
function writeObject(path, value) {
  const next = `${path}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

// The settings of the person that a home receives.
function shared(settings) {
  const result = {};
  for (const [key, value] of Object.entries(settings)) {
    if (AUTHENTICATION.has(key)) continue;
    if (key === "env" && value !== null && typeof value === "object" && !Array.isArray(value)) {
      result.env = Object.fromEntries(Object.entries(value).filter(([name]) => !SECRET_VARIABLE.test(name)));
      continue;
    }
    result[key] = value;
  }
  return result;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Writes the shared settings into the home folder from the settings of the person in the home folder of the person.
export function writeSharedSettings(folder, personHome) {
  if (typeof personHome !== "string" || !personHome.startsWith("/")) fail("HOME is not an absolute folder");
  writeSettings(folder, shared(readObject(join(personHome, ".claude", "settings.json"))));
}

// The settings of the home of a provider account (docs/spec/definitions.md#providers): none of the person, and the answer to the warning
// of the mode that bypasses permissions, which a start asks for with acceptAll and no person at the prompt can confirm.
export function writeProviderSettings(folder) {
  writeSettings(folder, { skipDangerousModePermissionPrompt: true });
}

// Writes the keys of source into the settings of the home, removes the keys of the previous source that source lacks, and adds the status
// line and the relay hooks of the plugin.
function writeSettings(folder, source) {
  const keptPath = join(folder, "soksak-shared-settings.json");
  const settingsPath = join(folder, "settings.json");
  const kept = readObject(keptPath);
  const home = readObject(settingsPath);
  for (const [key, value] of Object.entries(source)) {
    if (key === "statusLine") continue;
    if (!Object.hasOwn(home, key) || !Object.hasOwn(kept, key) || !same(kept[key], value)) home[key] = value;
  }
  for (const key of Object.keys(kept)) {
    if (key === "statusLine" || Object.hasOwn(source, key)) continue;
    // The hooks of the home are those of the person with the relay hooks, which are added again below.
    if (same(home[key], kept[key]) || (key === "hooks" && same(home.hooks, withRelayHooks(kept.hooks)))) delete home[key];
  }
  home.statusLine = STATUS_LINE;
  // The hooks of the relay keep the input of the sessions of the home (docs/spec/sessions.md#relay), beside the hooks of the person.
  home.hooks = withRelayHooks(home.hooks);
  writeObject(settingsPath, home);
  writeObject(keptPath, source);
}
