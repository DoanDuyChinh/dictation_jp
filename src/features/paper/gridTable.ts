/**
 * Tables in a notice or a question are stored as text: drawn with "+---+" or box lines (┌ ┬ ├ │ ...), or just as rows
 * of "a | b | c". Printed in a proportional font those never line up (full-width and Latin letters differ in width),
 * so they are turned into real cells here and the screen draws the table itself.
 */
export type GridCell = { text: string; rowSpan: number; head: boolean };
export type GridTable = { cols: number; head: boolean; rows: GridCell[][] };

const JUNCTION = "+┌┐└┘├┤┬┴┼┏┓┗┛┣┫┳┻╋";
const DASH = "-─━";
const SEP_LINE = new RegExp(`^[\\s\\u3000]*[+┌├└┏┗┣][${DASH}${JUNCTION}\\s\\u3000]*$`);
const BAR_START = /^[\s　]*[|│｜┃]/;
const BAR_END = /[|│｜┃][\s　]*$/;
const BARS = /[|│｜┃]/;
/** A row without borders: at least two cells split by " | ". */
const BARE_ROW = /^[^|│｜┃+┌└├][^|│｜┃]*(\s[|｜]\s[^|│｜┃]*){1,}$/;

const isSeparator = (line: string): boolean => SEP_LINE.test(line) && new RegExp(`[${DASH}]`).test(line);
/** "+------+   9時   +------+": a border line that has text in some of its cells (a cell spanning several rows). */
const isPartialSeparator = (line: string): boolean => /^[\s　]*[+├]/.test(line) && !isSeparator(line) && new RegExp(`[${DASH}]{2,}`).test(line);
const isBareRow = (line: string): boolean => BARE_ROW.test(line.trim());

/** Whether one line belongs to a table: a border line, a line between bars, or a bare "a | b | c" row. */
export const isTableLine = (line: string): boolean => isSeparator(line) || BAR_START.test(line) || isPartialSeparator(line) || isBareRow(line);

const clean = (s: string): string => s.replace(/[\s　]+$/g, "");

/** keepIndent: a box with one column is a framed block of text, whose indents are part of the layout. */
function cellsOf(line: string, keepIndent: boolean): { cells: string[]; dashed: boolean[] } {
  const partial = isPartialSeparator(line);
  let body = line.replace(/\s+$/, "").replace(/^[\s　]*/, "");
  if (partial) body = body.replace(/^[+├]/, "").replace(/\+$/, "");
  else body = body.replace(BAR_START, "").replace(BAR_END, "");
  const parts = body.split(partial ? /\+|[|│｜┃]/ : BARS);
  const dashed = parts.map((p) => partial && new RegExp(`^[${DASH}]{2,}$`).test(p.trim()));
  return { cells: parts.map((p) => (keepIndent ? p.replace(/^ /, "") : p.trim())), dashed };
}

function columnCount(lines: string[]): number {
  const border = lines.find(isSeparator);
  if (border) return Math.max(1, [...border].filter((c) => JUNCTION.includes(c)).length - 1);
  return 0;
}

/**
 * Turn the lines of one table into cells, or null when they do not make a table (then the caller keeps the text).
 * Cell text is taken by splitting at the bars, not by column position, because the source lines are lined up by eye.
 */
