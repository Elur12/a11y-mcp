import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "vitest";
import { connect } from "./client.js";

async function site(handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("a local page cannot redirect the window, use Node, or reach another origin", async () => {
  let outside = 0;
  let loads = 0;
  const other = await site((_req, res) => {
    outside++;
    res.end("other");
  });
  const local = await site((req, res) => {
    if (req.url === "/away") return res.writeHead(302, { Location: other.url }).end();
    if (req.url !== "/") return res.writeHead(404).end();
    loads++;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`
      <h1>stand</h1><a href="/away">Outside</a>
      <img src="${other.url}/image"><iframe src="${other.url}/frame"></iframe>
      <script>
        document.querySelector("h1").textContent = [typeof process,typeof require,typeof window.electron,
          localStorage.getItem('old')||'fresh'].join(' ');
        localStorage.setItem('old','reused');
        fetch('${other.url}/api').catch(()=>{});
        window.open('${other.url}');
      </script>`);
  });
  const { call, close } = await connect("--url", local.url, "--mode", "test", "--local-only");
  try {
    await call("reader_commands");
    expect(loads).toBe(0);
    for (let i = 0; i < 2; i++) {
      const opened = await call("reader_start");
      expect(opened.result).toBe("started");
      expect(JSON.stringify(opened.announcements)).toContain("undefined undefined undefined fresh");
      expect(opened.limitations).toContain("resource_blocked");
      const runId = opened.runId;
      await call("reader_step", {
        runId,
        expectedStep: 0,
        actionId: "tab",
        command: "keyboard.press",
        params: { key: "Tab" },
      });
      const go = await call("reader_step", {
        runId,
        expectedStep: 1,
        actionId: "go",
        command: "item.activate",
      });
      expect(go.limitations).toContain("navigation_blocked");
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    }
    expect(loads).toBe(2);
    expect(outside).toBe(0);
  } finally {
    await close();
    local.close();
    other.close();
  }
}, 45000);

test("only configured text can reach a normal input and late status is read once", async () => {
  const submissions: string[] = [];
  const local = await site((req, res) => {
    if (req.method === "POST") {
      req.on("data", (data) => submissions.push(data.toString()));
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <input type="password" aria-label="Private"><input type="text" aria-label="Ordinary">
      <div role="status"></div>
      <script>
        document.addEventListener("input",event=>{
          fetch("/",{method:"POST",body:event.target.value});
          setTimeout(()=>document.querySelector("div").textContent="Updated token=secretdata https://example.invalid/?password=abc",550);
        });
      </script>`);
  });
  const { call, close } = await connect(
    "--url",
    local.url,
    "--mode",
    "test",
    "--local-only",
    "--fixture",
    "demo=synthetic",
  );
  try {
    const { runId } = await call("reader_start");
    let step = 0;
    const act = (command: string, key: string) =>
      call("reader_step", {
        runId,
        expectedStep: step++,
        actionId: String(step),
        command,
        params: { key },
      });
    await act("keyboard.press", "Tab");
    expect((await act("keyboard.typeFixture", "demo")).result).toBe("focus_unavailable");
    const normal = await act("keyboard.press", "Tab");
    expect((await act("keyboard.typeFixture", "custom")).result).toBe("permission_denied");
    expect((await act("keyboard.typeFixture", "demo")).result).toBe("sent");
    const afterEvent = (normal.announcements as { event: number }[])[0]?.event;
    const live = await call("reader_listen", { runId, afterEvent, timeoutMs: 2000 });
    expect(JSON.stringify(live.announcements)).toContain("Updated");
    expect(JSON.stringify(live)).not.toMatch(/secretdata|password|synthetic/);
    const latest = (live.announcements as { event: number }[])[0]?.event;
    expect(
      (await call("reader_listen", { runId, afterEvent: latest, timeoutMs: 80 })).announcements,
    ).toEqual([]);
    expect(submissions).toEqual(["synthetic"]);
    await call("reader_finish", { runId });
  } finally {
    await close();
    local.close();
  }
}, 30000);

test("finishing a run interrupts an outstanding listen", async () => {
  const { call, close } = await connect("--demo", "a");
  try {
    const { runId } = await call("reader_start");
    const hearing = call("reader_listen", { runId, afterEvent: 1, timeoutMs: 2000 });
    await delay(80);
    const [heard, finished] = await Promise.all([hearing, call("reader_finish", { runId })]);
    expect(heard.result).toBe("disconnected");
    expect(finished.result).toBe("finished");
  } finally {
    await close();
  }
}, 30000);
