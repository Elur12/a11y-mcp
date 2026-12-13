import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const documents: Record<string, string> = {
  "/": `<h1>Путешествие</h1><iframe title="Билеты" src="/checkout"></iframe><button>Снаружи</button>`,
  "/checkout": `<h2>Покупка</h2><iframe title="Подбор" srcdoc="<button aria-pressed='false' onclick='this.setAttribute(&quot;aria-pressed&quot;,&quot;true&quot;)'>Искать</button>"></iframe><a href="/detail">Тарифы</a>`,
  "/detail": `<h2>Новый документ</h2><button>Вернуться</button>`,
};
test("read and interact in nested frames, then revalidate a replaced frame document", async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(documents[req.url ?? "/"] ?? "");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  const { call, close } = await connect(
    "--mode",
    "test",
    "--url",
    `http://127.0.0.1:${address.port}/`,
    "--local-only",
  );
  try {
    const start = await call("reader_start");
    expect(start.result).toBe("started");
    expect(start.limitations).not.toContain("frame_skipped");
    const { runId } = start;
    let step = 0;
    const run = async (command: string, params = {}) => {
      const reply = await call("reader_step", {
        runId,
        expectedStep: step,
        actionId: `step-${step++}`,
        command,
        params,
      });
      expect(JSON.stringify(reply)).not.toMatch(
        /frameId|backendNodeId|sessionId|127\.0\.0\.1|\/checkout/,
      );
      return reply;
    };
    const read = async (command: string, params = {}) =>
      JSON.stringify((await run(command, params)).announcements);
    expect(await read("find.frame.next")).toContain("Билеты, кадр");
    expect(await read("group.enter")).toContain("уровень заголовка: 2, Покупка");
    expect(await read("rotor.open", { category: "frames" })).toContain("Подбор, кадр");
    await run("rotor.select");
    expect(await read("group.enter")).toContain("Искать, кнопка");
    expect((await run("focus.toCursor")).result).toBe("focused");
    expect(await read("item.activate")).toContain("нажата");
    expect((await run("item.next")).result).toBe("end_of_group");
    await run("group.exit");
    expect(await read("find.link.next")).toContain("ссылка, Тарифы");
    expect((await run("focus.toCursor")).result).toBe("focused");
    const changed = await run("item.activate");
    expect(["cursor_lost", "focus_changed"]).toContain(changed.result);
    expect((await run("item.activate")).result).not.toBe("sent");
    await run("item.first");
    expect(await read("find.heading.next")).toContain("Новый документ");
    expect(await read("find.control.next")).toContain("Вернуться");
    expect(await read("find.control.next")).toContain("Снаружи");
    await call("reader_finish", { runId });
  } finally {
    await close();
    server.closeAllConnections();
    server.close();
  }
}, 35000);

test("a delayed image does not hold up reading and an aria-hidden frame stays private", async () => {
  let release: (() => void) | undefined;
  const server = createServer((req, res) => {
    if (req.url === "/slow") {
      release = () => res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<h1>Главная</h1><button>Продолжение</button><iframe tabindex="-1" aria-hidden="true" srcdoc="<h2>Скрыто</h2>"></iframe><iframe title="Маршруты" srcdoc="<img alt='' src='/slow'>"></iframe>`,
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  const { call, close } = await connect(
    "--mode",
    "test",
    "--url",
    `http://127.0.0.1:${address.port}/`,
    "--local-only",
  );
  try {
    const reply = await call("reader_start");
    expect(reply.result).toBe("started");
    expect(JSON.stringify(reply.announcements)).toContain("Главная");
    expect(
      (
        await call("reader_step", {
          runId: reply.runId,
          expectedStep: 0,
          actionId: "first",
          command: "find.heading.next",
        })
      ).result,
    ).toBe("not_found");
    const focused = await call("reader_step", {
      runId: reply.runId,
      expectedStep: 1,
      actionId: "tab",
      command: "keyboard.press",
      params: { key: "Tab" },
    });
    expect(JSON.stringify(focused.announcements), JSON.stringify(focused)).toContain("Продолжение");
    expect(focused.limitations).toContain("resources_loading");
    expect(focused.limitations).not.toContain("navigation_pending");
    const frame = async (step: number, command: string) => {
      const state = await call("reader_step", {
        runId: reply.runId,
        expectedStep: step,
        actionId: `check-${step}`,
        command,
      });
      return JSON.stringify(state.announcements);
    };
    expect(await frame(2, "find.frame.next")).toContain("Маршруты, сайт кадр занят, кадр");
    expect(release).toBeDefined();
    release?.();
    let step = 3;
    await expect
      .poll(() => frame(step++, "read.cursor"), { timeout: 3000 })
      .toContain("Маршруты, кадр");
    await call("reader_finish", { runId: reply.runId });
  } finally {
    await close();
    server.closeAllConnections();
    server.close();
  }
}, 25000);
