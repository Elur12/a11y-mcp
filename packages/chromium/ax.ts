import { cells, landmarks, tables } from "../roles.js";

// The subset of Accessibility.getFullAXTree used by the reader.
type AXValue = {
  type?: string;
  value?: unknown;
  relatedNodes?: { backendDOMNodeId: number }[];
  sources?: { type: string; value?: AXValue; superseded?: boolean }[];
};

export type AXNode = {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  frameId?: string;
  backendDOMNodeId?: number;
  ignored?: boolean;
  role?: AXValue;
  name?: AXValue;
  description?: AXValue;
  value?: AXValue;
  properties?: { name: string; value: AXValue }[];
};

export type Item = {
  id: string;
  role: string;
  name: string;
  description: string;
  invalid: boolean;
  disabled: boolean;
  parent?: string;
  container?: boolean;
  paragraph?: string;
  lines?: string[];
  level?: number;
  checked?: string;
  expanded?: boolean;
  pressed?: string;
  selected?: boolean;
  required?: boolean;
  backend?: number;
};

export type Snapshot = {
  items: Item[];
  focus: string | null;
  live: Map<string, string>;
  limited: boolean;
  skipped?: Set<"frame_skipped" | "dialog_skipped" | "incomplete_tree">;
};

const boundaries = new Set(["Iframe", "IframePresentational", "iframe", "dialog", "alertdialog"]);
const fields = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);
const namedByContents = new Set([
  "heading",
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "option",
  "menuitem",
]);
const groups = new Set([
  ...landmarks,
  ...tables,
  ...cells,
  "group",
  "list",
  "listitem",
  "article",
  "blockquote",
  "row",
]);

function text(item?: AXValue): string {
  return typeof item?.value === "string" ? item.value.trim() : "";
}

function property(node: AXNode, key: string) {
  return node.properties?.find((p) => p.name === key)?.value;
}

// Keep only break positions that reproduce the accessible name exactly.
function textLines(node: AXNode, name: string, index: Map<string, AXNode>) {
  if (!node.childIds || node.childIds.length < 2) return;
  const lines: string[] = [];
  for (const id of node.childIds) {
    const box = index.get(id);
    if (box?.ignored || text(box?.role) !== "InlineTextBox" || typeof box?.name?.value !== "string")
      return;
    lines.push(box.name.value);
  }
  lines[0] = lines[0]?.trimStart() ?? "";
  lines[lines.length - 1] = lines.at(-1)?.trimEnd() ?? "";
  return lines.join("") === name ? lines : undefined;
}

// A computed name may concatenate every cell in a row or even an input's current
// value. Mark ancestors once so mixed cells can be read through their children.
function contentAncestors(nodes: AXNode[]) {
  const parents = new Map<string, string>();
  const mixed = new Set<string>();
  const editable = new Set<string>();
  for (const node of nodes) {
    for (const child of node.childIds ?? []) parents.set(child, node.nodeId);
  }
  function mark(key: string, set: Set<string>) {
    let parent = parents.get(key);
    while (parent && !set.has(parent)) {
      set.add(parent);
      parent = parents.get(parent);
    }
  }
  for (const node of nodes) {
    if (node.ignored) continue;
    const role = text(node.role);
    const field = fields.has(role) || property(node, "editable")?.value;
    if (field) mark(node.nodeId, editable);
    if (field || groups.has(role) || namedByContents.has(role)) mark(node.nodeId, mixed);
  }
  return { mixed, editable };
}

type Context = {
  muted?: boolean;
  parent?: Item;
  paragraph?: string;
  region?: string[];
};

