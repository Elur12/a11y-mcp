import { expect, it } from "vitest";
import type { Item } from "../../packages/chromium/ax.js";
import { TextReader } from "../../packages/reader/text.js";

function item(id: string, name: string, extra: Partial<Item> = {}): Item {
  return {
    id,
    role: "StaticText",
    name,
    description: "",
    invalid: false,
    disabled: false,
    ...extra,
  };
}

function reader(...items: Item[]) {
  const text = new TextReader();
  let current = items[0]?.id;
  function run(command: string) {
    // Each reader step receives new Item instances from Chromium.
    const snapshot = items.map((item) => ({ ...item }));
    const cursor = snapshot.find((item) => item.id === current);
    if (!cursor) throw Error("missing test cursor");
    const result = text.perform(`text.${command}`, snapshot, cursor);
    if (result.move) {
      expect(snapshot.includes(result.move)).toBe(true);
      current = result.move.id;
    }
    return result;
  }
  return { run, text };
}

it("reads graphemes, names whitespace, and retains the offset at either edge", () => {
  const { run } = reader(item("1", "е\u0308 👩🏽‍💻\r\nЯ"));
  expect(run("character.previous").result).toBe("end_of_group");
  expect(run("character.current")).toEqual({ result: "read", speech: ["е\u0308"] });
  expect(run("character.next").speech).toEqual(["пробел"]);
  expect(run("character.next").speech).toEqual(["👩🏽‍💻"]);
  expect(run("character.next").speech).toEqual(["новая строка"]);
  expect(run("character.next").speech).toEqual(["Я"]);
  expect(run("character.next").result).toBe("end_of_group");
  expect(run("character.current").speech).toEqual(["Я"]);
  expect(run("character.previous").speech).toEqual(["новая строка"]);
});

it("shares the reading position across granularities and skips punctuation for words", () => {
  const { run } = reader(item("1", "Море, лес! Горы рядом."));
  expect(run("word.current").speech).toEqual(["Море"]);
  expect(run("word.next").speech).toEqual(["лес"]);
  expect(run("character.current").speech).toEqual(["л"]);
  expect(run("character.next").speech).toEqual(["е"]);
  expect(run("word.current").speech).toEqual(["лес"]);
  expect(run("character.current").speech).toEqual(["е"]);
  expect(run("sentence.current").speech).toEqual(["Море, лес!"]);
  expect(run("sentence.next").speech).toEqual(["Горы рядом."]);
  expect(run("word.previous").speech).toEqual(["лес"]);
  expect(run("sentence.previous").result).toBe("end_of_group");
});

it("traverses only the provided items, skipping empty names and omitting descriptions", () => {
  const { run } = reader(
    item("a", "", { role: "main" }),
    item("b", "Город Москва"),
    item("c", "", { role: "button", description: "Подсказка" }),
    item("d", "Регион Москва", { role: "textbox", description: "Подсказка" }),
  );
  expect(run("word.current").result).toBe("not_found");
  expect(run("word.next").speech).toEqual(["Город"]);
  expect(run("word.next").speech).toEqual(["Москва"]);
  expect(run("word.next").move?.id).toBe("d");
  expect(run("word.current").speech).toEqual(["Регион"]);
  expect(run("word.previous").move?.id).toBe("b");
  expect(run("word.current").speech).toEqual(["Москва"]);
});

it("reads one paragraph or sentence across inline links without activating or duplicating them", () => {
  const { run } = reader(
    item("1", "Выберите", { paragraph: "p" }),
    item("2", "маршрут", { role: "link", paragraph: "p" }),
    item("3", ". Поехали!", { paragraph: "p" }),
    item("4", "Ещё текст.", { paragraph: "q" }),
  );
  expect(run("word.next").move?.id).toBe("2");
  expect(run("sentence.current").speech).toEqual(["Выберите маршрут."]);
  expect(run("paragraph.current")).toEqual({
    result: "read",
    speech: ["Выберите маршрут. Поехали!"],
  });
  expect(run("word.current").speech).toEqual(["маршрут"]);
  expect(run("sentence.next").move?.id).toBe("3");
  expect(run("sentence.current").speech).toEqual(["Поехали!"]);
  expect(run("sentence.previous").move?.id).toBe("1");
  expect(run("paragraph.next").speech).toEqual(["Ещё текст."]);
  expect(run("paragraph.next").result).toBe("end_of_group");
  expect(run("paragraph.previous").speech).toEqual(["Выберите маршрут. Поехали!"]);
});

