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

it("provides unique operation IDs and context-specific shortcuts with sources", () => {
  const ids = catalog.map(({ id }) => id);
  const shortcuts = catalog.flatMap(({ group, keys }) => keys.map((key) => `${group}:${key}`));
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

describe("interaction scopes", () => {
  const section = item("group", "Поездки", { container: true });
  const list = item("list", "Маршруты", { parent: section.id, container: true });
  const one = item("link", "Москва", { parent: list.id });
  const more = item("link", "Ещё", { parent: section.id, id: "more" });
  const items = [section, list, one, more, button];

  it("steps over nested groups until entered, with search, rotor and text scoped to the group", () => {
    const reader = new Reader(tree(items));
    const run = (command: string) => reader.perform(op(command));
    expect(run("group.exit").result).toBe("not_in_group");
    expect(run("group.enter").speech).toEqual(["Маршруты, список"]);
    expect(run("item.next").speech).toEqual(["Ещё, ссылка"]);
    expect(run("group.enter").result).toBe("not_a_group");
    expect(run("item.previous").speech).toEqual(["Маршруты, список"]);
    run("group.enter");
    reader.refresh(tree(items.map((value) => ({ ...value }))));
    expect(run("item.next").result).toBe("end_of_group");
    expect(run("text.word.next").result).toBe("end_of_group");
    expect(run("find.link.next").result).toBe("not_found");
    expect(reader.perform({ command: "rotor.open", params: { category: "links" } }).speech).toEqual(
      ["Ссылки, 1 из 1, Москва, ссылка"],
    );
    expect(run("item.activate").result).toBe("rotor_active");
    expect(run("rotor.cancel").result).toBe("cancelled");
    expect(run("group.exitAll").speech).toEqual(["Поездки, группа"]);
    expect(run("find.control.next").speech).toEqual(["Проверить, кнопка"]);
  });

  it("rejects a replaced parent even when the child still matches", () => {
    const reader = new Reader(tree(items));
    reader.perform(op("group.enter"));
    expect(reader.refresh(tree([{ ...section, backend: 2 }, ...items.slice(1)])).result).toBe(
      "cursor_lost",
    );
    expect(reader.perform(op("read.cursor")).result).toBe("cursor_lost");
    expect(reader.perform(op("item.last")).speech).toEqual(["Проверить, кнопка"]);
  });

  it("leaves a group if focus moves outside and cancels its preview", () => {
    const reader = new Reader(tree(items));
    reader.perform(op("group.enter"));
    reader.perform({ command: "rotor.open", params: { category: "links" } });
    expect(reader.refresh(tree(items, button)).result).toBe("focus_changed");
    expect(reader.perform(op("rotor.select")).result).toBe("rotor_closed");
    expect(reader.perform(op("read.cursor")).speech).toEqual(["Проверить, кнопка"]);
    expect(reader.perform(op("group.exit")).result).toBe("not_in_group");
  });
});

describe("Quick Nav and search", () => {
  const title = item("heading", "Дорога", { level: 1 });
  const low = item("heading", "Планы на год", { level: 2, id: "low" });
  const next = item("heading", "Большая дорога", { level: 1, id: "next" });
  const link = item("link", "Условия");
  const items = [field, title, low, next, button, link];

  it("distinguishes letter case and heading levels without sending text to the focused field", () => {
    const reader = new Reader(tree(items, field));
    const key = (value: string) => reader.perform(op("quickNav.key", value));
    expect(key("b")).toEqual({ result: "quick_nav_off", speech: [] });
    expect(reader.perform(op("quickNav.single")).result).toBe("enabled");
    expect(key("Right").result).toBe("quick_nav_off");
    expect(key("b")).toEqual({ result: "moved", speech: ["Проверить, кнопка"] });
    expect(key("l").speech).toEqual(["Условия, ссылка"]);
    expect(key("B").speech).toEqual(["Проверить, кнопка"]);
    expect(key("@").speech).toEqual(["Планы на год, заголовок, уровень 2"]);
    expect(key("!").speech).toEqual(["Дорога, заголовок, уровень 1"]);
    expect(key("2").speech).toEqual(["Планы на год, заголовок, уровень 2"]);
    expect(key("1").speech).toEqual(["Большая дорога, заголовок, уровень 1"]);
    expect(key("1").result).toBe("not_found");
    expect(key("Enter").result).toBe("unsupported_action");
    expect(reader.perform(op("read.focus")).speech).toEqual(["Почтовый индекс, текстовое поле"]);
    expect(reader.perform(op("quickNav.single")).result).toBe("disabled");
    expect(key("b").input).toBeUndefined();
  });

  it("cycles arrow categories, moves through the text and resets offsets on navigation", () => {
    const reader = new Reader(tree(items));
    const key = (value: string) => reader.perform(op("quickNav.key", value));
    reader.perform(op("quickNav.arrows"));
    expect(key("b").result).toBe("quick_nav_off");
    expect(key("Down").speech).toEqual(["Дорога, заголовок, уровень 1"]);
    expect(key("Right+Up").speech).toEqual(["Ссылки"]);
    expect(key("Down").speech).toEqual(["Условия, ссылка"]);
    expect(key("Left+Up").speech).toEqual(["Заголовки"]);
    expect(key("Up").speech).toEqual(["Большая дорога, заголовок, уровень 1"]);
    for (const name of ["Абзацы", "Предложения", "Строки", "Слова"]) {
      expect(key("Left+Up").speech).toEqual([name]);
    }
    expect(key("Down").speech).toEqual(["дорога"]);
    reader.refresh(tree(items.map((x) => ({ ...x }))));
    expect(reader.perform(op("text.word.current")).speech).toEqual(["дорога"]);
    key("Left");
    key("Right");
    expect(reader.perform(op("text.word.current")).speech).toEqual(["Большая"]);
  });

  it("uses the current heading level and finds redacted names in both directions", () => {
    const secret = item("StaticText", "Мой token=unspoken");
    const reader = new Reader(tree([...items, secret]));
    const run = (command: string) => reader.perform(op(command));
    expect(run("find.sameLevelHeading.next").result).toBe("not_found");
    run("find.heading.next");
    expect(run("find.sameLevelHeading.next").speech).toEqual([
      "Большая дорога, заголовок, уровень 1",
    ]);
    expect(run("find.sameLevelHeading.previous").speech).toEqual(["Дорога, заголовок, уровень 1"]);
    const find = (query: string) => reader.perform({ command: "find.text", params: { query } });
    expect(find("ДоРоГа").speech).toEqual(["Дорога, заголовок, уровень 1"]);
    expect(run("find.text.next").speech).toEqual(["Большая дорога, заголовок, уровень 1"]);
    expect(run("find.text.previous").speech).toEqual(["Дорога, заголовок, уровень 1"]);
    expect(find("unspoken").result).toBe("not_found");
    expect(find(" ").result).toBe("invalid_params");
  });

  it.each([
    ["list", "list"],
    ["graphic", "image"],
    ["table", "treegrid"],
    ["blockquote", "blockquote"],
  ])("searches for %s in both directions", (subject, role) => {
    const reader = new Reader(tree([field, item(role, "Цель"), button]));
    expect(reader.perform(op(`find.${subject}.next`)).speech[0]).toContain("Цель");
    reader.perform(op("item.last"));
    expect(reader.perform(op(`find.${subject}.previous`)).speech[0]).toContain("Цель");
  });
});

it("reads one item per step and respects the original stop position, interruptions and cancellation", () => {
  const items = [field, hint, button];
  const reader = new Reader(tree(items));
  const run = (command: string) => reader.perform(op(command));
  run("item.next");
  expect(run("read.fromStart").speech).toEqual(["Почтовый индекс, текстовое поле"]);
  expect(run("speech.repeat").speech).toEqual(["Почтовый индекс, текстовое поле"]);
  expect(run("read.continue").speech).toEqual([hint.name]);
  expect(run("read.continue").result).toBe("end_of_group");
  expect(run("read.fromCursor").speech).toEqual([hint.name]);
  expect(run("read.continue").speech).toEqual(["Проверить, кнопка"]);
  expect(run("read.stop").result).toBe("stopped");
  expect(run("read.continue").result).toBe("not_reading");
  run("read.fromStart");
  reader.refresh(tree([field, hint, { ...button, name: "Другая кнопка" }]));
  expect(run("read.continue").result).toBe("reading_interrupted");
  run("read.fromCursor");
  run("item.next");
  expect(run("read.continue").result).toBe("not_reading");
});

it("limits parameters to the chosen command and discovers shortcuts in context", () => {
  const reader = new Reader(tree([button], button));
  for (const operation of [
    { command: "item.activate", params: { query: "x" } },
    { command: "quickNav.key", params: { key: "Down+Up", level: 1 } },
    { command: "rotor.open", params: { category: "unknown" } },
    { command: "rotor.item", params: {} },
    { command: "rotor.category", params: { category: "links", direction: "next" } },
    { command: "read.cursor", params: { key: "Tab" } },
  ])
    expect(reader.perform(operation)).toEqual({ result: "invalid_params", speech: [] });
  expect(searchCommands("VO-Right").map((command) => command.id)).toEqual([
    "item.next",
    "text.word.next",
    "spatial.right",
    "table.column.next",
  ]);
  expect(searchCommands("VO-Right", "text").map((command) => command.id)).toEqual([
    "text.word.next",
  ]);
  expect(searchCommands("b").map((command) => command.id)).toEqual(["quickNav.key"]);
});

it("navigates by layout only inside the same visible document and leaves keyboard focus alone", () => {
  const start = item("button", "Start", { bounds: [10, 10, 30, 30], visible: true });
  const across = item("button", "Across", {
    id: "across",
    bounds: [80, 10, 30, 30],
    visible: true,
  });
  const hidden = item("button", "Hidden", {
    id: "hidden",
    bounds: [50, 10, 30, 30],
    visible: false,
  });
  const other = item("button", "Other frame", {
    id: "other",
    frameId: "child",
    bounds: [55, 10, 30, 30],
    visible: true,
  });
  const down = item("button", "Below", { id: "below", bounds: [80, 80, 30, 30], visible: true });
  const items = [start, other, hidden, across, down];
  const reader = new Reader(tree(items, start));
  const run = (command: string) => reader.perform(op(command));
  expect(run("spatial.right").speech).toEqual(["Across, кнопка"]);
  expect(run("spatial.down").speech).toEqual(["Below, кнопка"]);
  expect(run("spatial.up").speech).toEqual(["Across, кнопка"]);
  expect(run("spatial.left").speech).toEqual(["Start, кнопка"]);
  expect(run("spatial.left").result).toBe("not_found");
  expect(run("cursor.wrapping").result).toBe("enabled");
  expect(run("item.previous").speech).toEqual(["Below, кнопка"]);
  expect(run("item.next").speech).toEqual(["Start, кнопка"]);
  expect(run("cursor.tracking").result).toBe("disabled");
  reader.refresh(tree(items, across));
  expect(run("read.cursor").speech).toEqual(["Start, кнопка"]);
  expect(run("read.focus").speech).toEqual(["Across, кнопка"]);
  expect(run("item.activate").input).toBeUndefined();
  expect(run("cursor.toFocus").speech).toEqual(["Across, кнопка"]);
});

it("tracks the zero slot across snapshots and reports changes without exposing the item handle", () => {
  const reader = new Reader(tree([field, button]));
  reader.perform(op("item.next"));
  const slot = { slot: 0 };
  expect(reader.perform({ command: "spot.set", params: slot }).result).toBe("stored");
  expect(reader.perform({ command: "spot.watch", params: slot }).result).toBe("enabled");
  reader.perform(op("item.first"));
  expect(reader.refresh(tree([field, { ...button, disabled: true }])).speech).toEqual([
    "Точка 0, Проверить, кнопка, недоступно",
  ]);
  expect(reader.perform({ command: "spot.go", params: slot }).speech).toEqual([
    "Проверить, кнопка, недоступно",
  ]);
});
