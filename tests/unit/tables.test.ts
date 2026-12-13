import { expect, it } from "vitest";
import type { Item } from "../../packages/chromium/ax.js";
import { tableMetadata } from "../../packages/chromium/tables.js";
import { tableCommands } from "../../packages/commands/tables.js";
import { TableReader } from "../../packages/reader/tables.js";

function item(
  id: string,
  role: string,
  parent?: string,
  name = "",
  attrs?: Record<string, string>,
): Item {
  return {
    id,
    role,
    parent,
    name,
    table: tableMetadata(attrs, role),
    description: "",
    disabled: false,
    invalid: false,
  };
}

const table = [
  item("t", "table", undefined, "Билеты"),
  item("r1", "row", "t", "", { "#rowgroup": "head" }),
  item("a", "columnheader", "r1", "Рейс", { rowspan: "2" }),
  item("b", "columnheader", "r1", "Время", { colspan: "2" }),
  item("r2", "row", "t", "", { "#rowgroup": "head" }),
  item("c", "columnheader", "r2", "Туда", { id: "heading-a" }),
  item("d", "columnheader", "r2", "", { "aria-sort": "ascending" }),
  item("sort", "button", "d", "Назад"),
  item("r3", "row", "t", "", { "#rowgroup": "body" }),
  item("e", "rowheader", "r3", "Москва", { id: "city", scope: "rowgroup", rowspan: "0" }),
  item("f", "cell", "r3", "Утро"),
  item("g", "cell", "r3", "Вечер"),
  item("r4", "row", "t", "", { "#rowgroup": "body" }),
  item("h", "cell", "r4", "Ночь", { colspan: "2" }),
  item("r5", "row", "t", "", { "#rowgroup": "other" }),
  item("i", "rowheader", "r5", "Псков"),
  item("j", "cell", "r5", "День"),
  item("k", "cell", "r5", "Полдень"),
];

function actions(source: Item[], start = "t") {
  const reader = new TableReader();
  let selected = start;
  return (command: string, items = source) => {
    const snapshot = items.map((x) => ({ ...x }));
    const cursor = snapshot.find((x) => x.id === selected);
    if (!cursor) throw new Error("Missing cursor");
    const result = reader.perform(`table.${command}`, snapshot, cursor, (x) => x.name);
    expect(result.speech.length).toBeLessThanOrEqual(1);
    if (result.move) {
      expect(snapshot.includes(result.move)).toBe(true);
      selected = result.move.id;
    }
    return result;
  };
}

it("reads available dimensions, reaches each edge and never wraps", () => {
  const run = actions(table);
  expect(run("summary").speech).toEqual(["Билеты, строк 5, столбцов 3"]);
  expect(run("row.next").result).toBe("not_in_cell");
  expect(run("cell.first").speech).toEqual(["Рейс, строки 1–2, столбец 1"]);
  expect(run("row.previous").result).toBe("end_of_group");
  expect(run("column.previous").result).toBe("end_of_group");
  expect(run("column.next").speech).toEqual(["Время, строка 1, столбцы 2–3"]);
  expect(run("column.next").result).toBe("end_of_group");
  expect(run("row.last").move?.name).toBe("День");
  expect(run("column.first").move?.name).toBe("Псков");
  expect(run("column.last").move?.name).toBe("Полдень");
  expect(run("row.first").move?.name).toBe("Время");
  expect(run("cell.last").move?.name).toBe("Полдень");
  expect(run("row.next").result).toBe("end_of_group");
  expect(run("column.next").result).toBe("end_of_group");
});

it("retains the column across merged cells and the row across rowspan=0", () => {
  const run = actions(table, "g");
  expect(run("row.next").move?.name).toBe("Ночь");
  expect(run("row.next").move?.name).toBe("Полдень");
  expect(run("row.previous").move?.name).toBe("Ночь");
  expect(run("row.previous").move?.name).toBe("Вечер");
  run("row.next");
  expect(run("column.previous").speech).toEqual(["Москва, строки 3–4, столбец 1"]);
  expect(run("column.next").move?.name).toBe("Ночь");
  expect(run("row.header").speech).toEqual(["Заголовок строки, Москва"]);
  expect(run("row.next").move?.name).toBe("День");
  expect(run("row.header").speech).toEqual(["Заголовок строки, Псков"]);
});

