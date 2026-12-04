// The kept rows of a terminal tab, as the terminal plugin of the setting terminalPlugin answers <plugin>.screen.rows (docs/spec/sessions.md#commands):
// each row is a list of cells {ch, width}, and its text gives each cell of width 1 or 2 as its character and a cell without a character as a
// space, adds nothing for the cell of width 0 after a wide character, and leaves out the blanks at the end of the row, as the rows of
// core.session.read are built. The cells come from a headless terminal of the size of the recordings that draws the recorded rows of a screen.
import xterm from "@xterm/headless";

const COLUMNS = 120;

/** The cell rows of the screen rows, as a terminal of 120 columns holds them after it drew the rows. */
export async function screenCells(rows) {
  const term = new xterm.Terminal({ cols: COLUMNS, rows: rows.length, allowProposedApi: true, scrollback: 0 });
  await new Promise((done) => term.write(rows.join("\r\n"), done));
  const buffer = term.buffer.active;
  const cell = buffer.getNullCell();
  const cells = rows.map((_, y) => {
    const line = buffer.getLine(y);
    return Array.from({ length: COLUMNS }, (__, x) => {
      line.getCell(x, cell);
      return { ch: cell.getChars(), width: cell.getWidth() };
    });
  });
  term.dispose();
  return cells;
}

/** The text of a cell row by the rule of the terminal plugin. */
export function rowText(cells) {
  return cells.filter((cell) => cell.width !== 0).map((cell) => (cell.ch === "" ? " " : cell.ch)).join("").replace(/ +$/u, "");
}

/** The reply of <plugin>.screen.rows {screen, from, count} for the cell rows that the terminal keeps from row first. */
export function screenRowsReply(cells, { screen, from, count }, first = 0) {
  const rows = cells.slice(from - first, from - first + count);
  return { screen, from, count, rows, text: rows.map(rowText) };
}
