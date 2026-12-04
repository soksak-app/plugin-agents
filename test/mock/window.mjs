// The mock window of an agent tab (docs/spec/sessions.md#mock): a replay of a recorded timeline plays the CLI and its terminal, the
// session program reads the mock home as the host runs it, and the tracker and the session commands of the plugin follow the tab as they
// do in a window. The conversation goes back and forth: the window replays the CLI up to the next line that the person types, the test
// types that line with agents.session.submit, and the window replays the answer of the CLI to it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createReplay } from "./replay.mjs";
import { createSessionTracker } from "../../ui/sessions/tracker.js";
import { answerSession, readSession, sessionMeta, submitSession } from "../../ui/sessions/commands.js";

const SESSION = fileURLToPath(new URL("../../bin/session.mjs", import.meta.url));
const runFile = promisify(execFile);

// The files of each app that tell the session of a process: the entry of a Claude Code process, or the thread locks that a Codex process
// holds open; holds names the paths that the mock process of a CLI without an entry by process holds.
const APPS = {
  "claude-code": { entry: /^home:sessions\/[0-9]+\.json$/u, holds: null },
  codex: { entry: /^home:thread-writer-locks\/[^/]+\.lock$/u, holds: /^home:(thread-writer-locks\/[^/]+\.lock|sessions\/.+\/rollout-[^/]+\.jsonl)$/u },
};

/**
 * Makes the mock window of the timeline. app is the app that the terminal reports, such as claude-code. shown tells whether the tab is the
 * shown tab of its card. viewer puts a tab of another plugin, the tab viewer, in the card of the tab: "shown" while it is the shown tab of the
 * card, "hidden" while it is not, and null without it. Returns {replay, tracker, grid(), row(), read(params), meta(), toPrompt(),
 * submit(text), answer(params), rest(), show(value), viewer(state), changes, close()}.
 */
