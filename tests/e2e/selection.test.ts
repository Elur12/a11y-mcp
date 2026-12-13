import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { z } from "zod";
import { connect } from "./client.js";

const page = `
<main>
  <p><span>Море</span> <em>и</em> <span>лес👩🏿‍💻</span></p>
  <p>Перед скрытым<span hidden>private</span>После скрытого</p>
  <p>Перед полем<input type="password" value="sensitive">После поля</p>
  <p>Перед редактором<span contenteditable>confidential</span>После редактора</p>
  <p id="stale">Старый</p>
  <button onclick="const n=document.getElementById('stale');n.replaceWith(n.cloneNode(true))">Обновить</button>
  <p>Снаружи</p>
  <iframe title="Фрейм" srcdoc="<p>Внутри</p>"></iframe>
</main>
<script>
  document.addEventListener("selectionchange", () => {
    const selection = document.getSelection();
    if (selection.toString()==="Море и лес👩🏿‍💻") {
      fetch(selection.anchorOffset===0 ? "/forward" : "/reverse");
    }
    if (!selection.rangeCount) fetch("/cleared");
  });
</script>`;

const announcements = z.array(z.object({ text: z.string() }));
type Act = (command: string, query?: string) => Promise<{ result: unknown; speech: string[] }>;
async function check(mode: "read" | "test", run: (act: Act, events: Set<string>) => Promise<void>) {
  const events = new Set<string>();
  const server = createServer((req, res) => {
    events.add(req.url ?? "");
    res
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(req.url === "/" ? page : "");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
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
      await run(async (command, query) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `select-${step++}`,
          command,
          params: query ? { query } : {},
        });
        expect(reply.step).toBe(step);
        expect(JSON.stringify(reply)).not.toMatch(
          /sensitive|confidential|private|frameId|backendNodeId|objectId|anchorOffset/,
        );
        return {
          result: reply.result,
          speech: announcements.parse(reply.announcements).map((e) => e.text),
        };
      }, events);
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("select a real range forwards and backwards across inline nodes and report grapheme counts only", async () => {
  await check("test", async (act, events) => {
    expect((await act("selection.start")).result).toBe("unsupported_action");
    expect((await act("find.text", "Море")).speech).toEqual(["Море"]);
    expect((await act("selection.extend")).result).toBe("not_found");
    expect((await act("selection.start")).result).toBe("marked");
    expect((await act("selection.status")).speech).toEqual(["Выделено символов 0"]);
    await act("find.text", "лес");
    expect(await act("selection.extend")).toEqual({
      result: "selected",
      speech: ["Выделено символов 11"],
    });
    await expect.poll(() => events.has("/forward")).toBe(true);
    expect((await act("selection.status")).speech).toEqual(["Выделено символов 11"]);
    expect((await act("selection.item")).speech).toEqual(["Выделено символов 4"]);
    await act("item.first");
    await act("find.text", "Море");
    expect((await act("selection.extend")).speech).toEqual(["Выделено символов 11"]);
    await expect.poll(() => events.has("/reverse")).toBe(true);
    expect((await act("selection.clear")).result).toBe("cleared");
    await expect.poll(() => events.has("/cleared")).toBe(true);
    expect((await act("selection.status")).result).toBe("not_found");
  });
}, 30000);

test("reject hidden, password, editable and cross-frame ranges and invalidate a replaced anchor", async () => {
  await check("test", async (act) => {
    for (const [a, b] of [
      ["Перед скрытым", "После скрытого"],
      ["Перед полем", "После поля"],
      ["Перед редактором", "После редактора"],
    ]) {
      expect((await act("find.text", a)).speech).toEqual([a]);
      expect((await act("selection.start")).result).toBe("marked");
      expect((await act("find.text", b)).speech).toEqual([b]);
      expect(await act("selection.extend")).toEqual({ result: "unsupported_action", speech: [] });
      expect((await act("selection.clear")).result).toBe("cleared");
    }
    await act("find.text", "Старый");
    await act("selection.start");
    await act("find.text", "Обновить");
    expect((await act("focus.toCursor")).result).toBe("focused");
    await act("item.activate");
    await act("find.text", "Снаружи");
    expect((await act("selection.extend")).result).toBe("selection_lost");
    expect((await act("selection.start")).result).toBe("marked");
    expect((await act("find.text", "Внутри")).speech).toEqual(["Внутри"]);
    expect((await act("selection.extend")).result).toBe("unsupported_action");
    expect((await act("selection.item")).speech).toEqual(["Выделено символов 6"]);
  });
}, 35000);

test("all page selection operations require test mode", async () => {
  await check("read", async (act) => {
    await act("find.text", "Море");
    for (const action of ["start", "extend", "item", "status", "clear"]) {
      expect((await act(`selection.${action}`)).result).toBe("permission_denied");
    }
  });
}, 20000);
