// The command agents.session.relay (docs/spec/sessions.md#relay): reads, installs or removes the relay in the claude home of the person
// with the program relay-install. The home of an account gets the relay when its login copies the settings; the home of the person belongs
// to the person, so an install or a removal changes it only with confirm true, which the relay dialog sends after the person pressed its
// button, and which an agent sends only after it asked the person.

export const RELAY_ACTIONS = ["state", "install", "remove"];

/**
 * Runs the action in the home with run(name, args), which resolves to the result of a declared program, and returns {home, installed}.
 * install and remove without confirm true are refused before the program runs.
 */
export async function relayAction(run, home, { action, confirm } = {}) {
  if (!RELAY_ACTIONS.includes(action)) throw new Error(`action must be one of ${RELAY_ACTIONS.join(", ")}`);
  if (typeof home !== "string" || !home.startsWith("/")) throw new Error("the claude home of the person is not known");
  if (confirm !== undefined && typeof confirm !== "boolean") throw new Error("confirm must be a boolean");
  if (action !== "state" && confirm !== true) {
    throw new Error(`${action} changes the settings of the person in ${home}/settings.json; ask the person, then run it again with confirm true, or open the dialog with agents.session.relay.open`);
  }
  const result = await run("relay-install", [action, home]);
  if (result.code !== 0) throw new Error(`relay-install ${action} exited with ${result.code}: ${result.stderr.trim()}`);
  const value = JSON.parse(result.stdout);
  if (typeof value?.installed !== "boolean") throw new Error(`relay-install ${action} printed no installed value`);
  return { home, installed: value.installed };
}
