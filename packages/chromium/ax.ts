import type { Profile } from "../commands/index.js";
import { cells, dialogs, frames, landmarks, tables, widgets } from "../roles.js";
import { type LiveRegion, liveRegions } from "./live.js";
import { type TableMetadata, tableMetadata } from "./tables.js";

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
  sessionId?: string;
  frameLoaded?: boolean;
  frameBusy?: boolean;
  attrs?: Record<string, string>;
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
  frameId?: string;
  sessionId?: string;
  liveRegion?: string;
  linkHost?: string;
  visited?: boolean;
  spot?: boolean;
  visible?: boolean;
  bounds?: number[];
  spelling?: boolean;
  quoteLevel?: number;
  style?: { font: string; color: string; bold: boolean; italic: boolean; underlined: boolean };
  table?: TableMetadata;
  active?: string;
  modal?: boolean;
  focusable?: boolean;
  current?: string;
  popup?: string;
  orientation?: string;
  range?: string;
  position?: number;
  logicalPosition?: string;
  emptyTextInput?: boolean;
  embeddedGraphic?: boolean;
  frameBusy?: boolean;
  total?: number;
  readonly?: boolean;
  roleDescription?: string;
};

export type Snapshot = {
  profile?: Profile;
  transient?: { priority: "assertive" | "polite"; text: string }[];
  title?: string;
  items: Item[];
  focus: string | null;
  live: Map<string, string>;
  regions?: LiveRegion[];
  modal?: string;
  limited: boolean;
  skipped?: Set<"frame_skipped" | "incomplete_tree">;
};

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
  ...frames,
  ...dialogs,
  ...widgets,
  "figure",
  "feed",
  "directory",
  "math",
  "definition",
  "term",
  "note",
  "radiogroup",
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
  const fieldRoots = new Set<string>();
  const mixed = new Set<string>();
  const editable = new Map<string, string | null>();
  for (const node of nodes) {
    if (fields.has(text(node.role))) fieldRoots.add(node.nodeId);
    if (!frames.has(text(node.role)))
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
    if (field) {
      let parent = parents.get(node.nodeId);
      // Chromium repeats "editable" on descendants of a single input.
      while (parent && !fieldRoots.has(parent) && editable.get(parent) !== null) {
        editable.set(parent, editable.has(parent) ? null : node.nodeId);
        parent = parents.get(parent);
      }
    }
    if (field || groups.has(role) || namedByContents.has(role)) mark(node.nodeId, mixed);
  }
  return { mixed, editable };
}

// Chromium can embed a field value in another element's computed label or hint.
// Sanitize references before projecting either the reading order or live alerts.
function protectFieldReferences(nodes: AXNode[], editable: Map<string, string | null>) {
  const sensitive = new Map<string, string | null>();
  const key = (node: AXNode, backend: number) => `${node.frameId ?? ""}:${backend}`;
  for (const node of nodes) {
    if (node.backendDOMNodeId === undefined) continue;
    if (
      fields.has(text(node.role)) ||
      property(node, "editable")?.value ||
      editable.has(node.nodeId)
    )
      // A label wrapping its own single control supplies that control's name.
      sensitive.set(
        key(node, node.backendDOMNodeId),
        text(node.role) === "LabelText" ? (editable.get(node.nodeId) ?? null) : null,
      );
  }
  if (!sensitive.size) return nodes;
  return nodes.map((node) => {
    const unsafe = (prop: string) =>
      property(node, prop)?.relatedNodes?.some((ref) => {
        const owner = sensitive.get(key(node, ref.backendDOMNodeId));
        return owner !== undefined && (prop !== "labelledby" || owner !== node.nodeId);
      });
    const label = unsafe("labelledby");
    const hint = unsafe("describedby");
    if (!label && !hint) return node;
    return {
      ...node,
      name: label ? undefined : node.name,
      description: hint ? undefined : node.description,
    };
  });
}

function restrictToModals(items: Item[], modals: Map<string | undefined, Item>) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const hosts = new Map<string | undefined, Item>();
  const visible = new Set<string>();
  return items.filter((item) => {
    const parent = item.parent ? byId.get(item.parent) : undefined;
    if (parent && item.frameId !== parent.frameId) hosts.set(item.frameId, parent);
    const host = hosts.get(item.frameId);
    if (host && !visible.has(host.id)) return false;
    const modal = modals.get(item.frameId);
    if (modal && modal !== item && (!parent || parent === host || !visible.has(parent.id)))
      return false;
    if (modal === item) item.parent = host?.id;
    visible.add(item.id);
    return true;
  });
}

