import type { Item, Snapshot } from "../chromium/ax.js";
import { catalog, keys, type Operation, validParams } from "../commands/index.js";
import { controls, frames, tables, widgets } from "../roles.js";
import { sameItem } from "./items.js";
import { LiveReader } from "./live.js";
import { Groups, nearby, QuickNav, Search } from "./navigation.js";
import { Rotor } from "./rotor.js";
import { SpotReader } from "./spots.js";
import { TableReader } from "./tables.js";
import { TextReader } from "./text.js";

export type Outcome = {
  result: string;
  speech: string[];
  input?: { key: string; target?: Item };
};

const roles: Record<string, string> = {
  main: "основная область",
  form: "форма",
  banner: "баннер",
  navigation: "навигация",
  contentinfo: "нижний колонтитул",
  search: "поиск",
  complementary: "дополнительная область",
  heading: "заголовок",
  link: "ссылка",
  button: "кнопка",
  textbox: "текстовое поле",
  searchbox: "поле поиска",
  combobox: "поле со списком",
  spinbutton: "счётчик",
  checkbox: "флажок",
  radio: "радиокнопка",
  switch: "переключатель",
  tab: "вкладка",
  menuitem: "пункт меню",
  option: "вариант",
  image: "изображение",
  img: "изображение",
  region: "область",
  group: "группа",
  list: "список",
  listitem: "пункт списка",
  article: "статья",
  blockquote: "цитата",
  table: "таблица",
  grid: "сетка",
  treegrid: "древовидная таблица",
  row: "строка",
  cell: "ячейка",
  gridcell: "ячейка сетки",
  rowheader: "заголовок строки",
  dialog: "диалог",
  alertdialog: "диалог с предупреждением",
  Iframe: "фрейм",
  iframe: "фрейм",
  IframePresentational: "фрейм",
  tree: "дерево",
  treeitem: "элемент дерева",
  listbox: "список выбора",
  menu: "меню",
  menubar: "строка меню",
  menuitemcheckbox: "пункт меню с флажком",
  menuitemradio: "переключатель меню",
  MenuListPopup: "варианты",
  tablist: "список вкладок",
  tabpanel: "панель вкладки",
  radiogroup: "группа радиокнопок",
  slider: "ползунок",
  scrollbar: "полоса прокрутки",
  progressbar: "индикатор выполнения",
  meter: "индикатор",
  toolbar: "панель инструментов",
  DisclosureTriangle: "кнопка раскрытия",
  feed: "лента",
  figure: "рисунок",
  term: "термин",
  definition: "определение",
  note: "примечание",
  math: "формула",
  directory: "каталог",
  columnheader: "заголовок столбца",
};

function describe(item: Item): string {
  if (item.role === "StaticText") return item.name;
  const parts = [item.name, roles[item.role] ?? "элемент"];
  if (!item.name && (controls.has(item.role) || item.role === "link")) parts.push("без имени");
  if (item.modal) parts.push("модальный");
  if (item.roleDescription) parts.push(item.roleDescription);
  if (item.visited) parts.push("посещённая");
  if (item.popup && item.popup !== "false" && item.role !== "combobox")
    parts.push("всплывающее меню");
  if (item.range) parts.push(item.range);
  if (item.position && item.total) parts.push(`${item.position} из ${item.total}`);
  if (item.current && item.current !== "false") parts.push("текущий элемент");
  if (item.readonly) parts.push("только чтение");
  if (item.level !== undefined) parts.push(`уровень ${item.level}`);
  if (item.checked === "true") parts.push("отмечено");
  if (item.checked === "false") parts.push("не отмечено");
  if (item.checked === "mixed") parts.push("частично отмечено");
  if (item.expanded !== undefined) parts.push(item.expanded ? "развёрнуто" : "свёрнуто");
  if (item.pressed === "true") parts.push("нажата");
  if (item.pressed === "false") parts.push("не нажата");
  if (item.pressed === "mixed") parts.push("нажата частично");
  if (item.selected === true) parts.push("выбрано");
  if (item.required) parts.push("обязательное поле");
  if (item.disabled) parts.push("недоступно");
  if (item.invalid) parts.push("недопустимое значение");
  if (item.description !== item.name) parts.push(item.description);
  return parts.filter(Boolean).join(", ");
}

function silent(result: string): Outcome {
  return { result, speech: [] };
}

