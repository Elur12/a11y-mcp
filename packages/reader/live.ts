import type { Snapshot } from "../chromium/ax.js";
import type { LiveRegion, Priority } from "../chromium/live.js";
import { redact } from "./privacy.js";

type Batch = { assertive: string[]; polite: string[] };
type Part = LiveRegion["parts"][number];

function regions(snapshot: Snapshot): LiveRegion[] {
  // Older stand-alone reader clients supply only a map of complete messages.
  return (
    snapshot.regions ??
    Array.from(snapshot.live, ([id, text]) => ({
      id,
      text,
      priority: "polite" as const,
      alert: true,
      busy: false,
      ranges: new Map(),
      parts: [{ id, text, relevant: "additions text" }],
    }))
  );
}

function relevant(part: Part, change: "additions" | "removals" | "text") {
  const values = part.relevant.split(/\s+/);
  return values.includes("all") || values.includes(change);
}

function changes(previous: LiveRegion, current: LiveRegion) {
  if (previous.text === current.text) return [];
  const old = new Map(previous.parts.map((part) => [part.id, part]));
  const now = new Set(current.parts.map((part) => part.id));
  const messages: string[] = [];
  const atomic = new Set<string>();
  const include = (part: Part, removal = false) => {
    const range = part.atomic && current.ranges.get(part.atomic);
    if (part.atomic && range && range[0] !== range[1]) {
      if (atomic.has(part.atomic)) return;
      atomic.add(part.atomic);
      messages.push(
        current.parts
          .slice(...range)
          .map((p) => p.text)
          .join(" "),
      );
    } else messages.push(removal ? `Удалено, ${part.text}` : part.text);
  };
  // Replacing .textContent can allocate a new AX id even when the element
  // itself is unchanged. Match surviving ids before pairing replaced text.
  const replaced = new Map<string, Part[]>();
  for (let i = previous.parts.length - 1; i >= 0; i--) {
    const part = previous.parts[i];
    if (!part?.textParent || now.has(part.id)) continue;
    const candidates = replaced.get(part.textParent) ?? [];
    candidates.push(part);
    replaced.set(part.textParent, candidates);
  }
  for (const part of current.parts) {
    const before =
      old.get(part.id) ?? (part.textParent ? replaced.get(part.textParent)?.pop() : undefined);
    if (before) old.delete(before.id);
    if (before?.text === part.text) continue;
    if (
      relevant(part, before ? "text" : "additions") ||
      (!before && part.textParent && relevant(part, "text"))
    )
      include(part);
  }
  for (const part of old.values()) {
    if (relevant(part, "removals")) include(part, true);
  }
  return messages;
}

function empty(region: LiveRegion): LiveRegion {
  return { ...region, text: "", parts: [], ranges: new Map() };
}

export class LiveReader {
  private previous = new Map<string, LiveRegion>();
  private pending = { assertive: new Set<string>(), polite: new Set<string>() };
  private started = false;

  constructor(snapshot: Snapshot) {
    for (const region of regions(snapshot)) {
      this.previous.set(region.id, region.busy ? empty(region) : region);
    }
  }

  initial() {
    if (this.started) return [];
    this.started = true;
    for (const region of this.previous.values()) {
      if (region.alert && !region.busy) this.enqueue(region.priority, region.text);
    }
    const { assertive, polite } = this.drain();
    return [...assertive, ...polite];
  }

  private enqueue(priority: Priority, message: string) {
    const text = redact(message).replace(/\s+/gu, " ").trim();
    if (!text || this.pending.assertive.has(text)) return;
    if (priority === "assertive") this.pending.polite.delete(text);
    // Retain at most a ring buffer's worth. Urgent messages take precedence
    // over the tail of the polite queue when a burst fills the buffer.
    if (this.pending[priority].size < 128) this.pending[priority].add(text);
  }

  // Intermediate snapshots may capture an alert that disappears before
  // focus settles. Never move the cursor or expose intermediate field state.
  observe(snapshot: Snapshot) {
    this.started = true;
    for (const { priority, text } of snapshot.transient ?? []) this.enqueue(priority, text);
    const next = new Map<string, LiveRegion>();
    for (const region of regions(snapshot)) {
      const before = this.previous.get(region.id);
      if (region.busy) {
        next.set(region.id, before ?? empty(region));
        continue;
      }
      if (before) {
        for (const message of changes(before, region)) this.enqueue(region.priority, message);
      } else if (region.alert) {
        this.enqueue(region.priority, region.text);
      }
      next.set(region.id, region);
    }
    this.previous = next;
  }

  private drain(): Batch {
    const assertive = [...this.pending.assertive];
    const batch = { assertive, polite: [...this.pending.polite].slice(0, 128 - assertive.length) };
    this.pending.assertive.clear();
    this.pending.polite.clear();
    return batch;
  }

  update(snapshot: Snapshot) {
    this.observe(snapshot);
    return this.drain();
  }
}
