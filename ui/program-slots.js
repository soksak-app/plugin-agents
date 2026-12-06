// The program runs of a surface within the limit of core (docs/spec/service.md#programs): core refuses the fifth open run of a surface,
// so a surface that starts more runs at once, such as the service that reads every agent tab of the window after a reload, holds each
// run over the limit until an open run ends.

/** The open runs that core allows a surface. */
export const RUNS_PER_SURFACE = 4;
/** The modes of the program session that stay open until a change: one run of each for each kind of agent, claude and codex. */
export const WATCH_MODES = new Set(["watch", "codex-watch"]);
export const WATCH_RUNS = 2;
/**
 * The places of the other runs, which end when their program has answered: the places that the watches leave, less one for a watch that
 * the service cancelled, such as at a change of its roots, whose program core counts until it has reaped it, while the next round of the
 * watch already runs; core sends no answer for a cancelled run, so the service cannot wait for that end.
 */
export const SHORT_RUNS = RUNS_PER_SURFACE - WATCH_RUNS - 1;

/** The purpose of each run of the service, by its program and its mode, for the status agents.programs. */
const PURPOSES = {
  "person-home": "read the home of the person, the first home of each kind",
  "session locate": "find the claude session of a process",
  "session read": "read a claude session file",
  "session watch": "wait for a change in the claude sessions of every root",
  "session relay": "read the events that the claude relay wrote",
  "session history": "list the past claude sessions",
  "session codex-locate": "find the codex session of a process",
  "session codex-watch": "wait for a change in the codex sessions of every root",
  "session codex-history": "list the past codex sessions",
  "home-prepare": "prepare an account home",
};
const purposeOf = (name, args) => PURPOSES[`${name} ${args?.[0]}`] ?? PURPOSES[name] ?? `run ${name}`;
/** The cancelled runs that the status keeps, the newest last. */
const CANCELLED_KEPT = 8;

/**
 * Wraps run(name, args, options), the program run of a surface, so at most limit runs are open at once: a run over the limit waits for the
 * end of an open run, in the order of the calls. A signal that aborts a waiting run takes it out of the queue and rejects it with the
 * reason of the signal, as an aborted run is rejected. observe, when given, is told each step of a run: observe("waiting" | "open" |
 * "ended", run, outcome), with run the same object for every step of one call.
 */
export function createProgramSlots(run, limit = RUNS_PER_SURFACE, observe = () => {}) {
  let open = 0;
  const waiting = [];

  function release() {
    open -= 1;
    const next = waiting.shift();
    if (next !== undefined) next();
  }

  return function runInSlot(name, args, options = {}) {
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(signal.reason);
    const call = { name, args };
    const started = () => {
      open += 1;
      observe("open", call);
      let result;
      try {
        result = Promise.resolve(run(name, args, options));
      } catch (error) {
        result = Promise.reject(error);
      }
      return result.then(
        (value) => { observe("ended", call, "answered"); return value; },
        (error) => { observe("ended", call, signal?.aborted ? "cancelled" : "refused"); throw error; },
      ).finally(release);
    };
    if (open < limit) return started();
    observe("waiting", call);
    return new Promise((resolve, reject) => {
      const take = () => {
        signal?.removeEventListener("abort", abort);
        started().then(resolve, reject);
      };
      const abort = () => {
        const index = waiting.indexOf(take);
        if (index >= 0) waiting.splice(index, 1);
        observe("ended", call, "cancelled");
        reject(signal.reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
      waiting.push(take);
    });
  };
}

/**
 * The program runs of the service: the watches of the sessions, at most one for each kind because one run watches every root of its kind,
 * run at once, and every other run waits for one of the SHORT_RUNS places. So the service holds at most RUNS_PER_SURFACE runs open,
 * a cancelled watch that core has not reaped yet included, and a run that ends when its program answers always finds a place when the open
 * short run ends, however many roots the watches follow.
 *
 * The returned run function also reads its state: state() is the value of the status agents.programs, the open runs with their place, the
 * runs that wait for a place in the order they will start, and the last cancelled runs, each with its program, its arguments, its purpose
 * and the time since when it is in that state; subscribe(listener) calls listener with each new state. now() gives the time.
 */
export function createServiceRuns(run, now = () => new Date().toISOString()) {
  const runs = new Map();
  const cancelled = [];
  const listeners = new Set();
  let next = 0;
  const entry = (call, place) => ({ id: (next += 1), program: call.name, args: [...(call.args ?? [])], purpose: purposeOf(call.name, call.args), place, state: "waiting", since: now() });
  const publish = () => { const value = state(); for (const listener of [...listeners]) listener(value); };
  const observe = (place) => (step, call, outcome) => {
    if (step === "ended") {
      const ended = runs.get(call);
      runs.delete(call);
      // Core sends no answer for a cancelled run and counts its program until it has reaped it (core docs/spec/native-surfaces.md#program-runs).
      if (ended !== undefined && outcome === "cancelled" && ended.state === "open") {
        cancelled.push({ ...ended, state: "cancelled", since: now(), openSince: ended.since });
        cancelled.splice(0, Math.max(0, cancelled.length - CANCELLED_KEPT));
      }
    } else {
      const known = runs.get(call) ?? entry(call, place);
      runs.set(call, { ...known, state: step, since: step === known.state ? known.since : now() });
    }
    publish();
  };
  const watches = createProgramSlots(run, Infinity, observe("watch"));
  const short = createProgramSlots(run, SHORT_RUNS, observe("short"));
  function state() {
    const all = [...runs.values()].sort((a, b) => a.id - b.id);
    return {
      limit: RUNS_PER_SURFACE,
      places: { watch: WATCH_RUNS, short: SHORT_RUNS, cancelled: RUNS_PER_SURFACE - WATCH_RUNS - SHORT_RUNS },
      open: all.filter((item) => item.state === "open"),
      waiting: all.filter((item) => item.state === "waiting"),
      cancelled: [...cancelled],
    };
  }
  const runService = (name, args, options) => (name === "session" && WATCH_MODES.has(args?.[0]) ? watches(name, args, options) : short(name, args, options));
  runService.state = state;
  runService.subscribe = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  return runService;
}
