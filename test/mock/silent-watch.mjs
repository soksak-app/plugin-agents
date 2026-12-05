// Loaded before a program with --import: the watchers of node:fs report nothing, as the watchers of a loaded machine report nothing of a
// change made before they start. A watcher keeps the program running as a watcher of the system does, so a program that this runs finds a
// change only by the times of its files.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

fs.watch = () => {
  const held = setInterval(() => {}, 1 << 30);
  return Object.assign(new EventEmitter(), { close() { clearInterval(held); }, ref() { held.ref(); return this; }, unref() { held.unref(); return this; } });
};
syncBuiltinESMExports();
