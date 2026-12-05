#!/usr/bin/env node
// A CLI for the checks of the traces of a recording (record-traces.test.mjs): it leaves in the home of the person (HOME) the traces of a
// project that Claude Code and Codex leave, an entry of the folder in ~/.claude.json, a folder of its sessions in ~/.claude/projects, a
// folder of its tasks under /tmp and the trust of the folder in ~/.codex/config.toml, then draws a prompt and echoes the keys. The
// argument question draws a question that no answer of the scenario knows, so the recording stops; a line /exit ends it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const project = realpathSync(process.cwd());
const slug = project.replaceAll(/[^A-Za-z0-9]/gu, "-");
const home = homedir();
const config = join(home, ".claude.json");
const state = existsSync(config) ? JSON.parse(readFileSync(config, "utf8")) : {};
state.projects = { ...state.projects, [project]: { allowedTools: [], hasTrustDialogAccepted: true } };
writeFileSync(config, JSON.stringify(state, null, 2));
mkdirSync(join(home, ".claude", "projects", slug), { recursive: true });
writeFileSync(join(home, ".claude", "projects", slug, "session.jsonl"), "{}\n");
mkdirSync(join("/tmp", `claude-${process.getuid()}`, slug, "tasks"), { recursive: true });
mkdirSync(join(home, ".codex"), { recursive: true });
appendFileSync(join(home, ".codex", "config.toml"), `\n[projects.${JSON.stringify(project)}]\ntrust_level = "trusted"\n`);

if (process.argv[2] === "question") process.stdout.write("Do you trust the files of this folder?\r\nEnter to confirm · Esc to cancel\r\n");
let line = "";
process.stdout.write("> ");
process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
  for (const key of chunk.toString("utf8")) {
    if (key !== "\r") {
      line += key;
      process.stdout.write(key);
      continue;
    }
    if (line === "/exit") process.exit(0);
    line = "";
    process.stdout.write("\r\n> ");
  }
});
