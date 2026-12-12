import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect } from "vitest";
import { z } from "zod";

const server = fileURLToPath(new URL("../../dist/apps/mcp/index.js", import.meta.url));

export async function connect(...args: string[]) {
  const client = new Client({ name: "a11y-mcp-e2e", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server, ...args],
  });
  try {
    await client.connect(transport, { timeout: 15_000 });
  } catch (error) {
    await transport.close();
    throw error;
  }

  async function call(name: string, args: Record<string, unknown> = {}) {
    const reply = await client.callTool({ name, arguments: args }, { timeout: 20_000 });
    const text = reply.content[0];
    if (reply.isError || text?.type !== "text" || !reply.structuredContent) {
      throw new Error(`${name} returned an invalid result: ${JSON.stringify(reply.content)}`);
    }
    expect(JSON.parse(text.text)).toEqual(reply.structuredContent);
    return z.record(z.string(), z.unknown()).parse(reply.structuredContent);
  }

  return { client, call, close: () => client.close() };
}