export function snapshot(nodes: AXNode[], generation: number): Snapshot {
  const result: Snapshot = { items: [], focus: null, live: new Map(), limited: false };
  function skip(reason: "frame_skipped" | "dialog_skipped" | "incomplete_tree") {
    result.limited = true;
    result.skipped ??= new Set();
    result.skipped.add(reason);
  }
  const root = nodes.find((node) => !node.parentId && text(node.role) === "RootWebArea");
  if (!root) {
    skip("incomplete_tree");
    return result;
  }

  const index = new Map(nodes.map((node) => [node.nodeId, node]));
  const { mixed, editable } = contentAncestors(nodes);
  const labels = new Set<number>();
  for (const node of nodes) {
    if (node.ignored || !text(node.name)) continue;
    for (const ref of property(node, "labelledby")?.relatedNodes ?? []) {
      labels.add(ref.backendDOMNodeId);
    }
  }

  const visited = new Set<string>();
  const focused: string[] = [];

  // CDP returns a flat list, often breadth-first. Only childIds establish reading order.
  function visit(key: string, context: Context, depth = 1) {
    const node = index.get(key);
    // A site can construct arbitrarily deep trees even with scripts alone.
    if (!node || visited.has(key) || depth > 512) {
      skip("incomplete_tree");
      return;
    }
    visited.add(key);
    const role = text(node.role);
    if (
      boundaries.has(role) ||
      role === "RootWebArea" ||
      (node.frameId && root?.frameId && node.frameId !== root.frameId)
    ) {
      skip(role === "dialog" || role === "alertdialog" ? "dialog_skipped" : "frame_skipped");
      return;
    }
    if (node.ignored) {
      for (const child of node.childIds ?? []) visit(child, context, depth + 1);
      return;
    }
    if (role === "InlineTextBox") return;

    const { muted, region } = context;
    let parent = context.parent;
    const id = `${generation}:${key}`;
    const paragraph = role === "paragraph" ? id : context.paragraph;
    const prop = (key: string) => property(node, key)?.value;
    const aggregate =
      role === "row" ||
      (cells.has(role) && (mixed.has(key) || prop("editable"))) ||
      (namedByContents.has(role) && (editable.has(key) || prop("editable")));
    const explicit = node.name?.sources?.some(
      (s) => !s.superseded && s.type === "attribute" && s.value,
    );
    const name = aggregate && !explicit ? "" : text(node.name);
    const mode = prop("live");
    const isLive =
      mode === "polite" ||
      mode === "assertive" ||
      (mode !== "off" && (role === "status" || role === "alert"));
    const phrases = isLive ? [] : region;

    if (role === "StaticText" && (muted || !name || prop("editable"))) return;
    const isFocused = prop("focused") === true;
    if (
      isFocused ||
      role === "StaticText" ||
      fields.has(role) ||
      namedByContents.has(role) ||
      (groups.has(role) && (name || (role !== "form" && role !== "region"))) ||
      (name && (role === "image" || role === "img"))
    ) {
      const invalid = prop("invalid");
      const level = prop("level");
      const checked = prop("checked");
      const expanded = prop("expanded");
      const pressed = prop("pressed");
      const selected = prop("selected");
      const item: Item = {
        id,
        role,
        name,
        parent: parent?.id,
        paragraph,
        lines: role === "StaticText" ? textLines(node, name, index) : undefined,
        description: text(node.description),
        invalid:
          invalid === true || invalid === "true" || invalid === "grammar" || invalid === "spelling",
        disabled: prop("disabled") === true,
        backend: node.backendDOMNodeId,
        level: typeof level === "number" ? level : undefined,
        checked: checked === undefined ? undefined : String(checked),
        expanded: typeof expanded === "boolean" ? expanded : undefined,
        pressed: pressed === undefined ? undefined : String(pressed),
        selected: typeof selected === "boolean" ? selected : undefined,
        required: prop("required") === true,
      };
      if (parent) parent.container = true;
      result.items.push(item);
      if (groups.has(role)) parent = item;
      if (isFocused) focused.push(id);
      if (name) phrases?.push(name);
    }

    // Chromium repeats input values as descendants even if AXNode.value is omitted.
    if (!fields.has(role) && !prop("editable")) {
      const label =
        (role === "LabelText" || role === "caption" || role === "Legend") &&
        node.backendDOMNodeId !== undefined &&
        labels.has(node.backendDOMNodeId);
      const hideText = muted || label || (!!name && (namedByContents.has(role) || cells.has(role)));
      const childContext = { muted: hideText, parent, paragraph, region: phrases };
      for (const child of node.childIds ?? []) visit(child, childContext, depth + 1);
    }
    if (isLive && !prop("busy")) {
      const message = phrases?.join(" ") || name;
      if (message) result.live.set(id, message);
    }
  }

  for (const child of root.childIds ?? []) visit(child, {});
  if (focused.length === 1) result.focus = focused[0] ?? null;
  return result;
}
