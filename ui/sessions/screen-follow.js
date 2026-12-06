// The follow of the screen of the session of a tab that the write commands wait on (docs/spec/sessions.md#screen-waits): followScreen of
// ui/sessions/commands.js reads the screen after each change that this follow tells, so no command reads a screen at an interval.

/**
 * Creates the follow over the values of the window: grid() is the last core.grid, watchStatus(name, surface, fn) follows a status of a
 * surface and returns its stop with ready, and watchSession(session, fn) is runtime.session.watch of core, which tells each change of the
 * screen of an owned session, or null when the core of the window has none. Returns {follow(target, {change, end}), grid(value),
 * sessions(value)}: follow tells change() after each change of the screen of target, program(state) after each change of the program state
 * of the tab (idle, working or blocked), and end(reason) when its tab closes, its program is no longer the agent that it ran, its
 * session ends, or the terminal of the tab reports a sidecar error of its surface; grid and sessions take each new value of core.grid and
 * core.sessions. follow is refused for an owned session while the core of the window has no runtime.session.watch, because then no event tells a change of its
 * screen, so a command that types keys into it is refused before its first key.
 */
export function createScreenFollow({ grid, watchStatus, watchSession }) {
  const gridListeners = new Set();
  const sessionsListeners = new Set();
  const entryOf = (value, tab) => {
    for (const card of value?.cards ?? []) for (const entry of card.tabs ?? []) if (entry.tab === tab) return entry;
    return undefined;
  };
  return {
    follow(target, { change, end, program = () => {} }) {
      const { tab } = target;
      if (target.session !== undefined && typeof watchSession !== "function") {
        throw new Error(`the core of this window tells no change of the screen of the owned session of tab ${tab} (runtime.session.watch); type into the tab`);
      }
      const app = entryOf(grid(), tab)?.program?.app ?? null;
      let state = entryOf(grid(), tab)?.program?.state ?? null;
      const stops = [];
      const onGrid = (value) => {
        const entry = entryOf(value, tab);
        if (entry === undefined) end(`tab ${tab} closed`);
        else if ((entry.program?.app ?? null) !== app) end(`the agent of tab ${tab} ended`);
        else if (target.session !== undefined && (entry.program?.state ?? null) !== state) {
          // An owned session gives its program state in core.grid.
          state = entry.program?.state ?? null;
          program(state);
        }
      };
      gridListeners.add(onGrid);
      stops.push(() => gridListeners.delete(onGrid));
      const refused = (what) => (error) => end(`${what} of tab ${tab} cannot be followed: ${error?.message ?? error}`);
      if (target.surface !== undefined) {
        const plugin = entryOf(grid(), tab)?.plugin;
        const screen = watchStatus(`${plugin}.screen`, target.surface, () => change());
        screen.ready?.catch(refused(`${plugin}.screen`));
        // A sidecar error of the surface (terminal.session.sidecarError) means that the sidecar refused a message of the host: it draws no
        // frame of the surface and tells no change of its screen any more, so a wait on the screen would never end.
        const session = watchStatus(`${plugin}.session`, target.surface, (value) => {
          if (value?.exited === true) end(`the session of tab ${tab} ended`);
          else if (typeof value?.sidecarError === "string" && value.sidecarError !== "") {
            end(`the terminal of tab ${tab} reports the sidecar error ${value.sidecarError}; reload the tab`);
          }
        });
        session.ready?.catch(refused(`${plugin}.session`));
        // The program state of the surface is a status apart from its screen, so it can arrive before or after a draw that the program made
        // after its report; a wait that needs both reads the screen again after the report.
        const states = watchStatus(`${plugin}.program-state`, target.surface, (value) => {
          const next = value?.state ?? null;
          if (next === state) return;
          state = next;
          program(state);
        });
        states.ready?.catch(refused(`${plugin}.program-state`));
        stops.push(screen, session, states);
      } else {
        const onSessions = (value) => { if (Array.isArray(value) && !value.some((entry) => entry?.session === target.session)) end(`the session of tab ${tab} ended`); };
        sessionsListeners.add(onSessions);
        stops.push(() => sessionsListeners.delete(onSessions));
        const screen = watchSession(target.session, () => change());
        screen.ready?.catch(refused(`the screen of session ${target.session}`));
        stops.push(screen);
      }
      return () => { for (const stop of stops) stop(); };
    },
    grid(value) {
      for (const listener of [...gridListeners]) listener(value);
    },
    sessions(value) {
      for (const listener of [...sessionsListeners]) listener(value);
    },
  };
}
