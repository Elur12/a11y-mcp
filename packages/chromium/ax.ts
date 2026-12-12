// The subset of Accessibility.getFullAXTree used by the reader.
type AXValue = {
  type?: string;
  value?: unknown;
  relatedNodes?: { backendDOMNodeId: number }[];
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
const landmarks = new Set([
  "main",
  "banner",
  "navigation",
  "contentinfo",
  "search",
  "complementary",
]);

function text(item?: AXValue): string {
  return typeof item?.value === "string" ? item.value.trim() : "";
}

function property(node: AXNode, key: string) {
  return node.properties?.find((p) => p.name === key)?.value;
}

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
  function visit(key: string, muted: boolean, region?: string[], depth = 1) {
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
      for (const child of node.childIds ?? []) visit(child, muted, region, depth + 1);
      return;
    }
    if (role === "InlineTextBox") return;

    const id = `${generation}:${key}`;
    const name = text(node.name);
    const prop = (key: string) => property(node, key)?.value;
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
      landmarks.has(role) ||
      (name && ["image", "img", "form", "region"].includes(role))
    ) {
      const invalid = prop("invalid");
      const level = prop("level");
      const checked = prop("checked");
      const expanded = prop("expanded");
      const pressed = prop("pressed");
      const selected = prop("selected");
      result.items.push({
        id,
        role,
        name,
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
      });
      if (isFocused) focused.push(id);
      if (name) phrases?.push(name);
    }

    // Chromium repeats input values as descendants even if AXNode.value is omitted.
    if (!fields.has(role) && !prop("editable")) {
      const label =
        role === "LabelText" &&
        node.backendDOMNodeId !== undefined &&
        labels.has(node.backendDOMNodeId);
      const hideText = muted || label || namedByContents.has(role);
      for (const child of node.childIds ?? []) visit(child, hideText, phrases, depth + 1);
    }
    if (isLive && !prop("busy")) {
      const message = phrases?.join(" ") || name;
      if (message) result.live.set(id, message);
    }
  }

  for (const child of root.childIds ?? []) visit(child, false);
  if (focused.length === 1) result.focus = focused[0] ?? null;
  return result;
}
