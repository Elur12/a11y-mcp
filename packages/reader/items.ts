import type { Item } from "../chromium/ax.js";
import { redact } from "./privacy.js";

// AX objects are rebuilt every step. An ordinal or label alone cannot identify a target.
export function sameItem(a: Item | undefined, b: Item) {
  return (
    a?.id === b.id &&
    a.role === b.role &&
    a.backend === b.backend &&
    a.name === b.name &&
    a.logicalPosition === b.logicalPosition
  );
}

export function normalize(text: string) {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

export function matchesName(item: Item, query: string) {
  return normalize(redact(item.name)).includes(query);
}
