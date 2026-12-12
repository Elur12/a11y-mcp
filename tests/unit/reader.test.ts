import { describe, expect, it } from "vitest";
import type { Item, Snapshot } from "../../packages/chromium/ax.js";
import { catalog, keys, searchCommands } from "../../packages/commands/index.js";
import { Reader } from "../../packages/reader/index.js";

function item(role: string, name: string, extra: Partial<Item> = {}): Item {
  return {
    id: `1:${role}`,
    role,
    name,
    description: "",
    invalid: false,
    disabled: false,
    ...extra,
  };
}

function tree(
  items: Item[],
  focus: Item | null = null,
  live = new Map<string, string>(),
): Snapshot {
  return { items, focus: focus?.id ?? null, live, limited: false };
}

const op = (command: string, key?: string) => ({ command, params: { key } });
const field = item("textbox", "Почтовый индекс");
const button = item("button", "Проверить");
const hint = item("StaticText", "Введите шесть цифр");

it("provides unique operation IDs and shortcuts with sources", () => {
  const ids = catalog.map(({ id }) => id);
  const shortcuts = catalog.flatMap(({ keys }) => keys);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(shortcuts).size).toBe(shortcuts.length);
  expect(catalog.find(({ id }) => id === "keyboard.press")?.keys).toEqual(keys);
  for (const command of catalog) {
    expect(new URL(command.source).protocol).toBe("https:");
    expect(command.status).toBe("simulated");
    expect(command.boundary).toBeTruthy();
  }
});

