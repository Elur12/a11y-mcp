import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `<main>
  <table aria-label="Рейсы" dir="rtl"><thead><tr>
    <th draggable="true" scope="col">Откуда</th><th scope="col">Куда</th>
  </tr></thead></table>
  <table aria-label="Тарифы"><thead><tr><th scope="col">Цена</th></tr></thead></table>
  <button draggable="true" id="source">Билет</button>
  <button id="accept">Корзина</button><button id="refuse">Отказ</button>
  <button id="mutate">Смена</button>
  <input draggable="true" aria-label="Пароль" type="password" value="sensitive">
  <button onclick="const b=document.getElementById('source');b.replaceWith(b.cloneNode(true))">Обновить</button>
  <button draggable="true" id="file">Файл</button>
  <button id="next">Приём</button>
  <iframe title="Блок" srcdoc="<button>Внутри</button>"></iframe>
</main>
<script>
  let dragged;
  document.ondragstart = event => {
    if (event.isTrusted || event.dataTransfer.types.length) return false;
    dragged = event.target;
    event.dataTransfer.setData("text/plain", "private-payload");
    if (dragged.id === "file") event.dataTransfer.items.add(new File(["x"], "example.txt"));
  };
  document.ondragover = event => {
    if (event.target.id !== "refuse") event.preventDefault();
    if (event.target.id === "mutate") dragged.setAttribute("draggable", "false");
  };
  document.ondrop = event => {
    event.preventDefault();
    if (event.dataTransfer.getData("text/plain") !== "private-payload") return;
    const target = event.target;
    if (target.tagName === "TH") {
      const bounds = target.getBoundingClientRect();
      if (event.clientX > bounds.left + bounds.width/2) target.before(dragged);
      else target.after(dragged);
    } else fetch("/drop/" + target.id);
  };
  document.ondragend = () => { dragged = null; };
</script>`;

type Act = (command: string, query?: string) => Promise<{ result: unknown; speech: string }>;
async function check(mode: "test" | "read", run: (act: Act, drops: string[]) => Promise<void>) {
  const drops: string[] = [];
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/drop/")) drops.push(request.url);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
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
      const { runId } = await call("reader_start");
      let step = 0;
      await run(async (command, query) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `drag-${step++}`,
          command,
          params: query ? { query } : {},
        });
        expect(JSON.stringify(reply)).not.toMatch(
          /sensitive|private-payload|example.txt|backendNodeId|objectId|clientX|frameId/,
        );
        const speech = JSON.stringify(reply.announcements);
        if (query) expect(speech).toContain(query);
        return { result: reply.result, speech };
      }, drops);
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("the page reorders RTL columns using the side of the header and a page-local transfer", async () => {
  await check("test", async (act) => {
    await act("find.table.next");
    expect((await act("table.cell.first")).speech).toContain("Откуда");
    expect((await act("drag.mark")).result).toBe("marked");
    expect((await act("table.column.next")).speech).toContain("Куда");
    expect((await act("drag.after")).result).toBe("sent");
    expect((await act("table.cell.first")).speech).toContain("Куда");
    expect((await act("table.cell.last")).speech).toContain("Откуда");
    expect((await act("drag.mark")).result).toBe("marked");
    await act("table.column.previous");
    expect((await act("drag.before")).result).toBe("sent");
    expect((await act("table.cell.first")).speech).toContain("Откуда");
    await act("drag.mark");
    await act("find.text", "Цена");
    expect((await act("drag.after")).result).toBe("unsupported_action");
  });
}, 30000);

test("drop requires a fresh mark, the same document, eligible endpoints and an accepting handler", async () => {
  await check("test", async (act, drops) => {
    const mark = async (label = "Билет") => {
      await act("item.first");
      await act("find.text", label);
      expect((await act("drag.mark")).result).toBe("marked");
    };
    await mark();
    expect((await act("drag.cancel")).result).toBe("cancelled");
    expect((await act("drag.drop")).result).toBe("not_marked");
    await mark();
    await act("find.text", "Корзина");
    expect((await act("drag.drop")).result).toBe("sent");
    await expect.poll(() => drops).toEqual(["/drop/accept"]);
    expect((await act("drag.mark")).result).toBe("unsupported_action");
    await mark();
    await act("find.text", "Отказ");
    expect((await act("drag.drop")).result).toBe("drag_rejected");
    expect((await act("drag.drop")).result).toBe("not_marked");
    await mark();
    await act("find.text", "Пароль");
    expect((await act("drag.drop")).result).toBe("unsupported_action");
    expect((await act("drag.mark")).result).toBe("unsupported_action");
    await mark();
    await act("find.text", "Внутри");
    expect((await act("drag.drop")).result).toBe("drag_source_lost");
    await mark();
    await act("find.text", "Обновить");
    await act("focus.toCursor");
    await act("item.activate");
    await act("find.text", "Приём");
    expect((await act("drag.drop")).result).toBe("drag_source_lost");
    await mark("Файл");
    await act("find.text", "Приём");
    expect((await act("drag.drop")).result).toBe("drag_rejected");
    await mark();
    await act("find.text", "Смена");
    expect((await act("drag.drop")).result).toBe("drag_rejected");
    expect(drops).toEqual(["/drop/accept"]);
  });
}, 35000);

test("read mode refuses all drag commands", async () => {
  await check("read", async (act) => {
    await act("find.text", "Билет");
    for (const command of ["mark", "drop", "before", "after", "cancel"]) {
      expect((await act(`drag.${command}`)).result).toBe("permission_denied");
    }
  });
}, 30000);
