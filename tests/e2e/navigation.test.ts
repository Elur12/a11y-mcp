import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { connect } from "./client.js";

const page = `
  <title>Journey planner</title>
  <main>
    <h1>Routes</h1>
    <button id="options" aria-expanded="false">Directions</button>
    <a href="/detail">North</a>
    <button id="spa">Show route</button>
    <button id="replace">Replace</button>
    <button id="redirect">Redirect focus</button>
  </main>
  <script>
    const options = document.getElementById("options");
    options.onclick = () => options.setAttribute("aria-expanded", "true");
    document.getElementById("spa").onclick = () => {
      history.pushState({}, "", "/route");
      document.body.innerHTML = "<h1>New route</h1>";
    };
    document.getElementById("replace").onclick = e => {
      e.target.replaceWith(e.target.cloneNode(true));
    };
    document.getElementById("redirect").onfocus = () => options.focus();
  </script>
`;
const detail = `<title>Details</title><h1>North</h1><button onclick="location.reload()">Reload</button>`;

async function scenario(
  mode: "read" | "test",
  run: (act: (command: string, key?: string) => Promise<Record<string, unknown>>) => Promise<void>,
) {
  const site = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url === "/detail" ? detail : page);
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
      const { runId } = await call("reader_start");
      let step = 0;
      const act = (command: string, key?: string) =>
        call("reader_step", {
          runId,
          actionId: `test-${step}`,
          expectedStep: step++,
          command,
          params: key ? { key } : {},
        });
      await run(act);
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  } finally {
    site.closeAllConnections();
    site.close();
  }
}

const phrases = (reply: Record<string, unknown>) => JSON.stringify(reply.announcements);

test("read the document title and traverse only the current run's page history", async () => {
  await scenario("test", async (act) => {
    expect(phrases(await act("read.title"))).toContain("Journey planner");
    expect((await act("browser.back")).result).toBe("not_found");
    await act("find.link.next");
    expect((await act("browser.scrollToCursor")).result).toBe("sent");
    expect((await act("focus.toCursor")).result).toBe("focused");
    expect((await act("item.activate")).result).toBe("document_changed");
    expect(phrases(await act("read.title"))).toContain("Details");
    expect((await act("browser.back")).result).toBe("document_changed");
    expect(phrases(await act("read.title"))).toContain("Journey planner");
    expect((await act("browser.forward")).result).toBe("document_changed");
    expect(phrases(await act("read.title"))).toContain("Details");
    expect((await act("browser.forward")).result).toBe("not_found");
  });
}, 30000);

test("explicit focus transfer never activates a link and the new document survives a reload", async () => {
  await scenario("test", async (act) => {
    expect(phrases(await act("find.link.next"))).toContain("ссылка, North");
    expect((await act("item.activate")).result).toBe("focus_unavailable");
    expect((await act("focus.toCursor")).result).toBe("focused");
    expect(phrases(await act("read.focus"))).toContain("ссылка, North");
    const opened = await act("item.activate");
    expect(opened.result).toBe("document_changed");
    expect(phrases(opened)).toContain("уровень заголовка: 1, North");
    expect((await act("item.activate")).result).toBe("focus_unavailable");
    expect(phrases(await act("keyboard.press", "Tab"))).toContain("Reload");
    const reloaded = await act("keyboard.press", "Enter");
    expect(reloaded.result).toBe("document_changed");
    expect(phrases(reloaded)).toContain("уровень заголовка: 1, North");
    expect(phrases(await act("read.cursor"))).toContain("уровень заголовка: 1, North");
  });
}, 30000);

test("announce real expanded states and reset position after pushState", async () => {
  await scenario("test", async (act) => {
    expect(phrases(await act("keyboard.press", "Tab"))).toContain("свёрнуто");
    expect(phrases(await act("item.activate"))).toContain("развёрнуто");
    expect(phrases(await act("item.next"))).toContain("North");
    expect(phrases(await act("cursor.toFocus"))).toContain("Directions");
    expect(phrases(await act("find.control.next"))).toContain("Show route");
    expect((await act("focus.toCursor")).result).toBe("focused");
    const route = await act("item.activate");
    expect(route.result).toBe("document_changed");
    expect(phrases(route)).toContain("New route");
  });
}, 30000);

test("recover from a detached control and report a site that moves focus elsewhere", async () => {
  await scenario("test", async (act) => {
    expect(phrases(await act("item.last"))).toContain("Redirect focus");
    expect((await act("focus.toCursor")).result).toBe("focus_unavailable");
    expect(phrases(await act("read.focus"))).toContain("Directions");
    await act("item.last");
    expect(phrases(await act("item.previous"))).toContain("Replace");
    expect((await act("focus.toCursor")).result).toBe("focused");
    expect((await act("item.activate")).result).toBe("cursor_lost");
    expect((await act("item.activate")).result).toBe("cursor_lost");
    expect(phrases(await act("item.first"))).toContain("main");
  });
}, 30000);

test("read mode keeps focus transfer virtual", async () => {
  await scenario("read", async (act) => {
    expect(phrases(await act("read.title"))).toContain("Journey planner");
    for (const command of ["browser.back", "browser.forward", "browser.scrollToCursor"])
      expect((await act(command)).result).toBe("permission_denied");
    expect(phrases(await act("find.control.next"))).toContain("Directions");
    expect((await act("focus.toCursor")).result).toBe("permission_denied");
    expect((await act("cursor.toFocus")).result).toBe("focus_unavailable");
  });
}, 30000);
