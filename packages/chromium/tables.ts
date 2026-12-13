import { cells, tables } from "../roles.js";

export const tableAttributes = [
  "id",
  "headers",
  "scope",
  "colspan",
  "rowspan",
  "aria-rowcount",
  "aria-colcount",
  "aria-rowindex",
  "aria-colindex",
  "aria-rowspan",
  "aria-colspan",
  "aria-sort",
];

export type TableMetadata = {
  id?: string;
  headers?: string[];
  scope?: string;
  section?: string;
  row?: number;
  column?: number;
  rows?: number;
  columns?: number;
  rowSpan?: number;
  columnSpan?: number;
  sort?: string;
};

// Counts and coordinates index a sparse projection. Never size arrays from page input.
function integer(raw?: string, min = 1) {
  if (!raw || !/^-?\d+$/.test(raw.trim())) return;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= min && n <= 2147483647 && (min !== -1 || n !== 0)) return n;
}

export function tableMetadata(
  attrs: Record<string, string> | undefined,
  role: string,
): TableMetadata | undefined {
  if (!attrs) return;
  if (tables.has(role))
    return {
      rows: integer(attrs["aria-rowcount"], -1),
      columns: integer(attrs["aria-colcount"], -1),
    };
  if (role !== "row" && !cells.has(role)) return;
  const coordinates = {
    row: integer(attrs["aria-rowindex"]),
    column: integer(attrs["aria-colindex"]),
  };
  if (role === "row") return { ...coordinates, section: attrs["#rowgroup"] };
  return {
    ...coordinates,
    id: attrs.id,
    headers: attrs.headers?.trim().split(/\s+/).filter(Boolean),
    scope: attrs.scope?.toLowerCase(),
    sort: attrs["aria-sort"]?.toLowerCase(),
    rowSpan: integer(attrs["aria-rowspan"], 0) ?? Math.min(integer(attrs.rowspan, 0) ?? 1, 65534),
    columnSpan: integer(attrs["aria-colspan"]) ?? Math.min(integer(attrs.colspan) ?? 1, 1000),
  };
}
