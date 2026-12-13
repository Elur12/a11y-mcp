import { once } from "node:events";
import { connect, createServer } from "node:net";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePolicy, permits, startProxy } from "../../packages/chromium/network.js";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ default: { lookup } }));

beforeEach(() => {
  lookup.mockReset();
});

describe("target selection", () => {
  it.each([
    "127.0.0.1",
    "10.1.1.5",
    "172.20.1.2",
    "192.168.10.1",
    "[::1]",
    "[fd00::1]",
    "[::ffff:7f00:1]",
  ])("allows an explicitly chosen local server at %s", async (ip) => {
    const policy = await makePolicy(`http://${ip}:8080/form`, true);
    expect(policy.local).toBe(true);
    expect(policy.localAddress).toBe(ip.replace(/[[\]]/g, ""));
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    "file:///tmp/checkout",
    "ws://localhost:3000",
    "https://user:pass@example.org",
    "http://93.184.216.34",
    "https://169.254.169.254",
    "http://0.0.0.0",
    "http://[::]",
    "https://[::ffff:a9fe:a9fe]",
    "https://[64:ff9b::7f00:1]",
  ])("rejects %s", async (url) => {
    await expect(makePolicy(url, false)).rejects.toThrow();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("pins named local targets and rejects mixed answers and public targets in local-only mode", async () => {
    const local = { address: "10.0.0.2" };
    const external = { address: "93.184.216.34" };
    lookup.mockResolvedValueOnce([local]).mockResolvedValueOnce([local, external]);
    expect((await makePolicy("http://stage.lan", true)).localAddress).toBe(local.address);
    await expect(makePolicy("https://mixed.test", false)).rejects.toThrow();
    lookup.mockResolvedValueOnce([external]);
    await expect(makePolicy("https://external.test", true)).rejects.toThrow();
  });
});

describe("request filtering", () => {
  it("keeps local-only traffic within one origin", async () => {
    const policy = await makePolicy("http://127.0.0.1:8080/", true);
    expect(permits(policy, "http://127.0.0.1:8080/next", true)).toBe(true);
    expect(permits(policy, "ws://127.0.0.1:8080/events", false)).toBe(true);
    expect(permits(policy, "http://127.0.0.1:8081/", false)).toBe(false);
    expect(permits(policy, "https://cdn.example.org", false)).toBe(false);
  });

  it("allows secure external resources but keeps navigation on target", async () => {
    lookup.mockResolvedValue([{ address: "93.184.216.34" }]);
    const policy = await makePolicy("https://app.test/form", false);
    for (const resource of [
      "https://cdn.test",
      "wss://api.test",
      "data:,hello",
      "blob:https://app.test/id",
    ]) {
      expect(permits(policy, resource, false)).toBe(true);
      expect(permits(policy, resource, true)).toBe(false);
    }
    for (const url of [
      "file:///tmp/checkout",
      "javascript:void(0)",
      "blob:https://cdn.test/id",
      "ws://app.test",
      "http://app.test",
      "https://user:pass@app.test",
      "https://localhost.",
      "wss://127.1",
      "https://[::ffff:192.168.0.1]",
      "https://[::7f00:1]",
    ])
      expect(permits(policy, url, false)).toBe(false);
  });
});

async function request(port: number, line: string, password?: string) {
  const socket = connect(port, "127.0.0.1");
  socket.setTimeout(2000, () => socket.destroy(new Error("Proxy response timed out")));
  const token = Buffer.from(`a11y:${password}`).toString("base64");
  const auth = password ? `Proxy-Authorization: Basic ${token}\r\n` : "";
  socket.write(`${line} HTTP/1.1\r\nHost: localhost\r\n${auth}\r\n`);
  let response = "";
  for await (const chunk of socket) response += chunk;
  return response;
}

describe("CONNECT proxy", () => {
  it("requires authentication and rechecks named public destinations at connect time", async () => {
    lookup.mockResolvedValueOnce([{ address: "93.184.216.34" }]);
    const proxy = await startProxy(await makePolicy("https://app.test", false));
    const { port, password } = proxy;
    try {
      expect(await request(port, "GET /", password)).toContain("403 Forbidden");
      expect(await request(port, "CONNECT app.test:443")).toContain("407 Proxy");
      expect(await request(port, "CONNECT 127.0.0.1:443", password)).toContain("403 Forbidden");
      lookup.mockResolvedValueOnce([{ address: "::ffff:7f00:1" }]);
      expect(await request(port, "CONNECT app.test:443", password)).toContain("403 Forbidden");
      expect(lookup).toHaveBeenCalledTimes(2);
    } finally {
      proxy.close();
    }
  });

  it("connects to the pinned local IP without a second DNS lookup", async () => {
    const origin = createServer((client) => client.end("local test"));
    origin.listen(0, "127.0.0.1");
    await once(origin, "listening");
    const address = origin.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    lookup.mockResolvedValueOnce([{ address: "127.0.0.1" }]);
    const target = `stage.lan:${address.port}`;
    const proxy = await startProxy(await makePolicy(`https://${target}`, true));
    try {
      const result = await request(proxy.port, `CONNECT ${target}`, proxy.password);
      expect(result).toBe("HTTP/1.1 200 Connection Established\r\n\r\nlocal test");
      expect(lookup).toHaveBeenCalledTimes(1);
    } finally {
      proxy.close();
      origin.close();
    }
  });
});

it("checks each extra top-level origin and never treats the host as a wildcard", async () => {
  lookup.mockResolvedValue([{ address: "93.184.216.34" }]);
  const policy = await makePolicy("https://travel.test", false, ["https://booking.test"]);
  expect(permits(policy, "https://booking.test/reserve", true)).toBe(true);
  for (const other of [
    "https://booking.test:444/",
    "http://booking.test",
    "https://sub.booking.test",
    "https://booking.test.example.org",
  ])
    expect(permits(policy, other, true)).toBe(false);
  await expect(makePolicy("https://travel.test", false, ["https://127.0.0.1"])).rejects.toThrow();
  await expect(makePolicy("http://127.0.0.1", true, ["https://booking.test"])).rejects.toThrow();
});
