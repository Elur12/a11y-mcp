export const profile = "vo-web-ru@1";
export const keys = ["Tab", "Shift+Tab", "Enter", "Space", "End"] as const;

export type Operation = { command: string; params: { key?: string } };

const guide = "https://support.apple.com/guide/voiceover/";
const navigation = `${guide}navigation-commands-cpvokys04/10/mac/27`;
const orientation = `${guide}cpvokys03/10/mac/27`;
const keyboard = "https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/";

function entry(
  id: string,
  keys: string[],
  group: string,
  description: string,
  source: string,
  boundary: string,
) {
  return { id, keys, group, description, source, status: "simulated" as const, boundary };
}

function directions(subject: string, shortcut?: string) {
  const base = shortcut ? `find.${subject}` : "item";
  return ["next", "previous"].map((direction) => {
    const next = direction === "next";
    const key = shortcut
      ? `VO+Command+${next ? "" : "Shift+"}${shortcut}`
      : next
        ? "VO+Right"
        : "VO+Left";
    return entry(
      `${base}.${direction}`,
      [key],
      "navigation",
      `Read the ${direction} ${subject} without changing keyboard focus.`,
      `${guide}${shortcut ? "cpvokys08" : "cpvokys04"}/10/mac/27`,
      shortcut ? "not_found" : "end_of_group",
    );
  });
}

export const catalog = [
  ...directions("item"),
  ...directions("control", "J"),
  ...directions("heading", "H"),
  ...directions("link", "L"),
  entry(
    "item.first",
    ["VO+Home"],
    "navigation",
    "Move to the first readable item of this document. Can recover a lost cursor.",
    navigation,
    "not_found",
  ),
  entry(
    "item.last",
    ["VO+End"],
    "navigation",
    "Move to the last readable item of this document. Can recover a lost cursor.",
    navigation,
    "not_found",
  ),
  entry(
    "cursor.toFocus",
    ["VO+Shift+Fn+F4"],
    "navigation",
    "Move the reader cursor to the keyboard focus without sending a key.",
    navigation,
    "focus_unavailable",
  ),
  entry(
    "read.focus",
    ["VO+Fn+F4"],
    "reading",
    "Read keyboard focus. Restore the cursor here if it was lost.",
    orientation,
    "focus_unavailable",
  ),
  entry(
    "read.cursor",
    ["VO+Fn+F3"],
    "reading",
    "Read the current virtual cursor item.",
    orientation,
    "cursor_lost",
  ),
  entry(
    "speech.repeat",
    ["VO+Z"],
    "reading",
    "Repeat the last phrase without moving.",
    `${guide}vo2725/mac`,
    "not_found",
  ),
  entry(
    "focus.toCursor",
    ["VO+Fn+Command+F4"],
    "keyboard",
    "In test mode, focus the link or control at the reader cursor without activating it. May trigger site focus handlers. Check read.focus before activation.",
    navigation,
    "focus_unavailable",
  ),
  entry(
    "item.activate",
    ["VO+Space"],
    "keyboard",
    "Activate the focused button, link or checkbox at the cursor with a key.",
    `${guide}cpvokys07/mac`,
    "unsupported_action",
  ),
  entry(
    "keyboard.press",
    [...keys],
    "keyboard",
    "Set params.key to one listed key. Enter and Space activate supported controls. End moves to the end of a text field. Only Tab and Shift+Tab allow focus outside the cursor.",
    keyboard,
    "unsupported_action",
  ),
  entry(
    "keyboard.typeFixture",
    [],
    "keyboard",
    "Pass a configured fixture key as params.key. Requires a focused text field at the cursor.",
    "https://html.spec.whatwg.org/multipage/input.html#text-(type=text)-state-and-search-state-(type=search)",
    "unsupported_action",
  ),
];

export function searchCommands(query: string, group?: string) {
  const term = query.toLowerCase().replace(/\s*[-+]\s*/g, "+");
  return catalog.filter(
    (command) =>
      (!group || group === command.group) &&
      [command.id, ...command.keys, command.description].some((field) =>
        field.toLowerCase().includes(term),
      ),
  );
}
