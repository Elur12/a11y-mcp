import type { Item } from "../chromium/ax.js";
import type { Operation } from "../commands/index.js";
import {
  arrowActions,
  levels,
  reverseLevels,
  reverseRu,
  ruKeys,
  singleKeys,
} from "../commands/quick-nav.js";
import { cells, controls, dialogs, frames, landmarks, tables, widgets } from "../roles.js";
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
  rows = true;
  private scope: Item[];

  constructor(
    private document: Item[],
    private captions = false,
  ) {
    this.scope = document;
  }

  get items() {
    return this.scope;
  }

  // Plain browsing is linear. Inside an entered group, step over a nested
  // container in one move. Searches and the rotor may still jump into it.
  get stops() {
    const parent = this.stack.at(-1);
    if (parent && !this.rows && tables.has(parent.role)) {
      const rows = new Set(
        this.scope
          .filter((item) => item.parent === parent.id && item.role === "row")
          .map((item) => item.id),
      );
      const stops = this.scope.filter(
        (item) => cells.has(item.role) && rows.has(item.parent ?? ""),
      );
      if (stops.length) return stops;
    }
    const direct = parent ? this.scope.filter((item) => item.parent === parent.id) : this.scope;
    // Inside a frame the unnamed main landmark does not trap linear navigation.
    // Keep it available for explicit interaction and landmark searches.
    if (this.captions && parent && frames.has(parent.role)) {
      const parents = new Set([parent.id]);
      for (const child of direct) if (child.role === "main" && !child.name) parents.add(child.id);
      return this.scope.filter(
        (item) => item.parent && parents.has(item.parent) && !item.embeddedGraphic,
      );
    }
    return this.captions ? direct.filter((item) => !item.embeddedGraphic) : direct;
  }

  reset() {
    this.stack = [];
    this.scope = this.document;
  }

  boundary(first: boolean, cursor?: Item) {
    // A heading jump may put the cursor directly inside the page's main
    // landmark. Home still follows its current contents, including notices.
    if (this.captions && !this.stack.length && cursor?.parent) {
      const owner = this.scope.find((item) => item.id === cursor.parent);
      if (owner?.role === "main" && !owner.name) {
        return contents(this.scope, owner)
          .filter((item) => item.parent === owner.id && !item.embeddedGraphic)
          .at(first ? 0 : -1);
      }
    }
    return this.stops.at(first ? 0 : -1);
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
    return this.stops[0];
  }

  exit(all: boolean, cursor?: Item) {
    const current = this.stack.at(-1);
    // Linear movement inside a frame can implicitly enter its main landmark.
    // Exit that landmark first, then the frame on the following request.
    if (!all && this.captions && current && frames.has(current.role) && cursor?.parent) {
      const byId = new Map(this.scope.map((item) => [item.id, item]));
      let candidate = byId.get(cursor.parent);
      while (candidate) {
        if (candidate.role === "main" && !candidate.name && candidate.parent === current.id)
          return candidate;
        candidate = candidate.parent ? byId.get(candidate.parent) : undefined;
      }
    }
    if (all) this.stack.splice(1);
    const target = this.stack.pop();
    // A direct jump to a frame can bypass its outer main landmark. Returning
    // one level restores that scope, including the Home and End boundaries.
    if (
      !all &&
      this.captions &&
      target &&
      frames.has(target.role) &&
      !this.stack.length &&
      target.parent
    ) {
      const owner = this.document.find((item) => item.id === target.parent);
      if (owner?.role === "main" && !owner.name) this.stack.push(owner);
    }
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
        case "frame":
          return frames.has(item.role);
        case "dialog":
          return dialogs.has(item.role);
        case "widget":
          return widgets.has(item.role);
        case "liveRegion":
          return !!item.liveRegion;
        case "invalid":
          return item.invalid;
        case "misspelled":
          return item.spelling;
        case "webSpot":
          return item.spot;
        case "visitedLink":
          return item.role === "link" && item.visited;
        case "sameLevelBlockquote":
          return (
            cursor.role === "blockquote" &&
            item.role === cursor.role &&
            item.quoteLevel === cursor.quoteLevel
          );
        case "bold":
          return item.style?.bold;
        case "italic":
          return item.style?.italic;
        case "underlined":
          return item.style?.underlined;
        case "plainText":
          return (
            item.role === "StaticText" &&
            item.style &&
            !item.style.bold &&
            !item.style.italic &&
            !item.style.underlined
          );
        case "fontChange":
          return item.name && item.style && cursor.style && item.style.font !== cursor.style.font;
        case "colorChange":
          return item.name && item.style && cursor.style && item.style.color !== cursor.style.color;
        case "styleChange":
          return (
            item.name &&
            item.style &&
            cursor.style &&
            JSON.stringify(item.style) !== JSON.stringify(cursor.style)
          );
        case "control":
          return controls.has(item.role);
        case "landmark":
          return landmarks.has(item.role);
        case "table":
          return tables.has(item.role);
        case "textField":
          return ["textbox", "searchbox"].includes(item.role);
        case "graphic":
          return item.role === "image" || item.role === "img" || item.role === "Canvas";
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
  ["frame", "Фреймы"],
  ["dialog", "Диалоги"],
  ["article", "Статьи"],
  ["liveRegion", "Живые области"],
  ["button", "Кнопки"],
  ["textField", "Текстовые поля"],
  ["checkbox", "Флажки"],
  ["radio", "Радиокнопки"],
  ["treeitem", "Элементы дерева"],
  ["sameType", "Тот же тип"],
  ["StaticText", "Текст"],
  ["invalid", "Ошибки"],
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
  private ru = false;
  private custom = new Map<string, string>();
  private binding(key: string) {
    return (this.ru ? "ru" : "latin") + key.toLowerCase();
  }
  private action(subject: string, step: number): QuickAction {
    return subject.startsWith("text.")
      ? { command: `${subject}.${step === 1 ? "next" : "previous"}` }
      : { subject, step };
  }

  perform(command: string, params: Operation["params"]): QuickAction {
    const { key = "", layout, target, single, arrows } = params;
    if (command === "quickNav.reset") {
      this.single = this.arrows = this.ru = false;
      this.index = 0;
      this.custom.clear();
      return { result: "reset", speech: ["Быстрая навигация выключена, настройки сброшены"] };
    }
    if (command === "quickNav.bind" && target) {
      this.custom.set(this.binding(key), target);
      return { result: "configured", speech: ["Назначение клавиши изменено"] };
    }
    if (command === "quickNav.configure") {
      if (layout) this.ru = layout === "ru";
      if (single !== undefined) this.single = single;
      if (arrows !== undefined) this.arrows = arrows;
      if (target) this.index = categories.findIndex(([id]) => id === target);
      return {
        result: "configured",
        speech: [
          `${this.ru ? "Русская" : "Латинская"} раскладка, одноклавишная навигация ${this.single ? "включена" : "выключена"}, навигация стрелками ${this.arrows ? "включена" : "выключена"}, ${categories[this.index]?.[1]}`,
        ],
      };
    }
    if (command === "quickNav.single" || command === "quickNav.arrows") {
      const mode = command === "quickNav.single" ? "single" : "arrows";
      this[mode] = !this[mode];
      const name = mode === "single" ? "Одноклавишная навигация" : "Навигация стрелками";
      return this[mode]
        ? { result: "enabled", speech: [`${name} включена`] }
        : { result: "disabled", speech: [`${name} выключена`] };
    }
    const off = { result: "quick_nav_off", speech: [] };
    const subject =
      this.custom.get(this.binding(key)) ?? (this.ru ? ruKeys : singleKeys).get(key.toLowerCase());
    if (subject) {
      if (!this.single) return off;
      return this.action(subject, key === key.toLowerCase() ? 1 : -1);
    }
    const level = levels.indexOf(key);
    const reverse = (this.ru ? reverseRu : reverseLevels).indexOf(key);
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
    const [arrowTarget] = categories[this.index] ?? categories[0];
    return this.action(arrowTarget, key === "Down" ? 1 : -1);
  }
}

// Compare layout boxes locally. Neither geometry nor DOM identifiers are exposed.
export function nearby(items: Item[], cursor: Item, direction: string) {
  const origin = cursor.bounds;
  if (!origin) return;
  const vertical = direction === "up" || direction === "down";
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const centers = (bounds: number[]) => {
    const [x = 0, y = 0, w = 0, h = 0] = bounds;
    return vertical
      ? { along: y + h / 2, cross: x + w / 2, span: w }
      : { along: x + w / 2, cross: y + h / 2, span: h };
  };
  const start = centers(origin);
  let nearest: Item | undefined;
  let distance = Infinity;
  for (const item of items) {
    if (
      item === cursor ||
      item.frameId !== cursor.frameId ||
      !item.bounds ||
      !item.visible ||
      (!item.name && item.container)
    )
      continue;
    const candidate = centers(item.bounds);
    const delta = sign * (candidate.along - start.along);
    if (delta < 1) continue;
    const lateral = Math.abs(candidate.cross - start.cross);
    const gap = Math.max(0, lateral - (start.span + candidate.span) / 2);
    const score = delta + gap * 4 + lateral / 4;
    if (score < distance) {
      distance = score;
      nearest = item;
    }
  }
  return nearest;
}
