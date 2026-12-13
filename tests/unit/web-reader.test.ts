import { describe, expect, it } from "vitest";
import { type AXNode, snapshot } from "../../packages/chromium/ax.js";
import type { Operation } from "../../packages/commands/index.js";
import { Reader } from "../../packages/reader/index.js";

function node(nodeId: string, role: string, name: string, extra: Partial<AXNode> = {}): AXNode {
  return { nodeId, role: { value: role }, name: { value: name }, ...extra };
}
function tree(nodes: AXNode[], generation = 1) {
  const childIds = nodes.filter((n) => !n.parentId).map((n) => n.nodeId);
  return snapshot([node("doc", "RootWebArea", "", { childIds }), ...nodes], generation);
}
function command(reader: Reader) {
  return (command: string, params: Operation["params"] = {}) => reader.perform({ command, params });
}

const page = [
  node("title", "heading", "События", { properties: [{ name: "level", value: { value: 3 } }] }),
  node("link", "link", "Афиша", {
    backendDOMNodeId: 7,
    description: { value: "Открыть программу" },
    properties: [
      {
        name: "url",
        value: { value: "https://guest:secret@travel.example:4443/private?ticket=xxx#secret" },
      },
    ],
  }),
  node("button", "button", "Подробнее"),
  node("valid", "textbox", "Дата отправления"),
  node("error", "textbox", "Дата возвращения", {
    properties: [{ name: "invalid", value: { value: "true" } }],
  }),
  node("other", "link", "Адрес", {
    properties: [{ name: "url", value: { value: "mailto:user@example.org" } }],
  }),
  node("frame", "Iframe", "Билеты", { frameLoaded: true }),
  node("table", "table", "Тарифы"),
];

describe("web orientation", () => {
  it("uses the current first item in main when a temporary notice disappears", () => {
    const render = (notice: boolean) =>
      tree([
        node("banner", "banner", ""),
        node("m", "main", "", { childIds: notice ? ["message", "h"] : ["h"] }),
        ...(notice ? [node("message", "StaticText", "Сервис обновляется", { parentId: "m" })] : []),
        node("h", "heading", "Рейсы", { parentId: "m" }),
      ]);
    const reader = new Reader(render(true));
    const run = command(reader);
    run("find.heading.next");
    expect(run("item.first").speech).toEqual(["Сервис обновляется"]);
    run("find.heading.next");
    reader.refresh(render(false));
    expect(run("item.first").speech).toEqual(["Рейсы, заголовок"]);
    expect(run("item.previous").speech).toEqual(["main"]);
    expect(run("item.first").speech).toEqual(["баннер"]);
  });

  it("counts the accessible page without moving the cursor or exposing link addresses", () => {
    const run = command(new Reader(tree(page)));
    expect(run("page.statistics").speech).toEqual([
      "Заголовков: 1, ссылок: 2, элементов управления: 3, таблиц: 1, фреймов: 1",
    ]);
    expect(run("read.cursor").speech).toEqual(["уровень заголовка: 3, События"]);
    expect(run("read.link").result).toBe("not_found");
    run("find.link.next");
    expect(run("read.link")).toEqual({ result: "read", speech: ["travel.example"] });
    expect(run("read.help").speech).toEqual(["Открыть программу"]);
    run("find.link.next");
    expect(run("read.link")).toEqual({ result: "not_found", speech: [] });
    expect(run("read.help").result).toBe("not_found");
  });

  it("reads chooser help and host for the preview and discards a replaced match", () => {
    const reader = new Reader(tree(page));
    const run = command(reader);
    expect(run("item.chooser").speech[0]).toMatch(
      /^Элементы, 1 из 8, уровень заголовка: 3, События/,
    );
    expect(run("rotor.filter", { query: "афиш" }).speech[0]).toContain("Афиша");
    expect(run("read.link").speech).toEqual(["travel.example"]);
    expect(run("read.help").speech).toEqual(["Открыть программу"]);
    reader.refresh(
      tree(page.map((n) => (n.nodeId === "link" ? { ...n, backendDOMNodeId: 77 } : n))),
    );
    expect(run("read.help").result).toBe("not_found");
    expect(run("rotor.select").result).toBe("rotor_item_lost");
    expect(run("read.cursor").speech[0]).toContain("События");
    run("item.chooser");
    run("rotor.filter", { query: "подробнее" });
    expect(run("rotor.select")).toEqual({ result: "moved", speech: ["Подробнее, кнопка"] });
  });

  it("keeps web spots across snapshots, clears individual marks and drops stale identities", () => {
    const reader = new Reader(tree(page));
    const run = command(reader);
    run("find.link.next");
    expect(run("webSpot.toggle").result).toBe("stored");
    run("find.button.next");
    run("webSpot.toggle");
    reader.refresh(tree(page));
    run("item.first");
    expect(run("rotor.open", { category: "webSpots" }).speech[0]).toMatch(/1 из 2, ссылка, Афиша/);
    expect(run("rotor.item", { direction: "next" }).speech[0]).toContain("Подробнее");
    run("rotor.select");
    expect(run("webSpot.toggle").result).toBe("removed");
    expect(run("find.webSpot.previous").speech[0]).toContain("Афиша");
    run("item.first");
    reader.refresh(
      tree(page.map((n) => (n.nodeId === "link" ? { ...n, backendDOMNodeId: 8 } : n))),
    );
    expect(run("find.webSpot.next").result).toBe("not_found");
    expect(run("rotor.open", { category: "webSpots" }).result).toBe("not_found");
  });
});

