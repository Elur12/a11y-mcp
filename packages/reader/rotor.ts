import type { Item } from "../chromium/ax.js";
import { controls, landmarks, tables } from "../roles.js";
import { matchesName, normalize, sameItem } from "./items.js";

const categories = [
  { id: "headings", name: "Заголовки", roles: new Set(["heading"]) },
  { id: "links", name: "Ссылки", roles: new Set(["link"]) },
  { id: "landmarks", name: "Ориентиры", roles: landmarks },
  { id: "controls", name: "Элементы управления", roles: controls },
  { id: "tables", name: "Таблицы", roles: tables },
  { id: "lists", name: "Списки", roles: new Set(["list"]) },
  { id: "images", name: "Изображения", roles: new Set(["image", "img"]) },
];

type Params = { category?: string; direction?: string; query?: string; level?: number };
type Result = { result: string; speech: string[]; move?: Item };
type State = {
  category: (typeof categories)[number];
  query: string;
  level?: number;
  preview?: Item;
};

function say(result: string, message: string): Result {
  return { result, speech: [message] };
}

function matches(candidate: Item, preview: Item) {
  return sameItem(candidate, preview) && candidate.level === preview.level;
}

export class Rotor {
  private state?: State;

  get active() {
    return this.state !== undefined;
  }

  reset() {
    this.state = undefined;
  }

  perform(
    command: string,
    params: Params,
    items: Item[],
    cursor: Item | undefined,
    describe: (item: Item) => string,
  ): Result {
    const invalid = { result: "invalid_params", speech: [] };
    const { category, direction, query, level } = params;
    const step = direction === "next" ? 1 : direction === "previous" ? -1 : 0;
    let state = this.state;
    if (command === "rotor.open") {
      const target = categories.find((entry) => entry.id === (category ?? "headings"));
      if (!target) return invalid;
      state = { category: target, query: "" };
    } else if (!state) {
      return say("rotor_closed", "Ротор закрыт");
    } else if (command === "rotor.cancel") {
      this.reset();
      return say("cancelled", "Ротор закрыт");
    } else if (command === "rotor.category") {
      if (step && category !== undefined) return invalid;
      const target = step
        ? categories.at((categories.indexOf(state.category) + step) % categories.length)
        : categories.find((entry) => entry.id === category);
      if (!target) return invalid;
      state = { category: target, query: "" };
    } else if (command === "rotor.filter") {
      if (level === undefined && query === undefined) return invalid;
      if (
        level !== undefined &&
        (state.category.id !== "headings" || !Number.isInteger(level) || level < 1 || level > 6)
      )
        return invalid;
      state = { category: state.category, query: normalize(query ?? ""), level };
    } else if (command === "rotor.item") {
      if (!step) return invalid;
    } else if (command !== "rotor.select") {
      return { result: "unsupported_command", speech: [] };
    }
    this.state = state;

    // Filtering must not reveal URL or token substrings omitted from speech.
    const choices = items.filter(
      (item) =>
        state.category.roles.has(item.role) &&
        (state.level === undefined || item.level === state.level) &&
        (!state.query || matchesName(item, state.query)),
    );
    const empty = () => say("not_found", `${state.category.name}, ничего не найдено`);
    let index = 0;
    const preview = state.preview;
    if (preview) {
      // Re-resolve the announced item, never its old ordinal or its name alone.
      index = choices.findIndex((item) => matches(item, preview));
      const current = choices[index];
      if (!current) {
        this.reset();
        return say("rotor_item_lost", "Элемент изменился или исчез. Ротор закрыт");
      }
      if (command === "rotor.select") {
        this.reset();
        return { result: "moved", speech: [describe(current)], move: current };
      }
      index += step;
      if (!choices[index]) return say("end_of_group", step < 0 ? "Начало списка" : "Конец списка");
    } else if (command === "rotor.select") {
      return empty();
    } else if (command === "rotor.item") {
      index = step < 0 ? choices.length - 1 : 0;
    } else if (command !== "rotor.filter" && cursor) {
      index = Math.max(
        0,
        choices.findIndex((item) => matches(item, cursor)),
      );
    }
    const item = choices[index];
    if (!item) return empty();
    state.preview = { ...item };
    return say(
      "read",
      `${state.category.name}, ${index + 1} из ${choices.length}, ${describe(item)}`,
    );
  }
}
