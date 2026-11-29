// Installs the plugins of the window check into a disposable configuration directory through sok (A78, makefile target check-app):
// the maker fixture of this folder, agents, terminal and the sidecar that terminal needs. The releases are written as the package tools
// write them: the fixture and agents as `pnpm pack` releases, the sidecar as an `npm pack` release (installation.md#plugin-release,
// installation.md#sidecar-release). The registry is a local folder that `sok registry build` checks and writes as index.json, and
// `sok registry use` sets it, so `sok plugin install` reads the releases of this check and no network.
// Usage: node e2e/fixtures/install.mjs --sok <sok> --config-dir <dir> --work <dir> --agents <tgz> --terminal <tgz> --sidecar <tgz>
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { startGithubStub } from "@soksak/kit/github-stub";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "maker");

const { values } = parseArgs({
  options: {
    sok: { type: "string" },
    "config-dir": { type: "string" },
    work: { type: "string" },
    agents: { type: "string" },
    terminal: { type: "string" },
    sidecar: { type: "string" },
  },
});
for (const name of ["sok", "config-dir", "work", "agents", "terminal", "sidecar"]) {
  if (!values[name]) throw new Error(`install.mjs: --${name} is required`);
}
const SOK = resolve(values.sok);
const CONFIG = resolve(values["config-dir"]);
const WORK = resolve(values.work);
const PLATFORM = `${process.platform}-${process.arch}`;

/** Runs sok with the configuration directory of the check; a failing command throws with its output. */
function sok(...args) {
  return execFileSync(SOK, ["--config-dir", CONFIG, ...args], { encoding: "utf8" });
}

/** Runs sok with the environment variables env and resolves with its output; a failing command rejects with its error output. */
function sokWith(args, env) {
  return new Promise((resolvePromise, reject) => {
    execFile(SOK, ["--config-dir", CONFIG, ...args], { encoding: "utf8", env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      if (error) reject(new Error(`sok ${args.join(" ")} failed: ${stderr || error.message}`));
      else resolvePromise(stdout);
    });
  });
}

/** The text of one entry of a gzip tar release, read without extraction. */
const entryOf = (release, path) => execFileSync("tar", ["-xzOf", release, `package/${path}`], { encoding: "utf8" });

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Packs the fixture folder as a `pnpm pack` release: its files sit under package/ in the release. */
function packFixture() {
  const staging = join(WORK, "fixture-staging");
  rmSync(staging, { recursive: true, force: true });
  const package_ = join(staging, "package");
  mkdirSync(join(package_, "plugin", "agents"), { recursive: true });
  for (const file of ["plugin.json", "package.json", "maker.js"]) copyFileSync(join(FIXTURE, file), join(package_, file));
  copyFileSync(join(FIXTURE, "plugin", "agents", "expert.md"), join(package_, "plugin", "agents", "expert.md"));
  const release = join(WORK, "maker-fixture-0.0.1.tgz");
  execFileSync("tar", ["-czf", release, "-C", staging, "package"]);
  return release;
}

/** The registry entry of a plugin release: the plugin entry of index.json with its one version. */
function pluginEntry(release, sidecarNames, updated) {
  const pkg = JSON.parse(entryOf(release, "package.json"));
  const manifest = JSON.parse(entryOf(release, "plugin.json"));
  const sidecars = {};
  const plugins = {};
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (sidecarNames.has(name)) sidecars[name] = range;
    else plugins[name] = range;
  }
  return {
    id: manifest.id,
    package: pkg.name,
    name: manifest.name,
    description: manifest.description,
    license: pkg.license ?? "MIT",
    repository: pkg.repository?.url ?? "https://github.com/soksak-app/plugin-agents",
    maker: manifest.maker ?? null,
    categories: manifest.categories ?? [],
    updated,
    versions: [{
      version: pkg.version,
      release: { url: `file://${release}`, sha256: sha256(release) },
      engines: pkg.engines,
      sidecars,
      plugins,
    }],
  };
}

/** The registry entry of the sidecar release, under the file name that names the sidecar. */
function sidecarEntry(release) {
  const pkg = JSON.parse(entryOf(release, "package.json"));
  return {
    file: pkg.name.replace(/^@soksak\/sidecar-/, ""),
    entry: {
      name: pkg.name,
      repository: pkg.repository?.url ?? "https://github.com/soksak-app/core",
      versions: [{ version: pkg.version, protocol: 1, releases: { [PLATFORM]: { url: `file://${release}`, sha256: sha256(release) } } }],
    },
  };
}

rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
mkdirSync(CONFIG, { recursive: true });
const registry = join(WORK, "registry");
mkdirSync(join(registry, "plugins"), { recursive: true });
mkdirSync(join(registry, "sidecars"), { recursive: true });

const updated = new Date().toISOString().slice(0, 10);
const sidecar = sidecarEntry(resolve(values.sidecar));
const sidecarNames = new Set([sidecar.entry.name]);
const releases = { "maker-fixture": packFixture(), agents: resolve(values.agents), terminal: resolve(values.terminal) };
for (const [id, release] of Object.entries(releases)) {
  const entry = pluginEntry(release, sidecarNames, updated);
  if (entry.id !== id) throw new Error(`install.mjs: the release ${release} names the plugin ${entry.id}, not ${id}`);
  writeFileSync(join(registry, "plugins", `${id}.json`), `${JSON.stringify(entry, null, 2)}\n`);
}
writeFileSync(join(registry, "sidecars", `${sidecar.file}.json`), `${JSON.stringify(sidecar.entry, null, 2)}\n`);

// The registry build reads the download counts of the listed releases from the GitHub releases API. The check serves that API locally
// from the release files of this check (kit github-stub), so the build reads no network: SOK_GITHUB_API names the local server.
const github = join(WORK, "github");
mkdirSync(join(github, "releases"), { recursive: true });
for (const release of [...Object.values(releases), resolve(values.sidecar)]) copyFileSync(release, join(github, "releases", basename(release)));
const stub = await startGithubStub(github);
try {
  await sokWith(["registry", "build", registry], { SOK_GITHUB_API: stub.address });
} finally {
  await stub.close();
}
sok("registry", "use", join(registry, "index.json"));
// Each plugin is installed by name: terminal brings its sidecar, agents is the plugin the fixture depends on, and the fixture follows.
sok("plugin", "install", "terminal");
sok("plugin", "install", "agents");
sok("plugin", "install", "maker-fixture");
if (!existsSync(join(CONFIG, "plugins"))) throw new Error(`install.mjs: sok installed no plugin folder in ${CONFIG}`);
const listed = readdirSync(join(CONFIG, "plugins")).sort();
process.stdout.write(`install.mjs: ${listed.join(", ")} installed in ${CONFIG}\n`);
