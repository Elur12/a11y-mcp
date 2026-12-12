import type { Item, Snapshot } from "../chromium/ax.js";
import { catalog, keys, type Operation } from "../commands/index.js";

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
};

const controls = new Set([
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
  "button",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "option",
]);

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

  constructor(private tree: Snapshot) {
    this.cursor = this.focused() ?? tree.items[0];
  }

  private focused() {
    return this.tree.items.find((item) => item.id === this.tree.focus);
  }

  hasFocus(target: Item) {
    const active = this.focused();
    return (
      active?.id === target.id &&
      active.backend === target.backend &&
      active.role === target.role &&
      active.name === target.name
    );
  }

  private announce(result: string, speech: string[]): Outcome {
    this.last = speech.at(-1) ?? this.last;
    return { result, speech };
  }

  perform(op: Operation): Outcome {
    const command = catalog.find((entry) => entry.id === op.command);
    if (!command) return silent("unsupported_command");
    if (!op.command.startsWith("keyboard.") && op.params.key !== undefined)
      return silent("invalid_params");

    if (command.group === "keyboard") return input(op, this.cursor, this.tree.focus);
    if (op.command === "speech.repeat")
      return this.last ? this.announce("repeated", [this.last]) : silent("not_found");
    if (op.command === "item.first" || op.command === "item.last") {
      const item = this.tree.items.at(op.command === "item.first" ? 0 : -1);
      if (!item) return silent("not_found");
      this.cursor = item;
      return this.announce("moved", [describe(item)]);
    }
    if (op.command === "read.focus" || op.command === "cursor.toFocus") {
      const focused = this.focused();
      if (!focused) return silent("focus_unavailable");
      if (op.command === "cursor.toFocus") {
        this.cursor = focused;
        return this.announce("moved", [describe(focused)]);
      }
      this.cursor ??= focused;
      return this.announce("read", [describe(focused)]);
    }
    if (!this.cursor) return silent("cursor_lost");
    if (op.command === "read.cursor") return this.announce("read", [describe(this.cursor)]);

    const [, role] = op.command.split(".");
    const step = op.command.endsWith(".next") ? 1 : -1;
    const items = this.tree.items;
    for (let i = items.indexOf(this.cursor) + step; i >= 0 && i < items.length; i += step) {
      const item = items[i];
      if (!item) break;
      if (
        op.command.startsWith("find.") &&
        !(role === "control" ? controls.has(item.role) : item.role === role)
      )
        continue;
      this.cursor = item;
      return this.announce("moved", [describe(item)]);
    }
    return silent(command.boundary);
  }

  refresh(next: Snapshot): Outcome {
    const previous = this.tree;
    this.tree = next;
    const old = this.cursor;
    const current = next.items.find((item) => item.id === old?.id);
    const speech: string[] = [];
    let result = "unchanged";

    // A replacement may have the same location or AX id. Require an explicit recovery.
    if (
      old &&
      (!current ||
        current.role !== old.role ||
        current.name !== old.name ||
        current.backend !== old.backend)
    ) {
      this.cursor = undefined;
      result = "cursor_lost";
    } else if (!previous.items.length && next.items.length) {
      this.cursor = this.focused() ?? next.items[0];
      if (this.cursor) speech.push(describe(this.cursor));
      result = "cursor_restored";
    } else if (previous.focus !== next.focus) {
      const focused = this.focused();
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
