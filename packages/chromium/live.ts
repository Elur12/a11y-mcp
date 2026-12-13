import { frames } from "../roles.js";
import type { AXNode, Item } from "./ax.js";

export type Priority = "assertive" | "polite";
type Part = {
  id: string;
  text: string;
  relevant: string;
  atomic?: string;
  textParent?: string;
};

export type LiveRegion = {
  id: string;
  priority: Priority;
  alert: boolean;
  busy: boolean;
  text: string;
  parts: Part[];
  ranges: Map<string, [number, number]>;
};

type Context = {
  busy: boolean;
  relevant?: string;
  atomic?: string;
  region?: LiveRegion;
  hidden?: boolean;
};

function normalize(raw: unknown) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : undefined;
}

function setting(node: AXNode, key: string) {
  // CDP may omit an explicit "off" and overrides nested inside a live region.
  return node.attrs?.[`aria-${key}`] ?? node.properties?.find((p) => p.name === key)?.value.value;
}

function priority(node: AXNode, role: unknown) {
  const live = normalize(setting(node, "live"));
  if (live === "off" || live === "polite" || live === "assertive") return live;
  if (role === "status" || role === "log") return "polite";
  if (role === "alert") return "assertive";
  if (role === "timer" || role === "marquee") return "off";
}

// A live update can use only the same safe, exposed content as ordinary reading.
// In particular, never concatenate AX values, inline boxes or unprojected field text.
export function liveRegions(
  nodes: AXNode[],
  items: Item[],
  generation: number,
  projected?: ReadonlySet<string>,
): LiveRegion[] {
  const regions: LiveRegion[] = [];
  const root = nodes.find((n) => !n.parentId && n.role?.value === "RootWebArea");
  if (!root) return regions;
  const index = new Map(nodes.map((n) => [n.nodeId, n]));
  const readable = new Map(items.map((item) => [item.id, item]));
  const modalFrames = new Set(items.filter((item) => item.modal).map((item) => item.frameId));
  const visited = new Set<string>();

  function visit(key: string, parent: string, inherited: Context, depth: number) {
    const node = index.get(key);
    if (!node || (depth > 0 && projected && !projected.has(key)) || depth > 512 || visited.has(key))
      return;
    visited.add(key);
    const role = node.role?.value;
    if (role === "InlineTextBox") return;
    const frame = node.frameId;
    const context: Context =
      role === "RootWebArea" || (frame && frame !== index.get(parent)?.frameId)
        ? { busy: false, hidden: inherited.hidden || modalFrames.has(frame) }
        : { ...inherited };
    const id = `${generation}:${key}`;
    if (typeof role === "string" && frames.has(role) && !readable.has(id)) return;
    if (context.hidden && readable.get(id)?.modal) context.hidden = false;
    const mode = priority(node, role);
    const busy = setting(node, "busy");
    context.busy ||= busy === 1 || busy === true || normalize(busy) === "true";
    const relevant =
      normalize(node.attrs?.["aria-relevant"]) ??
      context.relevant ??
      normalize(setting(node, "relevant"));
    if (relevant) context.relevant = relevant;

    if (mode === "off") {
      context.region = undefined;
      context.atomic = undefined;
    } else if (mode && !node.ignored && !context.hidden) {
      context.region = {
        id,
        priority: mode,
        alert: role === "alert",
        busy: context.busy,
        text: "",
        parts: [],
        ranges: new Map(),
      };
      context.atomic = undefined;
      regions.push(context.region);
    }
    const region = context.region;
    const start = region?.parts.length ?? 0;
    if (region) {
      // Hold an enclosing region while a descendant is being assembled. This
      // also prevents an atomic announcement from exposing unfinished content.
      region.busy ||= context.busy;
      const atomic = setting(node, "atomic");
      if (atomic === false || normalize(atomic) === "false") context.atomic = undefined;
      else if (
        atomic === true ||
        normalize(atomic) === "true" ||
        role === "alert" ||
        role === "status"
      )
        context.atomic = id;

      const item = readable.get(id);
      // An alert or status may have its own author-provided AX label but no
      // navigable wrapper. It is not a second stop in the reading order.
      const label =
        !node.ignored &&
        (role === "alert" || role === "status" || role === "log") &&
        typeof node.name?.value === "string"
          ? node.name.value.trim()
          : "";
      const text = item?.name || label;
      if (text) {
        region.parts.push({
          id,
          text,
          relevant: context.relevant ?? "additions text",
          atomic: context.atomic,
          textParent: role === "StaticText" ? parent : undefined,
        });
      }
    }

    for (const child of node.childIds ?? []) visit(child, key, context, depth + 1);
    if (region && context.atomic === id) region.ranges.set(id, [start, region.parts.length]);
    if (region?.id === id) {
      region.text = region.parts.map((p) => p.text).join(" ");
      for (const part of region.parts) {
        const first = readable.get(part.id);
        if (first) {
          first.liveRegion = id;
          break;
        }
      }
    }
  }

  visit(root.nodeId, "", { busy: false }, 0);
  return regions;
}
