import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `
<main>
  <div contenteditable="true" role="textbox" aria-label="Заметка" id="rich"><b>А👩🏿‍💻</b> тыл</div>
  <div contenteditable="plaintext-only" aria-label="Подпись" id="plain">private</div>
  <div contenteditable="true" role="textbox" aria-label="Граница" id="edge">confidential</div>
  <span id="outside">Страница</span>
  <div contenteditable="true" role="textbox" aria-label="Составной">protected<input type="password" value="sensitive"></div>
  <script>
    const byId = id => document.getElementById(id);
    byId("rich").oninput = e => {
      if(e.isTrusted && e.target.textContent==="АXYZ тыл") fetch("/replaced");
    };
    byId("plain").oninput = e => {
      if(e.isTrusted && e.target.textContent==="XYZ") fetch("/typed");
    };
    byId("edge").onfocus = () => setTimeout(() => {
      getSelection().setBaseAndExtent(byId("edge").firstChild,0,byId("outside").firstChild,3);
      fetch("/range");
    },0);
    byId("edge").oninput = () => fetch("/wrong");
  </script>
</main>`;

test("edit formatted and plaintext-only hosts without exposing text or crossing a host boundary", async () => {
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
      "test",
      "--local-only",
      "--fixture",
      "sample=XYZ",
    );
    try {
      const { runId, result } = await call("reader_start");
      expect(result).toBe("started");
      let step = 0;
      const act = async (command: string, key?: string) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `rich-${step++}`,
          command,
          params: key ? { key } : {},
        });
        expect(JSON.stringify(reply)).not.toMatch(
          /👩|тыл|XYZ|private|confidential|protected|sensitive|innerHTML|textContent/,
        );
        return { result: reply.result, speech: JSON.stringify(reply.announcements) };
      };
      const tab = () => act("keyboard.press", "Tab");
      expect((await tab()).speech).toContain("Заметка, текстовое поле");
      await act("edit.start");
      expect((await act("edit.character.next")).speech).toContain("столбец 2");
      expect((await act("edit.select.character.next")).speech).toContain("столбец 3, выделено 1");
      expect((await act("edit.replaceFixture", "sample")).speech).toContain(
        "столбец 5, выделено 0",
      );
      await expect.poll(() => events.has("/replaced")).toBe(true);
      expect((await act("edit.undo")).result).toBe("sent");
      expect((await act("edit.redo")).result).toBe("sent");
      await act("edit.end");
      expect((await act("edit.lineBreak")).speech).toContain("Строка 2, столбец 1");
      expect((await act("keyboard.typeFixture", "sample")).result).toBe("sent");
      expect((await act("edit.position")).speech).toContain("Строка 2, столбец 4");
      expect((await tab()).speech).toContain("Подпись, текстовое поле");
      expect((await act("edit.selectAll")).speech).toContain("выделено 7");
      expect((await act("keyboard.typeFixture", "sample")).result).toBe("sent");
      await expect.poll(() => events.has("/typed")).toBe(true);
      expect((await act("edit.deleteBackward")).speech).toContain("столбец 3, выделено 0");
      expect((await tab()).speech).toContain("Граница, текстовое поле");
      await expect.poll(() => events.has("/range")).toBe(true);
      expect((await act("edit.position")).result).toBe("focus_unavailable");
      expect((await act("keyboard.typeFixture", "sample")).result).toBe("focus_unavailable");
      expect(events.has("/wrong")).toBe(false);
      expect((await tab()).speech).toContain("Составной, текстовое поле");
      expect((await act("edit.selectAll")).result).toBe("focus_unavailable");
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 45000);
