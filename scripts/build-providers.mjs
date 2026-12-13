// Derives ui/providers.js from accounts.providers of plugin.json, the one declaration of the custom providers (docs/spec/definitions.md#providers).
// The module is the table that the accounts read, so no second table is written by hand. Run `node scripts/build-providers.mjs` after a
// change of accounts.providers; the test providers-data.test.mjs fails while the committed module differs from the declaration.
import { readFileSync, writeFileSync } from "node:fs";

const OUTPUT = new URL("../ui/providers.js", import.meta.url);

// The module text for a manifest: one entry for each provider, in the order of the declaration, with its label, interface, base and, when
// the declaration has them, its models (the first mapping of a new account, A209).
export function providersModule(manifest) {
  const entries = manifest.accounts.providers.map(({ id, label, interface: cli, base, models }) => {
    const mapping = models === undefined ? "" : `, models: ${JSON.stringify(models)}`;
    return `  ${JSON.stringify(id)}: { label: ${JSON.stringify(label)}, interface: ${JSON.stringify(cli)}, base: ${JSON.stringify(base)}${mapping} },`;
  });
  return [
    "// Generated from accounts.providers of plugin.json by scripts/build-providers.mjs. Do not edit: change the declaration and run the script.",
    "export const PROVIDERS = {",
    ...entries,
    "};",
    "",
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
  writeFileSync(OUTPUT, providersModule(manifest));
}
