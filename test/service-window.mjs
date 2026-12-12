// The window of the service of agents (docs/spec/service.md): the page ui/service.js runs in the test host of @soksak/plugin-api with the
// start values of a service, as each window runs it whatever its layout. The program session is the real bin/session.mjs on a mock home, and
// person-home prints that home. A run of session watch is the real program too; the window ends it while it delivers a change and when it
// closes.
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { openView, serviceStart } from "@soksak/plugin-api/testing";

const ROOT = new URL("../", import.meta.url);
const SESSION = fileURLToPath(new URL("bin/session.mjs", ROOT));
const manifest = JSON.parse(readFileSync(new URL("plugin.json", ROOT), "utf8"));
const runFile = promisify(execFile);
export const PROJECT = { id: "p1", root: "/projects/p1" };
const reply = (code, stdout, stderr = "") => ({ code, stdout, stderr, truncated: { stdout: false, stderr: false } });

/**
 * Opens the page of a view of agents with the host fixtures of the window: start is the start values of the view, page its path, and extra
 * the fixtures that the test adds or replaces, such as statuses and commands. Returns {view, page, home, close()}.
 */
export async function openAgentsView({ start, page, extra = {} }) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-service-")));
  const watches = new Set();
  const ended = new Set();
  // The test host delivers a change or an event of the window only after every run of the view has ended, and a watch runs until a change
  // of the homes, so while the window delivers one it ends each watch, and the watches that the tracker starts again, until it is delivered.
  const endingWatches = async (work) => {
    let done = false;
    const delivered = work.finally(() => { done = true; });
    while (!done) {
      for (const child of watches) if (!ended.has(child)) { ended.add(child); child.kill(); }
      await Promise.race([delivered.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 20))]);
    }
    return delivered;
  };
  const session = async (args) => {
    if (args[0] === "watch" || args[0] === "codex-watch") {
      // A watch runs until a change of the homes; the window ends it when it closes.
      const child = spawn(process.execPath, [SESSION, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      watches.add(child);
      let stdout = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      // A watch that the window ended exits as a watch that ends: the tracker reads its tabs again and watches anew.
      return new Promise((resolve) => child.on("close", (code) => { watches.delete(child); resolve(reply(ended.delete(child) ? 0 : code ?? 1, stdout)); }));
    }
    try {
      const { stdout } = await runFile(process.execPath, [SESSION, ...args], { maxBuffer: 1 << 21 });
      return reply(0, stdout);
    } catch (error) {
      return reply(error.code ?? 1, error.stdout ?? "", error.stderr ?? String(error));
    }
  };
  const fixtures = {
    declarations: manifest.exposes,
    contributions: [],
    project: start.project,
    data: manifest.data,
    settings: { terminalPlugin: "terminal" },
    surfaces: [],
    statuses: {},
    // The replies of the exposure requests of statusOf are read from the calls of the view.
    native: { exposureReply: async () => null },
    ...extra,
    commands: { "core.notices.add": async () => ({ id: "n1" }), "core.notices.close": async () => ({}), ...extra.commands },
    programs: { "person-home": async () => reply(0, `${home}\n`), session, ...extra.programs },
  };
  // The host gives each view the data folder of the plugin and the folder of its account homes in the shared root
  // (core docs/spec/native-surfaces.md#view-surfaces).
  const values = { ...start, dataFolder: join(home, "plugin-data", "agents"), accountsFolder: join(home, "Library", "Application Support", "soksak", "accounts", "agents") };
  const html = readFileSync(new URL(page, ROOT), "utf8");
  const view = await openView("agents", { start: values, declarations: manifest.exposes, host: fixtures, root: ROOT, page, html });
  // The page module is the module script of the page.
  const script = /<script type="module" src="([^"]+)"><\/script>/u.exec(html)[1];
  const loaded = await view.load(new URL(script, new URL(page, ROOT)));
  for (const step of Object.keys(view.change ?? {})) {
    const deliver = view.change[step];
    view.change[step] = (...args) => endingWatches(deliver(...args));
  }
  const push = view.push;
  view.push = (...args) => endingWatches(push(...args));
  return {
    view,
    page: loaded,
    home,
    async close() {
      // A tracker starts the next watch when one ends, until the tabs of its kind leave, so the window ends each watch until the runs settle.
      let done = false;
      const settled = view.settled().then(() => { done = true; });
      while (!done) {
        for (const child of watches) child.kill();
        await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 20))]);
      }
      await view.close();
      // A watch that the tracker started after the runs settled ends with the window too, as the host ends the programs of a closed view.
      for (const child of watches) child.kill();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

/** Opens the service of agents in the window main of the project. */
export const openService = (extra) => openAgentsView({ start: serviceStart("agents", { project: PROJECT }), page: "ui/service.html", extra });

/**
 * The value of the status name of the page of view: the host forwards status.get as an exposure request, and the page answers it with
 * exposureReply (core docs/spec/exposure.md#relay).
 */
let requests = 0;
export async function statusOf(view, name) {
  const id = `status-${++requests}`;
  await view.push("exposure-request", { id, method: "status.get", params: { name } });
  for (let turn = 0; turn < 200; turn += 1) {
    const found = view.calls.find(({ command, params }) => command === "runtime.native.call" && params.name === "exposureReply" && params.payload.id === id);
    if (found !== undefined) {
      if (found.params.payload.error !== undefined) throw new Error(found.params.payload.error.message ?? JSON.stringify(found.params.payload.error));
      return found.params.payload.result;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`the page did not answer status.get ${name}`);
}
