import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

// Independently authored controls reproduce the structures in the macOS check.
// The tests use stdio and Chromium alone, including on Windows.
const page = `<!doctype html><meta charset="utf-8"><title>Расписание</title>
  <header>Поездки</header><main>
    <h1>Каникулы</h1><p>Планы на выходные</p><button>Куда поехать</button>
    <a href="#north"><img alt="Озеро"> Север</a>
    <a href="#south"><img alt="Море"> Юг</a>
    <iframe title="Выбор места" src="/map"></iframe>
  </main>`;
const child = `<!doctype html><meta charset="utf-8">
  <main>
    <svg role="img"></svg><input aria-label="Город">
    <button id="empty"><svg role="img"></svg></button><button>Всё</button>
  </main>
  <p>Условия использования</p>
  <input type="password" aria-label="Код" value="sensitive">
  <input aria-label="Заметка" value="private">
  <div tabindex="0" aria-label="Без роли"></div>
  <canvas aria-label="План"></canvas>
  <script>
    const field = document.querySelector("main input");
    field.onkeydown = event => {
      if (event.key !== "Tab" || event.shiftKey) return;
      event.preventDefault();
      setTimeout(() => document.getElementById("empty").focus(), 360);
    };
  </script>`;

test("follow a caption sequence across cards, a frame and a real Tab round trip", async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(request.url === "/map" ? child : page);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("No port");
    const { call, close } = await connect(
      "--url",
      `http://127.0.0.1:${addr.port}/`,
      "--mode",
      "test",
      "--local-only",
    );
    try {
      const start = await call("reader_start");
      expect(start.profile).toBe("vo-web-ru@2");
      let step = 0;
      const hear = async (command: string, key?: string) => {
        const reply = await call("reader_step", {
          runId: start.runId,
          expectedStep: step,
          actionId: `caption-${step++}`,
          command,
          params: key ? { key } : {},
        });
        expect(JSON.stringify(reply)).not.toMatch(/sensitive|private|frameId|backendDOMNodeId/);
        return (reply.announcements as { text: string }[]).map((a) => a.text).join("|");
      };
      expect(await hear("find.heading.next")).toBe("уровень заголовка: 1, Каникулы");
      expect(await hear("find.heading.next")).toBe("Заголовок не найден");
      expect(await hear("item.next")).toBe("Планы на выходные");
      expect(await hear("item.next")).toBe("Куда поехать, кнопка");
      expect(await hear("item.next")).toBe("ссылка, Озеро Север");
      expect(await hear("item.next")).toBe("ссылка, Море Юг");
      expect(await hear("item.previous")).toBe("ссылка, Озеро Север");
      expect(await hear("find.graphic.next")).toBe("Озеро, изображение");
      expect(await hear("find.frame.next")).toBe("Выбор места, кадр");
      expect(await hear("group.enter")).toBe("");
      expect(await hear("item.next")).toBe("изображение");
      const field = "Город можно редактировать текст, пустой";
      expect(await hear("item.next")).toBe(field);
      expect(await hear("focus.toCursor")).toBe(field);
      expect(await hear("keyboard.press", "Tab")).toBe("кнопка");
      expect(await hear("keyboard.press", "Shift+Tab")).toBe(field);
      expect(await hear("item.next")).toBe("кнопка");
      expect(await hear("item.next")).toBe("Всё, кнопка");
      expect(await hear("item.next")).toBe("Условия использования");
      expect(await hear("item.next")).toBe("Код, текстовое поле");
      expect(await hear("item.next")).toBe("Заметка можно редактировать текст");
      expect(await hear("item.next")).toBe("Без роли, группа");
      expect(await hear("find.graphic.next")).toBe("План, изображение");
      expect(await hear("find.textField.previous")).toBe("Заметка можно редактировать текст");
      await hear("find.textField.previous");
      expect(await hear("find.textField.previous")).toBe(field);
      expect(await hear("group.exit")).toBe("main");
      expect(await hear("group.exit")).toBe("За пределы Выбор места, кадр");
      expect(await hear("item.first")).toBe("уровень заголовка: 1, Каникулы");
      expect(await hear("group.exitAll")).toBe("main");
      expect(await hear("item.first")).toBe("баннер");
      await call("reader_finish", { runId: start.runId });
      const old = await call("reader_start", { profile: "vo-web-ru@1" });
      expect(old.profile).toBe("vo-web-ru@1");
      const reply = await call("reader_step", {
        runId: old.runId,
        expectedStep: 0,
        actionId: "legacy",
        command: "find.heading.next",
      });
      expect(JSON.stringify(reply.announcements)).toContain("Каникулы, заголовок, уровень 1");
      await call("reader_finish", { runId: old.runId });
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 30000);
