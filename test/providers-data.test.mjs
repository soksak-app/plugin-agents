// The provider table that the agents plugin stores as plugin data (docs/spec/definitions.md#providers): plugin.json declares the providers
// once, ui/providers.js is derived from that declaration, and the stored value holds only the id and the interface of each provider, so the
// clubhouse room can read the interface of an account's provider. No key is ever stored here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PROVIDERS, storedProviders } from "../ui/accounts.js";
import { providersModule } from "../scripts/build-providers.mjs";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));

test("plugin.json declares the plugin data key providers, which starts as an empty list", () => {
  assert.deepEqual(manifest.data.providers, { schema: { type: "array" }, default: [], scope: "plugin" });
});

test("the stored providers hold the id and the interface of each declared provider, in plugin.json order, and no other member", () => {
  assert.deepEqual(
    storedProviders(),
    manifest.accounts.providers.map(({ id, interface: cli }) => ({ id, interface: cli })),
  );
});

test("the provider table of the accounts is the one plugin.json declares", () => {
  assert.deepEqual(Object.keys(PROVIDERS), manifest.accounts.providers.map((provider) => provider.id));
});

test("ui/providers.js is the module that plugin.json derives, so it is never a hand copy", () => {
  assert.equal(readFileSync(new URL("../ui/providers.js", import.meta.url), "utf8"), providersModule(manifest));
});
