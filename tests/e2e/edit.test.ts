import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `
  <main>
    <textarea aria-label="Заметка" cols="40">А👩🏿‍💻 тыл
Белый кот</textarea>
    <input type="search" aria-label="Запрос">
    <input type="text" aria-label="Переход" onbeforeinput="document.getElementById('other').focus(); event.stopPropagation()">
    <input id="other" type="text" aria-label="Приёмник">
    <input type="password" aria-label="Пароль" value="sensitive">
    <span id="wrap"><input id="archive" type="text" readonly aria-label="Архив" value="protected"></span>
    <button aria-labelledby="archive">Action</button>
    <button aria-describedby="wrap">Details</button>
    <label>City<input value="protected"></label>
  </main>
  <script>
    document.querySelector("textarea").oninput = event => {
      if(event.isTrusted && event.target.value === "АXYZ тыл\\nБелый кот") fetch("/replaced");
    };
    document.getElementById("other").oninput = () => fetch("/wrong-target");
  </script>
`;
type Act = (command: string, key?: string) => Promise<{ result: unknown; speech: string }>;

async function session(
  mode: "read" | "test",
  run: (act: Act, events: Set<string>) => Promise<void>,
) {
  const events = new Set<string>();
  const server = createServer((req, res) => {
    events.add(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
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
      "--fixture",
      "sample=XYZ",
    );
    try {
      const help = await call("reader_commands", { group: "edit", query: "edit.replaceFixture" });
      expect(JSON.stringify(help)).toContain("sample");
      expect(JSON.stringify(help)).not.toContain("XYZ");
      const { runId } = await call("reader_start");
      let step = 0;
      const act: Act = async (command, key) => {
        const reply = await call("reader_step", {
          runId,
          expectedStep: step,
          actionId: `edit-${step++}`,
          command,
          params: key ? { key } : {},
        });
        expect(JSON.stringify(reply)).not.toMatch(
          /👩|тыл|Белый|XYZ|sensitive|protected|selectionStart|backendDOMNodeId/,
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

test("edit real multiline text with grapheme counts, fixture replacement and native undo", async () => {
  await session("test", async (act, events) => {
    expect((await act("keyboard.press", "Tab")).speech).toContain("Заметка");
    await act("edit.start");
    expect((await act("edit.position")).speech).toContain("Строка 1, столбец 1, выделено 0");
    expect((await act("edit.replaceFixture", "sample")).result).toBe("not_found");
    expect((await act("edit.character.next")).speech).toContain("столбец 2");
    expect((await act("edit.selection.toggle")).result).toBe("enabled");
    expect((await act("edit.character.next")).speech).toContain("столбец 3, выделено 1");
    expect((await act("edit.selection.toggle")).result).toBe("disabled");
    expect((await act("edit.replaceFixture", "other")).result).toBe("permission_denied");
    expect((await act("edit.replaceFixture", "sample")).speech).toContain("столбец 5, выделено 0");
    await expect.poll(() => events.has("/replaced")).toBe(true);
    expect((await act("edit.undo")).result).toBe("sent");
    expect((await act("edit.redo")).result).toBe("sent");
    expect((await act("edit.line.end")).speech).toContain("столбец 9");
    expect((await act("edit.character.next")).speech).toContain("Строка 2, столбец 1");
    expect((await act("edit.end")).speech).toContain("Строка 2, столбец 10");
    expect((await act("edit.select.word.previous")).speech).toContain("выделено 3");
    expect((await act("edit.deleteForward")).speech).toContain("столбец 7, выделено 0");
    expect((await act("edit.lineBreak")).speech).toContain("Строка 3, столбец 1");
    expect((await act("edit.selectAll")).speech).toContain("выделено 16");
    expect((await act("edit.deleteBackward")).speech).toContain("Строка 1, столбец 1");
    expect((await act("keyboard.press", "Tab")).speech).toContain("Запрос");
    expect((await act("edit.undo")).result).toBe("focus_unavailable");
    expect((await act("read.focus")).speech).toContain("Запрос");
    expect((await act("edit.lineBreak")).result).toBe("unsupported_action");
    expect((await act("keyboard.typeFixture", "sample")).result).toBe("sent");
    expect((await act("edit.position")).speech).toContain("столбец 4");
  });
}, 45000);

test("guard redirected beforeinput, hidden fields and cursor or focus mismatches", async () => {
  await session("test", async (act, events) => {
    const tab = () => act("keyboard.press", "Tab");
    expect((await tab()).speech).toContain("Заметка");
    await act("find.control.next");
    expect((await act("edit.deleteBackward")).result).toBe("focus_unavailable");
    expect((await tab()).speech).toContain("Запрос");
    expect((await tab()).speech).toContain("Переход");
    expect((await act("keyboard.typeFixture", "sample")).result).toBe("focus_unavailable");
    expect((await act("read.focus")).speech).toContain("Приёмник");
    expect((await act("edit.end")).speech).toContain("столбец 1, выделено 0");
    expect(events.has("/wrong-target")).toBe(false);
    for (const name of ["Пароль", "Архив"]) {
      expect((await tab()).speech).toContain(name);
      for (const command of ["edit.position", "edit.selectAll", "edit.deleteForward"]) {
        const denied = await act(command);
        expect(["focus_unavailable", "unsupported_action"]).toContain(denied.result);
        expect(denied.speech).toBe("[]");
      }
    }
  });
}, 30000);

test("read mode cannot access field lengths or modify selections", async () => {
  await session("read", async (act) => {
    await act("find.control.next");
    for (const command of ["edit.position", "edit.selectAll", "edit.undo"]) {
      expect((await act(command)).result).toBe("permission_denied");
    }
    expect((await act("find.button.next")).speech).toContain("кнопка");
    expect((await act("find.button.next")).speech).toContain("Details");
    await act("read.help");
    expect((await act("find.control.next")).speech).toContain("City");
  });
}, 20000);
