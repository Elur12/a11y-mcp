import { dragCommands } from "./drag.js";
import { editCommands } from "./edit.js";
import { arrowActions, layouts, quickKeys, quickTargets, singleKeys } from "./quick-nav.js";
import { scrollCommands } from "./scroll.js";
import { selectionCommands } from "./selection.js";
import { spotCommands } from "./spots.js";
import { tableCommands } from "./tables.js";

export const profile = "vo-web-ru@2";
export const profiles = [profile, "vo-web-ru@1"] as const;
export type Profile = (typeof profiles)[number];
export const keys = [
  "Tab",
  "Shift+Tab",
  "Enter",
  "Space",
  "End",
  "Home",
  "Escape",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Shift+ArrowLeft",
  "Shift+ArrowRight",
  "Shift+ArrowUp",
  "Shift+ArrowDown",
  "Shift+Space",
  "Control+Space",
  "ContextMenu",
] as const;

export const groups = [
  "navigation",
  "reading",
  "keyboard",
  "groups",
  "rotor",
  "quickNav",
  "text",
  "search",
  "edit",
  "table",
  "web",
  "live",
  "selection",
  "spatial",
  "drag",
] as const;
export const categories = [
  "headings",
  "links",
  "landmarks",
  "controls",
  "tables",
  "lists",
  "images",
  "frames",
  "dialogs",
  "liveRegions",
  "articles",
  "buttons",
  "textFields",
  "checkboxes",
  "radioButtons",
  "forms",
  "invalid",
  "blockquotes",
  "visitedLinks",
  "unvisitedLinks",
  "webSpots",
  "autoWebSpots",
  "widgets",
  "tabs",
  "menus",
  "treeItems",
] as const;
type Group = (typeof groups)[number];
type Params = {
  key?: string;
  category?: string;
  direction?: string;
  query?: string;
  level?: number;
  slot?: number;
  layout?: string;
  single?: boolean;
  arrows?: boolean;
  target?: string;
  categories?: string[];
};
export type Operation = { command: string; params: Params };

export function requiresInput({ command, params }: Operation) {
  return (
    catalog.some(
      (c) => c.id === command && ["keyboard", "edit", "selection", "drag"].includes(c.group),
    ) ||
    (command === "quickNav.key" && arrowActions.get(params.key ?? "") === "item.activate")
  );
}

export function validParams({ command, params }: Operation) {
  const given = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  const only = (...keys: string[]) => given.every((key) => keys.includes(key));
  const { category, direction, key, query, level } = params;
  if (category !== undefined && !categories.some((value) => value === category)) return false;
  if (direction !== undefined && !["next", "previous"].includes(direction)) return false;
  if (query !== undefined && query.length > 100) return false;
  switch (command) {
    case "spot.clear":
    case "spot.watch":
    case "spot.read":
    case "spot.set":
    case "spot.go":
      return (
        only("slot") &&
        params.slot !== undefined &&
        Number.isInteger(params.slot) &&
        params.slot >= 0 &&
        params.slot <= 9
      );
    case "rotor.configure":
      return (
        only("categories") &&
        !!params.categories?.length &&
        new Set(params.categories).size === params.categories.length &&
        params.categories.every((id) => categories.some((name) => id === name))
      );
    case "quickNav.configure":
      return (
        only("layout", "single", "arrows", "target") &&
        given.length > 0 &&
        (!params.layout || layouts.some((l) => l === params.layout)) &&
        (!params.target || quickTargets.some((t) => t === params.target))
      );
    case "quickNav.bind":
      return (
        only("key", "target") &&
        !!key &&
        /^\p{Letter}$/u.test(key) &&
        quickTargets.some((t) => t === params.target)
      );
    case "edit.replaceFixture":
    case "quickNav.key":
    case "keyboard.typeFixture":
    case "keyboard.press":
      return only("key") && !!key;
    case "rotor.open":
      return only("category");
    case "rotor.category":
      return only("category", "direction") && given.length === 1;
    case "rotor.item":
      return only("direction") && !!direction;
    case "rotor.filter":
      return (
        only("query", "level") &&
        given.length > 0 &&
        (level === undefined || (Number.isInteger(level) && level >= 1 && level <= 6))
      );
    case "find.text":
      return only("query") && !!query?.trim();
    default:
      return !given.length;
  }
}

