import type { Item } from "../chromium/ax.js";
import { redact } from "./privacy.js";

type Describe = (item: Item) => string;
type Outcome = { result: string; speech: string[]; move?: Item };
type Spot = { item: Item; watching: boolean; spoken: string; missing: boolean };

function reply(result: string, message?: string): Outcome {
  return { result, speech: message ? [message] : [] };
}

function phrase(item: Item, describe: Describe) {
  return redact(describe(item)).replace(/\s+/gu, " ").trim();
}

// Only a watched object with a stable backend may report a changed name.
// A matching ordinal, AX id or label alone never authorizes a replacement.
function matches(current: Item, saved: Item, watching = false) {
  return (
    current.id === saved.id &&
    current.backend === saved.backend &&
    current.frameId === saved.frameId &&
    current.sessionId === saved.sessionId &&
    current.role === saved.role &&
    (current.name === saved.name || (watching && saved.backend !== undefined))
  );
}

export class SpotReader {
  private slots = new Map<number, Spot>();
  private preview?: { slot: number; spoken: string };

  private resolve(slot: number, items: Item[]) {
    const saved = this.slots.get(slot);
    return saved && items.find((item) => matches(item, saved.item));
  }

  update(items: Item[], describe: Describe): string[] {
    const speech: string[] = [];
    for (const [slot, spot] of this.slots) {
      const current = items.find((item) => item.id === spot.item.id);
      if (!current || !matches(current, spot.item, spot.watching)) {
        if (this.preview?.slot === slot) this.preview = undefined;
        if (spot.watching && !spot.missing) speech.push(`Точка ${slot} недоступна`);
        // A modal can temporarily hide the original item. Discard its slot
        // permanently if another object has taken the same AX id.
        if (current) this.slots.delete(slot);
        else spot.missing = true;
        continue;
      }
      const spoken = phrase(current, describe);
      if (this.preview?.slot === slot && this.preview.spoken !== spoken) this.preview = undefined;
      if (spot.watching && (spot.missing || spot.spoken !== spoken))
        speech.push(`Точка ${slot}, ${spoken}`);
      spot.item = { ...current };
      spot.spoken = spoken;
      spot.missing = false;
    }
    return speech;
  }

  perform(
    command: string,
    slot: number | undefined,
    items: Item[],
    cursor: Item | undefined,
    describe: Describe,
  ): Outcome {
    if (["spot.next", "spot.previous", "spot.chooser", "spot.select"].includes(command)) {
      if (slot !== undefined) return reply("invalid_params");
      if (command === "spot.select") {
        const preview = this.preview;
        this.preview = undefined;
        if (!preview) return reply("not_found");
        const item = this.resolve(preview.slot, items);
        if (!item || phrase(item, describe) !== preview.spoken) return reply("not_found");
        return { ...reply("moved", preview.spoken), move: item };
      }
      const step = command === "spot.previous" ? -1 : 1;
      if (command === "spot.chooser") this.preview = undefined;
      const start = this.preview ? this.preview.slot + step : step > 0 ? 0 : 9;
      for (let number = start; number >= 0 && number <= 9; number += step) {
        const item = this.resolve(number, items);
        if (!item) continue;
        const spoken = phrase(item, describe);
        this.preview = { slot: number, spoken };
        return reply("read", `Точка ${number}, ${spoken}`);
      }
      return this.preview
        ? reply("end_of_group", step > 0 ? "Конец списка" : "Начало списка")
        : reply("not_found", "Нет доступных точек");
    }
    if (!["spot.set", "spot.go", "spot.read", "spot.clear", "spot.watch"].includes(command))
      return reply("unsupported_command");
    if (slot === undefined || !Number.isInteger(slot) || slot < 0 || slot > 9)
      return reply("invalid_params");
    if (command === "spot.set") {
      const current = cursor && items.find((item) => matches(item, cursor));
      if (!current) return reply("cursor_lost");
      this.slots.set(slot, {
        item: { ...current },
        spoken: phrase(current, describe),
        watching: false,
        missing: false,
      });
      this.preview = undefined;
      return reply("stored", "Позиция сохранена");
    }
    const spot = this.slots.get(slot);
    if (!spot) return reply("not_found");
    if (command === "spot.clear") {
      this.slots.delete(slot);
      if (this.preview?.slot === slot) this.preview = undefined;
      return reply("removed", `Точка ${slot} удалена`);
    }
    if (command === "spot.watch" && spot.watching) {
      spot.watching = false;
      return reply("disabled", `Точка ${slot}, наблюдение выключено`);
    }
    const item = this.resolve(slot, items);
    if (!item) return reply("not_found");
    const spoken = phrase(item, describe);
    if (command === "spot.watch") {
      spot.watching = true;
      spot.spoken = spoken;
      spot.missing = false;
      return reply("enabled", `Точка ${slot}, наблюдение включено`);
    }
    if (command === "spot.read") return reply("read", `Точка ${slot}, ${spoken}`);
    this.preview = undefined;
    return { ...reply("moved", spoken), move: item };
  }
}