type Context = {
  insideControl?: boolean;
  logicalPosition?: string;
  muted?: boolean;
  parent?: Item;
  quoteLevel?: number;
  paragraph?: string;
  frameId?: string;
};

export function snapshot(
  nodes: AXNode[],
  generation: number,
  visitedUrls: ReadonlySet<string> = new Set(),
  profile: Profile = "vo-web-ru@2",
): Snapshot {
  const result: Snapshot = { profile, items: [], focus: null, live: new Map(), limited: false };
  function skip(reason: "frame_skipped" | "incomplete_tree") {
    result.limited = true;
    result.skipped ??= new Set();
    result.skipped.add(reason);
  }
  const root = nodes.find((node) => !node.parentId && text(node.role) === "RootWebArea");
  if (!root) {
    skip("incomplete_tree");
    return result;
  }
  result.title = text(root.name);

  const { mixed, editable } = contentAncestors(nodes);
  nodes = protectFieldReferences(nodes, editable);
  const index = new Map(nodes.map((node) => [node.nodeId, node]));
  const labels = new Set<string>();
  for (const node of nodes) {
    if (node.ignored || !text(node.name)) continue;
    for (const ref of property(node, "labelledby")?.relatedNodes ?? []) {
      labels.add(`${node.frameId}:${ref.backendDOMNodeId}`);
    }
  }

  const visited = new Set<string>();
  const focused: Item[] = [];
  const activeRefs = new Map<Item, number>();

  // CDP returns a flat list, often breadth-first. Only childIds establish reading order.
  function visit(key: string, context: Context, depth = 1) {
    const node = index.get(key);
    // A site can construct arbitrarily deep trees even with scripts alone.
    if (!node || visited.has(key) || depth > 512) {
      skip("incomplete_tree");
      return;
    }
    visited.add(key);
    // A standalone contenteditable without an ARIA role is a focusable generic AX node.
    // Treat its descendants as field contents, just like those of an HTML textarea.
    const rawRole = text(node.role);
    const role =
      rawRole === "generic" &&
      property(node, "focusable")?.value &&
      property(node, "editable")?.value
        ? "textbox"
        : rawRole;
    if (
      (frames.has(role) && !node.frameLoaded && !node.ignored) ||
      role === "RootWebArea" ||
      (node.frameId &&
        context.frameId &&
        node.frameId !== context.frameId &&
        !frames.has(context.parent?.role ?? ""))
    ) {
      skip("frame_skipped");
      return;
    }
    if (node.ignored) {
      for (const child of node.childIds ?? []) visit(child, context, depth + 1);
      return;
    }
    if (role === "InlineTextBox") return;

    const { muted } = context;
    let parent = context.parent;
    const quoteLevel = (context.quoteLevel ?? 0) + (role === "blockquote" ? 1 : 0);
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
    const attrs = node.attrs;
    const attr = (name: string) => attrs?.[`aria-${name}`] ?? text(property(node, name));
    const number = (name: string) => {
      const value = Number(attr(name));
      return Number.isSafeInteger(value) && value > 0 ? value : undefined;
    };
    if (role === "StaticText" && (muted || !name || prop("editable"))) return;
    const isFocused = prop("focused") === true;
    const graphic = role === "image" || role === "img" || role === "Canvas";
    const captions = profile === "vo-web-ru@2";
    // Virtualized widgets may recycle a DOM node and its name for a new record.
    // Keep explicit position changes on an ancestor visible to its descendants.
    const position = [number("posinset"), number("rowindex"), number("colindex")];
    const logicalPosition = position.some(Boolean)
      ? `${context.logicalPosition ?? ""}/${position.join(":")}`
      : context.logicalPosition;
    if (
      isFocused ||
      role === "StaticText" ||
      fields.has(role) ||
      namedByContents.has(role) ||
      (groups.has(role) && (name || (role !== "form" && role !== "region"))) ||
      (graphic && (name || (captions && !context.insideControl))) ||
      (captions && prop("focusable") === true)
    ) {
      const invalid = prop("invalid");
      const level = prop("level");
      const checked = prop("checked");
      const expanded = prop("expanded");
      const pressed = prop("pressed");
      const selected = prop("selected");
      const link = role === "link" ? URL.parse(text(property(node, "url"))) : null;
      const range = ["slider", "scrollbar", "meter", "progressbar"].includes(role);
      const item: Item = {
        id,
        role,
        name,
        frameBusy: node.frameBusy,
        // Never return the input value. The caption may report that a regular
        // writable text input is empty, without revealing anything about passwords.
        emptyTextInput:
          captions &&
          attrs?.["#ordinaryText"] === "true" &&
          ["textbox", "searchbox"].includes(role) &&
          prop("editable") &&
          !prop("readonly") &&
          !prop("disabled")
            ? !node.value?.value
            : undefined,
        embeddedGraphic:
          captions && graphic && context.insideControl && !prop("focusable") ? true : undefined,
        parent: parent?.id,
        frameId: node.frameId,
        sessionId: node.sessionId,
        linkHost: link && ["http:", "https:"].includes(link.protocol) ? link.hostname : undefined,
        visited: link ? visitedUrls.has(link.href) : undefined,
        quoteLevel: role === "blockquote" ? quoteLevel : undefined,
        spelling: invalid === "spelling",
        visible: attrs?.["#visible"] === "true",
        bounds: attrs?.["#bounds"]?.split(",").map(Number),
        style: attrs?.["#font-family"]
          ? {
              font: [attrs["#font-family"], attrs["#font-size"]].join(" "),
              color: attrs["#color"] ?? "",
              bold: Number(attrs["#font-weight"]) >= 600,
              italic: ["italic", "oblique"].includes(attrs["#font-style"] ?? ""),
              underlined: !!attrs["#text-decoration-line"]?.includes("underline"),
            }
          : undefined,
        table: tableMetadata(attrs, role),
        modal: dialogs.has(role) && (prop("modal") === true || attrs?.["aria-modal"] === "true"),
        focusable: prop("focusable") === true,
        current: attr("current"),
        popup: attrs?.["aria-haspopup"] ?? text(property(node, "hasPopup")),
        orientation: attr("orientation"),
        range: range
          ? text(property(node, "valuetext")) ||
            (typeof node.value?.value === "number" ? String(node.value.value) : undefined)
          : undefined,
        position: position[0],
        logicalPosition,
        total: number("setsize"),
        readonly: prop("readonly") === true,
        roleDescription: attr("roledescription"),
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
      if (isFocused) focused.push(item);
      const active = property(node, "activedescendant")?.relatedNodes?.[0]?.backendDOMNodeId;
      if (active !== undefined) activeRefs.set(item, active);
    }

    // Chromium repeats input values as descendants even if AXNode.value is omitted.
    if ((!fields.has(role) || role === "combobox") && !prop("editable")) {
      const label =
        (role === "LabelText" || role === "caption" || role === "Legend") &&
        node.backendDOMNodeId !== undefined &&
        labels.has(`${node.frameId}:${node.backendDOMNodeId}`);
      const hideText = muted || label || (!!name && (namedByContents.has(role) || cells.has(role)));
      const childContext = {
        insideControl: context.insideControl || namedByContents.has(role),
        logicalPosition,
        muted: hideText || role === "combobox",
        parent,
        paragraph,
        quoteLevel,
        frameId: node.frameId,
      };
      for (const child of node.childIds ?? []) visit(child, childContext, depth + 1);
    }
  }

  for (const child of root.childIds ?? []) visit(child, { frameId: root.frameId });

  // Respect an active modal in its own document. A child frame cannot hide the host page.
  const modals = new Map<string | undefined, Item>();
  for (const item of result.items) if (item.modal) modals.set(item.frameId, item);
  if (modals.size) {
    result.items = restrictToModals(result.items, modals);
    result.modal = modals.get(root.frameId)?.id;
  }
  const visible = new Set(result.items);
  const candidates = focused.filter((item) => visible.has(item));
  const deepest = candidates.filter((item) => !frames.has(item.role));
  if (deepest.length === 1) result.focus = deepest[0]?.id ?? null;
  else if (candidates.length === 1) result.focus = candidates[0]?.id ?? null;
  for (const [item, backend] of activeRefs)
    item.active = result.items.find(
      (candidate) => candidate.backend === backend && candidate.frameId === item.frameId,
    )?.id;

  result.regions = liveRegions(nodes, result.items, generation, visited);
  for (const region of result.regions)
    if (!region.busy && region.text) result.live.set(region.id, region.text);
  return result;
}
