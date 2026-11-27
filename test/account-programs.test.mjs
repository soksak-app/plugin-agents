// Checks the account programs (docs/spec/definitions.md#account-homes) and the status line of a claude home (#usage-of-claude) by running
// them as core runs them: real processes whose PATH holds a claude and a codex of the test, which answer as the documented commands do and
// append their arguments and the variable of the home to calls.log.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const program = (name) => fileURLToPath(new URL(`../bin/${name}.mjs`, import.meta.url));
const HOUR = 3600;

// A folder of the test with bin/claude and bin/codex of the given bodies (node scripts), and the home of an account.
function setup(t, { claude = "process.exit(0);", codex = "process.exit(0);" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "agents-account-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "bin"));
  const log = join(root, "calls.log");
  for (const [name, body] of [["claude", claude], ["codex", codex]]) {
    const head = `const args = process.argv.slice(2); require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(name)}, process.env.${name === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"}, ...args]) + "\\n");`;
    writeFileSync(join(root, "bin", name), `#!/usr/bin/env node\n${head}\n${body}\n`);
    chmodSync(join(root, "bin", name), 0o755);
  }
  const home = join(root, "plugin-data/agents/accounts/account-1");
  mkdirSync(home, { recursive: true });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  return { root, home, calls, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } };
}

