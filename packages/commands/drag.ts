const source = "https://support.apple.com/guide/voiceover/drag-and-drop-items-vo14056/10/mac/27";

function entry(id: string, keys: string[], description: string, boundary = "drag_rejected") {
  return {
    id: `drag.${id}`,
    keys,
    group: "drag" as const,
    description,
    source,
    status: "simulated" as const,
    boundary,
  };
}

export const dragCommands = [
  entry(
    "mark",
    ["VO+Comma", "VO+,"],
    "Mark the visible, explicitly draggable item at the cursor. Test mode only.",
    "unsupported_action",
  ),
  entry(
    "drop",
    ["VO+Period", "VO+."],
    "Send synthetic HTML drag events to the visible item at the cursor in the same document. Verify changes separately.",
  ),
  entry(
    "before",
    ["VO+LessThan", "VO+<"],
    "Request a drop before the current column header within the same table. Verify the order separately.",
  ),
  entry(
    "after",
    ["VO+GreaterThan", "VO+>"],
    "Request a drop after the current column header within the same table. Verify the order separately.",
  ),
  entry("cancel", [], "Clear the drag mark without sending page events.", "not_marked"),
];
