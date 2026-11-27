// The account programs of the plugin (docs/spec/definitions.md#account-homes): account-status, account-login and account-logout, which
// core runs with the arguments <kind> <home> for the accounts of plugin.json. Each runs the documented commands of claude or codex with the
// variable of the home set to the home, prints no secret and reads no file of a token.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const KINDS = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

/** The kind and the home of the arguments of a program; another form ends the program with an error. */
export function accountArguments(argv) {
  const [kind, home, ...rest] = argv;
  if (!Object.hasOwn(KINDS, kind) || typeof home !== "string" || !home.startsWith("/") || rest.length > 0) {
    throw new Error("the arguments must be <claude|codex> <absolute home>");
  }
  return { kind, home };
}

/** The environment of a CLI of kind that uses the home. */
const environment = (kind, home) => ({ ...process.env, [KINDS[kind]]: home });

/** The last line of the error output of a CLI, which names its failure. */
const lastLine = (text) => text.trim().split("\n").at(-1) ?? "";

/** Runs the CLI of kind with args in the home and gives {code, stdout, stderr}; a CLI that ends by a signal or fails to start is an error. */
export function runCli(kind, home, args, { input = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(kind, args, { env: environment(kind, home), stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => reject(new Error(`${kind} ${args.join(" ")}: ${error.message}`)));
    child.on("close", (code, signal) => {
      if (signal !== null) reject(new Error(`${kind} ${args.join(" ")} ended by the signal ${signal}`));
      else resolve({ code, stdout, stderr });
    });
    if (input !== null) child.stdin.end(input);
  });
}

/**
 * The login of a home: {login, source, until}; claude names its configuration folder, which must be the home. source names the
 * authentication that covers the login, or is null for the subscription login. codex names no covering authentication: its
 * login status prints "Not logged in" with an OPENAI_API_KEY and no login, so its source is null.
 */
export async function loginOf(kind, home, run = runCli) {
  if (kind === "codex") {
    const reply = await run(kind, home, ["login", "status"]);
    if (reply.code !== 0 && reply.code !== 1) throw new Error(`codex login status exited with ${reply.code}: ${lastLine(reply.stderr)}`);
    return { login: reply.code === 0, source: null, until: null };
  }
  const reply = await run(kind, home, ["auth", "status", "--json"]);
  if (reply.code !== 0 && reply.code !== 1) throw new Error(`claude auth status exited with ${reply.code}: ${lastLine(reply.stderr)}`);
  let status;
  try {
    status = JSON.parse(reply.stdout);
  } catch {
    throw new Error(`claude auth status printed no status JSON: ${JSON.stringify(reply.stdout.slice(0, 200))}`);
  }
  if (status === null || typeof status !== "object" || typeof status.loggedIn !== "boolean" || typeof status.configDirectory !== "string" ||
      !(status.loginExpiresAt === null || status.loginExpiresAt === undefined || typeof status.loginExpiresAt === "string")) {
    throw new Error(`claude auth status printed no status JSON: ${JSON.stringify(reply.stdout.slice(0, 200))}`);
  }
  if (status.loggedIn !== (reply.code === 0)) throw new Error(`claude auth status exited with ${reply.code} and loggedIn ${status.loggedIn}`);
  if (status.configDirectory !== home) throw new Error(`claude reports the configuration folder ${status.configDirectory}, not the home ${home}`);
  if (typeof status.authMethod !== "string") throw new Error("claude auth status printed no authMethod");
  // default: a login without an end, such as one of an API key, states no loginExpiresAt.
  return { login: status.loggedIn, source: claudeSource(status), until: status.loginExpiresAt ?? null };
}

// The source of a claude login (docs/spec/definitions.md#account-homes): null for the subscription login ("claude.ai") and for no login
// ("none"); the apiKeySource of an api key, which names the variable or the key that claude reads; else the authMethod, such as
// "oauth_token" or "third_party", which claude reports for the authentication that covers the login.
function claudeSource(status) {
  if (!status.loggedIn || status.authMethod === "claude.ai" || status.authMethod === "none") return null;
  if (status.authMethod !== "api_key") return status.authMethod;
  if (typeof status.apiKeySource !== "string" || status.apiKeySource === "") throw new Error("claude auth status printed no apiKeySource for an api_key login");
  return status.apiKeySource;
}

/** The label of a window of minutes: whole hours below a day as <n>시간 and whole days as <n>일. */
export function windowLabel(minutes) {
  if (!Number.isInteger(minutes) || minutes <= 0) throw new Error(`a usage window of ${minutes} minutes has no label`);
  if (minutes % 1440 === 0) return `${minutes / 1440}일`;
  if (minutes % 60 === 0) return `${minutes / 60}시간`;
  throw new Error(`a usage window of ${minutes} minutes is not of whole hours`);
}

/** An ISO 8601 text of seconds since the epoch. */
const isoOf = (seconds) => new Date(seconds * 1000).toISOString();

