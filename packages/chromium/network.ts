import { randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import ipaddr from "ipaddr.js";

export type Policy = {
  origin: string;
  origins?: string[];
  localOnly: boolean;
  local: boolean;
  localAddress?: string;
};

function scope(address: string) {
  // Unwrap IPv4-mapped addresses before testing the actual destination.
  const ip = ipaddr.process(address);
  const range = ip.range();
  if (["loopback", "private", "uniqueLocal"].includes(range)) return "local";
  if (range !== "unicast") return "blocked";
  if (ip.kind() === "ipv6" && !ip.match(ipaddr.parse("2000::"), 3)) return "blocked";
  return "public";
}

function host(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "");
}

function webURL(url: URL) {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username &&
    !url.password &&
    url.port !== "0" &&
    (isIP(host(url)) || /^[a-z0-9._-]+$/.test(url.hostname))
  );
}

async function resolve(url: URL) {
  const name = host(url);
  const addresses = isIP(name)
    ? [name]
    : (await dns.lookup(name, { all: true, order: "ipv4first" })).map((entry) => entry.address);
  const address = addresses[0];
  if (!address) throw new Error("Unresolved destination");
  const kind = scope(address);
  if (kind === "blocked" || addresses.some((ip) => scope(ip) !== kind)) {
    throw new Error("Reserved address or ambiguous network scope");
  }
  return { address, local: kind === "local" };
}

export async function makePolicy(
  url: string,
  localOnly: boolean,
  origins: string[] = [],
): Promise<Policy> {
  const target = URL.parse(url);
  if (!target || !webURL(target)) throw new Error("Expected an HTTP(S) URL without credentials");
  const { address, local } = await resolve(target);
  if (!local && (localOnly || target.protocol !== "https:")) {
    throw new Error("Public targets require HTTPS and network access");
  }
  for (const entry of origins) {
    const address = new URL(entry);
    if (
      localOnly ||
      !webURL(address) ||
      address.protocol !== "https:" ||
      address.origin !== entry ||
      (await resolve(address)).local
    )
      throw Error("Additional top-level origins must be public HTTPS");
  }
  return {
    origin: target.origin,
    origins,
    localOnly,
    local,
    localAddress: local ? address : undefined,
  };
}

export function permits(policy: Policy, url: string, top: boolean): boolean {
  const target = URL.parse(url);
  if (!target) return false;
  if (!top) {
    if (target.protocol === "data:") return true;
    if (target.protocol === "blob:") return target.origin === policy.origin;
    if (target.protocol === "ws:") target.protocol = "http:";
    if (target.protocol === "wss:") target.protocol = "https:";
  }
  if (!webURL(target)) return false;
  if (target.origin === policy.origin) return true;
  if (
    (top && !policy.origins?.includes(target.origin)) ||
    policy.localOnly ||
    target.protocol !== "https:"
  )
    return false;
  const name = host(target);
  if (isIP(name)) return scope(name) === "public";
  // Named destinations are checked again against DNS answers inside the tunnel.
  return !/(^|\.)(localhost|local|home\.arpa)\.?$/.test(name);
}

async function destination(policy: Policy, authority: string) {
  if (!/^(\[[0-9a-f:]+\]|[a-z0-9._-]+):\d+$/i.test(authority)) return;
  const target = URL.parse(`https://${authority}`);
  if (!target || !permits(policy, target.href, false)) return;
  const port = Number(target.port || 443);
  if (policy.local && target.origin === policy.origin) {
    if (policy.localAddress) return { host: policy.localAddress, port };
    return;
  }
  const { address, local } = await resolve(target);
  if (!local) return { host: address, port };
}

// Chromium handles TLS. Only pass CONNECT bytes to an already checked, numeric IP.
export async function startProxy(policy: Policy) {
  const password = randomBytes(32).toString("hex");
  const authorization = `Basic ${Buffer.from(`a11y:${password}`).toString("base64")}`;
  const sockets = new Set<Socket>();
  const server = createServer((_request, response) => {
    response.writeHead(403, { Connection: "close" }).end();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("connect", async (request, client, head) => {
    if (request.headers["proxy-authorization"] !== authorization) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="a11y"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
      );
      return;
    }
    const target = await destination(policy, request.url ?? "").catch(() => undefined);
    if (client.destroyed || !server.listening) return;
    if (!target) {
      client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const remote = connect(target, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) remote.write(head);
      client.pipe(remote).pipe(client);
    });
    client.once("close", () => remote.destroy());
    remote.on("error", () => client.destroy());
    remote.once("close", () => client.end());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Proxy failed to bind");
  return {
    port: address.port,
    password,
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
