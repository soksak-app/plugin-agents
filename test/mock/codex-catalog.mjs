// A codex of a test: a program `codex` in <root>/codex-bin that prints the catalog for `codex debug models --bundled`, or exits 2 for the
// catalog null as a codex without that command does. Returns the folder of the program, for the start of PATH.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function fakeCodex(root, catalog) {
  const folder = join(root, "codex-bin");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "catalog.json"), JSON.stringify(catalog));
  writeFileSync(join(folder, "codex"), `#!/bin/sh
[ "$*" = "debug models --bundled" ] || { echo "unknown command" >&2; exit 2; }
${catalog === null ? 'echo "unrecognized subcommand" >&2; exit 2' : `cat '${join(folder, "catalog.json")}'`}
`);
  chmodSync(join(folder, "codex"), 0o755);
  return folder;
}
