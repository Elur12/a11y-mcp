import { expect, it } from "vitest";
import type { Item } from "../../packages/chromium/ax.js";
import { spotCommands } from "../../packages/commands/spots.js";
import { SpotReader } from "../../packages/reader/spots.js";

const one: Item = {
  id: "1:one",
  backend: 1,
  role: "button",
  name: "Карта",
  description: "",
  invalid: false,
  disabled: false,
};
const two: Item = { ...one, id: "1:two", backend: 2, name: "Маршруты" };
const describe = (item: Item) =>
  [item.name, item.expanded ? "развёрнуто" : ""].filter(Boolean).join(", ");
function session() {
  const spots = new SpotReader();
  const act = (command: string, slot?: number, cursor?: Item, items: Item[] = [one, two]) =>
    spots.perform(`spot.${command}`, slot, items, cursor, describe);
  const update = (...items: Item[]) => spots.update(items, describe);
  return { act, update };
}

it("stores ten independent document locations, describes them and moves only on request", () => {
  const { act } = session();
  for (let n = 0; n < 10; n++) {
    expect(act("set", n, n === 0 ? one : two).result).toBe("stored");
  }
  expect(act("read", 0)).toEqual({ result: "read", speech: ["Точка 0, Карта"] });
  expect(act("read", 9)).toEqual({ result: "read", speech: ["Точка 9, Маршруты"] });
  const fresh = { ...one };
  expect(act("go", 0, undefined, [two, fresh]).move).toBe(fresh);
  expect(act("clear", 0).result).toBe("removed");
  expect(act("go", 0).result).toBe("not_found");
  expect(act("go", 1).move).toBe(two);
  expect(session().act("go", 1).result).toBe("not_found");
});

it("browses slots in numeric order and commits the exact choice once, including duplicate labels", () => {
  const { act } = session();
  const other = { ...two, name: one.name };
  const items = [one, other];
  act("set", 9, one, items);
  act("set", 2, other, items);
  const preview = (command: string) => act(command, undefined, one, items);
  expect(preview("chooser")).toEqual({ result: "read", speech: ["Точка 2, Карта"] });
  expect(preview("previous").result).toBe("end_of_group");
  expect(preview("next")).toEqual({ result: "read", speech: ["Точка 9, Карта"] });
  expect(preview("next").result).toBe("end_of_group");
  expect(preview("previous").move).toBeUndefined();
  expect(preview("select").move).toBe(other);
  expect(preview("select").result).toBe("not_found");
  expect(preview("previous").speech).toEqual(["Точка 9, Карта"]);
});

it("announces watched changes once, including changed names on a stable backend", () => {
  const { act, update } = session();
  act("set", 3, one);
  expect(act("watch", 3).result).toBe("enabled");
  expect(update({ ...one }, two)).toEqual([]);
  const changed = { ...one, expanded: true };
  expect(update(changed)).toEqual(["Точка 3, Карта, развёрнуто"]);
  expect(update({ ...changed })).toEqual([]);
  const renamed = { ...changed, name: "План города" };
  expect(update(renamed)).toEqual(["Точка 3, План города, развёрнуто"]);
  expect(act("go", 3, undefined, [renamed]).move).toBe(renamed);
  expect(act("watch", 3, undefined, [renamed]).result).toBe("disabled");
  expect(update({ ...renamed, expanded: false })).toEqual([]);
});

it.each([{ backend: 22 }, { role: "link" }, { frameId: "changed" }, { sessionId: "changed" }])(
  "invalidates watched locations on replacement %j without revealing new content",
  (change) => {
    const { act, update } = session();
    act("set", 0, one);
    act("watch", 0);
    act("chooser");
    const replacement = { ...one, ...change, name: "Подмена" };
    expect(update(replacement)).toEqual(["Точка 0 недоступна"]);
    expect(update(replacement)).toEqual([]);
    expect(act("select", undefined, undefined, [replacement]).move).toBeUndefined();
    expect(act("go", 0, undefined, [replacement]).move).toBeUndefined();
    expect(act("go", 0).result).toBe("not_found");
  },
);

it("blocks stale selections even if the change occurs before the next refresh", () => {
  const { act, update } = session();
  act("set", 1, one);
  act("next");
  expect(act("select", undefined, undefined, [{ ...one, expanded: true }]).result).toBe(
    "not_found",
  );
  act("chooser");
  act("set", 1, two);
  expect(act("select").result).toBe("not_found");
  act("watch", 1);
  act("chooser");
  const renamed = { ...two, name: "Обновлено" };
  expect(update(renamed)).toEqual(["Точка 1, Обновлено"]);
  expect(act("select", undefined, undefined, [renamed]).result).toBe("not_found");
});

it("keeps a temporary absence silent after the first event and allows stopping the watch", () => {
  const { act, update } = session();
  act("set", 5, one);
  act("watch", 5);
  expect(update(two)).toEqual(["Точка 5 недоступна"]);
  expect(update(two)).toEqual([]);
  expect(act("chooser", undefined, undefined, [two]).result).toBe("not_found");
  expect(act("watch", 5, undefined, [two]).result).toBe("disabled");
  expect(update(one)).toEqual([]);
  act("watch", 5);
  act("clear", 5);
  expect(update({ ...one, expanded: true })).toEqual([]);
});

it("masks sensitive announcements before deciding whether a change is audible", () => {
  const { act, update } = session();
  act("set", 4, one);
  act("watch", 4);
  expect(update({ ...one, name: "Данные token=private" })).toEqual(["Точка 4, Данные [скрыто]"]);
  expect(update({ ...one, name: "Данные token=replacement" })).toEqual([]);
  expect(update({ ...one, name: "Открыть https://example.test/secret" })).toEqual([
    "Точка 4, Открыть [URL]",
  ]);
});

it("rejects malformed or unavailable slots and stale set requests", () => {
  const { act } = session();
  for (const slot of [undefined, -1, 10, 1.3, NaN])
    expect(act("set", slot, one).result).toBe("invalid_params");
  expect(act("next", 1).result).toBe("invalid_params");
  expect(act("set", 1).result).toBe("cursor_lost");
  expect(act("set", 1, { ...one, backend: 22 }).result).toBe("cursor_lost");
  expect(act("unknown", 1).result).toBe("unsupported_command");
  expect(act("watch", 1).result).toBe("not_found");
});

it("publishes distinct shortcuts for all watch and description slots", () => {
  const keys = spotCommands.flatMap((command) => command.keys);
  expect(new Set(keys).size).toBe(keys.length);
  for (let n = 0; n < 10; n++) {
    expect(keys).toContain(`VO+Command+Shift+${n}`);
    expect(keys).toContain(`VO+Command+${n}`);
  }
  expect(keys).toContain("VO+Shift+X");
});
