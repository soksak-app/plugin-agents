// The program runs of a surface within the limit of core (docs/spec/service.md#programs): core refuses the fifth open run of a surface,
// so a surface that starts more runs at once, such as the service that reads every agent tab of the window after a reload, holds each
// run over the limit until an open run ends.

/** The open runs that core allows a surface. */
export const RUNS_PER_SURFACE = 4;

/**
 * Wraps run(name, args, options), the program run of a surface, so at most limit runs are open at once: a run over the limit waits for the
 * end of an open run, in the order of the calls. A signal that aborts a waiting run takes it out of the queue and rejects it with the
 * reason of the signal, as an aborted run is rejected.
 */
export function createProgramSlots(run, limit = RUNS_PER_SURFACE) {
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
    const started = () => {
      open += 1;
      let result;
      try {
        result = Promise.resolve(run(name, args, options));
      } catch (error) {
        result = Promise.reject(error);
      }
      return result.finally(release);
    };
    if (open < limit) return started();
    return new Promise((resolve, reject) => {
      const take = () => {
        signal?.removeEventListener("abort", abort);
        started().then(resolve, reject);
      };
      const abort = () => {
        const index = waiting.indexOf(take);
        if (index >= 0) waiting.splice(index, 1);
        reject(signal.reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
      waiting.push(take);
    });
  };
}