const guide = "https://support.apple.com/guide/voiceover/";
const navigation = `${guide}navigation-commands-cpvokys04/10/mac/27`;
const quick = `${guide}quick-nav-vo27943/mac`;
const rotor = `${guide}voiceover-rotor-mchlp2719/mac`;
const text = `${guide}text-commands-cpvokys06/10/mac/27`;
const search = `${guide}cpvokys08/10/mac/27`;
const web = `${guide}vo27972/mac`;
const orientation = `${guide}cpvokys03/10/mac/27`;
const keyboard = "https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/";

function entry(
  id: string,
  keys: string[],
  group: Group,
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
      `${guide}${subject === "frame" ? "vo27972" : shortcut ? "cpvokys08" : "cpvokys04"}/10/mac/27`,
      shortcut ? "not_found" : "end_of_group",
    );
  });
}

function textCommands(unit: string, current: string, next?: string, previous?: string) {
  return [
    ["current", current],
    ["next", next],
    ["previous", previous],
  ].map(([direction, key]) =>
    entry(
      `text.${unit}.${direction}`,
      key ? [`VO+${key}`] : [],
      "text",
      `Read the ${direction} ${unit} in accessible text. Field values are excluded.`,
      text,
      direction === "current" ? "not_found" : "end_of_group",
    ),
  );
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
    "Move to the first readable item in the current scope. Can recover a lost cursor.",
    navigation,
    "not_found",
  ),
  entry(
    "item.last",
    ["VO+End"],
    "navigation",
    "Move to the last readable item in the current scope. Can recover a lost cursor.",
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
  ...directions("sameLevelHeading", "M"),
  ...directions("graphic", "G"),
  ...directions("list", "X"),
  ...directions("table", "T"),
  ...directions("blockquote", "Q"),
  ...directions("sameType", "S"),
  ...directions("differentType", "D"),
  ...directions("frame", "F"),
  ...directions("visitedLink", "V"),
  ...directions("sameLevelBlockquote", "W"),
  ...directions("misspelled", "E"),
  ...directions("bold", "B"),
  ...directions("italic", "I"),
  ...directions("underlined", "U"),
  ...directions("plainText", "P"),
  ...directions("styleChange", "C"),
  ...directions("fontChange", "O"),
  ...directions("colorChange", "K"),
  ...[
    "dialog",
    "widget",
    "landmark",
    "article",
    "liveRegion",
    "invalid",
    "webSpot",
    "button",
    "textField",
  ].flatMap((subject) =>
    ["next", "previous"].map((direction) =>
      entry(
        `find.${subject}.${direction}`,
        [],
        "navigation",
        `Move to the ${direction} ${subject} within the reading scope.`,
        search,
        "not_found",
      ),
    ),
  ),
  entry(
    "item.chooser",
    ["VO+I"],
    "rotor",
    "Open a searchable preview of all readable items in scope. Use rotor.filter and rotor.select or cancel.",
    navigation,
    "not_found",
  ),
  entry(
    "rotor.mode.next",
    ["VO+Command+Right"],
    "rotor",
    "Advance the direct navigation category.",
    rotor,
    "not_found",
  ),
  entry(
    "rotor.mode.previous",
    ["VO+Command+Left"],
    "rotor",
    "Go back one direct navigation category.",
    rotor,
    "not_found",
  ),
  entry(
    "rotor.move.next",
    ["VO+Command+Down"],
    "rotor",
    "Move to the next item in the direct category.",
    rotor,
    "not_found",
  ),
  entry(
    "rotor.move.previous",
    ["VO+Command+Up"],
    "rotor",
    "Move to the previous item in the direct category.",
    rotor,
    "not_found",
  ),
  entry(
    "text.word.phonetic",
    ["VO+W+W+W"],
    "text",
    "Spell the current word using code words.",
    text,
    "not_found",
  ),
  entry(
    "text.character.phonetic",
    ["VO+C+C"],
    "text",
    "Read the character with a code word.",
    text,
    "not_found",
  ),
  entry(
    "text.word.first",
    ["VO+Shift+Home"],
    "text",
    "Move to the first word in visible text in scope, based on layout bounds.",
    text,
    "not_found",
  ),
  entry(
    "text.word.last",
    ["VO+Shift+End"],
    "text",
    "Move to the last word in visible text in scope, based on layout bounds.",
    text,
    "not_found",
  ),
  entry(
    "text.lines.count",
    ["VO+Fn+F3+F3"],
    "text",
    "Count lines in the accessible text at this item.",
    text,
    "not_found",
  ),
  entry(
    "spot.set",
    Array.from({ length: 10 }, (_, i) => `VO+Shift+${i}`),
    "web",
    "Store the item in params.slot (0 to 9) for this document.",
    text,
    "cursor_lost",
  ),
  entry(
    "spot.go",
    Array.from({ length: 10 }, (_, i) => `VO+${i}`),
    "web",
    "Move to a stored document hot spot using params.slot (0 to 9).",
    text,
    "not_found",
  ),
  entry(
    "read.title",
    [],
    "web",
    "Read the accessible name of the top-level document.",
    orientation,
    "not_found",
  ),
  ...["back", "forward"].map((direction) =>
    entry(
      `browser.${direction}`,
      [],
      "keyboard",
      `Go ${direction} one entry in this run's browser history. Verify the destination after navigation.`,
      "https://www.electronjs.org/docs/latest/api/navigation-history",
      "not_found",
    ),
  ),
  entry(
    "browser.scrollToCursor",
    [],
    "keyboard",
    "Scroll the current item into view in test mode. This may load more content.",
    "https://chromedevtools.github.io/devtools-protocol/tot/DOM/#method-scrollIntoViewIfNeeded",
    "unsupported_action",
  ),
  entry(
    "page.statistics",
    ["VO+Shift+VerticalLine", "VO+Shift+I"],
    "web",
    "Read the accessible counts of links, headings, tables, controls and frames.",
    web,
    "not_found",
  ),
  entry(
    "read.link",
    ["VO+Shift+U"],
    "web",
    "Read only the host of an HTTP(S) link. Paths, credentials, fragments and queries stay private.",
    web,
    "not_found",
  ),
  entry(
    "read.help",
    ["VO+Shift+H"],
    "web",
    "Read the accessible description of the current item.",
    orientation,
    "not_found",
  ),
  entry(
    "read.attributes",
    ["VO+T"],
    "web",
    "Read the text attributes reported for the current text run.",
    text,
    "not_found",
  ),
  entry(
    "read.active",
    [],
    "web",
    "Read the active descendant of the focused composite without moving.",
    keyboard,
    "not_found",
  ),
  entry(
    "cursor.toActive",
    [],
    "web",
    "Move the reader cursor to the active descendant of the focused widget.",
    keyboard,
    "not_found",
  ),
  entry(
    "webSpot.toggle",
    [],
    "web",
    "Add or remove a document-local spot at the current item. Find it via the webSpots rotor.",
    rotor,
    "cursor_lost",
  ),
  entry(
    "table.group.toggle",
    ["VO+Command+Equals"],
    "table",
    "Toggle row grouping inside entered tables. When off, step directly through cells.",
    web,
    "not_in_table",
  ),
  entry(
    "live.toggle",
    [],
    "live",
    "Toggle automatic live announcements for this run. Initially on.",
    `${guide}vo34654/mac`,
    "not_found",
  ),
  entry(
    "live.current",
    [],
    "live",
    "Read the latest content of the region selected in the liveRegions rotor.",
    `${guide}vo34654/mac`,
    "not_found",
  ),
  entry(
    "rotor.configure",
    [],
    "rotor",
    "Set params.categories to an ordered array of unique rotor categories. This sets the default and cycling order.",
    rotor,
    "invalid_params",
  ),
  entry(
    "quickNav.configure",
    [],
    "quickNav",
    "Set params.layout (latin or ru), params.single or params.arrows (booleans), or params.target for arrow navigation. Russian keys исршдькыецч correspond to bchilmrstwx. Shifted 1–6 use !, double quote, №, semicolon, % and colon.",
    quick,
    "invalid_params",
  ),
  entry(
    "quickNav.bind",
    [],
    "quickNav",
    "Bind params.key (one letter) to params.target in the active layout. Uppercase navigates backward.",
    quick,
    "invalid_params",
  ),
  entry(
    "quickNav.reset",
    [],
    "quickNav",
    "Restore the Latin map, clear custom keys and turn off both modes.",
    quick,
    "not_found",
  ),
  entry(
    "group.enter",
    ["VO+Shift+Down"],
    "groups",
    "Enter the container at the cursor. Restrict reading and searches to its contents.",
    navigation,
    "not_a_group",
  ),
  entry(
    "group.exit",
    ["VO+Shift+Up"],
    "groups",
    "Leave one interaction level and read its container.",
    navigation,
    "not_in_group",
  ),
  entry(
    "group.exitAll",
    ["VO+Shift+Esc"],
    "groups",
    "Leave all entered groups and return to the outermost container.",
    navigation,
    "not_in_group",
  ),
  entry(
    "rotor.open",
    ["VO+U"],
    "rotor",
    `Open the category menu, then use rotor.item with direction next to hear a result. Pass params.category to preview a result directly with position and count. Categories include ${categories.join(", ")}. Select or cancel to close.`,
    rotor,
    "not_found",
  ),
  entry(
    "rotor.category",
    ["Left", "Right"],
    "rotor",
    "Change category using params.category or params.direction (next or previous). Clears filters.",
    rotor,
    "not_found",
  ),
  entry(
    "rotor.item",
    ["Up", "Down"],
    "rotor",
    "Preview a result with params.direction (next or previous).",
    rotor,
    "end_of_group",
  ),
  entry(
    "rotor.filter",
    [],
    "rotor",
    "Replace filters with params.query (name substring), params.level (headings 1–6), or both. Empty query clears filters.",
    rotor,
    "not_found",
  ),
  entry(
    "rotor.select",
    ["Return"],
    "rotor",
    "Move the virtual cursor to the announced choice and close. Does not focus or activate.",
    rotor,
    "rotor_item_lost",
  ),
  entry(
    "rotor.cancel",
    ["Esc", "Fn+Tab"],
    "rotor",
    "Close the rotor without selecting.",
    rotor,
    "rotor_closed",
  ),
  entry(
    "quickNav.single",
    ["VO+Q"],
    "quickNav",
    "Toggle single-key Quick Nav (initially off). Use quickNav.key for virtual navigation.",
    quick,
    "cursor_lost",
  ),
  entry(
    "quickNav.arrows",
    ["VO+Shift+Q"],
    "quickNav",
    "Toggle arrow-key Quick Nav (initially off). Its category starts at headings.",
    quick,
    "cursor_lost",
  ),
  entry(
    "quickNav.key",
    quickKeys,
    "quickNav",
    `Pass params.key. ${[...singleKeys].map(([key, target]) => `${key} for ${target}`).join(", ")}. Lowercase moves forward, uppercase backward. 1–6 and !@#$%^ find heading levels. Left/Right move. Left+Up/Right+Up change category, Up/Down navigate. Right+Down enters, Left+Down exits. Down+Up activates in test mode only.`,
    quick,
    "quick_nav_off",
  ),
  ...textCommands("character", "C"),
  ...textCommands("word", "W", "Right", "Left"),
  entry(
    "text.word.spell",
    ["VO+W+W"],
    "text",
    "Spell the current word one character at a time.",
    text,
    "not_found",
  ),
  ...textCommands("sentence", "S", "Command+PageDown", "Command+PageUp"),
  ...textCommands("line", "L", "Down", "Up"),
  ...textCommands("paragraph", "P", "Shift+PageDown", "Shift+PageUp"),
  entry(
    "find.text",
    ["VO+F"],
    "search",
    "Set params.query to a nonempty substring. Search accessible names from the current item, including it.",
    search,
    "not_found",
  ),
  entry(
    "find.text.next",
    ["VO+G"],
    "search",
    "Find the next item matching the last text search.",
    search,
    "not_found",
  ),
  entry(
    "find.text.previous",
    ["VO+Shift+G"],
    "search",
    "Find the previous item matching the last text search.",
    search,
    "not_found",
  ),
  entry(
    "read.fromCursor",
    ["VO+A"],
    "reading",
    "Begin reading from here to the end of the current scope. Request each following phrase with read.continue.",
    web,
    "cursor_lost",
  ),
  entry(
    "read.fromStart",
    ["VO+B"],
    "reading",
    "Begin at the start of this scope and read up to this item with read.continue.",
    web,
    "cursor_lost",
  ),
  entry(
    "read.continue",
    [],
    "reading",
    "Read one more item. Playbacks stop on navigation, focus change or read.stop.",
    web,
    "end_of_group",
  ),
  entry(
    "read.stop",
    [],
    "reading",
    "Stop sequential reading, leaving the cursor at the last item read.",
    web,
    "not_reading",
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
    "Activate the focused link or supported control at the cursor with Enter or Space.",
    `${guide}cpvokys07/mac`,
    "unsupported_action",
  ),
  entry(
    "keyboard.press",
    [...keys],
    "keyboard",
    "Set params.key to one listed key. Enter and Space activate supported controls. Arrow, Home, End and Page keys navigate supported widgets. Escape dismisses a focused dialog or popup. Tab and Shift+Tab move keyboard focus.",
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
  ...spotCommands,
  ...selectionCommands,
  ...dragCommands,
  ...scrollCommands,
  entry(
    "cursor.tracking",
    [],
    "navigation",
    "Toggle automatic movement to a new keyboard focus. Input still requires matching focus.",
    navigation,
    "not_found",
  ),
  entry(
    "cursor.wrapping",
    [],
    "navigation",
    "Toggle wrapping for item.next and item.previous at scope boundaries. Initially off.",
    navigation,
    "not_found",
  ),
  ...["Up", "Down", "Left", "Right"].map((key) =>
    entry(
      `spatial.${key.toLowerCase()}`,
      [`VO+${key}`],
      "spatial",
      `Move ${key.toLowerCase()} to a nearby visible item in the same frame and scope, based on layout.`,
      navigation,
      "not_found",
    ),
  ),
  entry(
    "item.contextMenu",
    ["VO+Shift+M"],
    "keyboard",
    "Request a context menu on the focused element with the context-menu key. Page handling varies.",
    navigation,
    "focus_unavailable",
  ),
  ...tableCommands,
  ...editCommands,
];

export function searchCommands(query: string, group?: string) {
  const term = query
    .trim()
    .toLowerCase()
    .replace(/\s*[-+]\s*/g, "+");
  const matches = catalog.filter((command) => !group || group === command.group);
  const exact = matches.filter((command) =>
    [command.id, ...command.keys].some((field) => field.toLowerCase() === term),
  );
  if (exact.length) return exact;
  return matches.filter((command) =>
    [command.id, ...command.keys, command.description].some((field) =>
      field.toLowerCase().includes(term),
    ),
  );
}
