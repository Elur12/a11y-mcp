import type { Item } from "../chromium/ax.js";
import { cells, tables } from "../roles.js";
import { sameItem } from "./items.js";
import { redact } from "./privacy.js";

type Cell = {
  item: Item;
  contents: Item[];
  section?: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
};
type Position = { cell: Cell; row: number; column: number };
type Result = { result: string; speech: string[]; move?: Item };
type Row = { index: number; item: Item; cells: Item[] };

function context(items: Item[], cursor: Item) {
  const index = new Map(items.map((item) => [item.id, item]));
  if (!sameItem(index.get(cursor.id), cursor)) return;
  let current: Item | undefined = cursor;
  let cell: Item | undefined;
  while (current) {
    if (tables.has(current.role)) return { table: current, cell };
    if (cells.has(current.role)) cell = current;
    current = current.parent ? index.get(current.parent) : undefined;
  }
}

// Only traverse the current table. A nested table has independent coordinates.
function layout(items: Item[], table: Item) {
  const children = new Map<string, Item[]>();
  for (const item of items) {
    if (!item.parent || tables.has(item.role)) continue;
    const siblings = children.get(item.parent);
    if (siblings) siblings.push(item);
    else children.set(item.parent, [item]);
  }
  function collect(parent: Item, stop?: (item: Item) => boolean): Item[] {
    const found: Item[] = [];
    function visit(node: Item) {
      for (const child of children.get(node.id) ?? []) {
        const boundary = stop?.(child);
        if (!stop || boundary) found.push(child);
        if (!boundary) visit(child);
      }
    }
    visit(parent);
    return found;
  }
  const rows: Row[] = [];
  const ends = new Map<string, number>();
  let height = 0;
  let width = 0;
  for (const item of collect(table, (node) => node.role === "row")) {
    const members = collect(item, (node) => cells.has(node.role));
    const index = item.table?.row ?? members[0]?.table?.row ?? height + 1;
    if (index <= height || members.some((child) => child.table?.row && child.table.row !== index))
      return;
    rows.push({ index, item, cells: members });
    height = index;
    if (item.table?.section) ends.set(item.table.section, index);
  }

  // Keep only actual cells, with intervals for occupied slots. Even a very
  // large aria-rowindex or rowspan never allocates a rectangular array.
  const entries: Cell[] = [];
  let active: Cell[] = [];
  for (const row of rows) {
    const top = row.index;
    const section = row.item.table?.section;
    active = active.filter((cell) => cell.bottom >= top);
    let offset = 0;
    let next = row.item.table?.column ?? 1;
    const pending: Cell[] = [];
    for (const item of row.cells) {
      const meta = item.table;
      let left = meta?.column ?? next;
      if (left < next) return;
      const span = meta?.columnSpan ?? 1;
      while (offset < active.length) {
        const other = active[offset];
        if (!other || other.left >= left + span) break;
        if (left <= other.right) {
          if (meta?.column !== undefined) return;
          left = other.right + 1;
        }
        offset++;
      }
      const right = left + span - 1;
      const sectionEnd = section ? ends.get(section) : undefined;
      const bottom =
        meta?.rowSpan === 0
          ? (sectionEnd ?? height)
          : Math.min(top + (meta?.rowSpan ?? 1) - 1, sectionEnd ?? Infinity);
      const entry = { item, contents: collect(item), section, top, bottom, left, right };
      entries.push(entry);
      if (bottom > top) pending.push(entry);
      next = right + 1;
      width = Math.max(width, right);
      height = Math.max(height, bottom);
    }
    if (pending.length) active = active.concat(pending).sort((a, b) => a.left - b.left);
  }
  return { entries, height, width, visibleRows: rows.length };
}

function name(cell: Cell) {
  return (
    cell.item.name ||
    cell.contents
      .map((item) => item.name)
      .filter(Boolean)
      .join(", ")
  );
}

function sortLabel(cell: Cell) {
  switch (cell.item.table?.sort) {
    case "ascending":
      return "сортировка по возрастанию";
    case "descending":
      return "сортировка по убыванию";
    case "other":
      return "особый порядок сортировки";
    case "none":
      return "без сортировки";
    default:
      return "";
  }
}

function describeCell(cell: Cell, describe: (item: Item) => string) {
  const row = cell.top === cell.bottom ? `строка ${cell.top}` : `строки ${cell.top}–${cell.bottom}`;
  const column =
    cell.left === cell.right ? `столбец ${cell.left}` : `столбцы ${cell.left}–${cell.right}`;
  const value = name(cell) || (cell.contents.length ? "содержит элементы" : "пусто");
  return [describe({ ...cell.item, name: value }), row, column, sortLabel(cell)]
    .filter(Boolean)
    .join(", ");
}

function headers(entries: Cell[], pos: Position, axis: string) {
  const refs = pos.cell.item.table?.headers;
  const isRow = axis === "row";
  const candidates = entries.filter((cell) => {
    const scope = cell.item.table?.scope;
    if (scope === "row" || scope === "rowgroup") return isRow;
    if (scope === "col" || scope === "colgroup") return !isRow;
    return cell.item.role === (isRow ? "rowheader" : "columnheader");
  });
  if (refs) {
    const byId = new Map(
      candidates.filter((cell) => cell.item.table?.id).map((cell) => [cell.item.table?.id, cell]),
    );
    return [...new Set(refs)].flatMap((id) => byId.get(id) ?? []);
  }
  return candidates.filter((cell) => {
    if (!isRow) return cell.top <= pos.row && cell.left <= pos.column && pos.column <= cell.right;
    if (cell.item.table?.scope === "rowgroup" && cell.section)
      return cell.section === pos.cell.section;
    return cell.top <= pos.row && pos.row <= cell.bottom;
  });
}

