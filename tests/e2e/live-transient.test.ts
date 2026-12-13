import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { z } from "zod";
import { connect } from "./client.js";

const page = `
<main>
  <button id="go">Проверить</button>
  <div role="status">Билетов <span id="amount"></span></div>
  <div role="alert" id="urgent"></div>
  <div aria-live="polite" aria-atomic="false"><span id="label">Начало</span></div>
  <div role="status" id="settled"></div>
  <div aria-live="polite" id="short"></div>
  <div aria-live="off"><span id="muted"></span></div>
  <div role="status" aria-busy="true" id="busy"></div>
  <div role="log" aria-relevant="removals" id="removed"></div>
  <div role="alert" hidden id="hidden"></div>
  <div role="alert" id="unhidden" hidden></div>
  <div role="alert" style="display:none" id="css"></div>
  <div aria-hidden="true"><div role="alert" id="ignored"></div></div>
  <div role="status">
    <textarea id="field">secret</textarea>
    <div contenteditable="true"><span id="editor"></span></div>
    <span role="textbox" id="fakeField"></span>
  </div>
  <iframe title="Билеты" id="inner" srcdoc="<div role='alert'></div>"></iframe>
  <iframe aria-hidden="true" id="other" srcdoc="<div role='alert'></div>"></iframe>
  <dialog>
    <button id="again">Ещё</button>
    <div role="status" id="visible"></div>
    <div role="alert" id="last"></div>
  </dialog>
  <script>
    const byId = id => document.getElementById(id);
    const flash = (node, text) => {
      node.textContent = text;
      node.textContent = "";
    };
    let second = false;
    byId("go").onclick = () => {
      if (second) {
        document.querySelector("dialog").showModal();
        return;
      }
      second = true;
      flash(byId("amount"), "4");
      flash(byId("urgent"), "Посадка");
      byId("label").firstChild.data = "Пересадка";
      byId("label").firstChild.data = "Начало";
      byId("short").textContent = "Запрос https://example.invalid/path";
      queueMicrotask(() => byId("short").textContent = "");
      byId("settled").textContent = "Готово";
      flash(byId("inner").contentDocument.querySelector("div"), "Карта");
      flash(byId("other").contentDocument.querySelector("div"), "secret-frame");
      for (const id of ["muted","busy","removed","hidden","unhidden","css","ignored","field","editor","fakeField"])
        flash(byId(id), "secret-" + id);
      byId("unhidden").hidden = false;
    };
    let burst = false;
    byId("again").onclick = () => {
      if (burst) {
        for (let i = 0; i < 140; i++) flash(byId("visible"), "Обновление " + i);
        flash(byId("last"), "Срочная смена выхода");
        return;
      }
      burst = true;
      flash(byId("urgent"), "secret-background");
      flash(byId("inner").contentDocument.querySelector("div"), "secret-background-frame");
      flash(byId("visible"), "В окне");
    };
  </script>
</main>`;

test("capture fleeting live text between AX samples without exposing hidden text or field data", async () => {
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
      const first = await call("reader_start");
      const { runId } = first;
      expect(first.limitations).not.toContain("live_capture_unavailable");
      let step = 0;
      let afterEvent = 0;
      const act = async (command: string, key?: string) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `live-${step++}`,
          command,
          params: key ? { key } : {},
        });
        expect(JSON.stringify(reply)).not.toMatch(/secret|example.invalid|live_capture_/);
        const events = z
          .array(z.object({ event: z.number(), text: z.string() }))
          .parse(reply.announcements);
        afterEvent = events.at(-1)?.event ?? afterEvent;
        return events.map((e) => e.text);
      };
      expect(await act("keyboard.press", "Tab")).toContain("Проверить, кнопка");
      const messages = await act("item.activate");
      expect(messages.slice(0, 2).sort()).toEqual(["Карта", "Посадка"]);
      expect(messages.slice(2).sort()).toEqual([
        "Билетов 4",
        "Готово",
        "Запрос [URL]",
        "Пересадка",
      ]);
      const later = await call("reader_listen", { runId, afterEvent, timeoutMs: 150 });
      expect(later.announcements).toEqual([]);
      expect(await act("item.activate")).toContain("Ещё, кнопка");
      expect(await act("item.activate")).toEqual(["В окне"]);
      expect(await act("read.focus")).toEqual(["Ещё, кнопка"]);
      const burst = await call("reader_step", {
        runId,
        expectedStep: step,
        actionId: "burst",
        command: "item.activate",
      });
      expect(burst.limitations).toContain("live_capture_overflow");
      expect(burst.announcements).toHaveLength(12);
      expect(burst.announcements).toMatchObject([
        { text: "Срочная смена выхода" },
        ...Array.from({ length: 11 }, (_, i) => ({ text: `Обновление ${i}` })),
      ]);
      await call("reader_finish", { runId });
    } finally {
      await close();
    }
  } finally {
    site.closeAllConnections();
    site.close();
  }
}, 30000);
