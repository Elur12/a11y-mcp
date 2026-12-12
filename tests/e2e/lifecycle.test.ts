import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, test } from "vitest";
import { z } from "zod";

test("abort a load, close the window and disconnect the client without leaking profiles", async () => {
  const temp = await mkdtemp(join(tmpdir(), "reader-lifecycle-"));
  const profiles = async () => (await readdir(temp)).filter((name) => name.startsWith("a11y-mcp-"));
  const cleaned = () => expect.poll(profiles, { timeout: 8000 }).toEqual([]);

  let holdLoad = true;
  let closeWindow: (() => void) | undefined;
  const site = createServer((request, response) => {
    if (holdLoad) return;
    if (request.url === "/close") {
      closeWindow = () => response.end();
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html" }).end(`
      <link rel="icon" href="data:,"><h1>Test</h1>
      <script>fetch("/close").then(() => window.close())</script>
    `);
  });
  const client = new Client({ name: "lifecycle", version: "1.0.0" });
  async function start() {
    const reply = await client.callTool({ name: "reader_start", arguments: {} });
    expect(reply.structuredContent).toMatchObject({ result: "started", step: 0 });
    return z.object({ runId: z.string() }).parse(reply.structuredContent).runId;
  }
  try {
    site.listen(0, "127.0.0.1");
    await once(site, "listening");
    const address = site.address();
    if (!address || typeof address === "string") throw Error("No port");
    const server = fileURLToPath(new URL("../../dist/apps/mcp/index.js", import.meta.url));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [server, "--url", `http://127.0.0.1:${address.port}`, "--local-only"],
        env: { TMPDIR: temp, TEMP: temp, TMP: temp },
      }),
    );

    // Wait until Electron is definitely loading the page before cancelling over MCP.
    const controller = new AbortController();
    const arrived = once(site, "request", { signal: AbortSignal.timeout(15000) });
    const open = client.callTool(
      { name: "reader_start", arguments: {} },
      { signal: controller.signal },
    );
    await arrived;
    expect(await profiles()).toHaveLength(1);
    controller.abort();
    await expect(open).rejects.toThrow(/abort|cancel/i);
    await cleaned();

    holdLoad = false;
    const runId = await start();
    await expect.poll(() => closeWindow, { timeout: 5000 }).toBeTypeOf("function");
    closeWindow?.();
    await cleaned();
    const stale = await client.callTool({
      name: "reader_finish",
      arguments: { runId },
    });
    expect(stale.structuredContent).toMatchObject({ result: "disconnected" });

    expect(await start()).not.toBe(runId);
    expect(await profiles()).toHaveLength(1);
    await client.close();
    await cleaned();
  } finally {
    await client.close();
    site.closeAllConnections();
    site.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}, 60_000);
