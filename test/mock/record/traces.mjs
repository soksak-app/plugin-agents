// The traces that a recording leaves outside its timeline, by the path of its project folder: the folder itself, the entry of that path in
// the projects of ~/.claude.json, the folder of its sessions in ~/.claude/projects, the folder of its background tasks under /tmp, and the
// trust of the folder in ~/.codex/config.toml. record.mjs removes them when it ends, also when it stops or fails, so a recording leaves
// no project of its own in the homes of the person. Nothing else of those files is changed: an entry is removed only under the key of the
// path of the project.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The name that Claude Code gives the folder of a path, such as its folder in ~/.claude/projects: each other character than a letter or a digit as -. */
export const slugOf = (path) => path.replaceAll(/[^A-Za-z0-9]/gu, "-");

// Writes the text that change(text) makes of the file, through a file beside it that replaces it, and only while the file still holds the
// text that change read: a CLI of the person that writes the file at the same time keeps its write, and the change is made again on it.
function rewrite(path, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (!existsSync(path)) return;
    const text = readFileSync(path, "utf8");
    const next = change(text);
    if (next === null) return;
    const temporary = `${path}.${process.pid}.traces`;
    writeFileSync(temporary, next);
    if (readFileSync(path, "utf8") !== text) {
      rmSync(temporary, { force: true });
      continue;
    }
    renameSync(temporary, path);
    return;
  }
  throw new Error(`${path} changed at each of 5 reads; the entry of the recording is left in it`);
}

// The projects of ~/.claude.json without the key of the project, or null when it has none.
function withoutClaudeProject(text, project) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return null;
  }
  if (config?.projects === undefined || !Object.hasOwn(config.projects, project)) return null;
  // Claude Code writes the file as JSON with two spaces; a file that another writer formatted otherwise is not written again in this form.
  const end = text.endsWith("\n") ? "\n" : "";
  if (`${JSON.stringify(config, null, 2)}${end}` !== text) throw new Error(`${project} is left in ~/.claude.json, whose form is not the JSON of Claude Code`);
  delete config.projects[project];
  return `${JSON.stringify(config, null, 2)}${end}`;
}

// ~/.codex/config.toml without the table [projects."<project>"], or null when it has none.
function withoutCodexProject(text, project) {
  const header = `[projects.${JSON.stringify(project)}]`;
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === header);
  if (start === -1) return null;
  // The table runs to the next table; the empty line before that one stays as the end of the table before the removed one.
  let end = start + 1;
  while (end < lines.length && !lines[end].trim().startsWith("[")) end += 1;
  const next = [...lines.slice(0, start), ...lines.slice(end)];
  return next.join("\n");
}

/** Removes the traces of the recording of the project folder project in the home of the person, person (the home folder), for the user uid. */
export function removeTraces({ project, person, uid }) {
  const slug = slugOf(project);
  rmSync(project, { recursive: true, force: true });
  rewrite(join(person, ".claude.json"), (text) => withoutClaudeProject(text, project));
  rmSync(join(person, ".claude", "projects", slug), { recursive: true, force: true });
  rmSync(join("/tmp", `claude-${uid}`, slug), { recursive: true, force: true });
  rewrite(join(person, ".codex", "config.toml"), (text) => withoutCodexProject(text, project));
}
