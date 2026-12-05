import { describe, expect, it } from "vitest";
import { parseGridTable, splitTables } from "./gridTable";

const texts = (t: NonNullable<ReturnType<typeof parseGridTable>>) => t.rows.map((r) => r.map((c) => c.text));

describe("parseGridTable", () => {
  it("reads a +---+ table whose columns are lined up by eye, not by character count", () => {
    const t = parseGridTable([
      "+--------------------+--------------------------------------------------------------------------------------+",
      "|      募集部門      | 応募資格                                                                             |",
      "+--------------------+--------------------------------------------------------------------------------------+",
      "|  中学・高校生の部  | 市内在住の中学・高校生、または市内の中学校か高等学校に通う生徒                       |",
      "+--------------------+--------------------------------------------------------------------------------------+",
      "|      一般の部      | 市内在住の方（高校生以下を除く）、または市内で働いている方か、市内の大学に通う学生   |",
      "+--------------------+--------------------------------------------------------------------------------------+",
    ])!;
    expect(texts(t)).toEqual([
      ["募集部門", "応募資格"],
      ["中学・高校生の部", "市内在住の中学・高校生、または市内の中学校か高等学校に通う生徒"],
      ["一般の部", "市内在住の方（高校生以下を除く）、または市内で働いている方か、市内の大学に通う学生"],
    ]);
    expect(t.head).toBe(true);
    expect(t.rows[0]!.every((c) => c.head)).toBe(true);
    expect(t.rows[1]!.some((c) => c.head)).toBe(false);
  });

  it("keeps the lines of one row together as one cell", () => {
    const t = parseGridTable([
      "+------+------+------+",
      "| 港   |      | 特等 |",
      "+------+------+------+",
      "| 赤木 | 大人 | 4,600円 |",
      "|      | 子供 | 2,300円 |",
      "+------+------+------+",
    ])!;
    expect(texts(t)).toEqual([
      ["港", "", "特等"],
      ["赤木", "大人\n子供", "4,600円\n2,300円"],
    ]);
  });

  it("merges a cell that runs across rows", () => {
    const t = parseGridTable([
      "+----------+--------+----------+",
      "|          | 開始   | 返却     |",
      "+----------+--------+----------+",
      "| 山林店   |        | 18時30分 |",
      "+----------+  9時   +----------+",
      "| 森島店   |        | 18時     |",
      "+----------+--------+----------+",
    ])!;
    expect(texts(t)).toEqual([
      ["", "開始", "返却"],
      ["山林店", "9時", "18時30分"],
      ["森島店", "18時"],
    ]);
    expect(t.rows[1]![1]!.rowSpan).toBe(2);
  });

  it("reads a box drawn with ┌ ┬ ├ whose right edge is missing, and does not treat its first row as heads when it is data", () => {
    const t = parseGridTable([
      "┌────────┬────────────────────┐",
      "│店頭買取　│① 店頭へお持ちください。",
      "│　　　　　│② 品物を確認します。",
      "├────────┼────────────────────┤",
      "│出張買取　│① お電話ください。",
      "└────────┴────────────────────┘",
    ])!;
    expect(texts(t)).toEqual([
      ["店頭買取", "① 店頭へお持ちください。\n② 品物を確認します。"],
      ["出張買取", "① お電話ください。"],
    ]);
    expect(t.head).toBe(false);
  });

  it("reads rows of a | b | c as a table with heads", () => {
    const t = parseGridTable(["名前 | 住所 | 材料費", "ハオさん | 青原市 | 720円", "中村さん | 青原市 | 510円"])!;
    expect(texts(t)).toEqual([
      ["名前", "住所", "材料費"],
      ["ハオさん", "青原市", "720円"],
      ["中村さん", "青原市", "510円"],
    ]);
    expect(t.head).toBe(true);
  });

  it("returns null for lines that are not a table", () => {
    expect(parseGridTable(["+-----+"])).toBeNull();
    expect(parseGridTable([])).toBeNull();
  });
});

describe("splitTables", () => {
  it("leaves plain text alone", () => {
    expect(splitTables("この中で、応募可能なのは誰か。")).toEqual([{ kind: "text", text: "この中で、応募可能なのは誰か。" }]);
  });

  it("cuts a question into the sentence and its table", () => {
    const parts = splitTables("次の4人は、誰か。\n名前 | 住所 | 材料費\nハオさん | 青原市 | 720円");
    expect(parts.map((p) => p.kind)).toEqual(["text", "table"]);
    expect(parts[0]).toEqual({ kind: "text", text: "次の4人は、誰か。" });
  });

  it("finds a drawn table after a blank line", () => {
    const parts = splitTables("誰か。\n\n+----+----+\n| 名前 | 量 |\n+----+----+\n| 李 | 3 |\n+----+----+");
    expect(parts.map((p) => p.kind)).toEqual(["text", "table"]);
  });
});