it("uses matching inline line breaks and falls back to explicit breaks when boxes diverge", () => {
  const { run } = reader(
    item("1", "Первая вторая", { lines: ["Первая ", "вторая"] }),
    item("2", "Третья\r\nЧетвёртая", { lines: ["Другой", "текст"] }),
  );
  expect(run("line.current").speech).toEqual(["Первая"]);
  expect(run("line.next").speech).toEqual(["вторая"]);
  expect(run("word.current").speech).toEqual(["вторая"]);
  expect(run("line.next").speech).toEqual(["Третья"]);
  expect(run("line.next").speech).toEqual(["Четвёртая"]);
  expect(run("line.previous").speech).toEqual(["Третья"]);
  expect(run("line.previous").speech).toEqual(["вторая"]);
});

it("masks sensitive data before segmentation, including partial line boxes", () => {
  const { run } = reader(
    item("1", "password=privatedata", { lines: ["password=", "privatedata"] }),
    item("2", "https://example.test/a"),
  );
  expect(run("line.current").speech).toEqual(["[скрыто]"]);
  expect(run("character.current").speech).toEqual(["[скрыто]"]);
  expect(run("word.next").speech).toEqual(["[URL]"]);
  expect(run("character.next").result).toBe("end_of_group");
});

it("resets the offset on a replacement and on explicit reset", () => {
  const label = item("a", "Первый второй", { backend: 1 });
  const { run, text } = reader(label);
  expect(run("word.next").speech).toEqual(["второй"]);
  label.backend = 2;
  expect(run("word.current").speech).toEqual(["Первый"]);
  expect(run("word.next").speech).toEqual(["второй"]);
  label.name = "Номер один";
  expect(run("word.current").speech).toEqual(["Номер"]);
  expect(run("word.next").speech).toEqual(["один"]);
  text.reset();
  expect(run("word.current").speech).toEqual(["Номер"]);
});

it("spells one word by grapheme in a single phrase without advancing", () => {
  const { run } = reader(item("1", "Море и е\u0308лка"));
  expect(run("word.spell").speech).toEqual(["М, о, р, е"]);
  expect(run("word.next").speech).toEqual(["и"]);
  expect(run("word.next").speech).toEqual(["е\u0308лка"]);
  expect(run("word.spell").speech).toEqual(["е\u0308, л, к, а"]);
  expect(run("word.current").speech).toEqual(["е\u0308лка"]);
});

it("keeps embedded masks atomic while still supporting words on either side", () => {
  const { run } = reader(item("1", "Адрес https://example.test/secret новый"));
  expect(run("word.next").speech).toEqual(["[URL]"]);
  expect(run("word.spell").speech).toEqual(["[URL]"]);
  expect(run("character.current").speech).toEqual(["[URL]"]);
  expect(run("character.next").speech).toEqual(["пробел"]);
  expect(run("word.next").speech).toEqual(["новый"]);
  expect(run("word.previous").speech).toEqual(["[URL]"]);
});

it("rejects a stale item and unregistered text operations", () => {
  const text = new TextReader();
  const original = item("1", "Обзор");
  expect(text.perform("text.word.next", [item("1", "Новый текст")], original)).toEqual({
    result: "cursor_lost",
    speech: [],
  });
  expect(text.perform("text.block.current", [original], original).result).toBe(
    "unsupported_command",
  );
  expect(text.perform("text.sentence.spell", [original], original).result).toBe(
    "unsupported_command",
  );
});