describe("virtual cursor", () => {
  it("finds controls, headings and links in both directions without wrapping", () => {
    const title = item("heading", "Заказ", { level: 1 });
    const link = item("link", "Условия");
    const reader = new Reader(tree([item("main", ""), title, link, field, hint, button]));
    const move = (command: string) => reader.perform(op(command));
    expect(move("item.previous").result).toBe("end_of_group");
    expect(move("find.heading.next").speech).toEqual(["Заказ, заголовок, уровень 1"]);
    expect(move("find.link.next").speech).toEqual(["Условия, ссылка"]);
    expect(move("find.control.next").speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(move("find.control.next").speech).toEqual(["Проверить, кнопка"]);
    expect(move("find.control.next").result).toBe("not_found");
    expect(move("item.next").result).toBe("end_of_group");
    expect(move("find.control.previous").speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(move("find.link.previous").speech).toEqual(["Условия, ссылка"]);
    expect(move("find.heading.previous").speech).toEqual(["Заказ, заголовок, уровень 1"]);
  });

  it("keeps keyboard focus and the cursor independent during reading and repeat", () => {
    const reader = new Reader(tree([field, button], field));
    expect(reader.perform(op("speech.repeat")).result).toBe("not_found");
    reader.perform(op("item.next"));
    expect(reader.perform(op("read.focus")).speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(reader.perform(op("speech.repeat")).speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(reader.perform(op("read.cursor")).speech).toEqual(["Проверить, кнопка"]);
    expect(reader.perform(op("item.activate")).result).toBe("focus_unavailable");
    expect(reader.perform(op("keyboard.typeFixture", "sampleA")).input).toBeUndefined();
    expect(reader.perform(op("item.previous")).result).toBe("moved");
    expect(reader.perform(op("keyboard.typeFixture", "sampleA")).input).toEqual({
      key: "Type",
      target: field,
    });
  });

  it.each([{ id: "2:button" }, { name: "Changed" }, { role: "link" }, { backend: 99 }])(
    "requires recovery when an action target changes %j",
    (change) => {
      const reader = new Reader(tree([button], button));
      const replacement = { ...button, ...change };
      expect(reader.refresh(tree([replacement], replacement)).result).toBe("cursor_lost");
      expect(reader.perform(op("item.activate")).result).toBe("cursor_lost");
      expect(reader.perform(op("read.focus")).result).toBe("read");
      expect(reader.perform(op("item.activate")).input?.target).toEqual(replacement);
    },
  );

  it("handles removed nodes and empty pages without inventing a focus", () => {
    const reader = new Reader(tree([field], field));
    expect(reader.refresh(tree([])).result).toBe("cursor_lost");
    expect(reader.perform(op("read.cursor")).result).toBe("cursor_lost");
    expect(reader.perform(op("read.focus")).result).toBe("focus_unavailable");
    expect(reader.perform(op("unknown")).result).toBe("unsupported_command");
  });
});

describe("announcements", () => {
  it.each([false, true])(
    "speaks only the description attached to the focused field (linked %s)",
    (linked) => {
      const reader = new Reader(tree([field, button], button));
      const updated = linked ? { ...field, invalid: true, description: hint.name } : field;
      const items = [updated, hint, button];
      expect(reader.refresh(tree(items, button)).speech).toEqual([]);
      const speech = linked
        ? "Почтовый индекс, текстовое поле, недопустимое значение, Введите шесть цифр"
        : "Почтовый индекс, текстовое поле";
      expect(reader.refresh(tree(items, updated)).speech).toEqual([speech]);
      expect(reader.perform(op("read.focus")).speech).toEqual([speech]);
      expect(reader.perform(op("item.next")).speech).toEqual([hint.name]);
    },
  );

  it("announces changed live regions once without moving the cursor", () => {
    const initial = tree([field], field, new Map([["status", "Загрузка"]]));
    const reader = new Reader(initial);
    const updated = tree(
      [field],
      field,
      new Map([
        ["status", "Готово"],
        ["second", "Готово"],
      ]),
    );
    expect(reader.refresh(initial).speech).toEqual([]);
    expect(reader.refresh(updated).speech).toEqual(["Готово"]);
    expect(reader.refresh(updated).speech).toEqual([]);
    expect(reader.perform(op("speech.repeat")).speech).toEqual(["Готово"]);
    expect(reader.perform(op("read.cursor")).speech).toEqual(["Почтовый индекс, текстовое поле"]);
  });
});

describe("keyboard requests", () => {
  it("only requests End at a focused text field under the cursor", () => {
    const reader = new Reader(tree([field, button], field));
    const end = op("keyboard.press", "End");
    expect(reader.perform(end).input).toEqual({ key: "End", target: field });
    reader.perform(op("item.next"));
    expect(reader.perform(end).result).toBe("focus_unavailable");
    reader.refresh(tree([field, button], button));
    expect(reader.perform(end).result).toBe("unsupported_action");
  });

  it("only requests supported keys with the appropriate target", () => {
    const reader = new Reader(tree([button]));
    for (const key of ["Tab", "Shift+Tab"]) {
      expect(reader.perform(op("keyboard.press", key)).input).toEqual({ key });
    }
    expect(reader.perform(op("keyboard.press", "Type")).result).toBe("invalid_params");
    expect(reader.perform(op("keyboard.press", "Enter")).input).toBeUndefined();
    reader.refresh(tree([button], button));
    expect(reader.perform(op("keyboard.press", "Enter")).input).toEqual({
      key: "Enter",
      target: button,
    });
    expect(reader.perform(op("keyboard.typeFixture", "sampleA")).result).toBe("unsupported_action");
  });

  it.each([
    ["button", "Enter"],
    ["link", "Enter"],
    ["checkbox", "Space"],
  ])("requests %s activation via %s", (role, key) => {
    const target = item(role, "Выбор");
    const reader = new Reader(tree([target], target));
    expect(reader.perform(op("item.activate")).input).toEqual({ key, target });
  });

  it("refuses unsupported or disabled controls and identifies unnamed buttons", () => {
    const disabled = item("button", "", { disabled: true });
    const reader = new Reader(tree([field, disabled], disabled));
    expect(reader.perform(op("read.cursor")).speech).toEqual(["кнопка, без имени, недоступно"]);
    expect(reader.perform(op("item.activate")).result).toBe("unsupported_action");
    reader.refresh(tree([field, disabled], field));
    expect(reader.perform(op("keyboard.press", "Space")).input).toBeUndefined();
    expect(reader.perform(op("item.activate")).input).toBeUndefined();
  });
});

describe("recovery and control state", () => {
  it("can resume at either edge after losing the cursor, without selecting a replacement", () => {
    const reader = new Reader(tree([field, button]));
    const other = item("link", "Contents", { backend: 101 });
    expect(reader.refresh(tree([other, hint])).result).toBe("cursor_lost");
    expect(reader.perform(op("item.activate")).result).toBe("cursor_lost");
    expect(reader.perform(op("item.last")).speech).toEqual([hint.name]);
    expect(reader.perform(op("item.first")).speech).toEqual(["Contents, ссылка"]);
    expect(reader.perform(op("focus.toCursor")).input).toEqual({ key: "Focus", target: other });
    expect(reader.perform(op("cursor.toFocus")).result).toBe("focus_unavailable");
  });
  it("recovers a delayed initial document and keeps reader and keyboard focus distinct", () => {
    const reader = new Reader(tree([]));
    expect(reader.perform(op("item.first")).result).toBe("not_found");
    expect(reader.refresh(tree([field, button], field)).speech).toEqual([
      "Почтовый индекс, текстовое поле",
    ]);
    reader.perform(op("item.next"));
    expect(reader.perform(op("cursor.toFocus")).speech).toEqual([
      "Почтовый индекс, текстовое поле",
    ]);
    expect(reader.perform(op("read.cursor")).speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(reader.perform(op("focus.toCursor")).input).toBeUndefined();
  });
  it("announces expanded state only when supplied by the focused control", () => {
    const initial = { ...button, expanded: false };
    const reader = new Reader(tree([initial, hint], initial));
    expect(reader.perform(op("read.cursor")).speech).toEqual(["Проверить, кнопка, свёрнуто"]);
    const open = { ...initial, expanded: true };
    expect(reader.refresh(tree([open, hint], open))).toEqual({
      result: "state_changed",
      speech: ["Проверить, кнопка, развёрнуто"],
    });
    expect(reader.refresh(tree([open, hint], open)).speech).toEqual([]);
    expect(reader.refresh(tree([open, hint, field], open)).speech).toEqual([]);
    expect(reader.perform(op("item.next")).speech).toEqual([hint.name]);
    expect(reader.perform(op("focus.toCursor")).result).toBe("unsupported_action");
  });
});

it("discovers focus commands by their printed Apple shortcuts", () => {
  expect(searchCommands("VO-Fn-Command-F4").map((c) => c.id)).toEqual(["focus.toCursor"]);
  expect(searchCommands("VO + Shift + Fn + F4").map((c) => c.id)).toEqual(["cursor.toFocus"]);
  expect(searchCommands("vo+home", "keyboard")).toEqual([]);
});

it("reports a new position before a delayed autofocus can receive input", () => {
  const reader = new Reader(tree([]));
  const delayed = { ...button, backend: 101 };
  expect(reader.refresh(tree([delayed], delayed)).result).toBe("cursor_restored");
  expect(reader.hasFocus(delayed)).toBe(true);
  expect(reader.hasFocus({ ...delayed, backend: 102 })).toBe(false);
  reader.refresh(tree([delayed]));
  expect(reader.hasFocus(delayed)).toBe(false);
});