export function parseGridTable(lines: string[]): GridTable | null {
  const rows = lines.filter((l) => l.trim() !== "");
  if (rows.length === 0) return null;

  // rows of "a | b | c" with no border at all
  if (rows.every(isBareRow)) {
    const matrix = rows.map((l) => l.split(/[|｜]/).map((c) => c.trim()));
    const cols = Math.max(...matrix.map((r) => r.length));
    if (matrix.length < 2 || cols < 2) return null;
    return {
      cols,
      head: true,
      rows: matrix.map((r, ri) => Array.from({ length: cols }, (_, c) => ({ text: r[c] ?? "", rowSpan: 1, head: ri === 0 }))),
    };
  }

  let cols = columnCount(rows);
  if (cols === 0) cols = Math.max(0, ...rows.filter((l) => BAR_START.test(l)).map((l) => cellsOf(l, false).cells.length));
  if (cols === 0) return null;
  // borders that disagree on the number of columns (a header cell over two sub-columns) or a row wider than the border: not a plain grid
  if (new Set(rows.filter(isSeparator).map((l) => [...l].filter((c) => JUNCTION.includes(c)).length - 1)).size > 1) return null;
  if (rows.some((l) => !isSeparator(l) && cellsOf(l, false).cells.length > cols)) return null;

  type Open = { row: number; col: number; text: string; rowSpan: number; lines: number };
  const all: Open[] = [];
  const open: (Open | null)[] = Array.from({ length: cols }, () => null);
  let row = 0;
  let dirty = false;
  let firstRowLines = 0;
  let headEndsAtBorder = false;

  const close = (c: number, extra: number) => {
    const cell = open[c];
    if (!cell) return;
    cell.rowSpan = row + extra - cell.row;
    open[c] = null;
  };
  const addText = (c: number, text: string) => {
    let cell = open[c];
    if (!cell) {
      cell = { row, col: c, text: "", rowSpan: 1, lines: 0 };
      open[c] = cell;
      all.push(cell);
    }
    if (text) cell.text = cell.text ? `${cell.text}\n${text}` : text;
    cell.lines += 1;
  };
  const fit = (cells: string[]): string[] => {
    if (cells.length <= cols) return [...cells, ...Array(cols - cells.length).fill("")];
    const head = cells.slice(0, cols - 1);
    return [...head, cells.slice(cols - 1).filter(Boolean).join(" ")];
  };

  for (const line of rows) {
    if (isSeparator(line)) {
      if (dirty) {
        for (let c = 0; c < cols; c++) close(c, 1);
        if (row === 0) headEndsAtBorder = true;
        row += 1;
        dirty = false;
      } else for (let c = 0; c < cols; c++) close(c, 0);
      continue;
    }
    const partial = isPartialSeparator(line);
    const { cells, dashed } = cellsOf(line, cols === 1);
    const fitted = fit(cells);
    const dash = Array.from({ length: cols }, (_, c) => dashed[c] ?? false);
    // with no border between rows, a line that fills every cell starts a new row; a line with a gap continues the one above
    if (cols > 1 && !partial && dirty && fitted.every((t) => t.trim() !== "")) {
      for (let c = 0; c < cols; c++) close(c, 1);
      row += 1;
    }
    if (row === 0) firstRowLines += 1;
    for (let c = 0; c < cols; c++) {
      if (partial && dash[c]) continue;
      addText(c, clean(fitted[c] ?? ""));
    }
    dirty = true;
    if (partial) {
      for (let c = 0; c < cols; c++) if (dash[c]) close(c, 1);
      row += 1;
      dirty = false;
    }
  }
  for (let c = 0; c < cols; c++) close(c, dirty ? 1 : 0);
  if (all.length === 0) return null;

  const rowCount = Math.max(...all.map((c) => c.row + c.rowSpan));
  const covered: boolean[][] = Array.from({ length: rowCount }, () => Array(cols).fill(false));
  for (const cell of all) for (let r = cell.row; r < cell.row + cell.rowSpan && r < rowCount; r++) covered[r]![cell.col] = true;
  const byRow: GridCell[][] = Array.from({ length: rowCount }, () => []);
  const placed: { row: number; col: number; cell: GridCell }[] = all.map((c) => ({ row: c.row, col: c.col, cell: { text: c.text, rowSpan: c.rowSpan, head: false } }));
  for (let r = 0; r < rowCount; r++) for (let c = 0; c < cols; c++) if (!covered[r]![c]) placed.push({ row: r, col: c, cell: { text: "", rowSpan: 1, head: false } });
  for (const p of placed.sort((a, b) => a.row - b.row || a.col - b.col)) byRow[p.row]!.push(p.cell);

  // a first row that is one printed line (or has an empty corner) is the column heads; a table that starts with data keeps none
  const hasHead = cols > 1 && rowCount > 1 && headEndsAtBorder && (firstRowLines === 1 || byRow[0]![0]!.text === "") && byRow[0]!.every((c) => c.rowSpan === 1);
  if (hasHead) for (const cell of byRow[0]!) cell.head = true;
  return { cols, head: hasHead, rows: byRow };
}

export type TextOrTable = { kind: "text"; text: string } | { kind: "table"; table: GridTable };

/** Cut a block of text (a question stem) into plain text and tables. Text with no table comes back as one piece. */
export function splitTables(text: string): TextOrTable[] {
  const lines = text.split("\n");
  const out: TextOrTable[] = [];
  let plain: string[] = [];
  let tbl: string[] = [];
  const flushPlain = () => {
    const t = plain.join("\n").replace(/^\n+|\n+$/g, "");
    if (t) out.push({ kind: "text", text: t });
    plain = [];
  };
  const flushTable = () => {
    if (tbl.length === 0) return;
    const parsed = parseGridTable(tbl);
    if (parsed) {
      flushPlain();
      out.push({ kind: "table", table: parsed });
    } else plain.push(...tbl);
    tbl = [];
  };
  for (const line of lines) {
    if (isTableLine(line)) tbl.push(line);
    else {
      if (tbl.length && line.trim() === "") {
        // a blank line may sit inside a table of bare rows; end the table only when text follows
        plain.push(line);
        flushTable();
        continue;
      }
      flushTable();
      plain.push(line);
    }
  }
  flushTable();
  flushPlain();
  return out.length ? out : [{ kind: "text", text }];
}
