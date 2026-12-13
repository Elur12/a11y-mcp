const source =
  "https://support.apple.com/guide/voiceover/tables-graphs-and-charts-mchlp2723/10/mac/27";

function entry(id: string, keys: string[], description: string, boundary = "end_of_group") {
  return {
    id: `table.${id}`,
    keys,
    group: "table" as const,
    description,
    source,
    status: "simulated" as const,
    boundary,
  };
}

function axis(name: "row" | "column", other: string, key: string) {
  const row = name === "row";
  return [
    entry(
      `${name}.header`,
      [`VO+${key}`],
      `Read the associated ${name} headers of the current cell.`,
      "not_found",
    ),
    entry(
      `${name}.read`,
      [`VO+${key}+${key}`],
      `Read the rest of the current ${name} starting with this cell. The cursor stays in place.`,
      "not_in_cell",
    ),
    entry(
      `${name}.next`,
      row ? ["VO+Down", "Down"] : ["VO+Right", "VO+Command+Y"],
      `Move to the next available ${name} in the same ${other}.`,
    ),
    entry(
      `${name}.previous`,
      row ? ["VO+Up", "Up"] : ["VO+Left", "VO+Command+Shift+Y"],
      `Move to the previous available ${name} in the same ${other}.`,
    ),
    entry(`${name}.first`, [], `Move to the first available ${name} in the same ${other}.`),
    entry(`${name}.last`, [], `Move to the last available ${name} in the same ${other}.`),
  ];
}

export const tableCommands = [
  entry(
    "summary",
    [],
    "Read the dimensions of the current table or grid. Missing or virtualized rows may be unavailable.",
    "not_in_table",
  ),
  entry(
    "cell.first",
    ["VO+Home"],
    "Move to the first available cell of the current table or grid.",
    "not_found",
  ),
  entry(
    "cell.last",
    ["VO+End"],
    "Move to the last available cell of the current table or grid.",
    "not_found",
  ),
  entry(
    "cell.current",
    [],
    "Read the cell at or containing the cursor, including its position and spans.",
    "not_in_cell",
  ),
  ...axis("row", "column", "R"),
  ...axis("column", "row", "C"),
  entry(
    "sort",
    ["VO+VerticalLine", "VO+|"],
    "Jump to an available header button, preferring the column. Repeat to return. This only moves the virtual cursor. Verify focus separately before activating.",
    "not_found",
  ),
];
