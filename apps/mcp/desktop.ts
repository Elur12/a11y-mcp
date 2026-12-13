import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Policy } from "../../packages/chromium/network.js";
import type { Observation, Request } from "../../packages/protocol.js";

const entry = fileURLToPath(new URL("../desktop/index.js", import.meta.url));
const root = dirname(createRequire(import.meta.url).resolve("electron"));

function resolverRules(policy?: Policy) {
  // Public DNS is handled by the CONNECT filter. Only the local HTTP origin is direct.
  const mappings = ["MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1"];
  if (policy?.localAddress) {
    const address = policy.localAddress;
    const host = new URL(policy.origin).hostname;
    mappings.unshift(`MAP ${host} ${address.includes(":") ? `[${address}]` : address}`);
  }
  return mappings.join(", ");
}

export function desktop(policy: Policy | undefined, onEnd: () => void) {
  // Importing the Electron launcher can trigger a download and corrupt MCP stdout.
  const executable = join(root, "dist", readFileSync(join(root, "path.txt"), "utf8").trim());
  const directory = mkdtempSync(join(tmpdir(), "a11y-mcp-"));
  const child = spawn(
    executable,
    [`--user-data-dir=${directory}`, `--host-resolver-rules=${resolverRules(policy)}`, entry],
    {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined },
    },
  );
  let pending: ((reply: Observation) => void) | undefined;
  let closed = false;
  const ended = new Promise<void>((resolve) => {
    // Do not wait for inherited IPC descriptors held by Chromium helpers.
    const cleanup = async () => {
      if (closed) return;
      closed = true;
      onEnd();
      pending?.({ result: "disconnected", announcements: [], limitations: [] });
      try {
        await rm(directory, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        console.error("Could not remove a temporary a11y-mcp profile.");
      }
      resolve();
    };
    child.once("exit", cleanup);
    child.once("error", () => {
      if (child.pid) child.kill();
      else void cleanup();
    });
  });
  child.on("message", (message: Observation) => pending?.(message));
  function close() {
    if (!closed) {
      if (child.connected) child.disconnect();
      setTimeout(() => {
        if (!closed) child.kill("SIGKILL");
      }, 1200).unref();
    }
    return ended;
  }
  function send(request: Request): Promise<Observation> {
    if (!child.connected || pending) return Promise.reject(Error("disconnected"));
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => {
          // A normal listen timeout comes from a responsive renderer and keeps the run alive.
          const result = request.kind === "listen" ? "disconnected" : "timeout";
          pending?.({ result, announcements: [], limitations: [] });
          void close();
        },
        request.kind === "open" ? 20000 : 12000,
      );
      pending = (reply) => {
        pending = undefined;
        clearTimeout(timer);
        resolve(reply);
      };
      child.send(request, (error) => {
        if (error) pending?.({ result: "disconnected", announcements: [], limitations: [] });
      });
    });
  }
  return { send, close };
}
