// Runs the window checks of e2e one file at a time, each with a disposable HOME folder of its own under the work folder. The checks
// refuse the HOME of the user, and two checks need different shell profiles: the account source check (A42) exports a placeholder
// key, and the account status check (A43) has a PATH without claude, so one HOME folder cannot serve both. A file runs in its own
// `node --test` process, so the HOME and the profile of one file never reach another file.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** The shell profile of each check file that needs one; every other check file gets an empty profile. */
export const HOME_PROFILES = {
  "account-source.test.mjs": "export ANTHROPIC_API_KEY=placeholder-not-a-credential\n",
  "account-status-error.test.mjs": "export PATH=/usr/bin:/bin:/usr/sbin:/sbin\n",
};

const E2E = fileURLToPath(new URL("../e2e/", import.meta.url));

/** The window check files of the folder, sorted by name. */
export function checkFiles(e2eDir) {
  return readdirSync(e2eDir).filter((name) => name.endsWith(".test.mjs")).sort();
}

/** The HOME folder of each check file: one folder per file, named by the file, under `<work>/home`. */
export function checkHomes(work, files) {
  return new Map(files.map((file) => [file, join(work, "home", basename(file, ".test.mjs"))]));
}

function main() {
  const { values } = parseArgs({ options: { work: { type: "string" }, "config-dir": { type: "string" } } });
  if (values.work === undefined || values["config-dir"] === undefined) {
    throw new Error("check-app-run requires --work and --config-dir");
  }
  const files = checkFiles(E2E);
  const homes = checkHomes(values.work, files);
  let failed = 0;
  for (const file of files) {
    const home = homes.get(file);
    if (home === userInfo().homedir) throw new Error(`${file} would run with the home folder of the user`);
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, ".zshrc"), HOME_PROFILES[file] ?? "");
    process.stdout.write(`running ${file} with HOME ${home}\n`);
    const run = spawnSync(process.execPath, ["--test", "--test-timeout=300000", join(E2E, file)], {
      stdio: "inherit",
      env: { ...process.env, HOME: home, SOKSAK_CONFIG_DIR: values["config-dir"] },
    });
    if (run.status === 0) process.stdout.write(`passed ${file}\n`);
    else {
      failed += 1;
      process.stdout.write(`failed ${file}\n`);
    }
  }
  if (failed > 0) {
    process.stderr.write(`check-app-run: ${failed} of ${files.length} files failed\n`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
