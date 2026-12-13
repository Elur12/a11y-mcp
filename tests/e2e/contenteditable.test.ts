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

const composed = `
<main>
  <div contenteditable="true" role="textbox" aria-label="Обсуждение" id="editor"><b><em id="head">AB</em></b><span id="chip" contenteditable="false"><i>locked-mention</i></span><i contenteditable="true" id="tail">CD</i></div>
  <div contenteditable="true" role="textbox" aria-label="Смена диапазона" id="redirect"><b>AB</b><span contenteditable="false">locked-mention</span><em>CD</em></div>
  <div contenteditable="true" role="textbox" aria-label="Скрытый текст">AB<span aria-hidden="true">protected</span>CD</div>
  <div contenteditable="true" role="textbox" aria-label="Вложенное поле">AB<span contenteditable="false"><i contenteditable="true">protected</i></span>CD</div>
  <script>
    const byId = id => document.getElementById(id);
    const editor = byId("editor");
    const tail = byId("tail");
    editor.onfocus = () => setTimeout(() => {
      getSelection().collapse(tail.firstChild, 0);
      fetch("/ready");
    }, 0);
    editor.onkeydown = event => {
      if (event.key === "Backspace") fetch("/wrong");
    };
    editor.onbeforeinput = event => {
      if (!event.isTrusted || event.defaultPrevented || event.inputType !== "insertText") return;
      event.preventDefault();
      const range = getSelection().getRangeAt(0);
      if (!tail.contains(range.startContainer) || !tail.contains(range.endContainer)) return;
      range.deleteContents();
      const node = document.createTextNode(event.data.toLowerCase());
      range.insertNode(node);
      getSelection().collapse(node, node.length);
      if (tail.textContent === "Cxyz") fetch("/transformed");
    };
    editor.oninput = () => {
      if (byId("head")?.textContent === "B" && tail.textContent === "Cxyz" && byId("chip")?.textContent === "locked-mention") fetch("/edited");
      if (byId("chip")?.textContent !== "locked-mention") fetch("/wrong");
    };
    const redirect = byId("redirect");
    redirect.onbeforeinput = event => {
      getSelection().setBaseAndExtent(redirect.firstChild.firstChild, 1, redirect.lastChild.firstChild, 1);
      event.stopPropagation();
      fetch("/redirect");
    };
    redirect.oninput = () => fetch("/wrong");
  </script>
</main>`;

type Act = (command: string, key?: string) => Promise<{ result: unknown; speech: string }>;

async function session(html: string, run: (act: Act, events: Set<string>) => Promise<void>) {
  const events = new Set<string>();
  const server = createServer((req, res) => {
    events.add(req.url ?? "");
    res
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(req.url === "/" ? html : "");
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
          /👩|тыл|xyz|private|confidential|protected|sensitive|locked-mention|innerHTML|textContent/i,
        );
        return { result: reply.result, speech: JSON.stringify(reply.announcements) };
      };
      await run(act, events);
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("edit formatted and plaintext-only hosts without exposing text or crossing a host boundary", async () => {
  await session(page, async (act, events) => {
    const tab = () => act("keyboard.press", "Tab");
    expect((await tab()).speech).toContain("Заметка, текстовое поле");
    await act("edit.start");
    expect((await act("edit.character.next")).speech).toContain("столбец 2");
    expect((await act("edit.select.character.next")).speech).toContain("столбец 3, выделено 1");
    expect((await act("edit.replaceFixture", "sample")).speech).toContain("столбец 5, выделено 0");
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
  });
}, 45000);

test("edit both sides of a protected mention and respect custom beforeinput handlers", async () => {
  await session(composed, async (act, events) => {
    const tab = () => act("keyboard.press", "Tab");
    expect((await tab()).speech).toContain("Обсуждение, текстовое поле");
    await expect.poll(() => events.has("/ready")).toBe(true);
    expect((await act("edit.position")).speech).toContain("столбец 4, выделено 0");
    expect((await act("edit.deleteBackward")).result).toBe("focus_unavailable");
    expect((await act("edit.end")).speech).toContain("столбец 6, выделено 0");
    for (const command of ["edit.selectAll", "edit.select.start", "edit.undo", "edit.redo"]) {
      expect((await act(command)).result).toBe("focus_unavailable");
      expect((await act("edit.position")).speech).toContain("столбец 6, выделено 0");
    }
    expect((await act("edit.select.character.previous")).speech).toContain("выделено 1");
    const transformed = await act("edit.replaceFixture", "sample");
    expect(transformed.result).toBe("sent");
    expect(transformed.speech).toContain("столбец 8, выделено 0");
    await expect.poll(() => events.has("/transformed")).toBe(true);
    await act("edit.start");
    expect((await act("edit.select.character.next")).speech).toContain("выделено 1");
    expect((await act("edit.deleteForward")).result).toBe("sent");
    await expect.poll(() => events.has("/edited")).toBe(true);

    expect((await tab()).speech).toContain("Смена диапазона, текстовое поле");
    expect((await act("keyboard.typeFixture", "sample")).result).toBe("focus_unavailable");
    await expect.poll(() => events.has("/redirect")).toBe(true);
    for (const label of ["Скрытый текст", "Вложенное поле"]) {
      expect((await tab()).speech).toContain(label);
      expect((await act("edit.position")).result).toBe("focus_unavailable");
      expect((await act("keyboard.typeFixture", "sample")).result).toBe("focus_unavailable");
    }
    expect(events.has("/wrong")).toBe(false);
  });
}, 45000);
