const textGuide = "https://support.apple.com/guide/voiceover/text-commands-cpvokys06/10/mac/27";
const shortcuts = "https://support.apple.com/en-us/102650";
const selection =
  "https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/selectionStart";

function entry(
  id: string,
  keys: string[],
  description: string,
  source = shortcuts,
  boundary = "end_of_group",
) {
  return {
    id: `edit.${id}`,
    keys,
    group: "edit" as const,
    description,
    source,
    status: "simulated" as const,
    boundary,
  };
}

// The public command catalog and the private Blink command allowlist share one map.
type Key = {
  key: string;
  modifiers: number;
  native: string;
  extend?: string;
  changesText?: boolean;
};
export const editorKeys = new Map<string, Key>();
const movements = [
  ["character.previous", "Left", "moveBackward", "one character back"],
  ["character.next", "Right", "moveForward", "one character forward"],
  ["word.previous", "Option+Left", "moveWordBackward", "to the previous word start"],
  ["word.next", "Option+Right", "moveWordForward", "to the next word end"],
  ["line.previous", "Up", "moveUp", "up one visual line"],
  ["line.next", "Down", "moveDown", "down one visual line"],
  ["line.start", "Command+Left", "moveToBeginningOfLine", "to the start of the line"],
  ["line.end", "Command+Right", "moveToEndOfLine", "to the end of the line"],
  ["start", "Command+Up", "moveToBeginningOfDocument", "to the start of the field"],
  ["end", "Command+Down", "moveToEndOfDocument", "to the end of the field"],
] as const;

export const editCommands = [
  entry(
    "position",
    [],
    "Read one-based line and character column plus selection size in the focused field. Field text stays private. All edit operations require test mode.",
    selection,
    "focus_unavailable",
  ),
  entry(
    "selection.toggle",
    ["VO+Return"],
    "Toggle selection tracking. While enabled, caret motions extend the selection in this field.",
    textGuide,
    "focus_unavailable",
  ),
  entry(
    "selectAll",
    ["VO+Shift+A", "Command+A"],
    "Select all text in the focused field.",
    textGuide,
  ),
  ...movements.flatMap(([id, shortcut, native, where]) => {
    const modifiers = shortcut.startsWith("Command") ? 4 : shortcut.startsWith("Option") ? 1 : 0;
    const key = `Arrow${shortcut.split("+").at(-1)}`;
    const extend = `${native}AndModifySelection`;
    editorKeys.set(`edit.${id}`, { key, modifiers, native, extend });
    editorKeys.set(`edit.select.${id}`, { key, modifiers: modifiers | 8, native: extend });
    return [
      entry(id, [shortcut], `Move the field caret ${where}.`),
      entry(`select.${id}`, [`Shift+${shortcut}`], `Extend or shrink the selection ${where}.`),
    ];
  }),
  entry(
    "replaceFixture",
    [],
    "Replace a nonempty selection using params.key, a configured fixture name. Use keyboard.typeFixture to type at a caret.",
    "https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#textFieldSelection",
    "not_found",
  ),
  entry(
    "lineBreak",
    ["Return"],
    "Insert a line break in a textarea or standard editing host.",
    shortcuts,
    "unsupported_action",
  ),
  entry(
    "deleteBackward",
    ["Backspace", "Control+H"],
    "Delete the selection or one character before the caret.",
  ),
  entry(
    "deleteForward",
    ["Delete", "Control+D"],
    "Delete the selection or one character after the caret.",
  ),
  entry(
    "deleteWordBackward",
    ["Option+Backspace"],
    "Delete the selection or the word before the caret.",
  ),
  entry(
    "deleteWordForward",
    ["Option+Delete"],
    "Delete the selection or the word after the caret.",
  ),
  entry("undo", ["Command+Z"], "Undo an edit in this field only.", shortcuts, "unchanged"),
  entry("redo", ["Shift+Command+Z"], "Redo an edit in this field only.", shortcuts, "unchanged"),
];

editorKeys.set("edit.selectAll", { key: "a", modifiers: 4, native: "selectAll" });
for (const [id, key, modifiers, native] of [
  ["lineBreak", "Enter", 0, "insertNewline"],
  ["deleteBackward", "Backspace", 0, "deleteBackward"],
  ["deleteForward", "Delete", 0, "deleteForward"],
  ["deleteWordBackward", "Backspace", 1, "deleteWordBackward"],
  ["deleteWordForward", "Delete", 1, "deleteWordForward"],
  ["undo", "z", 4, "undo"],
  ["redo", "z", 12, "redo"],
] as const) {
  editorKeys.set(`edit.${id}`, { key, modifiers, native, changesText: true });
}
