import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { z } from "zod";
import { connect } from "./client.js";

const page = `<main>
  <button id="go">Проверить</button>
  <p role="status">Билетов <span id="count">2</span></p>
  <section aria-live="polite" aria-atomic="false">
    <span>Город</span><span id="city">Москва</span>
    <div aria-live="off"><span id="internal">Без звука</span></div>
  </section>
  <div role="log" aria-relevant="removals"><span id="deleted">Выезд</span></div>
  <div role="status" id="gate"></div>
  <div role="alert" id="warning"></div>
  <script>
    const byId = id => document.getElementById(id);
    let first = true;
    byId("go").onclick = () => {
      if(first) {
        first = false;
        byId("count").textContent = "3";
        byId("city").textContent = "Тула";
        byId("internal").textContent = "Не объявлять";
        byId("deleted").remove();
        byId("gate").setAttribute("aria-busy","true");
        byId("gate").textContent = "Загружаем";
        byId("warning").textContent = "Срочно";
      } else {
        byId("gate").textContent = "Готово";
        byId("gate").setAttribute("aria-busy","false");
      }
    };
  </script>
</main>`;

const events = z.array(z.object({ event: z.number(), text: z.string() }));

test("reports live changes in priority order, defers busy regions and keeps focus on the trigger", async () => {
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
      "test",
      "--local-only",
    );
    try {
      const { runId } = await call("reader_start");
      let step = 0;
      async function act(command: string, key?: string) {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `live-${step++}`,
          command,
          params: key ? { key } : {},
        });
        return events.parse(reply.announcements);
      }
      await act("keyboard.press", "Tab");
      const first = await act("item.activate");
      expect(first.map((e) => e.text)).toEqual(["Срочно", "Билетов 3", "Тула", "Удалено, Выезд"]);
      const second = await act("item.activate");
      expect(second.map((e) => e.text)).toEqual(["Готово"]);
      const later = await call("reader_listen", {
        runId,
        afterEvent: second.at(-1)?.event,
        timeoutMs: 100,
      });
      expect(later.announcements).toEqual([]);
      expect((await act("read.focus")).map((e) => e.text)).toEqual(["Проверить, кнопка"]);
      await call("reader_finish", { runId });
    } finally {
      await close();
    }
  } finally {
    site.closeAllConnections();
    site.close();
  }
}, 30000);