describe("rotor categories", () => {
  it("announces menus before items and returns to the original heading on Escape", () => {
    const run = command(new Reader(tree(page)));
    const next = { direction: "next" };
    expect(run("rotor.open").speech).toEqual(["Меню «Ссылки»"]);
    expect(run("rotor.select").result).toBe("not_found");
    expect(run("rotor.category", next).speech).toEqual(["Меню «Заголовки»"]);
    expect(run("rotor.item", next).speech).toEqual(["3: События"]);
    for (const name of ["Элементы управления", "Ориентиры", "Кадры"])
      expect(run("rotor.category", next).speech).toEqual([`Меню «${name}»`]);
    expect(run("rotor.item", next).speech).toEqual(["Билеты, кадр"]);
    expect(run("rotor.cancel").speech).toEqual(["уровень заголовка: 3, События"]);
    expect(run("read.cursor").speech).toEqual(["уровень заголовка: 3, События"]);
  });

  it("cycles only configured categories and filters invalid fields before matching their names", () => {
    const run = command(new Reader(tree(page)));
    expect(run("rotor.configure", { categories: ["invalid", "links", "buttons"] }).result).toBe(
      "configured",
    );
    expect(run("rotor.configure", { categories: ["links", "links"] }).result).toBe(
      "invalid_params",
    );
    expect(run("rotor.open", { category: "invalid" }).speech[0]).toMatch(
      /Ошибки, 1 из 1, Дата возвращения.*недопустимое значение/,
    );
    expect(run("rotor.filter", { query: "отправления" }).result).toBe("not_found");
    expect(run("rotor.filter", { query: "дата" }).speech[0]).toContain("Дата возвращения");
    expect(run("rotor.category", { direction: "previous" }).speech[0]).toContain("Подробнее");
    expect(run("rotor.category", { direction: "next" }).speech[0]).toContain("Дата возвращения");
    expect(run("rotor.category", { category: "tables" }).result).toBe("invalid_params");
    expect(run("rotor.select").speech[0]).toContain("Дата возвращения");
    expect(run("find.invalid.next").result).toBe("not_found");
  });

  it("direct rotor commands move immediately while previews require explicit selection", () => {
    const run = command(new Reader(tree(page)));
    run("rotor.configure", { categories: ["links", "buttons", "invalid"] });
    expect(run("rotor.move.next").speech[0]).toContain("Афиша");
    expect(run("rotor.mode.next").speech).toEqual(["Кнопки"]);
    expect(run("read.cursor").speech[0]).toContain("Афиша");
    expect(run("rotor.move.next").speech).toEqual(["Подробнее, кнопка"]);
    expect(run("rotor.move.next").result).toBe("not_found");
    expect(run("rotor.mode.previous").speech).toEqual(["Ссылки"]);
    expect(run("rotor.move.previous").speech[0]).toContain("Афиша");
    run("rotor.open", { category: "buttons" });
    expect(run("rotor.mode.next").result).toBe("rotor_active");
    expect(run("rotor.move.next").result).toBe("rotor_active");
    run("rotor.cancel");
    expect(run("read.cursor").speech[0]).toContain("Афиша");
  });
});

