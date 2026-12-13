import type { Item } from "../chromium/ax.js";
import { controls, dialogs, frames, landmarks, tables, widgets } from "../roles.js";
import { matchesName, normalize, sameItem } from "./items.js";

const categories: {
  id: string;
  name: string;
  roles?: Set<string>;
  match?: (item: Item) => boolean;
}[] = [
  { id: "headings", name: "Заголовки", roles: new Set(["heading"]) },
  { id: "links", name: "Ссылки", roles: new Set(["link"]) },
  { id: "landmarks", name: "Ориентиры", roles: landmarks },
  { id: "controls", name: "Элементы управления", roles: controls },
  { id: "tables", name: "Таблицы", roles: tables },
  { id: "lists", name: "Списки", roles: new Set(["list"]) },
  { id: "images", name: "Изображения", roles: new Set(["image", "img", "Canvas"]) },
  { id: "frames", name: "Фреймы", roles: frames },
  { id: "dialogs", name: "Диалоги", roles: dialogs },
  { id: "liveRegions", name: "Живые области", match: (i) => !!i.liveRegion },
  { id: "articles", name: "Статьи", roles: new Set(["article"]) },
  { id: "buttons", name: "Кнопки", roles: new Set(["button", "DisclosureTriangle"]) },
  { id: "textFields", name: "Текстовые поля", roles: new Set(["textbox", "searchbox"]) },
  { id: "checkboxes", name: "Флажки", roles: new Set(["checkbox", "switch"]) },
  { id: "radioButtons", name: "Радиокнопки", roles: new Set(["radio"]) },
  { id: "forms", name: "Формы", roles: new Set(["form"]) },
  { id: "invalid", name: "Ошибки", match: (i) => i.invalid },
  { id: "blockquotes", name: "Цитаты", roles: new Set(["blockquote"]) },
  {
    id: "visitedLinks",
    name: "Посещённые ссылки",
    match: (i) => i.role === "link" && i.visited === true,
  },
  {
    id: "unvisitedLinks",
    name: "Непосещённые ссылки",
    match: (i) => i.role === "link" && i.visited === false,
  },
  { id: "webSpots", name: "Веб-точки", match: (i) => !!i.spot },
  {
    id: "autoWebSpots",
    name: "Автоматические веб-точки",
    match: (i) => landmarks.has(i.role) || ["heading", "article", "form"].includes(i.role),
  },
  { id: "widgets", name: "Виджеты", roles: widgets },
  { id: "tabs", name: "Вкладки", roles: new Set(["tab"]) },
  { id: "menus", name: "Меню", roles: new Set(["menu", "menubar", "MenuListPopup"]) },
  { id: "treeItems", name: "Элементы дерева", roles: new Set(["treeitem"]) },
];

type Params = { category?: string; direction?: string; query?: string; level?: number };
type Result = { result: string; speech: string[]; move?: Item };
type State = {
  menu?: boolean;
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
  order = categories;
  constructor(private captions = false) {
    if (captions) {
      const first = ["links", "headings", "controls", "landmarks", "frames"];
      this.order = first
        .flatMap((id) => categories.filter((entry) => entry.id === id))
        .concat(categories.filter((entry) => !first.includes(entry.id)));
    }
  }

  private title(entry: State["category"]) {
    return this.captions && entry.id === "frames" ? "Кадры" : entry.name;
  }
  private mode = 0;
  current(items: Item[]) {
    const preview = this.state?.preview;
    return preview ? items.find((i) => matches(i, preview)) : undefined;
  }
  direct(
    command: string,
    items: Item[],
    cursor: Item | undefined,
    describe: (item: Item) => string,
  ): Result {
    const step = command.endsWith("next") ? 1 : -1;
    const change = command.startsWith("rotor.mode.");
    if (change) this.mode = (this.mode + step + this.order.length) % this.order.length;
    const category = this.order[this.mode];
    if (!category) return { result: "not_found", speech: [] };
    if (change) return say("read", this.title(category));
    if (!cursor) return { result: "cursor_lost", speech: [] };
    for (let i = items.indexOf(cursor) + step; i >= 0 && i < items.length; i += step) {
      const target = items[i];
      if (target && (category.roles?.has(target.role) || category.match?.(target)))
        return { result: "moved", speech: [describe(target)], move: target };
    }
    return say("not_found", "Больше элементов нет");
  }

  configure(names: string[]) {
    const entries = names.flatMap((id) => categories.filter((c) => c.id === id));
    if (entries.length !== names.length || !entries.length)
      return { result: "invalid_params", speech: [] };
    this.reset();
    this.order = entries;
    this.mode = 0;
    return say("configured", `Категорий ротора: ${entries.length}`);
  }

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
    if (command === "item.chooser") {
      state = { category: { id: "all", name: "Элементы", match: () => true }, query: "" };
    } else if (command === "rotor.open") {
      const target = this.order.find((entry) => entry.id === (category ?? this.order[0]?.id));
      if (!target) return invalid;
      state = { category: target, query: "", menu: this.captions && category === undefined };
    } else if (!state) {
      return say("rotor_closed", "Ротор закрыт");
    } else if (command === "rotor.cancel") {
      this.reset();
      return say("cancelled", state.menu && cursor ? describe(cursor) : "Ротор закрыт");
    } else if (command === "rotor.category") {
      if (step && category !== undefined) return invalid;
      const target = step
        ? this.order.at(
            state.category.id === "all"
              ? step === 1
                ? 0
                : -1
              : (this.order.indexOf(state.category) + step) % this.order.length,
          )
        : this.order.find((entry) => entry.id === category);
      if (!target) return invalid;
      state = { category: target, query: "", menu: state.menu };
    } else if (command === "rotor.filter") {
      if (level === undefined && query === undefined) return invalid;
      if (
        level !== undefined &&
        (state.category.id !== "headings" || !Number.isInteger(level) || level < 1 || level > 6)
      )
        return invalid;
      state = { category: state.category, query: normalize(query ?? ""), level, menu: state.menu };
    } else if (command === "rotor.item") {
      if (!step) return invalid;
    } else if (command !== "rotor.select") {
      return { result: "unsupported_command", speech: [] };
    }
    this.state = state;
    const title = this.title(state.category);
    if (state.menu && (command === "rotor.open" || command === "rotor.category"))
      return say("read", `Меню «${title}»`);

    // Filtering must not reveal URL or token substrings omitted from speech.
    const choices = items.filter(
      (item) =>
        (state.category.roles?.has(item.role) || state.category.match?.(item)) &&
        (state.level === undefined || item.level === state.level) &&
        (!state.query || matchesName(item, state.query)),
    );
    const empty = () => say("not_found", `${title}, ничего не найдено`);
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
    if (state.menu)
      return say(
        "read",
        item.role === "heading" && item.level ? `${item.level}: ${item.name}` : describe(item),
      );
    return say("read", `${title}, ${index + 1} из ${choices.length}, ${describe(item)}`);
  }
}