const run = (name, args, env, input) => new Promise((resolve) => {
  const child = execFile(program(name), args, { env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  if (input !== undefined) child.stdin.end(input);
});

test("account-status of claude prints the login, its end and the windows of the last status line whose reset has not passed", async (t) => {
  const now = Math.floor(Date.now() / 1000);
  const { home, env, calls } = setup(t, {
    claude: `process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", configDirectory: process.env.CLAUDE_CONFIG_DIR, loginExpiresAt: "2026-12-01T09:00:00.000Z" })); process.exit(0);`,
  });
  writeFileSync(join(home, "soksak-usage.json"), JSON.stringify({ five_hour: { used_percentage: 42, resets_at: now + HOUR }, seven_day: { used_percentage: 90, resets_at: now - 1 } }));
  const reply = await run("account-status", ["claude", home], env);
  assert.equal(reply.code, 0, reply.stderr);
  assert.deepEqual(JSON.parse(reply.stdout), {
    login: true, source: null, until: "2026-12-01T09:00:00.000Z", usage: [{ label: "5시간", used: 42, resets: new Date((now + HOUR) * 1000).toISOString() }],
  });
  assert.deepEqual(calls(), [["claude", home, "auth", "status", "--json"]]);
});

test("account-status of claude refuses a configuration folder other than the home and an exit status that contradicts loggedIn", async (t) => {
  const other = setup(t, { claude: `process.stdout.write(JSON.stringify({ loggedIn: true, configDirectory: "/Users/p/.claude", loginExpiresAt: null })); process.exit(0);` });
  const refused = await run("account-status", ["claude", other.home], other.env);
  assert.equal(refused.code, 1);
  assert.equal(refused.stderr, `account-status: claude reports the configuration folder /Users/p/.claude, not the home ${other.home}\n`);
  const contradicting = setup(t, { claude: `process.stdout.write(JSON.stringify({ loggedIn: true, configDirectory: process.env.CLAUDE_CONFIG_DIR, loginExpiresAt: null })); process.exit(1);` });
  assert.equal((await run("account-status", ["claude", contradicting.home], contradicting.env)).stderr,
    "account-status: claude auth status exited with 1 and loggedIn true\n");
});

// A42 (docs/spec/definitions.md#account-status): source names the authentication that covers the login of the home, or is null for
// the subscription login. The source of claude is the apiKeySource of an api key and else the authMethod that claude reports.
test("account-status of claude names the api key that covers the login, from apiKeySource", async (t) => {
  const { home, env } = setup(t, {
    claude: `process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "api_key", apiKeySource: "ANTHROPIC_API_KEY", configDirectory: process.env.CLAUDE_CONFIG_DIR, loginExpiresAt: null })); process.exit(0);`,
  });
  const reply = await run("account-status", ["claude", home], env);
  assert.equal(reply.code, 0, reply.stderr);
  assert.deepEqual(JSON.parse(reply.stdout), { login: true, source: "ANTHROPIC_API_KEY", until: null, usage: [] });
});

test("account-status of claude names the authentication method that covers the login when it is not the subscription login", async (t) => {
  const { home, env } = setup(t, {
    claude: `process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "oauth_token", configDirectory: process.env.CLAUDE_CONFIG_DIR, loginExpiresAt: null })); process.exit(0);`,
  });
  const reply = await run("account-status", ["claude", home], env);
  assert.equal(reply.code, 0, reply.stderr);
  assert.deepEqual(JSON.parse(reply.stdout), { login: true, source: "oauth_token", until: null, usage: [] });
});

test("account-status of claude refuses a status without authMethod, because it cannot tell the covering source", async (t) => {
  const { home, env } = setup(t, {
    claude: `process.stdout.write(JSON.stringify({ loggedIn: true, configDirectory: process.env.CLAUDE_CONFIG_DIR, loginExpiresAt: null })); process.exit(0);`,
  });
  const reply = await run("account-status", ["claude", home], env);
  assert.equal(reply.code, 1);
  assert.equal(reply.stderr, "account-status: claude auth status printed no authMethod\n");
});

test("account-status of codex reads the windows of account/rateLimits/read of the app server after initialize", async (t) => {
  const { root, home, env, calls } = setup(t);
  const messages = join(root, "messages.log");
  writeFileSync(join(root, "bin/codex"), readFileSync(join(root, "bin/codex"), "utf8").replace("process.exit(0);", `
if (args[0] === "login") process.exit(0);
const lines = require("node:readline").createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const message = JSON.parse(line);
  require("node:fs").appendFileSync(${JSON.stringify(messages)}, line + "\\n");
  if (message.id === 1) process.stdout.write(JSON.stringify({ id: 1, result: { codexHome: process.env.CODEX_HOME } }) + "\\n");
  if (message.id === 2) process.stdout.write(JSON.stringify({ id: 2, result: { rateLimits: {
    primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1795700000 },
    secondary: { usedPercent: 3, windowDurationMins: 10080, resetsAt: null } } } }) + "\\n");
});
lines.on("close", () => process.exit(0));`));
  const reply = await run("account-status", ["codex", home], env);
  assert.equal(reply.code, 0, reply.stderr);
  assert.deepEqual(JSON.parse(reply.stdout), { login: true, source: null, until: null, usage: [
    { label: "5시간", used: 12, resets: new Date(1795700000 * 1000).toISOString() }, { label: "7일", used: 3, resets: null },
  ] });
  assert.deepEqual(calls(), [["codex", home, "login", "status"], ["codex", home, "app-server"]]);
  assert.deepEqual(readFileSync(messages, "utf8").trim().split("\n").map((line) => JSON.parse(line).method), ["initialize", "initialized", "account/rateLimits/read"]);
});

test("account-status of a logged-out codex account prints no usage and starts no app server", async (t) => {
  const { home, env, calls } = setup(t, { codex: "process.exit(1);" });
  const reply = await run("account-status", ["codex", home], env);
  assert.deepEqual(JSON.parse(reply.stdout), { login: false, source: null, until: null, usage: [] });
  assert.deepEqual(calls(), [["codex", home, "login", "status"]]);
});

test("account-status ends with the error of a read of the rate limits that the app server refuses", async (t) => {
  const { home, env } = setup(t, { codex: `
if (args[0] === "login") process.exit(0);
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === 1) process.stdout.write(JSON.stringify({ id: 1, result: {} }) + "\\n");
  if (message.id === 2) process.stdout.write(JSON.stringify({ id: 2, error: { code: -32600, message: "codex account authentication required to read rate limits" } }) + "\\n");
}).on("close", () => process.exit(0));` });
  const reply = await run("account-status", ["codex", home], env);
  assert.equal(reply.code, 1);
  assert.equal(reply.stderr, "account-status: codex account/rateLimits/read: codex account authentication required to read rate limits\n");
});

test("account-login and account-logout run the documented commands in the home and end with the last error line of a failed cli", async (t) => {
  const { home, env, calls } = setup(t, { codex: `if (args[0] === "login") { process.stderr.write("opening the browser\\nlogin cancelled by the person\\n"); process.exit(1); } process.exit(0);` });
  const login = await run("account-login", ["codex", home], env);
  assert.equal(login.code, 1);
  assert.match(login.stderr, /account-login: codex login exited with 1: login cancelled by the person\n$/);
  assert.equal((await run("account-logout", ["codex", home], env)).code, 0);
  assert.equal((await run("account-logout", ["claude", home], env)).code, 0);
  assert.deepEqual(calls(), [["codex", home, "login"], ["codex", home, "logout"], ["claude", home, "auth", "logout"]]);
  assert.ok(!existsSync(join(home, "settings.json")), "a codex home receives no settings");
});

test("a signal that ends account-login ends the cli of the login first", async (t) => {
  const { home, env } = setup(t, { claude: `process.stderr.write("started " + process.pid + "\\n"); setInterval(() => {}, 1000);` });
  const child = spawn(program("account-login"), ["claude", home], { env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  // The cli prints its pid on its error output, which account-login passes on, when it starts.
  const started = new Promise((resolve) => child.stderr.on("data", (chunk) => {
    stderr += chunk;
    const pid = /started (\d+)\n/.exec(stderr);
    if (pid !== null) resolve(Number(pid[1]));
  }));
  const cli = await started;
  const closed = new Promise((resolve) => child.on("close", resolve));
  child.kill("SIGTERM");
  assert.equal(await closed, 1);
  assert.match(stderr, /account-login: claude auth login ended by the signal SIGTERM\n$/);
  assert.throws(() => process.kill(cli, 0), { code: "ESRCH" }, "the cli of the login has ended");
});

test("the account programs refuse arguments other than a kind and an absolute home", async (t) => {
  const { env } = setup(t);
  for (const args of [["gemini", "/a"], ["claude", "relative"], ["claude"], ["claude", "/a", "more"]]) {
    const reply = await run("account-status", args, env);
    assert.equal(reply.code, 1);
    assert.equal(reply.stderr, "account-status: the arguments must be <claude|codex> <absolute home>\n");
  }
});

test("the status line of a claude home writes rate_limits and runs the status line of the person with the same input", async (t) => {
  const { home, env } = setup(t);
  writeFileSync(join(home, "soksak-shared-settings.json"), JSON.stringify({ statusLine: { type: "command", command: "cat > \"$CLAUDE_CONFIG_DIR/seen.json\"; printf mine" } }));
  const input = JSON.stringify({ model: { id: "opus" }, rate_limits: { five_hour: { used_percentage: 7, resets_at: 1795700000 } } });
  const reply = await run("statusline", [], { ...env, CLAUDE_CONFIG_DIR: home }, input);
  assert.deepEqual(reply, { code: 0, stdout: "mine", stderr: "" });
  assert.deepEqual(JSON.parse(readFileSync(join(home, "soksak-usage.json"), "utf8")), { five_hour: { used_percentage: 7, resets_at: 1795700000 } });
  assert.equal(readFileSync(join(home, "seen.json"), "utf8"), input);
});