/** The usage of the windows primary and secondary of a reply of account/rateLimits/read of the codex app server. */
export function codexUsage(result) {
  const limits = result?.rateLimits;
  if (limits === null || typeof limits !== "object") throw new Error("account/rateLimits/read answered no rateLimits");
  const usage = [];
  for (const window of [limits.primary, limits.secondary]) {
    if (window === null || window === undefined) continue;
    if (typeof window.usedPercent !== "number" || !Number.isInteger(window.windowDurationMins)) {
      throw new Error(`account/rateLimits/read answered a window of another form: ${JSON.stringify(window).slice(0, 200)}`);
    }
    usage.push({ label: windowLabel(window.windowDurationMins), used: window.usedPercent, resets: window.resetsAt === null ? null : isoOf(window.resetsAt) });
  }
  return usage;
}

/** Sends initialize and account/rateLimits/read to codex app-server in the home and gives the result of the read. */
export function readCodexLimits(home) {
  return new Promise((resolve, reject) => {
    const child = spawn("codex", ["app-server"], { env: environment("codex", home), stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    let answer = null;
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => reject(new Error(`codex app-server: ${error.message}`)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        answer = new Error(`codex app-server printed a line that is not JSON: ${JSON.stringify(line.slice(0, 200))}`);
        child.stdin.end();
        return;
      }
      if (message.id === 1) {
        if (message.error) { answer = new Error(`codex app-server initialize: ${message.error.message}`); child.stdin.end(); return; }
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read" });
      } else if (message.id === 2) {
        answer = message.error ? new Error(`codex account/rateLimits/read: ${message.error.message}`) : message.result;
        child.stdin.end();
      }
    });
    // The server ends when its standard input ends, after the answer of the read.
    child.on("close", (code, signal) => {
      if (answer instanceof Error) reject(answer);
      else if (answer !== null) resolve(answer);
      else reject(new Error(`codex app-server ended with ${signal ?? code} before it answered: ${lastLine(stderr)}`));
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "soksak-agents", version: "0.0.0" } } });
  });
}

/** The usage of a claude home: the windows five_hour and seven_day that statusline.mjs wrote, without a window whose reset passed. */
export function claudeUsage(home, now = Date.now()) {
  const path = join(home, "soksak-usage.json");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    // A home whose session has received no response yet has no usage file.
    if (error.code === "ENOENT") return [];
    throw new Error(`${path}: ${error.message}`);
  }
  let limits;
  try {
    limits = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not JSON`);
  }
  if (limits === null || typeof limits !== "object" || Array.isArray(limits)) throw new Error(`${path} is not a JSON object`);
  const usage = [];
  for (const [key, minutes] of [["five_hour", 300], ["seven_day", 10080]]) {
    const window = limits[key];
    if (window === undefined || window === null) continue;
    if (typeof window.used_percentage !== "number" || typeof window.resets_at !== "number") throw new Error(`${path} ${key} must be {used_percentage, resets_at}`);
    if (window.resets_at * 1000 <= now) continue;
    usage.push({ label: windowLabel(minutes), used: window.used_percentage, resets: isoOf(window.resets_at) });
  }
  return usage;
}

/** The status of a home, {login, source, until, usage}, as account-status prints it. */
export async function statusOf(kind, home, { run = runCli, codexLimits = readCodexLimits, now = Date.now() } = {}) {
  const { login, source, until } = await loginOf(kind, home, run);
  if (!login) return { login, source, until, usage: [] };
  const usage = kind === "codex" ? codexUsage(await codexLimits(home)) : claudeUsage(home, now);
  return { login, source, until, usage };
}

/** Runs main and ends the process with its exit status; an error is printed on the error output as `<program>: <text>`. */
export async function runProgram(program, main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.stderr.write(`${program}: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

/** Runs the CLI with its output passed through, and ends it first when a signal ends the program, so a cancelled login ends its CLI. */
export function runForeground(kind, home, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(kind, args, { env: environment(kind, home), stdio: ["ignore", "inherit", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; process.stderr.write(chunk); });
    const end = (signal) => () => child.kill(signal);
    const handlers = ["SIGTERM", "SIGINT", "SIGHUP"].map((signal) => [signal, end(signal)]);
    for (const [signal, handler] of handlers) process.on(signal, handler);
    child.on("error", (error) => reject(new Error(`${kind} ${args.join(" ")}: ${error.message}`)));
    child.on("close", (code, signal) => {
      for (const [name, handler] of handlers) process.off(name, handler);
      if (signal !== null) reject(new Error(`${kind} ${args.join(" ")} ended by the signal ${signal}`));
      else if (code !== 0) reject(new Error(`${kind} ${args.join(" ")} exited with ${code}: ${lastLine(stderr)}`));
      else resolve(0);
    });
  });
}

/** The arguments of the login and the logout command of each kind. */
export const LOGIN = { claude: ["auth", "login"], codex: ["login"] };
export const LOGOUT = { claude: ["auth", "logout"], codex: ["logout"] };
