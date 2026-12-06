#!/usr/bin/env node
// Cuts the screen rows of a question out of the terminal log of a recording (docs/spec/sessions.md#mock) and cleans them for the repository:
//   node test/mock/record/screen.mjs [--cells] <timeline.jsonl.screen> <shown> <kept> [<bytes>] > test/mock/screens/<name>.json
// record.mjs writes what the CLI drew to <timeline>.screen. The log is played in a terminal of the size of the recording, 120 columns and
// 40 rows, and the rows are the last screen that matches the pattern shown before the answer of the recorder changes it; with bytes,
// they are the screen after the first bytes of the log, such as the screen that the program shows before a key of the recording changes it,
// and the screen must match shown. The project folder
// becomes {project-path}, and each row that does not match the pattern kept, such as the output of the hooks of the person, the plan of the
// account and the text of the model, is masked letter by letter as clean.mjs masks a text. With --cells it prints the cells of each row in the
// form of the rows of <plugin>.screen.rows, {ch, width} with dim true for a dim cell, as the terminal plugin gives them, each character
// of a row that kept does not match masked letter by letter; a blank cell has no ch.
import { readFileSync } from "node:fs";
import xterm from "@xterm/headless";

const cellsWanted = process.argv[2] === "--cells";
const [file, shown, kept, end] = process.argv.slice(cellsWanted ? 3 : 2);
const bytes = end === undefined ? readFileSync(file) : readFileSync(file).subarray(0, Number(end));
const term = new xterm.Terminal({ cols: 120, rows: 40, allowProposedApi: true, scrollback: 0 });
const rows = () => {
  const buffer = term.buffer.active;
  return Array.from({ length: term.rows }, (_, y) => buffer.getLine(buffer.viewportY + y).translateToString(true));
};
const write = (chunk) => new Promise((done) => term.write(chunk, done));
// The rows are kept without their trailing spaces, as a reader of the screen trims them.
// The answer of the recorder replaces the question with its result: Answered for a question of claude, You approved for an approval of codex.
const ANSWERED = /You approved|Answered/u;
let last = null;
let lastCells = null;
// The cells of the screen: the character, the width and the dim style of each cell.
const cellRows = () => {
  const buffer = term.buffer.active;
  const cell = buffer.getNullCell();
  return Array.from({ length: term.rows }, (_, y) => {
    const line = buffer.getLine(buffer.viewportY + y);
    return Array.from({ length: term.cols }, (__, x) => {
      line.getCell(x, cell);
      const ch = cell.getChars();
      return { ...(ch === "" ? {} : { ch }), width: cell.getWidth(), ...(cell.isDim() ? { dim: true } : {}) };
    });
  });
};
// The log is played in small steps, so a screen that the program shows only briefly is seen too. A step ends at the start of a character:
// the terminal reads each write as whole characters, so a character whose bytes two writes split, such as the prompt mark `›` of codex,
// would be lost.
for (let at = 0, next; at < bytes.length; at = next) {
  next = Math.min(at + 64, bytes.length);
  while (next < bytes.length && (bytes[next] & 0xc0) === 0x80) next += 1;
  await write(bytes.subarray(at, next));
  const screen = rows();
  const text = screen.join("\n");
  if (new RegExp(shown, "u").test(text) && !ANSWERED.test(text)) {
    last = screen;
    if (cellsWanted) lastCells = cellRows();
  }
}
if (last === null) throw new Error(`no screen of ${file} shows ${shown}`);
const keep = new RegExp(kept, "u");
const maskPart = (text) => text.replace(/[A-Za-z]/gu, (letter) => (letter === letter.toUpperCase() ? "X" : "x")).replace(/[0-9]/gu, "0").replace(/[ㄱ-ㆎ가-힣]/gu, "가");
// The placeholder of the project folder stays as it is.
const mask = (text) => text.split(/(\{project-path\})/u).map((part, index) => (index % 2 === 1 ? part : maskPart(part))).join("");
const cleaned = last.map((row) => row.replace(/\s+$/u, "").replace(/\/private\/var\/folders\/\S*mock-session-[A-Za-z0-9]+/gu, "{project-path}")).map((row) => (keep.test(row) ? row : mask(row)));
if (!cellsWanted) {
  process.stdout.write(`${JSON.stringify(cleaned, null, 1)}\n`);
} else {
  // Each cell of a row that kept does not match is masked as its row is; a kept row keeps its cells.
  const rows = lastCells.map((cells, y) => (keep.test(cleaned[y]) ? cells : cells.map((cell) => (cell.ch === undefined ? cell : { ...cell, ch: maskPart(cell.ch) }))));
  process.stdout.write(`[\n${rows.map((row) => ` ${JSON.stringify(row)}`).join(",\n")}\n]\n`);
}
