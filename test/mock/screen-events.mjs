// The changes of the screen of a recorded terminal, as the window gives them to the write commands (followScreen of
// ui/sessions/commands.js): a replay calls changed() when a key moved its screen to the next screen of the recording, after the key, as
// the terminal tells the change of its screen once the program drew it; end(reason) ends every follow, as a tab that closes does.
export function screenEvents() {
  const followers = new Set();
  return {
    follow: (target, handlers) => {
      followers.add(handlers);
      return () => followers.delete(handlers);
    },
    changed: () => queueMicrotask(() => { for (const handlers of [...followers]) handlers.change(); }),
    end: (reason) => { for (const handlers of [...followers]) handlers.end(reason); },
    get following() {
      return followers.size;
    },
  };
}
