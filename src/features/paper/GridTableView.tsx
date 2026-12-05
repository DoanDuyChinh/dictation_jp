import type { GridTable } from "./gridTable";

/** A table that was stored as drawn text; the cells wrap to the screen and a wide one scrolls inside its own box. */
export function GridTableView({ table }: { table: GridTable }) {
  const [first, ...rest] = table.rows;
  const row = (cells: GridTable["rows"][number], key: number) => (
    <tr key={key}>
      {cells.map((c, ci) =>
        c.head ? (
          <th key={ci} scope="col" rowSpan={c.rowSpan > 1 ? c.rowSpan : undefined}>{c.text}</th>
        ) : (
          <td key={ci} rowSpan={c.rowSpan > 1 ? c.rowSpan : undefined}>{c.text}</td>
        ),
      )}
    </tr>
  );
  return (
    <div className={`paper-gridtable${table.cols === 1 ? " is-box" : ""}`} role="region" tabIndex={0}>
      <table>
        {table.head && first ? <thead>{row(first, 0)}</thead> : null}
        <tbody>{(table.head ? rest : table.rows).map((r, i) => row(r, i + 1))}</tbody>
      </table>
    </div>
  );
}
