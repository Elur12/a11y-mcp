import { expect, it } from "vitest";
import type { Item } from "../../packages/chromium/ax.js";
import { Rotor } from "../../packages/reader/rotor.js";

function item(backend: number, role: string, name: string, level?: number): Item {
  return {
    id: `1:${backend}`,
    backend,
    role,
    name,
    level,
    description: "",
    invalid: false,
    disabled: false,
  };
}

const headings = [
  item(1, "heading", "Куда поехать", 1),
  item(2, "heading", "Зимний отдых", 2),
  item(3, "heading", "Летний отдых", 2),
  item(4, "heading", "Отдых на море", 3),
];
const first = item(5, "link", "Подробнее");
const second = item(6, "link", "Подробнее");
const links = [first, second];

function reader(items: Item[], cursor?: Item) {
  const rotor = new Rotor();
  function run(
    command: string,
    params: Parameters<Rotor["perform"]>[1] = {},
    snapshot = items.map((item) => ({ ...item })),
  ) {
    return rotor.perform(`rotor.${command}`, params, snapshot, cursor, (item) => item.name);
  }
  return { rotor, run };
}

it("previews only one item at a time and cancels without moving", () => {
  const { rotor, run } = reader([...headings, ...links], headings[1]);
  expect(run("open")).toEqual({ result: "read", speech: ["Заголовки, 2 из 4, Зимний отдых"] });
  expect(rotor.active).toBe(true);
  expect(run("item", { direction: "previous" }).speech).toEqual([
    "Заголовки, 1 из 4, Куда поехать",
  ]);
  expect(run("item", { direction: "previous" }).result).toBe("end_of_group");
  expect(run("item", { direction: "next" }).speech).toEqual(["Заголовки, 2 из 4, Зимний отдых"]);
  expect(run("cancel").move).toBeUndefined();
  expect(rotor.active).toBe(false);
  expect(run("select").result).toBe("rotor_closed");
});

it("selects the exact duplicate link in the latest snapshot even after reordering", () => {
  const { rotor, run } = reader(links);
  expect(run("open", { category: "links" }).speech).toEqual(["Ссылки, 1 из 2, Подробнее"]);
  expect(run("item", { direction: "next" }).speech).toEqual(["Ссылки, 2 из 2, Подробнее"]);
  expect(run("item", { direction: "next" }).result).toBe("end_of_group");
  const current = { ...second };
  const selected = run("select", {}, [current, first]);
  expect(selected.move).toBe(current);
  expect(selected.result).toBe("moved");
  expect(rotor.active).toBe(false);
});

it.each([
  { reason: "removed", updated: [second] },
  { reason: "renamed", updated: [second, { ...first, name: "Изменено" }] },
  { reason: "different DOM node", updated: [second, { ...first, backend: 99 }] },
  { reason: "different page", updated: [second, { ...first, id: "2:5" }] },
  { reason: "different role", updated: [second, { ...first, role: "button" }] },
])("never selects an unseen replacement ($reason)", ({ updated }) => {
  const { run } = reader(links);
  run("open", { category: "links" });
  const outcome = run("select", {}, updated);
  expect(outcome.result).toBe("rotor_item_lost");
  expect(outcome.move).toBeUndefined();
  expect(run("select").move).toBeUndefined();
});

it("searches only the announced name after sensitive values have been masked", () => {
  const link = {
    ...first,
    name: "Билет https://example.com/hidden token=private",
    description: "Детали",
  };
  const { run } = reader([link]);
  run("open", { category: "links" });
  for (const query of ["hidden", "private", "Детали"]) {
    expect(run("filter", { query }).result).toBe("not_found");
  }
  expect(run("filter", { query: "Билет [URL]" }).result).toBe("read");
});

it("filters by accessible name and level together and clears both with an empty query", () => {
  const { run } = reader(headings);
  run("open");
  expect(run("filter", { query: "оТдЫх", level: 2 }).speech).toEqual([
    "Заголовки, 1 из 2, Зимний отдых",
  ]);
  expect(run("item", { direction: "next" }).speech).toEqual(["Заголовки, 2 из 2, Летний отдых"]);
  expect(run("filter", { level: 3 }).speech).toEqual(["Заголовки, 1 из 1, Отдых на море"]);
  const empty = run("filter", { query: "Конфиденциальный запрос" });
  expect(empty.result).toBe("not_found");
  expect(empty.speech).toHaveLength(1);
  expect(empty.speech[0]).not.toContain("Конфиденциальный запрос");
  expect(run("select").move).toBeUndefined();
  expect(run("filter", { query: "" }).speech).toEqual(["Заголовки, 1 из 4, Куда поехать"]);
});

it("cycles categories and clears the previous filter", () => {
  const { run, rotor } = reader([
    ...headings,
    ...links,
    item(7, "navigation", "Меню"),
    item(8, "textbox", "Поиск"),
    item(9, "table", "Билеты"),
    item(10, "list", "Города"),
    item(11, "image", "Карта"),
  ]);
  rotor.configure(["headings", "links", "landmarks", "controls", "tables", "lists", "images"]);
  run("open");
  run("filter", { level: 3 });
  for (const name of ["Подробнее", "Меню", "Поиск", "Билеты", "Города", "Карта", "Куда поехать"]) {
    expect(run("category", { direction: "next" }).speech[0]).toContain(name);
  }
  expect(run("category", { direction: "previous" }).speech[0]).toContain("Карта");
  expect(run("category", { category: "links" }).speech[0]).toContain("Подробнее");
  expect(run("filter", { level: 1 }).result).toBe("invalid_params");
  expect(run("select").move).toEqual(first);
});

it("does not select an item that appeared after an empty preview", () => {
  const { rotor, run } = reader([]);
  expect(run("open").result).toBe("not_found");
  expect(rotor.active).toBe(true);
  expect(run("select", {}, headings).move).toBeUndefined();
  expect(run("item", { direction: "previous" }, headings).speech).toEqual([
    "Заголовки, 4 из 4, Отдых на море",
  ]);
  rotor.reset();
  expect(rotor.active).toBe(false);
});

it("keeps the previous preview on invalid filter and navigation requests", () => {
  const { run } = reader(headings);
  run("open");
  run("item", { direction: "next" });
  for (const level of [0, 1.5, 7]) {
    expect(run("filter", { level }).result).toBe("invalid_params");
  }
  expect(run("category", { category: "unknown" }).result).toBe("invalid_params");
  expect(run("item", { direction: "unknown" }).result).toBe("invalid_params");
  expect(run("select").move).toEqual(headings[1]);
});