function lane(entries: Cell[], pos: Position, vertical: boolean) {
  if (vertical)
    return entries.filter((cell) => cell.left <= pos.column && pos.column <= cell.right);
  return entries
    .filter((cell) => cell.top <= pos.row && pos.row <= cell.bottom)
    .sort((a, b) => a.left - b.left);
}

function positionIn(cell: Cell, previous?: Position): Position {
  if (
    previous &&
    sameItem(cell.item, previous.cell.item) &&
    previous.row >= cell.top &&
    previous.row <= cell.bottom &&
    previous.column >= cell.left &&
    previous.column <= cell.right
  ) {
    return { ...previous, cell };
  }
  return { cell, row: cell.top, column: cell.left };
}

function silent(result: string): Result {
  return { result, speech: [] };
}
function read(text: string): Result {
  return { result: "read", speech: [text] };
}

export class TableReader {
  private position?: Position;
  private returning?: { table: Item; target: Item; origin: Position };

  reset() {
    this.position = undefined;
    this.returning = undefined;
  }

  perform(command: string, items: Item[], cursor: Item, describe: (item: Item) => string): Result {
    const scope = context(items, cursor);
    if (!scope) return silent("not_in_table");
    const { table } = scope;
    const grid = layout(items, table);
    if (!grid) return silent("table_structure_unavailable");
    const { entries, width, height, visibleRows } = grid;
    if (command === "table.summary") {
      const rows = table.table?.rows ?? height;
      const columns = table.table?.columns ?? width;
      return read(
        [
          describe(table),
          rows === -1 ? "число строк неизвестно" : `строк ${Math.max(height, rows)}`,
          columns === -1 ? "число столбцов неизвестно" : `столбцов ${Math.max(width, columns)}`,
          rows === -1 || Math.max(height, rows) > visibleRows
            ? `доступно строк ${visibleRows}`
            : "",
        ]
          .filter(Boolean)
          .join(", "),
      );
    }

    const move = (cell: Cell, row = cell.top, column = cell.left): Result => {
      this.position = { cell, row, column };
      this.returning = undefined;
      return { result: "moved", speech: [describeCell(cell, describe)], move: cell.item };
    };
    if (command === "table.cell.first" || command === "table.cell.last") {
      const target = entries.at(command.endsWith("first") ? 0 : -1);
      return target ? move(target) : silent("not_found");
    }

    const current = entries.find((cell) => cell.item.id === scope.cell?.id);
    if (!current) return silent("not_in_cell");
    const pos = positionIn(current, this.position);

    if (command === "table.cell.current") return read(describeCell(current, describe));
    if (command === "table.sort") {
      const saved = this.returning;
      this.returning = undefined;
      if (saved && sameItem(cursor, saved.target) && sameItem(table, saved.table)) {
        const cell = entries.find((cell) => sameItem(cell.item, saved.origin.cell.item));
        if (!cell) return silent("cursor_lost");
        const origin = positionIn(cell, saved.origin);
        return move(cell, origin.row, origin.column);
      }
      const candidates = [
        ...headers(entries, pos, "column").reverse(),
        ...headers(entries, pos, "row").reverse(),
      ];
      for (const header of candidates) {
        const target = header.contents.find((item) => item.role === "button" && !item.disabled);
        if (!target) continue;
        this.returning = { table, target, origin: pos };
        return {
          result: "moved",
          speech: [[describe(target), sortLabel(header)].filter(Boolean).join(", ")],
          move: target,
        };
      }
      return silent("not_found");
    }

    const [, axis, action] = command.split(".");
    if (axis !== "row" && axis !== "column") return silent("unsupported_command");
    if (action === "header") {
      const labels = headers(entries, pos, axis)
        .map((cell) => [name(cell), sortLabel(cell)].filter(Boolean).join(", "))
        .filter(Boolean);
      return labels.length
        ? read([axis === "row" ? "Заголовок строки" : "Заголовок столбца", ...labels].join(", "))
        : silent("not_found");
    }
    if (action === "read") {
      const line = lane(entries, pos, axis === "column");
      const phrases: string[] = [];
      let length = 0;
      for (const cell of line.slice(line.indexOf(current))) {
        const text = redact(describeCell(cell, describe)).replace(/\s+/gu, " ").trim();
        phrases.push(text);
        length += text.length;
        if (length > 1000) break;
      }
      return read(phrases.join(". "));
    }
    const vertical = axis === "row";
    const line = lane(entries, pos, vertical);
    const index = line.indexOf(current);
    let target: Cell | undefined;
    switch (action) {
      case "first":
        target = line[0];
        break;
      case "last":
        target = line.at(-1);
        break;
      case "next":
        target = line[index + 1];
        break;
      case "previous":
        target = line[index - 1];
        break;
      default:
        return silent("unsupported_command");
    }
    if (!target || target === current) return silent("end_of_group");
    // Preserve the entry lane when passing through a spanning cell in either direction.
    return vertical
      ? move(target, action === "previous" ? target.bottom : target.top, pos.column)
      : move(target, pos.row, action === "previous" ? target.right : target.left);
  }
}
