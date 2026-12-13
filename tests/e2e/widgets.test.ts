import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { z } from "zod";
import type { Operation } from "../../packages/commands/index.js";
import { connect } from "./client.js";

const page = `
<main>
  <h1>Путешествие</h1>
  <button id="open">Настроить</button>
  <dialog id="settings" aria-label="Настройки">
    <button autofocus>Подтвердить</button>
  </dialog>
  <div role="tablist" aria-label="Разделы">
    <button role="tab" id="route" aria-selected="true" aria-controls="routePanel">Маршрут</button>
    <button role="tab" id="cost" aria-selected="false" aria-controls="costPanel" tabindex="-1">Цена</button>
  </div>
  <section id="routePanel" role="tabpanel" aria-labelledby="route">Варианты пути</section>
  <section id="costPanel" role="tabpanel" aria-labelledby="cost" hidden>Тарифы</section>
  <div id="cities" tabindex="0" role="listbox" aria-label="Город" aria-activedescendant="first">
    <div role="option" id="first" aria-selected="true" aria-posinset="1" aria-setsize="2">Псков</div>
    <div role="option" id="second" aria-selected="false" aria-posinset="2" aria-setsize="2">Тула</div>
  </div>
  <input role="combobox" id="search" aria-label="Станция" aria-expanded="true"
         aria-controls="stations" aria-activedescendant="east" aria-autocomplete="list">
  <div role="listbox" id="stations" aria-label="Станции">
    <div role="option" id="east" aria-selected="true">Восточная</div>
    <div role="option" id="west" aria-selected="false">Западная</div>
  </div>
  <input type="range" min="0" max="10" value="4" aria-label="Дни">
</main>
<script>
  const byId = id => document.getElementById(id);
  byId("open").onclick = () => byId("settings").showModal();

  const tabs = [byId("route"), byId("cost")];
  function select(index) {
    tabs.forEach((tab,i) => {
      tab.setAttribute("aria-selected", String(index === i));
      tab.tabIndex = i === index ? 0 : -1;
      byId(tab.getAttribute("aria-controls")).hidden = i !== index;
    });
    tabs[index].focus();
  }
  tabs.forEach((tab,i) => {
    tab.onclick = () => select(i);
    tab.onkeydown = event => {
      if (["ArrowLeft","ArrowRight"].includes(event.key)) select(1-i);
    };
  });

  function navigate(owner,first,second) {
    byId(owner).onkeydown = event => {
      if (!["ArrowDown","ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const down = event.key === "ArrowDown";
      byId(first).setAttribute("aria-selected", String(!down));
      byId(second).setAttribute("aria-selected", String(down));
      byId(owner).setAttribute("aria-activedescendant", down ? second : first);
    };
  }
  navigate("cities","first","second");
  navigate("search","east","west");
</script>`;

const announcements = z.array(z.object({ text: z.string() }));
type Act = (
  command: string,
  params?: Operation["params"],
) => Promise<{ result: unknown; speech: string }>;
async function scenario(mode: "read" | "test", run: (act: Act) => Promise<void>) {
  const site = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  try {
    const address = site.address();
    if (!address || typeof address === "string") throw Error("No port");
    const { call, close } = await connect(
      "--url",
      `http://127.0.0.1:${address.port}/`,
      "--mode",
      mode,
      "--local-only",
    );
    try {
      const { runId, result } = await call("reader_start");
      expect(result).toBe("started");
      let step = 0;
      await run(async (command, params = {}) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `widget-${step++}`,
          command,
          params,
        });
        expect(reply.step).toBe(step);
        return {
          result: reply.result,
          speech: announcements
            .parse(reply.announcements)
            .map((e) => e.text)
            .join(" | "),
        };
      });
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    site.closeAllConnections();
    site.close();
  }
}

