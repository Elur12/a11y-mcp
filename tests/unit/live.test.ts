import { expect, it } from "vitest";
import { type AXNode, snapshot } from "../../packages/chromium/ax.js";
import { LiveReader } from "../../packages/reader/live.js";

function node(
  nodeId: string,
  role: string,
  children: string[] = [],
  attrs?: Record<string, string>,
  name = "",
): AXNode {
  return { nodeId, role: { value: role }, name: { value: name }, childIds: children, attrs };
}
function text(id: string, message: string) {
  return node(id, "StaticText", [], undefined, message);
}
function document(children: string[], ...nodes: AXNode[]) {
  return snapshot([node("doc", "RootWebArea", children), ...nodes], 1);
}
function status(message: string, attrs?: Record<string, string>, id = "message") {
  return document(
    ["s"],
    node("s", "status", ["label", id], attrs),
    text("label", "Билеты"),
    text(id, message),
  );
}
const quiet = { assertive: [], polite: [] };

it("reports alerts on entry and insertion while priming ordinary live regions silently", () => {
  const first = document(
    ["notice", "s"],
    node("notice", "alert", ["txt"]),
    text("txt", "Ошибка"),
    node("s", "status", ["content"]),
    text("content", "Место выбрано"),
  );
  const reader = new LiveReader(first);
  expect(reader.initial()).toEqual(["Ошибка"]);
  expect(reader.initial()).toEqual([]);
  expect(reader.update(first)).toEqual(quiet);
  expect(reader.update(document([]))).toEqual(quiet);
  expect(reader.update(first)).toEqual({ assertive: ["Ошибка"], polite: [] });
});

it("resolves implicit and explicit levels, isolates muted and nested content, and marks one rotor stop per region", () => {
  const view = (n: number) =>
    document(
      ["s"],
      node("s", "status", ["attr", "off", "nested", "end"]),
      text("attr", `Есть ${n}`),
      node("off", "generic", ["inside"], { "aria-live": "off" }),
      text("inside", `Не объявлять ${n}`),
      node("nested", "generic", ["alert"], { "aria-live": "assertive" }),
      text("alert", `Срок ${n}`),
      text("end", "мест"),
    );
  const before = view(1);
  expect(before.items.filter((i) => i.liveRegion).map((i) => [i.liveRegion, i.name])).toEqual([
    ["1:s", "Есть 1"],
    ["1:nested", "Срок 1"],
  ]);
  expect(before.items.map((i) => i.name)).toContain("Не объявлять 1");
  const live = new LiveReader(before);
  expect(live.update(view(2))).toEqual({ assertive: ["Срок 2"], polite: ["Есть 2 мест"] });
});

it("reads atomic labels once and respects the nearest atomic override", () => {
  const view = (n: number, atomic: string) =>
    document(
      ["log"],
      node("log", "log", ["prefix", "card", "footer"]),
      text("prefix", "В пути"),
      node("card", "group", ["time", "number"], { "aria-atomic": atomic }, "Рейс"),
      text("time", "Время"),
      text("number", `${n} ч`),
      text("footer", "Направление"),
    );
  const live = new LiveReader(view(1, "true"));
  expect(live.update(view(2, "true")).polite).toEqual(["Рейс Время 2 ч"]);
  expect(live.update(view(3, "false")).polite).toEqual(["3 ч"]);
  const override = (n: number) =>
    document(
      ["s"],
      node("s", "status", ["name", "child"]),
      text("name", "Цена"),
      node("child", "generic", ["num"], { "aria-atomic": "false" }),
      text("num", String(n)),
    );
  const nested = new LiveReader(override(2));
  expect(nested.update(override(7)).polite).toEqual(["7"]);
});

it("defers changed content while an ancestor is busy, including numeric AX busy flags", () => {
  const view = (message: string, busy: number) =>
    document(
      ["host"],
      {
        ...node("host", "main", ["notice"]),
        properties: [{ name: "busy", value: { value: busy } }],
      },
      node("notice", "status", ["value"]),
      text("value", message),
    );
  const live = new LiveReader(view("Вчера", 0));
  live.observe(view("Черновик", 1));
  expect(live.update(view("Готово", 1))).toEqual(quiet);
  expect(live.update(view("Готово", 0)).polite).toEqual(["Готово"]);
  expect(live.update(view("Готово", 0))).toEqual(quiet);
  expect(live.update(view("Смена", 1))).toEqual(quiet);
  expect(live.update(view("Готово", 0))).toEqual(quiet);
});

it("preserves a busy initial alert until it is complete", () => {
  const view = (busy: boolean) =>
    document(
      ["error"],
      node("error", "alert", ["msg"], { "aria-busy": String(busy) }),
      text("msg", "Нужно имя"),
    );
  const live = new LiveReader(view(true));
  expect(live.initial()).toEqual([]);
  expect(live.update(view(true))).toEqual(quiet);
  expect(live.update(view(false)).assertive).toEqual(["Нужно имя"]);
});

