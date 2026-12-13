import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `<!doctype html>
<style>
  #grid, #feed { height: 90px; overflow-y: auto; scroll-behavior: smooth }
  [role=row] { position: sticky; top: 0 }
  [role=listitem] { height: 90px }
</style>
<main>
  <div id="grid" role="grid" aria-label="Рейсы" aria-rowcount="3" aria-colcount="1">
    <div role="presentation" style="height:270px">
      <div role="row" aria-rowindex="1"><div role="gridcell">В пути</div></div>
    </div>
  </div>
  <div id="feed" role="list" aria-label="Лента">
    <div role="listitem">Поезда</div><div role="listitem">Самолёты</div>
  </div>
  <textarea aria-label="Заметки">sensitive</textarea>
  <iframe title="Блок" srcdoc="<!doctype html><p>Внутри</p><div style='height:700px'></div>"></iframe>
  <p>Снаружи</p><div style="height:2500px"></div>
</main>
<script>
  const grid = document.getElementById("grid");
  grid.onscroll = () => {
    let row = grid.querySelector('[role=row]');
    const index = Math.round(grid.scrollTop / grid.clientHeight) + 1;
    if (index === 3) {
      const replacement = row.cloneNode(true);
      row.replaceWith(replacement);
      row = replacement;
    }
    row.setAttribute("aria-rowindex", index);
  };
  const feed = document.getElementById("feed");
  feed.onscroll = () => {
    if (feed.children.length !== 2 || feed.scrollTop === 0) return;
    const item = document.createElement("div");
    item.setAttribute("role", "listitem");
    item.textContent = "Автобусы";
    feed.append(item);
  };
</script>`;

type Act = (command: string, query?: string) => Promise<{ result: unknown; speech: string }>;
async function check(mode: "read" | "test", run: (act: Act) => Promise<void>) {
  const server = createServer((_, response) => {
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
          actionId: `scroll-${step++}`,
          command,
          params: query ? { query } : {},
        });
        expect(reply.step).toBe(step);
        expect(JSON.stringify(reply)).not.toMatch(
          /sensitive|backendNodeId|objectId|frameId|scrollTop|clientHeight|aria-rowindex/,
        );
        return { result: reply.result, speech: JSON.stringify(reply.announcements) };
      });
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("reacquire a virtual row after either an index-only change or DOM replacement", async () => {
  await check("test", async (act) => {
    const findGrid = async () => {
      await act("item.first");
      expect((await act("find.table.next")).speech).toContain("Рейсы");
    };
    await findGrid();
    expect((await act("scroll.pageUp")).result).toBe("end_of_group");
    expect((await act("table.cell.first")).speech).toContain("строка 1, столбец 1");
    expect((await act("scroll.pageDown")).result).toBe("cursor_lost");
    expect((await act("read.cursor")).result).toBe("cursor_lost");
    await findGrid();
    expect((await act("table.cell.first")).speech).toContain("строка 2, столбец 1");
    expect((await act("scroll.end")).result).toBe("cursor_lost");
    await findGrid();
    expect((await act("table.cell.first")).speech).toContain("строка 3, столбец 1");
    expect((await act("scroll.pageDown")).result).toBe("end_of_group");
    await findGrid();
    expect((await act("scroll.pageUp")).result).toBe("moved");
    expect((await act("scroll.start")).result).toBe("moved");
    expect((await act("scroll.start")).result).toBe("end_of_group");
    await act("item.first");
    expect((await act("scroll.start")).result).toBe("end_of_group");
  });
}, 30000);

test("a growing list, a child frame and the document have independent scroll boundaries", async () => {
  await check("test", async (act) => {
    expect((await act("find.text", "Лента")).speech).toContain("Лента");
    expect((await act("find.text", "Автобусы")).result).toBe("not_found");
    expect((await act("scroll.end", "500")).result).toBe("invalid_params");
    expect((await act("scroll.end")).result).toBe("moved");
    expect((await act("find.text", "Автобусы")).speech).toContain("Автобусы");
    expect((await act("scroll.end")).result).toBe("moved");
    expect((await act("scroll.end")).result).toBe("end_of_group");
    expect((await act("find.text", "Заметки")).speech).toContain("Заметки");
    expect((await act("scroll.pageDown")).result).toBe("unsupported_action");
    expect((await act("find.text", "Внутри")).speech).toContain("Внутри");
    expect((await act("scroll.end")).result).toBe("moved");
    expect((await act("scroll.end")).result).toBe("end_of_group");
    expect((await act("find.text", "Снаружи")).speech).toContain("Снаружи");
    expect((await act("scroll.start")).result).toBe("end_of_group");
    expect((await act("scroll.pageDown")).result).toBe("moved");
    expect((await act("scroll.end")).result).toBe("moved");
    expect((await act("scroll.pageDown")).result).toBe("end_of_group");
    expect((await act("scroll.start")).result).toBe("moved");
  });
}, 30000);

test("read mode refuses all page scroll actions", async () => {
  await check("read", async (act) => {
    for (const command of ["pageUp", "pageDown", "start", "end"]) {
      expect((await act(`scroll.${command}`)).result).toBe("permission_denied");
    }
  });
}, 30000);
