// A model-free client for the offline example. No special access to the page.
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const server = fileURLToPath(new URL("../dist/apps/mcp/index.js", import.meta.url));
const client = new Client({ name: "a11y-mcp-demo", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [server, "--demo", "b", "--mode", "test", "--local-only"],
});

async function call(name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  const data = response.structuredContent;
  if (!data || response.isError) throw Error(`Failed to call ${name}`);
  const speech = data.announcements.map((item) => item.text).join(" ");
  console.log(
    `  ${String(data.step ?? "–").padStart(2)}   ${(args.key ?? args.params?.key ?? args.command ?? name).padEnd(17)} ${speech || data.result}`,
  );
  return data;
}

let runId;
try {
  await client.connect(transport);
  const started = await call("reader_start");
  runId = started.runId;
  if (!runId) throw Error("Could not start Electron. Run pnpm exec install-electron first.");
  let expectedStep = started.step;
  for (const [command, key] of [
    ["keyboard.press", "Tab"],
    ["keyboard.typeFixture", "sampleA"],
    ["keyboard.press", "Tab"],
    ["item.activate"],
    ["read.focus"],
    ["item.next"],
  ]) {
    await wait(850);
    const reply = await call("reader_step", {
      runId,
      expectedStep,
      actionId: `demo-${expectedStep}`,
      command,
      params: key ? { key } : {},
    });
    if (!["sent", "focus_changed", "read", "moved", "updated"].includes(reply.result)) break;
    expectedStep = reply.step;
  }
  await wait(1800);
} finally {
  try {
    if (runId) await call("reader_finish", { runId });
  } finally {
    await client.close();
  }
}