it("reads stacked header labels, sort state and one axis at a time without moving", () => {
  const run = actions(table, "g");
  expect(run("row.header").speech).toEqual(["Заголовок строки, Москва"]);
  expect(run("column.header").speech).toEqual([
    "Заголовок столбца, Время, Назад, сортировка по возрастанию",
  ]);
  expect(run("column.read").speech[0]).toMatch(/^Вечер, .*Ночь, .*Полдень,/);
  expect(run("row.read").speech).toEqual(["Вечер, строка 3, столбец 3"]);
  expect(run("cell.current").speech).toEqual(["Вечер, строка 3, столбец 3"]);
  run("column.first");
  expect(run("row.read").speech[0]).toMatch(/^Москва, .*Утро, .*Вечер,/);
});

it("honors explicit header ids, independently of position, without announcing identifiers", () => {
  const items = table.map((x) =>
    x.id === "g" ? item("g", "cell", "r3", "Вечер", { headers: "heading-a city heading-a" }) : x,
  );
  const run = actions(items, "g");
  expect(run("column.header").speech).toEqual(["Заголовок столбца, Туда"]);
  expect(run("row.header").speech).toEqual(["Заголовок строки, Москва"]);
  expect(run("sort").result).toBe("not_found");
});

it("uses the current snapshot for header buttons and refuses to return to a replaced origin", () => {
  const run = actions(table, "g");
  expect(run("sort").move?.id).toBe("sort");
  expect(run("cell.current").speech[0]).toContain("Назад");
  expect(run("sort").move?.id).toBe("g");
  run("sort");
  const changed = table.map((x) => (x.id === "g" ? { ...x, backend: 500 } : x));
  expect(run("sort", changed)).toEqual({ result: "cursor_lost", speech: [] });
});

it("supports virtualized grids without allocating slots for unrendered cells", () => {
  const grid = [
    item("t", "grid", undefined, "Расписание", {
      "aria-rowcount": "-1",
      "aria-colcount": "1000000000",
    }),
    item("early", "row", "t", "", { "aria-rowindex": "101", "aria-colindex": "900000000" }),
    item("a", "gridcell", "early", "Москва"),
    item("b", "gridcell", "early", "Казань", { "aria-colspan": "3" }),
    item("late", "row", "t"),
    item("c", "gridcell", "late", "Пермь", {
      "aria-rowindex": "2000000000",
      "aria-colindex": "900000001",
    }),
  ];
  const run = actions(grid);
  expect(run("summary").speech).toEqual([
    "Расписание, число строк неизвестно, столбцов 1000000000, доступно строк 2",
  ]);
  expect(run("cell.first").speech[0]).toContain("строка 101, столбец 900000000");
  expect(run("column.next").speech[0]).toContain("столбцы 900000001–900000003");
  expect(run("row.next").speech[0]).toContain("Пермь, строка 2000000000, столбец 900000001");
  expect(run("row.header").result).toBe("not_found");
});

it("contains nested tables and reads the closest enclosing cell of an interactive item", () => {
  const items = [
    ...table,
    item("inner", "grid", "g", "Услуги"),
    item("row", "row", "inner"),
    item("cell", "gridcell", "row"),
    item("fee", "button", "cell", "Оплата"),
  ];
  const inner = actions(items, "fee");
  expect(inner("summary").speech).toEqual(["Услуги, строк 1, столбцов 1"]);
  expect(inner("cell.current").speech).toEqual(["Оплата, строка 1, столбец 1"]);
  expect(inner("row.next").result).toBe("end_of_group");
  expect(actions(items, "g")("row.read").speech[0]).not.toContain("Оплата");
});

it("reports missing structure and overlapping coordinates without fabricating a position", () => {
  expect(actions([item("t", "button")])("summary").result).toBe("not_in_table");
  expect(actions([item("t", "table")])("cell.first").result).toBe("not_found");
  const overlap = table.map((x) =>
    x.id === "f" ? item("f", "cell", "r3", "", { "aria-colindex": "1" }) : x,
  );
  expect(actions(overlap)("cell.first").result).toBe("table_structure_unavailable");
  expect(tableMetadata({ "aria-colspan": "-1", rowspan: "-3" }, "cell")).toMatchObject({
    columnSpan: 1,
    rowSpan: 1,
  });
  expect(new Set(tableCommands.map((c) => c.id)).size).toBe(tableCommands.length);
});
