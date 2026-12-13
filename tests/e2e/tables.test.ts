import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `<main>
<table aria-label="Билеты">
<thead>
<tr><th scope="col" rowspan="2">Рейс</th><th scope="colgroup" colspan="2">Время</th></tr>
<tr><th scope="col">Туда</th><th scope="col" aria-sort="ascending">
  <button onclick="this.parentElement.setAttribute('aria-sort','descending')">Назад</button></th></tr>
</thead>
<tbody><tr><th scope="rowgroup" rowspan="0">Москва</th><td>Утро</td><td>Вечер</td></tr>
<tr><td colspan="2">Ночь</td></tr></tbody>
<tbody><tr><th scope="row">Псков</th><td><input aria-label="Ввод" value="sensitive"></td><td>Полдень</td></tr></tbody>
</table>
<div role="grid" aria-label="Окно" aria-rowcount="200" aria-colcount="3">
  <div role="row" aria-rowindex="102"><div role="gridcell" aria-colindex="3">Юг</div></div>
</div></main>`;

test("MCP reads a table and virtualized grid, preserving focus until the sort button is explicitly activated", async () => {
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page);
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
    );
    try {
      expect(
        JSON.stringify(await call("reader_commands", { group: "table", query: "VO-C" })),
      ).toContain("table.column.header");
      const { runId } = await call("reader_start");
      let step = 0;
      const act = async (command: string) => {
        const reply = await call("reader_step", {
          runId,
          actionId: `table-${step}`,
          expectedStep: step++,
          command,
        });
        expect(JSON.stringify(reply)).not.toMatch(
          /sensitive|backendNodeId|#rowgroup|aria-colindex/,
        );
        return JSON.stringify(reply.announcements);
      };
      expect(await act("find.table.next")).toContain("Билеты");
      expect(await act("table.summary")).toContain("строк 5, столбцов 3");
      expect(await act("table.cell.last")).toContain("Полдень");
      expect(await act("table.row.previous")).toMatch(/Ночь.*строка 4, столбцы 2–3/);
      expect(await act("table.row.previous")).toContain("Вечер");
      expect(await act("table.row.header")).toContain("Москва");
      expect(await act("table.column.header")).toContain("Время, Назад, сортировка по возрастанию");
      expect(await act("table.column.read")).toMatch(/Вечер.*Ночь.*Полдень/);
      expect(await act("table.sort")).toContain("Назад, кнопка");
      expect(await act("table.cell.current")).toContain("по возрастанию");
      expect(await act("focus.toCursor")).toContain("Назад");
      expect(await act("read.focus")).toContain("Назад, кнопка");
      await act("item.activate");
      expect(await act("table.cell.current")).toContain("по убыванию");
      expect(await act("table.sort")).toContain("Вечер");
      expect(await act("table.row.last")).toContain("Полдень");
      expect(await act("table.column.previous")).toContain("Ввод");
      expect(await act("find.table.next")).toContain("Окно");
      expect(await act("table.summary")).toContain("строк 200, столбцов 3, доступно строк 1");
      expect(await act("table.cell.first")).toMatch(/Юг.*строка 102, столбец 3/);
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 30000);