describe("Quick Nav settings", () => {
  it("uses Russian letter case and shifted digits and isolates custom bindings by layout", () => {
    const run = command(new Reader(tree(page)));
    const key = (key: string) => run("quickNav.key", { key });
    expect(run("quickNav.configure", { single: true, layout: "ru" }).result).toBe("configured");
    expect(key("и").speech).toEqual(["Подробнее, кнопка"]);
    expect(key("Д").speech[0]).toContain("Афиша");
    expect(key("№").speech[0]).toContain("События");
    expect(run("quickNav.bind", { key: "и", target: "invalid" }).result).toBe("configured");
    expect(key("и").speech[0]).toContain("Дата возвращения");
    run("item.last");
    expect(key("И").speech[0]).toContain("Дата возвращения");
    run("quickNav.configure", { layout: "latin" });
    expect(key("и").result).toBe("unsupported_action");
    expect(key("B").speech).toEqual(["Подробнее, кнопка"]);
    expect(run("quickNav.bind", { key: "Tab", target: "invalid" }).result).toBe("invalid_params");
    expect(run("quickNav.reset").result).toBe("reset");
    expect(key("b").result).toBe("quick_nav_off");
    run("quickNav.configure", { single: true, layout: "ru" });
    run("item.first");
    expect(key("и").speech).toEqual(["Подробнее, кнопка"]);
  });

  it("retains preferences across documents without carrying a menu, web spots or numbered slots", () => {
    const first = new Reader(tree(page));
    const setup = command(first);
    setup("quickNav.configure", { layout: "ru", single: true, arrows: true, target: "button" });
    setup("quickNav.bind", { key: "я", target: "link" });
    setup("webSpot.toggle");
    setup("spot.set", { slot: 2 });
    setup("live.toggle");
    setup("rotor.configure", { categories: ["tables", "invalid", "webSpots"] });
    setup("rotor.open", { category: "invalid" });
    const next = new Reader(tree(page, 2), first.settings);
    const run = command(next);
    expect(run("rotor.select").result).toBe("rotor_closed");
    expect(run("quickNav.key", { key: "я" }).speech[0]).toContain("Афиша");
    expect(run("quickNav.key", { key: "Down" }).speech).toEqual(["Подробнее, кнопка"]);
    expect(run("spot.go", { slot: 2 }).result).toBe("not_found");
    expect(run("live.toggle").result).toBe("enabled");
    expect(run("rotor.open").speech).toEqual(["Меню «Таблицы»"]);
    expect(run("rotor.item", { direction: "next" }).speech[0]).toContain("Тарифы");
    expect(run("rotor.category", { direction: "next" }).speech).toEqual(["Меню «Ошибки»"]);
    expect(run("rotor.item", { direction: "next" }).speech[0]).toContain("Дата возвращения");
    run("rotor.category", { direction: "next" });
    expect(run("rotor.item", { direction: "next" }).result).toBe("not_found");
    const fresh = command(new Reader(tree(page, 3)));
    expect(fresh("quickNav.key", { key: "b" }).result).toBe("quick_nav_off");
    expect(fresh("rotor.open").speech[0]).toContain("Ссылки");
  });
});

it("uses exposed styles for attribute speech and bidirectional searches", () => {
  const base = { "#font-family": "Inter", "#font-size": "16px", "#color": "black" };
  const emphasized = { ...base, "#font-weight": "700" };
  const run = command(
    new Reader(
      tree([
        node("normal", "StaticText", "Начало", { attrs: base }),
        node("bold", "StaticText", "Скидка", { attrs: emphasized }),
        node("none", "StaticText", "Без данных"),
        node("colored", "StaticText", "Условия", {
          attrs: {
            ...emphasized,
            "#color": "red",
            "#font-style": "italic",
            "#text-decoration-line": "underline",
          },
        }),
        node("new", "StaticText", "Адрес", { attrs: { ...base, "#font-family": "Mono" } }),
      ]),
    ),
  );
  expect(run("find.bold.next").speech).toEqual(["Скидка"]);
  expect(run("read.attributes").speech).toEqual(["Inter 16px, black, полужирный"]);
  expect(run("find.colorChange.next").speech).toEqual(["Условия"]);
  expect(run("read.attributes").speech).toEqual([
    "Inter 16px, red, полужирный, курсив, подчёркнутый",
  ]);
  expect(run("find.fontChange.next").speech).toEqual(["Адрес"]);
  expect(run("find.underlined.previous").speech).toEqual(["Условия"]);
  expect(run("find.styleChange.previous").speech).toEqual(["Скидка"]);
  expect(run("find.plainText.previous").speech).toEqual(["Начало"]);
  expect(run("find.italic.next").speech).toEqual(["Условия"]);
  run("item.previous");
  expect(run("read.attributes").result).toBe("not_found");
  expect(run("find.colorChange.next").result).toBe("not_found");
});

it("switches between row and cell stops and carries the table preference to the next document", () => {
  const rows = [
    node("table", "table", "Цены", { childIds: ["first", "second"] }),
    node("first", "row", "", { parentId: "table", childIds: ["city", "fare"] }),
    node("city", "columnheader", "Город", { parentId: "first" }),
    node("fare", "columnheader", "Цена", { parentId: "first" }),
    node("second", "row", "", { parentId: "table", childIds: ["name", "amount"] }),
    node("name", "cell", "Псков", { parentId: "second" }),
    node("amount", "cell", "500", { parentId: "second" }),
  ];
  const reader = new Reader(tree(rows));
  const run = command(reader);
  expect(run("group.enter").speech).toEqual(["строка"]);
  expect(run("item.next").speech).toEqual(["строка"]);
  expect(run("group.enter").speech).toEqual(["Псков, ячейка"]);
  expect(run("group.exitAll").speech).toEqual(["Цены, таблица"]);
  expect(run("table.group.toggle").result).toBe("disabled");
  expect(run("group.enter").speech).toEqual(["Город, заголовок столбца"]);
  reader.refresh(tree(rows));
  expect(run("item.next").speech).toEqual(["Цена, заголовок столбца"]);
  expect(run("item.next").speech).toEqual(["Псков, ячейка"]);
  expect(run("item.last").speech).toEqual(["500, ячейка"]);
  expect(run("item.next").result).toBe("end_of_group");
  const next = command(new Reader(tree(rows, 2), reader.settings));
  expect(next("group.enter").speech).toEqual(["Город, заголовок столбца"]);
  next("group.exit");
  expect(next("table.group.toggle").result).toBe("enabled");
  expect(next("group.enter").speech).toEqual(["строка"]);
});