export function createMockWindow(timeline, { app, shown = true, viewer = null } = {}) {
  const profile = APPS[app];
  const replay = createReplay(timeline, { app, holds: profile.holds });
  const runs = [];
  // The host runs the declared program; a cancel ends its process. The window counts the watches that ended at a change.
  let watched = 0;
  // The reads that the tracker started: each read of a tab starts with session locate or codex-locate.
  let reads = 0;
  let wake = null;
  const run = async (args, { signal } = {}) => {
    runs.push(args);
    if (args[0] === "locate" || args[0] === "codex-locate") {
      reads += 1;
      wake?.();
    }
    const { stdout } = await runFile(process.execPath, [SESSION, ...args], { maxBuffer: 1 << 21, signal });
    if (args[0] === "watch" || args[0] === "codex-watch") {
      watched += 1;
      wake?.();
    }
    return stdout;
  };
  // Waits until a watch has ended after the count before, or a read that a watch started began after the change, then until the reads
  // have ended; a change that no watch reports within the time fails the window, because the tracker would miss it in a real window too. The time is long enough for a busy machine
  // that runs the tests side by side, so only a change that no watch reports fails.
  const MISSED = 20000;
  async function caughtUp(before, readsAt, entry) {
    if (watched === before && reads === readsAt) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no watch reported the change ${entry.op} ${entry.path}`)), MISSED);
        wake = () => {
          clearTimeout(timer);
          wake = null;
          resolve();
        };
      });
    }
    // The tracker starts its reads right after the watch ends.
    await new Promise((resolve) => setImmediate(resolve));
    await tracker.settled();
  }
  let changes = 0;
  // The notices that the tracker gives, as the section adds them with core.notices.add.
  const notices = [];
  // The ends of the waits that the tracker reports, as the section closes their notices with core.notices.close.
  const answered = [];
  const tracker = createSessionTracker({ run, homes: async () => [replay.home], changed: () => { changes += 1; }, notify: (notice) => notices.push(notice), answered: (end) => answered.push(end) });
  // The entries that a watch reports: a change of the entry of a process, or of the session file of the followed session or of one of its
  // subagents. A file of a session that its process left, such as the session before a clear, is not followed any more.
  const reported = (entry) => {
    // The folder of the relayed input, which the first input of the relay makes in the home.
    if (entry.op === "mkdir" && entry.path === "home:soksak-sessions") return true;
    if (!["create", "append", "write", "truncate", "remove"].includes(entry.op)) return false;
    if (profile.entry.test(entry.path ?? "")) return true;
    if (!(entry.path ?? "").startsWith("home:")) return false;
    const path = `${replay.home}/${replay.map(entry.path.slice(5))}`;
    // The hooks and the status line input that the relay keeps for the followed session (docs/spec/sessions.md#relay).
    const session = tracker.row("tab")?.session;
    if (typeof session === "string" && [`${replay.home}/soksak-sessions/${session}/hooks.jsonl`, `${replay.home}/soksak-sessions/${session}/status.json`].includes(path)) return true;
    const file = tracker.row("tab")?.file;
    if (typeof file !== "string") return false;
    return path === file || (path.startsWith(`${file.slice(0, -6)}/subagents/`) && path.endsWith(".jsonl"));
  };
  let tabShown = shown;
  let viewerState = viewer;
  let expected = null;
  const grid = () => ({
    cards: [{
      id: "card",
      tabs: [
        { tab: "tab", active: tabShown, params: { session: "owned" }, program: replay.program },
        ...(viewerState === null ? [] : [{ tab: "viewer", active: viewerState === "shown", params: {}, program: null }]),
      ],
    }],
    groups: [],
  });

  // Applies the next entry; a change of the grid reaches the tracker as core.grid reaches the plugin, and the window waits for its reads.
  async function step() {
    const before = watched;
    const following = tracker.row("tab") !== null;
    const pid = replay.program?.pid ?? null;
    const entry = replay.next();
    const readsAt = reads;
    if (entry === null) return null;
    await replay.ready();
    // A report of the program, or the start or end of its process, changes what core.grid shows of the tab.
    if (entry.op === "program" || entry.op === "process" || (replay.program?.pid ?? null) !== pid) {
      tracker.sync(grid());
      await tracker.settled();
    } else if (following && reported(entry)) {
      await caughtUp(before, readsAt, entry);
    }
    return entry;
  }

  // The answer of the core commands that the session commands send: a submit must type the line that the recording typed next.
  const call = async (name, params) => {
    if (name === "core.session.submit") {
      if (params.session !== "owned") throw new Error(`submit to ${params.session}, not to the session of the tab`);
      if (params.text !== expected) throw new Error(`the person types ${JSON.stringify(expected)}, not ${JSON.stringify(params.text)}`);
      expected = null;
      return {};
    }
    if (name === "core.session.input") return {};
    throw new Error(`the mock window serves no ${name}`);
  };

  const window = {
    replay,
    tracker,
    runs,
    notices,
    answered,
    get changes() {
      return changes;
    },
    grid,
    show(value) {
      tabShown = value;
      tracker.sync(grid());
      return tracker.settled();
    },
    /** Shows, hides or closes (null) the tab viewer of another plugin in the card of the tab, as core.grid then reports it. */
    viewer(state) {
      viewerState = state;
      tracker.sync(grid());
      return tracker.settled();
    },
    row: () => tracker.row("tab"),
    read: (params = {}) => readSession(tracker, { tab: "tab", ...params }),
    meta: () => sessionMeta(tracker, { tab: "tab" }),
    /** Replays the CLI up to the next line that the person types and returns it, or null at the end of the timeline. */
    async toPrompt() {
      for (;;) {
        const entry = await step();
        if (entry === null) return null;
        if (entry.op === "step" && entry.step.type === "text") {
          expected = entry.step.text;
          return entry.step.text;
        }
      }
    },
    /** Types the line with agents.session.submit, then replays the CLI until it has taken the line and the next step of the person. */
    async submit(text) {
      await submitSession(call, grid(), { tab: "tab", text });
      for (;;) {
        const entry = await step();
        if (entry === null || entry.op === "idled" || (entry.op === "step" && entry.step.type !== "text" && entry.step.type !== "idle")) return entry;
      }
    },
    /** Types the line, then replays the CLI up to and including the first entry that test accepts. */
    async submitUntil(text, test) {
      await submitSession(call, grid(), { tab: "tab", text });
      for (;;) {
        const entry = await step();
        if (entry === null || test(entry)) return entry;
      }
    },
    answer: (params) => answerSession(call, grid(), { tab: "tab", ...params }),
    async rest() {
      while ((await step()) !== null);
    },
    close() {
      tracker.close();
      replay.remove();
    },
  };
  return window;
}
