// The listing of the connected maker groups (A17-3, A72, docs/spec/makers.md#listing): the service of the plugin, which each window with a
// project runs whatever its layout, creates one driver with its view bridge (docs/spec/service.md). The rules of the records are those of
// makers-import.js and makers.js; the driver only reads the stored values, writes the planned ones and defines the roles.
import { parseGroups } from "./groups.js";
import { accountAddOf, parseAccountFolder, parseAccounts } from "./accounts.js";
import { parseDefinitions } from "./definition-records.js";
import { terminalPlugin } from "./definition-commands.js";
import { listGroup, storedChanges } from "./makers-import.js";
import { MAKERS_POINT, parseMakerGroup } from "./makers.js";

const KEY = "groups";
const DEFINITIONS = "definitions";
const ACCOUNTS = "accounts";
const ACCOUNT_FOLDER = "account-folder";
const WHERE = "agents.listing";

// Runs task while it holds the Web Lock of the project root (docs/spec/makers.md#listing). The lock manager grants the requests of every
// page of the origin in the order of the requests, so one listing of a project runs at a time; a failing task releases the lock.
export function withProjectListing(root, task) {
  return navigator.locks.request(`agents.listing:${root}`, task);
}

// A listing driver of one page. bridge is the view bridge of the page, reportError writes an error to the application log, dataFolder is the
// data folder of the plugin, accountsFolder the folder of the homes of its accounts (accountFolderOf) and root is the project root of the window.
export function createMakerListing({ bridge, reportError, dataFolder, accountsFolder, root, groupStatus }) {
  // The rules of the commands that the listing calls take the same values as the commands of the page.
  const api = { data: bridge.runtime.data, calls: bridge.calls, settings: bridge.runtime.settings, program: bridge.runtime.program, dataFolder };
  // The connected maker groups of agents.makers, read on load and on each change of core.contributions.
  let makers = [];

  // The stored values that a listing reads: the groups, the definitions, the accounts of the plugin and the folder of their homes.
  async function readStored() {
    const groups = parseGroups((await bridge.runtime.data.get(KEY)) ?? {});
    groupStatus.publish(groups);
    return {
      groups,
      definitions: parseDefinitions((await bridge.runtime.data.get(DEFINITIONS)) ?? {}),
      accounts: parseAccounts((await bridge.runtime.data.get(ACCOUNTS)) ?? []),
      accountFolder: parseAccountFolder((await bridge.runtime.data.get(ACCOUNT_FOLDER)) ?? null),
    };
  }

  // The home of the person, which a codex session of a maker folder gives to the commands that it runs (docs/spec/makers.md#listing): the
  // output of the declared program person-home, printenv HOME.
  async function personHomeOf() {
    const reply = await bridge.runtime.program.run("person-home", ["HOME"]);
    if (reply.code !== 0) throw new Error(`person-home exited with ${reply.code}: ${reply.stderr.trim()}`);
    if (reply.truncated.stdout || reply.truncated.stderr) throw new Error("person-home: output was truncated");
    const home = reply.stdout.replace(/\n$/, "");
    if (!home.startsWith("/") || home.includes("\n")) throw new Error(`person-home printed ${JSON.stringify(reply.stdout)}, not one absolute path`);
    return home;
  }

  // Lists one checked group under the lock of the project: the stored values are read after the lock is granted, and each changed key is
  // stored before the roles are defined.
  async function listEntry(entry, contributed) {
    let stored = await readStored();
    const personHome = contributed.clis.includes("codex") ? await personHomeOf() : null;
    const plan = async () => listGroup({ group: contributed, folder: entry.folder, personHome, stored, accountFolder: stored.accountFolder, plugin: await terminalPlugin(api), root, contributor: entry.plugin });
    let next = await plan();
    if (next.missing.length > 0) {
      for (const cli of next.missing) await bridge.calls.request("core.accounts.add", accountAddOf(cli));
      stored = await readStored();
      next = await plan();
      if (next.missing.length > 0) throw new Error(`accounts of the clis ${next.missing.join(", ")} are not defined after core.accounts.add`);
    }
    for (const key of storedChanges(stored, next)) await bridge.runtime.data.change(key, () => next[key]);
    groupStatus.publish(next.groups);
    // core.role.define of an equal definition writes nothing, so every listing defines the roles of the group (core docs/spec/agent-roles.md).
    for (const role of next.roles) await bridge.calls.request("core.role.define", role);
  }

  // Lists each connected group. A group whose check fails is marked invalid and reported; the other groups are still listed.
  async function listMakers() {
    for (const entry of makers) {
      let contributed;
      try {
        contributed = parseMakerGroup(await (await import(entry.module)).group(), entry.item.id);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        entry.fail(text);
        reportError(WHERE, `maker group ${entry.item.id} is invalid: ${text}`);
        continue;
      }
      try {
        await withProjectListing(root, () => listEntry(entry, contributed));
      } catch (error) {
        reportError(WHERE, `maker group ${entry.item.id} could not be listed: ${error?.message ?? error}`);
      }
    }
  }

  async function reloadMakers() {
    try {
      makers = await bridge.contributions(MAKERS_POINT);
    } catch (error) {
      reportError(WHERE, `maker groups could not be read: ${error?.message ?? error}`);
      return;
    }
    await listMakers();
  }

  return {
    // Stores the folder of the homes of the accounts, watches core.contributions and lists the connected groups once. The folder is stored
    // before any listing reads it (docs/spec/definitions.md#keys); a refusal is reported.
    async start() {
      try {
        const folder = accountsFolder;
        if (parseAccountFolder((await bridge.runtime.data.get(ACCOUNT_FOLDER)) ?? null) !== folder) await bridge.runtime.data.change(ACCOUNT_FOLDER, () => folder);
      } catch (error) {
        reportError(WHERE, `account-folder could not be stored: ${error?.message ?? error}`);
      }
      bridge.runtime.status.watch("core.contributions", () => { reloadMakers(); });
      await reloadMakers();
    },
  };
}
