const selection = "https://developer.mozilla.org/en-US/docs/Web/API/Selection";
const text = "https://support.apple.com/guide/voiceover/text-commands-cpvokys06/10/mac/27";

function entry(
  id: string,
  description: string,
  source: string,
  boundary: string,
  keys: string[] = [],
) {
  return {
    id: `selection.${id}`,
    keys,
    group: "selection" as const,
    description,
    source,
    status: "simulated" as const,
    boundary,
  };
}

export const selectionCommands = [
  entry(
    "start",
    "In test mode, mark the start of the current static text item. This replaces any previous page selection.",
    `${selection}/collapse`,
    "unsupported_action",
  ),
  entry(
    "extend",
    "Select from the mark through the current static text item, including both endpoints in either direction. Requires visible non-editable text in one document.",
    `${selection}/setBaseAndExtent`,
    "selection_lost",
  ),
  entry(
    "item",
    "Select all text in the current static text item in test mode.",
    text,
    "unsupported_action",
    ["VO+Shift+A"],
  ),
  entry(
    "status",
    "Read the size of this reader's selection in graphemes without returning text or accessing the clipboard.",
    `${selection}/toString`,
    "not_found",
  ),
  entry(
    "clear",
    "Remove this reader's selection in the current document and discard its mark.",
    `${selection}/removeAllRanges`,
    "not_found",
  ),
];
