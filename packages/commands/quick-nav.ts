// The Latin map is the initial layout. These are reader commands, never raw page input.
export const singleKeys = new Map([
  ["b", "button"],
  ["c", "control"],
  ["h", "heading"],
  ["i", "graphic"],
  ["l", "link"],
  ["m", "sameType"],
  ["r", "textField"],
  ["s", "StaticText"],
  ["t", "table"],
  ["w", "landmark"],
  ["x", "list"],
]);

export const levels = "123456";
export const reverseLevels = "!@#$%^";
export const arrowActions = new Map([
  ["Right", "item.next"],
  ["Left", "item.previous"],
  ["Right+Down", "group.enter"],
  ["Left+Down", "group.exit"],
  ["Down+Up", "item.activate"],
]);
export const quickKeys = [
  ...[...singleKeys.keys()].flatMap((key) => [key, key.toUpperCase()]),
  ...levels,
  ...reverseLevels,
  ...arrowActions.keys(),
  "Up",
  "Down",
  "Left+Up",
  "Right+Up",
];

export const layouts = ["latin", "ru"] as const;
export const quickTargets = [
  "heading",
  "link",
  "control",
  "landmark",
  "table",
  "list",
  "graphic",
  "frame",
  "dialog",
  "article",
  "liveRegion",
  "button",
  "textField",
  "checkbox",
  "radio",
  "treeitem",
  "sameType",
  "StaticText",
  "invalid",
  "text.character",
  "text.word",
  "text.line",
  "text.sentence",
  "text.paragraph",
] as const;
export const ruKeys = new Map(
  [..."исршдькыецч"].map((key, i) => [key, [...singleKeys.values()][i]]),
);
export const reverseRu = '!"№;%:';
