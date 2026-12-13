import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import type { Operation } from "../../packages/commands/index.js";
import { connect } from "./client.js";

const page = `
  <main>
    <h1>Зимний отдых</h1>
    <h2>Путеводитель</h2>
    <h2>Летний отдых</h2>
    <p>Пойдём к озеру.</p>
    <div role="group" aria-label="Маршруты">
      <div role="group" aria-label="Пешком">
        <a href="/north">Север</a>
      </div>
      <a href="/south">Юг</a>
    </div>
    <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true')">Подробности</button>
  </main>`;

type Reply = Record<string, unknown>;
type Act = (command: string, params?: Operation["params"], replay?: "replay") => Promise<Reply>;

async function scenario(mode: "read" | "test", run: (act: Act) => Promise<void>) {
  const site = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  const address = site.address();
  if (!address || typeof address === "string") throw Error("No port");
  try {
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
      await run(async (command, params = {}, replay) => {
        const expectedStep = replay ? step - 1 : step++;
        const reply = await call("reader_step", {
          runId,
          actionId: `test-${expectedStep}`,
          expectedStep,
          command,
          params,
        });
        expect(JSON.stringify(reply)).not.toMatch(
          /"(?:items|tree|cursor|nodeId|backend|role|move)":/,
        );
        return reply;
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

function phrase(reply: Reply, text: string | RegExp, result?: string) {
  if (result) expect(reply.result).toBe(result);
  expect(reply.announcements).toEqual([
    {
      event: expect.any(Number),
      origin: "site",
      text: typeof text === "string" ? text : expect.stringMatching(text),
    },
  ]);
}

test("read mode navigates a filtered rotor, words and nested groups through speech alone", async () => {
  await scenario("read", async (act) => {
    phrase(
      await act("rotor.open", { category: "headings" }),
      "Заголовки, 1 из 3, уровень заголовка: 1, Зимний отдых",
    );
    expect((await act("item.next")).result).toBe("rotor_active");
    const preview = await act("rotor.filter", { query: "отдых", level: 2 });
    phrase(preview, "Заголовки, 1 из 1, уровень заголовка: 2, Летний отдых");
    expect(await act("rotor.filter", { level: 2, query: "отдых" }, "replay")).toEqual(preview);
    const conflict = await act("rotor.filter", { level: 2, query: "путеводитель" }, "replay");
    expect(conflict.result).toBe("action_conflict");
    phrase(await act("rotor.select"), "уровень заголовка: 2, Летний отдых", "moved");
    phrase(await act("text.word.current"), "Летний");
    phrase(await act("text.word.next"), "отдых");
    phrase(await act("text.word.spell"), "о, т, д, ы, х");
    phrase(await act("rotor.open", { category: "links" }), "Ссылки, 1 из 2, ссылка, Север");
    expect((await act("rotor.cancel")).result).toBe("cancelled");
    phrase(await act("read.cursor"), "уровень заголовка: 2, Летний отдых");
    phrase(await act("item.next"), "Пойдём к озеру.");
    phrase(await act("item.next"), /Маршруты, группа/, "moved");
    phrase(await act("group.enter"), /Пешком, группа/, "moved");
    phrase(await act("group.enter"), /ссылка, Север/, "moved");
    expect((await act("item.next")).result).toBe("end_of_group");
    phrase(await act("group.exit"), /Пешком, группа/, "moved");
    phrase(await act("group.exit"), /Маршруты, группа/, "moved");
    await act("quickNav.single");
    phrase(await act("quickNav.key", { key: "l" }), "ссылка, Север", "moved");
    phrase(await act("quickNav.key", { key: "l" }), "ссылка, Юг", "moved");
    await act("quickNav.arrows");
    phrase(await act("quickNav.key", { key: "Left" }), "ссылка, Север", "moved");
    expect((await act("quickNav.key", { key: "Down+Up" })).result).toBe("permission_denied");
  });
}, 30000);

test("test mode requires matching focus for Quick Nav activation and blocks input in the rotor", async () => {
  await scenario("test", async (act) => {
    const activate = () => act("quickNav.key", { key: "Down+Up" });
    await act("quickNav.arrows");
    phrase(await act("find.link.next"), "ссылка, Север");
    expect((await act("focus.toCursor")).result).toBe("focused");
    phrase(await act("find.control.next"), "Подробности, кнопка, свёрнуто");
    expect((await activate()).result).toBe("focus_unavailable");
    phrase(await act("read.focus"), "ссылка, Север");
    expect((await act("focus.toCursor")).result).toBe("focused");
    await act("rotor.open");
    expect((await act("keyboard.press", { key: "Tab" })).result).toBe("rotor_active");
    expect((await act("item.activate")).result).toBe("rotor_active");
    expect((await activate()).result).toBe("rotor_active");
    await act("rotor.cancel");
    phrase(await act("read.focus"), "Подробности, кнопка, свёрнуто");
    phrase(await activate(), "Подробности, кнопка, развёрнуто", "state_changed");
  });
}, 30000);
