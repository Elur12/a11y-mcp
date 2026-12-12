import type { Item } from "../chromium/ax.js";
import { arrowActions, levels, reverseLevels, singleKeys } from "../commands/quick-nav.js";
import { controls, landmarks, tables } from "../roles.js";
import { matchesName, normalize, sameItem } from "./items.js";

function contents(items: Item[], container: Item) {
  // Items are in pre-order. Stop at the first sibling, including for nested containers.
  const parents = new Set([container.id]);
  const children: Item[] = [];
  for (let i = items.indexOf(container) + 1; i < items.length; i++) {
    const child = items[i];
    if (!child?.parent || !parents.has(child.parent)) break;
    children.push(child);
    if (child.container) parents.add(child.id);
  }
  return children;
}

export class Groups {
  private stack: Item[] = [];
  private scope: Item[];

  constructor(private document: Item[]) {
    this.scope = document;
  }

  get items() {
    return this.scope;
  }

  // Plain browsing is linear. Inside an entered group, step over a nested
  // container in one move. Searches and the rotor may still jump into it.
  get stops() {
    const parent = this.stack.at(-1);
    return parent ? this.scope.filter((item) => item.parent === parent.id) : this.scope;
  }

  reset() {
    this.stack = [];
    this.scope = this.document;
  }

  refresh(items: Item[], current?: Item) {
    this.document = items;
    this.scope = items;
    if (!this.stack.length) return true;
    const updated: Item[] = [];
    for (const previous of this.stack) {
      const parent = this.scope.find((item) => sameItem(item, previous));
      if (!parent?.container) {
        this.reset();
        return false;
      }
      updated.push(parent);
      this.scope = contents(this.scope, parent);
    }
    if (!current || !this.scope.includes(current)) {
      this.reset();
      return false;
    }
    this.stack = updated;
    return true;
  }

  enter(cursor: Item) {
    if (!cursor.container) return;
    const children = contents(this.scope, cursor);
    if (!children.length) return;
    this.stack.push(cursor);
    this.scope = children;
    return children[0];
  }

  exit(all: boolean) {
    if (all) this.stack.splice(1);
    const target = this.stack.pop();
    const parent = this.stack.at(-1);
    this.scope = parent ? contents(this.document, parent) : this.document;
    return target;
  }
}

export class Search {
  private query = "";

  find(items: Item[], cursor: Item, subject: string, step: number, query?: string, level?: number) {
    if (query !== undefined) this.query = normalize(query);
    const matches = (item: Item) => {
      switch (subject) {
        case "item":
          return true;
        case "sameLevelHeading":
          return (
            cursor.role === "heading" &&
            cursor.level !== undefined &&
            item.role === "heading" &&
            item.level === cursor.level
          );
        case "sameType":
          return item.role === cursor.role;
        case "differentType":
          return item.role !== cursor.role;
        case "control":
          return controls.has(item.role);
        case "landmark":
          return landmarks.has(item.role);
        case "table":
          return tables.has(item.role);
        case "textField":
          return ["textbox", "searchbox"].includes(item.role);
        case "graphic":
          return item.role === "image" || item.role === "img";
        case "text":
          return this.query && matchesName(item, this.query);
        case "heading":
          return item.role === "heading" && (level === undefined || item.level === level);
        default:
          return item.role === subject;
      }
    };
    const start = items.indexOf(cursor) + (query === undefined ? step : 0);
    for (let i = start; i >= 0 && i < items.length; i += step) {
      const item = items[i];
      if (item && matches(item)) return item;
    }
  }
}

const categories = [
  ["heading", "Заголовки"],
  ["link", "Ссылки"],
  ["control", "Элементы управления"],
  ["landmark", "Ориентиры"],
  ["table", "Таблицы"],
  ["list", "Списки"],
  ["graphic", "Изображения"],
  ["text.character", "Символы"],
  ["text.word", "Слова"],
  ["text.line", "Строки"],
  ["text.sentence", "Предложения"],
  ["text.paragraph", "Абзацы"],
] as const;

type QuickAction =
  | { result: string; speech: string[] }
  | { command: string }
  | { subject: string; step: number; level?: number };

export class QuickNav {
  private single = false;
  private arrows = false;
  private index = 0;

  perform(command: string, key = ""): QuickAction {
    if (command === "quickNav.single" || command === "quickNav.arrows") {
      const mode = command === "quickNav.single" ? "single" : "arrows";
      this[mode] = !this[mode];
      const name = mode === "single" ? "Одноклавишная навигация" : "Навигация стрелками";
      return this[mode]
        ? { result: "enabled", speech: [`${name} включена`] }
        : { result: "disabled", speech: [`${name} выключена`] };
    }
    const off = { result: "quick_nav_off", speech: [] };
    const subject = singleKeys.get(key.toLowerCase());
    if (subject) {
      if (!this.single) return off;
      return { subject, step: key === key.toLowerCase() ? 1 : -1 };
    }
    const level = levels.indexOf(key);
    const reverse = reverseLevels.indexOf(key);
    if (key.length === 1 && (level >= 0 || reverse >= 0)) {
      if (!this.single) return off;
      return { subject: "heading", step: level >= 0 ? 1 : -1, level: Math.max(level, reverse) + 1 };
    }
    const action = arrowActions.get(key);
    if (action) return this.arrows ? { command: action } : off;
    if (!["Left+Up", "Right+Up", "Up", "Down"].includes(key))
      return { result: "unsupported_action", speech: [] };
    if (!this.arrows) return off;
    if (key.endsWith("+Up")) {
      this.index =
        (this.index + (key === "Right+Up" ? 1 : -1) + categories.length) % categories.length;
      return { result: "read", speech: [categories[this.index]?.[1] ?? ""] };
    }
    const [target] = categories[this.index] ?? categories[0];
    const forward = key === "Down";
    return target.startsWith("text.")
      ? { command: `${target}.${forward ? "next" : "previous"}` }
      : { subject: target, step: forward ? 1 : -1 };
  }
}