test("a native modal scopes searches and Escape returns focus to the opener", async () => {
  await scenario("test", async (act) => {
    expect((await act("keyboard.press", { key: "Tab" })).speech).toContain("Настроить, кнопка");
    const opened = await act("item.activate");
    expect(opened.speech).toContain("Настройки, диалог, модальный");
    expect(opened.speech).toContain("Подтвердить, кнопка");
    expect((await act("find.text", { query: "Путешествие" })).result).toBe("not_found");
    expect((await act("rotor.open", { category: "buttons" })).speech).toContain(
      "1 из 1, Подтвердить",
    );
    await act("rotor.cancel");
    expect((await act("keyboard.press", { key: "Escape" })).speech).toContain("Настроить, кнопка");
    expect((await act("read.focus")).speech).toBe("Настроить, кнопка");
    expect((await act("find.heading.previous")).speech).toContain(
      "уровень заголовка: 1, Путешествие",
    );
  });
}, 30000);

test("roving tab focus, active descendants and slider values stay distinct from virtual navigation", async () => {
  await scenario("test", async (act) => {
    const key = (key: string) => act("keyboard.press", { key });
    await key("Tab");
    expect((await key("Tab")).speech).toContain("Маршрут, вкладка, выбрано");
    expect((await act("find.control.next")).speech).toContain("Цена, вкладка");
    expect((await act("item.activate")).result).toBe("focus_unavailable");
    expect((await key("ArrowRight")).result).toBe("focus_unavailable");
    expect((await act("cursor.toFocus")).speech).toContain("Маршрут, вкладка, выбрано");
    expect((await key("ArrowRight")).speech).toContain("Цена, вкладка, выбрано");
    expect((await act("find.text", { query: "Тарифы" })).speech).toBe("Тарифы");
    await act("cursor.toFocus");
    expect((await key("ArrowLeft")).speech).toContain("Маршрут, вкладка, выбрано");

    expect((await key("Tab")).speech).toContain("Город, список выбора");
    expect((await act("read.active")).speech).toContain("Псков, вариант, 1 из 2, выбрано");
    expect((await key("ArrowDown")).speech).toContain("Тула, вариант, 2 из 2, выбрано");
    expect((await act("cursor.toActive")).speech).toContain("Тула, вариант");
    expect((await act("read.focus")).speech).toBe("Город, список выбора");
    expect((await act("item.activate")).result).toBe("focus_unavailable");
    expect((await key("ArrowUp")).result).toBe("focus_unavailable");
    await act("cursor.toFocus");
    expect((await key("ArrowUp")).speech).toContain("Псков, вариант");

    expect((await key("Tab")).speech).toContain("Станция, поле со списком");
    expect((await act("read.active")).speech).toContain("Восточная, вариант");
    expect((await key("ArrowDown")).speech).toContain("Западная, вариант");
    expect((await act("read.active")).speech).toContain("Западная, вариант, выбрано");
    expect((await act("read.cursor")).speech).toContain("Станция, поле со списком");
    expect((await key("Tab")).speech).toContain("Дни, ползунок, 4");
    expect((await act("read.active")).result).toBe("not_found");
    expect((await key("ArrowRight")).speech).toContain("Дни, ползунок, 5");
    expect((await key("Home")).speech).toContain("Дни, ползунок, 0");
    expect((await key("End")).speech).toContain("Дни, ползунок, 10");
  });
}, 45000);

test("read mode can preview a tab but cannot activate or change the selection", async () => {
  await scenario("read", async (act) => {
    expect((await act("rotor.open", { category: "tabs" })).speech).toContain(
      "Маршрут, вкладка, выбрано",
    );
    await act("rotor.item", { direction: "next" });
    expect((await act("rotor.select")).speech).toBe("Цена, вкладка");
    expect((await act("item.activate")).result).toBe("permission_denied");
    expect((await act("focus.toCursor")).result).toBe("permission_denied");
    expect((await act("keyboard.press", { key: "ArrowRight" })).result).toBe("permission_denied");
    expect((await act("read.cursor")).speech).toBe("Цена, вкладка");
    expect((await act("find.text", { query: "Тарифы" })).result).toBe("not_found");
  });
}, 20000);