function input(op: Operation, target: Item | undefined, focus: string | null): Outcome {
  let key = op.params.key;
  if (op.command === "keyboard.press") {
    if (!keys.some((allowed) => allowed === key)) return silent("invalid_params");
    if (key === "Tab" || key === "Shift+Tab") return { ...silent("input"), input: { key } };
  }
  if (!target) return silent("cursor_lost");
  if (target.disabled) return silent("unsupported_action");
  if (op.command === "focus.toCursor") {
    if (
      !target.backend ||
      !(target.role === "link" || controls.has(target.role) || target.focusable)
    ) {
      return silent("unsupported_action");
    }
    return { ...silent("input"), input: { key: "Focus", target } };
  }
  if (target.id !== focus) return silent("focus_unavailable");
  if (op.command === "item.contextMenu") key = "ContextMenu";
  const field = ["textbox", "searchbox", "combobox"].includes(target.role);
  if (op.command.startsWith("edit.") || op.command === "keyboard.typeFixture") {
    if (!field || target.readonly) return silent("unsupported_action");
    return {
      ...silent("input"),
      input: { key: op.command === "keyboard.typeFixture" ? "Type" : "Edit", target },
    };
  }
  const action = [
    "button",
    "link",
    "DisclosureTriangle",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "treeitem",
    "tab",
    "option",
    "switch",
    "radio",
    "checkbox",
  ];
  const space = ["checkbox", "switch", "radio", "menuitemcheckbox", "menuitemradio"];
  if (op.command === "item.activate") key = space.includes(target.role) ? "Space" : "Enter";
  if (
    key &&
    ((key === "Enter" &&
      (action.includes(target.role) ||
        ["combobox", "listbox", "tree", "grid", "searchbox"].includes(target.role))) ||
      (key === "Space" &&
        ((action.includes(target.role) && target.role !== "link") ||
          ["listbox", "tree", "grid"].includes(target.role))) ||
      key === "Escape" ||
      key === "ContextMenu" ||
      (["Control+Space", "Shift+Space"].includes(key) &&
        ["tree", "treeitem", "listbox", "option", "grid", "gridcell", "treegrid", "row"].includes(
          target.role,
        )) ||
      (/^(Shift[+])?(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(key) &&
        (widgets.has(target.role) ||
          field ||
          [
            "option",
            "tab",
            "radio",
            "menuitem",
            "menuitemradio",
            "menuitemcheckbox",
            "gridcell",
          ].includes(target.role))))
  )
    return { ...silent("input"), input: { key, target } };
  return silent("unsupported_action");
}

type Settings = {
  quick: QuickNav;
  order: Rotor["order"];
  rows: boolean;
  live: boolean;
  tracking: boolean;
  wrapping: boolean;
};
export class Reader {
  private cursor: Item | undefined;
  private last = "";

  private readonly groups: Groups;
  private readonly rotor = new Rotor();
  private readonly text = new TextReader();
  private readonly search = new Search();
  private readonly quickNav: QuickNav;
  private readonly tables = new TableReader();
  private readonly live: LiveReader;
  private liveEnabled = true;
  private readonly numbered = new SpotReader();
  private tracking = true;
  private wrapping = false;
  private spots = new Map<string, Item>();
  private reading?: { through?: Item };

  get settings(): Settings {
    return {
      quick: this.quickNav,
      order: this.rotor.order,
      rows: this.groups.rows,
      live: this.liveEnabled,
      tracking: this.tracking,
      wrapping: this.wrapping,
    };
  }

  constructor(
    private tree: Snapshot,
    settings?: Settings,
  ) {
    this.quickNav = settings?.quick ?? new QuickNav();
    if (settings) this.rotor.order = settings.order;
    this.liveEnabled = settings?.live ?? true;
    this.tracking = settings?.tracking ?? true;
    this.wrapping = settings?.wrapping ?? false;
    this.live = new LiveReader(tree);
    this.groups = new Groups(tree.items);
    this.groups.rows = settings?.rows ?? true;
    this.cursor = this.focused() ?? tree.items[0];
  }

  initial() {
    const initial = this.live.initial();
    const speech = this.cursor ? [describe(this.cursor)] : [];
    return this.announce("read", [...new Set([...(this.liveEnabled ? initial : []), ...speech])]);
  }

  observe(next: Snapshot) {
    this.live.observe(next);
  }

  accept({ result, speech }: Outcome) {
    return this.announce(result, speech);
  }

  private focused() {
    return this.tree.items.find((item) => item.id === this.tree.focus);
  }

  hasFocus(target: Item) {
    return sameItem(this.focused(), target);
  }

  private announce(result: string, speech: string[]): Outcome {
    this.last = speech.at(-1) ?? this.last;
    return { result, speech };
  }

  private move(item: Item, result = "moved") {
    this.cursor = item;
    this.tables.reset();
    this.text.reset();
    return this.announce(result, [describe(item)]);
  }

  private sequence(command: string, cursor: Item, items: Item[]): Outcome {
    if (command === "read.stop") {
      if (!this.reading) return silent("not_reading");
      this.reading = undefined;
      return silent("stopped");
    }
    if (command !== "read.continue") {
      this.reading = command === "read.fromStart" ? { through: cursor } : {};
    } else if (!this.reading) {
      return silent("not_reading");
    }
    const index =
      command === "read.fromStart"
        ? 0
        : items.indexOf(cursor) + (command === "read.continue" ? 1 : 0);
    const { through } = this.reading;
    const end = through ? items.findIndex((item) => sameItem(item, through)) : items.length - 1;
    const target = items[index];
    if (!target || index > end) {
      this.reading = undefined;
      return silent(end < 0 ? "reading_interrupted" : "end_of_group");
    }
    return this.move(target, "read");
  }

  private navigate(subject: string, step: number, query?: string, level?: number) {
    if (!this.cursor) return silent("cursor_lost");
    const stops = subject === "item" ? this.groups.stops : this.groups.items;
    const items = stops.includes(this.cursor) ? stops : this.groups.items;
    const target = this.search.find(items, this.cursor, subject, step, query, level);
    if (!target && subject === "item" && this.wrapping) {
      const first = items.at(step > 0 ? 0 : -1);
      if (first && first !== this.cursor) return this.move(first);
    }
    return target ? this.move(target) : silent(subject === "item" ? "end_of_group" : "not_found");
  }

  perform(op: Operation): Outcome {
    const command = catalog.find((entry) => entry.id === op.command);
    if (!command) return silent("unsupported_command");
    if (!validParams(op)) return silent("invalid_params");
    if (op.command === "speech.repeat")
      return this.last ? this.announce("repeated", [this.last]) : silent("not_found");
    const items = this.groups.items;
    if (["read.help", "read.link"].includes(op.command)) {
      const target = this.rotor.active ? this.rotor.current(items) : this.cursor;
      if (!target) return silent("not_found");
      const message = op.command === "read.help" ? target.description : target.linkHost;
      return message ? this.announce("read", [message]) : silent("not_found");
    }
    if (command.group === "rotor") {
      this.reading = undefined;
      if (op.command === "rotor.configure")
        return this.accept(this.rotor.configure(op.params.categories ?? []));
      const direct = op.command.startsWith("rotor.move.") || op.command.startsWith("rotor.mode.");
      if (direct && this.rotor.active) return silent("rotor_active");
      const preview = direct
        ? this.rotor.direct(op.command, items, this.cursor, describe)
        : this.rotor.perform(op.command, op.params, items, this.cursor, describe);
      if (preview.move) return this.move(preview.move);
      return this.announce(preview.result, preview.speech);
    }
    if (this.rotor.active) return silent("rotor_active");

    if (["read.fromCursor", "read.fromStart", "read.continue", "read.stop"].includes(op.command)) {
      return this.cursor ? this.sequence(op.command, this.cursor, items) : silent("cursor_lost");
    }
    if (!["read.cursor", "read.focus"].includes(op.command)) this.reading = undefined;
    if (command.group === "quickNav") {
      const action = this.quickNav.perform(op.command, op.params);
      if ("subject" in action)
        return this.navigate(action.subject, action.step, undefined, action.level);
      if ("command" in action) return this.perform({ command: action.command, params: {} });
      return this.announce(action.result, action.speech);
    }
    if (op.command === "read.title")
      return this.tree.title ? this.announce("read", [this.tree.title]) : silent("not_found");
    if (op.command === "browser.back" || op.command === "browser.forward")
      return { ...silent("input"), input: { key: op.command } };
    if (op.command === "browser.scrollToCursor" || op.command.startsWith("scroll."))
      return this.cursor
        ? { ...silent("input"), input: { key: op.command, target: this.cursor } }
        : silent("cursor_lost");
    if (command.group === "keyboard" || command.group === "edit")
      return input(op, this.cursor, this.tree.focus);
    if (op.command === "page.statistics") {
      const page = this.tree.items;
      const count = (test: (item: Item) => boolean) => page.filter(test).length;
      return this.announce("read", [
        `Заголовков: ${count((i) => i.role === "heading")}, ссылок: ${count((i) => i.role === "link")}, элементов управления: ${count((i) => controls.has(i.role))}, таблиц: ${count((i) => tables.has(i.role))}, фреймов: ${count((i) => frames.has(i.role))}`,
      ]);
    }
    if (op.command === "live.toggle") {
      this.liveEnabled = !this.liveEnabled;
      return this.announce(this.liveEnabled ? "enabled" : "disabled", [
        this.liveEnabled ? "Объявления включены" : "Объявления выключены",
      ]);
    }
    if (op.command === "read.active" || op.command === "cursor.toActive") {
      const id = this.focused()?.active;
      const active = this.tree.items.find((item) => item.id === id);
      if (!active) return silent("not_found");
      if (op.command === "read.active") return this.announce("read", [describe(active)]);
      if (!items.includes(active)) this.groups.reset();
      return this.move(active);
    }
    if (op.command === "cursor.tracking" || op.command === "cursor.wrapping") {
      const tracking = op.command === "cursor.tracking";
      const flag = tracking ? "tracking" : "wrapping";
      this[flag] = !this[flag];
      return this.announce(this[flag] ? "enabled" : "disabled", [
        `${tracking ? "Синхронизация с фокусом" : "Циклическая навигация"} ${this[flag] ? "включена" : "выключена"}`,
      ]);
    }
    if (op.command.startsWith("spot.")) {
      const answer = this.numbered.perform(
        op.command,
        op.params.slot,
        this.tree.items,
        this.cursor,
        describe,
      );
      if (answer.move) {
        if (!items.includes(answer.move)) this.groups.reset();
        return this.move(answer.move);
      }
      return this.accept(answer);
    }
    if (op.command === "item.first" || op.command === "item.last") {
      const item = this.groups.stops.at(op.command === "item.first" ? 0 : -1);
      return item ? this.move(item) : silent("not_found");
    }
    if (op.command === "read.focus" || op.command === "cursor.toFocus") {
      const focused = this.focused();
      if (!focused) return silent("focus_unavailable");
      if (op.command === "cursor.toFocus") {
        if (!items.includes(focused)) this.groups.reset();
        return this.move(focused);
      }
      this.cursor ??= focused;
      return this.announce("read", [describe(focused)]);
    }
    if (!this.cursor) return silent("cursor_lost");
    if (op.command === "live.current") {
      const region = this.tree.regions?.find((r) => r.id === this.cursor?.liveRegion);
      return region?.text && !region.busy
        ? this.announce("read", [region.text])
        : silent("not_found");
    }
    if (op.command === "read.attributes") {
      const style = this.cursor.style;
      if (!style) return silent("not_found");
      return this.announce("read", [
        [
          style.font,
          style.color,
          style.bold ? "полужирный" : "",
          style.italic ? "курсив" : "",
          style.underlined ? "подчёркнутый" : "",
        ]
          .filter(Boolean)
          .join(", "),
      ]);
    }
    if (command.group === "drag")
      return { ...silent("input"), input: { key: "Drag", target: this.cursor } };
    if (command.group === "selection")
      return { ...silent("input"), input: { key: "Selection", target: this.cursor } };
    if (command.group === "spatial") {
      const next = nearby(items, this.cursor, op.command.slice(8));
      return next ? this.move(next) : silent("not_found");
    }
    if (op.command === "webSpot.toggle") {
      this.cursor.spot = !this.cursor.spot;
      if (this.cursor.spot) this.spots.set(this.cursor.id, this.cursor);
      else this.spots.delete(this.cursor.id);
      return this.announce(this.cursor.spot ? "stored" : "removed", [
        this.cursor.spot ? "Веб-точка создана" : "Веб-точка удалена",
      ]);
    }
    if (command.group === "table") {
      if (op.command === "table.group.toggle") {
        if (
          this.tables.perform("table.summary", this.tree.items, this.cursor, describe).result ===
          "not_in_table"
        )
          return silent("not_in_table");
        this.groups.rows = !this.groups.rows;
        return this.announce(this.groups.rows ? "enabled" : "disabled", [
          this.groups.rows ? "Группировка строк включена" : "Группировка строк выключена",
        ]);
      }
      const result = this.tables.perform(op.command, this.tree.items, this.cursor, describe);
      if (result.move) {
        if (!items.includes(result.move)) this.groups.reset();
        this.cursor = result.move;
        this.text.reset();
      }
      return this.accept(result);
    }
    if (op.command === "read.cursor") return this.announce("read", [describe(this.cursor)]);
    if (command.group === "groups") {
      const enter = op.command === "group.enter";
      const target = enter
        ? this.groups.enter(this.cursor)
        : this.groups.exit(op.command === "group.exitAll");
      return target ? this.move(target) : silent(enter ? "not_a_group" : "not_in_group");
    }
    if (command.group === "text") {
      const visible = ["text.word.first", "text.word.last"].includes(op.command);
      const read = this.text.perform(
        op.command,
        visible ? items.filter((i) => i.visible) : items,
        this.cursor,
      );
      if (read.move) this.cursor = read.move;
      return this.announce(read.result, read.speech);
    }
    const [, role] = op.command.split(".");
    const step = op.command.endsWith(".previous") ? -1 : 1;
    return this.navigate(
      op.command.startsWith("item.") ? "item" : (role ?? ""),
      step,
      op.params.query,
    );
  }

  refresh(next: Snapshot): Outcome {
    const previous = this.tree;
    for (const [id, spot] of this.spots) {
      const match = next.items.find((item) => item.id === id);
      if (match && sameItem(match, spot)) match.spot = true;
      else this.spots.delete(id);
    }
    this.tree = next;
    const old = this.cursor;
    const current = next.items.find((item) => item.id === old?.id);
    const speech: string[] = [];
    let result = "unchanged";

    // A replacement may have the same location or AX id. Require an explicit recovery.
    const validGroup = this.groups.refresh(next.items, current);
    if (previous.modal !== next.modal) {
      this.groups.reset();
      this.rotor.reset();
      this.text.reset();
      this.tables.reset();
      this.reading = undefined;
      const modal = next.items.find((i) => i.id === next.modal);
      this.cursor = this.focused() ?? modal ?? current ?? next.items[0];
      if (modal && modal !== this.cursor) speech.push(describe(modal));
      if (this.cursor) speech.push(describe(this.cursor));
      result = this.cursor ? "focus_changed" : "cursor_lost";
    } else if (old && (!sameItem(current, old) || !validGroup)) {
      this.groups.reset();
      if (!validGroup) this.rotor.reset();
      this.text.reset();
      this.reading = undefined;
      this.cursor = undefined;
      result = "cursor_lost";
    } else if (!previous.items.length && next.items.length) {
      this.cursor = this.focused() ?? next.items[0];
      if (this.cursor) speech.push(describe(this.cursor));
      result = "cursor_restored";
    } else if (previous.focus !== next.focus) {
      const focused = this.focused();
      if (focused && this.tracking) {
        this.reading = undefined;
        this.text.reset();
        if (!this.groups.items.includes(focused)) {
          this.groups.reset();
          this.rotor.reset();
        }
      }
      this.cursor = this.tracking ? (focused ?? current) : current;
      if (focused) speech.push(describe(focused));
      result = "focus_changed";
    } else {
      this.cursor = current;
      const before = previous.items.find((item) => item.id === previous.focus);
      const after = this.focused();
      if (
        before &&
        after &&
        (before.expanded !== after.expanded ||
          before.checked !== after.checked ||
          before.pressed !== after.pressed ||
          before.selected !== after.selected ||
          before.range !== after.range ||
          before.current !== after.current ||
          before.active !== after.active)
      ) {
        speech.push(describe(after));
        result = "state_changed";
      }
    }

    const active = this.focused()?.active;
    const activeItem = active && next.items.find((item) => item.id === active);
    const oldActive = previous.items.find((item) => item.id === previous.focus)?.active;
    const beforeActive = previous.items.find((item) => item.id === oldActive);
    if (
      activeItem &&
      (oldActive !== active ||
        beforeActive?.name !== activeItem.name ||
        beforeActive?.selected !== activeItem.selected)
    ) {
      speech.push(describe(activeItem));
      if (result === "unchanged") result = "state_changed";
    }
    speech.push(...this.numbered.update(next.items, describe));
    const { assertive, polite } = this.live.update(next);
    if (this.liveEnabled) {
      if (assertive.length) this.reading = undefined;
      speech.splice(0, speech.length, ...new Set([...assertive, ...speech, ...polite]));
    }
    if (result === "unchanged" && speech.length) result = "updated";
    return this.announce(result, speech);
  }
}