it("reads Russian and Latin phonetics, normalizing composed letters without moving the cursor", () => {
  const { run } = reader(item("1", "Море е\u0308лка AX7 👩🏽‍💻"));
  expect(run("word.phonetic").speech).toEqual(["Михаил, Ольга, Роман, Елена"]);
  expect(run("character.phonetic").speech).toEqual(["Михаил"]);
  expect(run("word.next").speech).toEqual(["е\u0308лка"]);
  expect(run("character.phonetic").speech).toEqual(["Ёлка"]);
  expect(run("character.current").speech).toEqual(["е\u0308"]);
  expect(run("word.next").speech).toEqual(["AX7"]);
  expect(run("word.phonetic").speech).toEqual(["Alfa, X-ray, 7"]);
  expect(run("character.next").speech).toEqual(["X"]);
  expect(run("character.phonetic").speech).toEqual(["X-ray"]);
  run("character.next");
  run("character.next");
  expect(run("character.phonetic").speech).toEqual(["пробел"]);
  run("character.next");
  expect(run("character.phonetic").speech).toEqual(["👩🏽‍💻"]);
});

it("finds the first and last words in the supplied viewport, including the current item", () => {
  const { run } = reader(
    item("a", "…"),
    item("b", "Путь на юг"),
    item("c", "Ещё маршрут."),
    item("d", ""),
  );
  expect(run("word.last")).toMatchObject({
    result: "moved",
    speech: ["маршрут"],
    move: { id: "c" },
  });
  expect(run("character.current").speech).toEqual(["м"]);
  expect(run("word.first")).toMatchObject({ result: "moved", speech: ["Путь"], move: { id: "b" } });
  run("word.next");
  expect(run("word.first")).toEqual({ result: "moved", speech: ["Путь"] });
  expect(run("word.current").speech).toEqual(["Путь"]);
});

it("allows an edge jump from offscreen but never treats an absent item as current", () => {
  const text = new TextReader();
  const offscreen = item("away", "За экраном");
  const visible = item("seen", "В окне");
  expect(text.perform("text.word.first", [visible], offscreen)).toMatchObject({
    speech: ["В"],
    move: visible,
  });
  expect(text.perform("text.word.last", [visible], offscreen)).toMatchObject({
    speech: ["окне"],
    move: visible,
  });
  expect(text.perform("text.word.last", [], offscreen).result).toBe("not_found");
  expect(text.perform("text.word.first", [item("none", "…")], offscreen).result).toBe("not_found");
  expect(text.perform("text.word.current", [visible], offscreen).result).toBe("cursor_lost");
  expect(text.perform("text.word.first", [item("away", "Замена")], offscreen).result).toBe(
    "cursor_lost",
  );
});

it("does not spell, expand or divide masked data at a boundary", () => {
  const { run } = reader(
    item("a", "token=private", { lines: ["token=", "private"] }),
    item("b", "https://example.test/"),
  );
  expect(run("word.last").speech).toEqual(["[URL]"]);
  expect(run("word.phonetic").speech).toEqual(["[URL]"]);
  expect(run("word.first").speech).toEqual(["[скрыто]"]);
  expect(run("character.phonetic").speech).toEqual(["[скрыто]"]);
  expect(run("lines.count").speech).toEqual(["1 строка"]);
});

it("counts the readable lines of a single object without changing the text position", () => {
  const { run } = reader(
    item("1", "Первый второй", { lines: ["Первый ", "второй"] }),
    item("2", "а\nб\r\nв\n\nг\nд"),
  );
  run("word.next");
  expect(run("lines.count")).toEqual({ result: "read", speech: ["2 строки"] });
  expect(run("word.current").speech).toEqual(["второй"]);
  run("line.next");
  expect(run("lines.count").speech).toEqual(["5 строк"]);
  expect(reader(item("a", "")).run("lines.count").result).toBe("not_found");
  for (const command of ["word.count", "sentence.phonetic", "line.first", "lines.current"]) {
    expect(run(command).result).toBe("unsupported_command");
  }
});
