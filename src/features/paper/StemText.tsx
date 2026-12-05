import { GridTableView } from "./GridTableView";
import { splitTables } from "./gridTable";
import { splitTarget } from "./paperLabels";

/** The question sentence. A table that sits in it (an info-search question lists people in a table) is drawn as a table. */
export function StemText({ ja, target }: { ja: string; target?: string }) {
  const parts = splitTables(ja);
  const marked = (text: string) => splitTarget(text, target).map((p, i) => (p.mark ? <u key={i}>{p.text}</u> : <span key={i}>{p.text}</span>));
  if (parts.length === 1 && parts[0]!.kind === "text") {
    return (
      <p className="paper-stem jp" lang="ja">
        {marked(ja)}
      </p>
    );
  }
  return (
    <div className="paper-stem paper-stem--rich jp" lang="ja">
      {parts.map((p, i) =>
        p.kind === "table" ? (
          <GridTableView key={i} table={p.table} />
        ) : (
          <p key={i} className="paper-stem__text">
            {marked(p.text)}
          </p>
        ),
      )}
    </div>
  );
}