it("distinguishes content changes, newly added items and requested removals", () => {
  const view = (relevant: string, changed: boolean) =>
    document(
      ["s"],
      node("s", "log", changed ? ["title", "arrive"] : ["title", "depart"], {
        "aria-relevant": relevant,
      }),
      text("title", changed ? "После" : "До"),
      changed
        ? node("arrive", "button", [], undefined, "Добавить")
        : node("depart", "link", [], undefined, "Перейти"),
    );
  for (const [mode, expected] of [
    ["additions", ["Добавить"]],
    ["text", ["После"]],
    ["removals", ["Удалено, Перейти"]],
    ["additions text", ["После", "Добавить"]],
    ["all", ["После", "Добавить", "Удалено, Перейти"]],
  ] as const) {
    const reader = new LiveReader(view(mode, false));
    expect(reader.update(view(mode, true)).polite).toEqual(expected);
  }
});

it("treats a new static AX id under the same text container as changed text", () => {
  const attrs = { "aria-relevant": "text", "aria-atomic": "false" };
  const live = new LiveReader(status("4", attrs));
  expect(live.update(status("4", attrs, "changed"))).toEqual(quiet);
  expect(live.update(status("3", attrs, "new")).polite).toEqual(["3"]);
});

it("uses the nearest relevant token list without combining it with parent tokens", () => {
  const view = (value: string) =>
    document(
      ["host"],
      node("host", "generic", ["log"], { "aria-relevant": "removals" }),
      node("log", "log", ["count", "wrap"]),
      text("count", `Итого ${value}`),
      node("wrap", "generic", ["place"], { "aria-relevant": "text" }),
      text("place", `Место ${value}`),
    );
  const live = new LiveReader(view("A"));
  expect(live.update(view("B")).polite).toEqual(["Место B"]);
});

it("queues short-lived events, deduplicates normalized messages, and promotes an alert", () => {
  const view = (message: string, urgent: string) =>
    document(
      ["log", "alert"],
      node("log", "log", ["a"]),
      text("a", message),
      node("alert", "alert", ["b"]),
      text("b", urgent),
    );
  const initial = view("", "");
  const live = new LiveReader(initial);
  live.observe(view("В пути", ""));
  live.observe(view("Приехали", "В   пути"));
  live.observe(view("Приехали", "Закрыто"));
  expect(live.update(initial)).toEqual({ assertive: ["В пути", "Закрыто"], polite: ["Приехали"] });
  expect(live.update(initial)).toEqual(quiet);
});

it("merges transient and settled announcements without leaking raw tokens or repeating them", () => {
  const live = new LiveReader(status("1"));
  const view = status("2");
  view.transient = [
    { priority: "polite", text: "Запрос token=abc123" },
    { priority: "polite", text: "Билеты  2" },
    { priority: "assertive", text: "Запрос token=abc123" },
  ];
  live.observe(view);
  expect(live.update(status("2"))).toEqual({
    assertive: ["Запрос [скрыто]"],
    polite: ["Билеты 2"],
  });
  expect(live.update(status("2"))).toEqual(quiet);
});

it("omits field values, ignored text, hidden background alerts and disconnected AX nodes", () => {
  const view = (show: boolean) =>
    document(
      show ? ["s", "modal", "bg"] : ["s"],
      node("s", "status", ["input", "hidden", "inside"]),
      { ...node("input", "textbox", ["value"]), value: { value: "private" } },
      text("value", "private"),
      { ...text("hidden", "ignored"), ignored: true },
      text("inside", "Привет token=privatedata https://example.test/secret"),
      node("modal", "dialog", ["alert"], { "aria-modal": "true" }),
      node("alert", "alert", ["notice"]),
      text("notice", "В окне"),
      node("bg", "alert", [], undefined, "За окном"),
      node("detached", "alert", [], undefined, "Вне дерева"),
    );
  const ordinary = view(false);
  expect(ordinary.live.get("1:s")).toBe("Привет token=privatedata https://example.test/secret");
  const live = new LiveReader(status("Вчера"));
  expect(live.update(ordinary).polite).toEqual(["Привет [скрыто] [URL]"]);
  expect(live.update(view(true))).toEqual({ assertive: ["В окне"], polite: [] });
});

it("ignores an update under aria-live=off but keeps its text readable", () => {
  const view = (message: string) =>
    document(["s"], node("s", "alert", ["msg"], { "aria-live": "off" }), text("msg", message));
  const live = new LiveReader(view("До"));
  const result = view("После");
  expect(result.items[0]?.name).toBe("После");
  expect(live.update(result)).toEqual(quiet);
});

it("stops a frame from inheriting live state across a document boundary", () => {
  const view = (message: string) =>
    document(
      ["s"],
      { ...node("s", "status", ["iframe"]), frameId: "top" },
      { ...node("iframe", "Iframe", ["child"]), frameId: "top", frameLoaded: true },
      { ...text("child", message), frameId: "inner" },
    );
  const live = new LiveReader(view("До"));
  expect(live.update(view("Внутри"))).toEqual(quiet);
});

it("keeps urgent items ahead of a burst of polite announcements", () => {
  const initial = status("0");
  const live = new LiveReader(initial);
  for (let i = 1; i <= 140; i++) live.observe(status(String(i)));
  const result = live.update(
    document(["urgent"], node("urgent", "alert", [], undefined, "Смена выхода")),
  );
  expect(result.assertive).toEqual(["Смена выхода"]);
  expect(result.polite).toHaveLength(127);
  expect(result.polite[0]).toBe("Билеты 1");
  expect(result.polite.at(-1)).toBe("Билеты 127");
});
