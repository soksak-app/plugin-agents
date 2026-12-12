// Checks the custom providers of the agent accounts (A190, docs/spec/definitions.md#providers): plugin.json declares mesh-claude and
// mesh-codex, an account of a custom provider runs the CLI of its interface against the base of the provider with the key of the account in
// the environment, and its model mapping becomes the variables or the config of that CLI. The keys are fake.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PROVIDERS, accountEnvOf, interfaceOf, parseAccounts } from "../ui/accounts.js";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const FAKE = "fake-key-0000";

test("plugin.json declares the custom providers mesh-claude and mesh-codex, and the table of the plugin is the same", () => {
  const base = "https://ai-mesh.24x365.online";
  assert.deepEqual(manifest.accounts.providers.map(({ id, interface: cli, base: address }) => ({ id, interface: cli, base: address })), [
    { id: "mesh-claude", interface: "claude", base },
    { id: "mesh-codex", interface: "codex", base },
  ]);
  assert.deepEqual(Object.keys(PROVIDERS), ["mesh-claude", "mesh-codex"]);
  for (const provider of manifest.accounts.providers) assert.equal(PROVIDERS[provider.id].base, provider.base);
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
