import type { Item, Snapshot } from "../chromium/ax.js";
import { catalog, keys, type Operation, validParams } from "../commands/index.js";
import { controls } from "../roles.js";
import { sameItem } from "./items.js";
import { Groups, QuickNav, Search } from "./navigation.js";
import { Rotor } from "./rotor.js";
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
  columnheader: "заголовок столбца",
};

function describe(item: Item): string {
  if (item.role === "StaticText") return item.name;
  const parts = [item.name, roles[item.role] ?? "элемент"];
  if (!item.name && (controls.has(item.role) || item.role === "link")) parts.push("без имени");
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
    if (!target.backend || !(target.role === "link" || controls.has(target.role))) {
      return silent("unsupported_action");
    }
    return { ...silent("input"), input: { key: "Focus", target } };
  }
  if (target.id !== focus) return silent("focus_unavailable");
  if (op.command === "keyboard.typeFixture") {
    if (!key) return silent("invalid_params");
    key = "Type";
  }
  if (op.command === "item.activate") key = target.role === "checkbox" ? "Space" : "Enter";
  if (
    (key === "Enter" && ["button", "link"].includes(target.role)) ||
    (key === "Space" && ["button", "checkbox"].includes(target.role)) ||
    ((key === "Type" || key === "End") && target.role === "textbox")
  ) {
    return { ...silent("input"), input: { key, target } };
  }
  return silent("unsupported_action");
}

export class Reader {
  private cursor: Item | undefined;
  private last = "";

  private readonly groups: Groups;
  private readonly rotor = new Rotor();
  private readonly text = new TextReader();
  private readonly search = new Search();
  private readonly quickNav = new QuickNav();
  private reading?: { through?: Item };

  constructor(private tree: Snapshot) {
    this.groups = new Groups(tree.items);
    this.cursor = this.focused() ?? tree.items[0];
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
    return target ? this.move(target) : silent(subject === "item" ? "end_of_group" : "not_found");
  }

  perform(op: Operation): Outcome {
    const command = catalog.find((entry) => entry.id === op.command);
    if (!command) return silent("unsupported_command");
    if (!validParams(op)) return silent("invalid_params");
    if (op.command === "speech.repeat")
      return this.last ? this.announce("repeated", [this.last]) : silent("not_found");
    const items = this.groups.items;
    if (command.group === "rotor") {
      this.reading = undefined;
      const preview = this.rotor.perform(op.command, op.params, items, this.cursor, describe);
      if (preview.move) return this.move(preview.move);
      return this.announce(preview.result, preview.speech);
    }
    if (this.rotor.active) return silent("rotor_active");

    if (["read.fromCursor", "read.fromStart", "read.continue", "read.stop"].includes(op.command)) {
      return this.cursor ? this.sequence(op.command, this.cursor, items) : silent("cursor_lost");
    }
    if (!["read.cursor", "read.focus"].includes(op.command)) this.reading = undefined;
    if (command.group === "quickNav") {
      const action = this.quickNav.perform(op.command, op.params.key);
      if ("subject" in action)
        return this.navigate(action.subject, action.step, undefined, action.level);
      if ("command" in action) return this.perform({ command: action.command, params: {} });
      return this.announce(action.result, action.speech);
    }
    if (command.group === "keyboard") return input(op, this.cursor, this.tree.focus);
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
    if (op.command === "read.cursor") return this.announce("read", [describe(this.cursor)]);
    if (command.group === "groups") {
      const enter = op.command === "group.enter";
      const target = enter
        ? this.groups.enter(this.cursor)
        : this.groups.exit(op.command === "group.exitAll");
      return target ? this.move(target) : silent(enter ? "not_a_group" : "not_in_group");
    }
    if (command.group === "text") {
      const read = this.text.perform(op.command, items, this.cursor);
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
    this.tree = next;
    const old = this.cursor;
    const current = next.items.find((item) => item.id === old?.id);
    const speech: string[] = [];
    let result = "unchanged";

    // A replacement may have the same location or AX id. Require an explicit recovery.
    const validGroup = this.groups.refresh(next.items, current);
    if (old && (!sameItem(current, old) || !validGroup)) {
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
      if (focused) {
        this.reading = undefined;
        this.text.reset();
        if (!this.groups.items.includes(focused)) {
          this.groups.reset();
          this.rotor.reset();
        }
      }
      this.cursor = focused ?? current;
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
          before.selected !== after.selected)
      ) {
        speech.push(describe(after));
        result = "state_changed";
      }
    }

    for (const [id, message] of next.live) {
      if (message && previous.live.get(id) !== message && !speech.includes(message))
        speech.push(message);
    }
    if (result === "unchanged" && speech.length) result = "updated";
    return this.announce(result, speech);
  }
}
