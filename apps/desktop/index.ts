import { app } from "electron";
import type { Request } from "../../packages/protocol.js";
import { Driver } from "./driver.js";
import { openWindow } from "./window.js";

app.enableSandbox();
app.commandLine.appendSwitch("disable-quic");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-features", "AutofillServerCommunication,MediaRouter");
app.commandLine.appendSwitch("disable-dns-prefetch");
app.on("window-all-closed", () => app.exit());
process.once("disconnect", () => app.exit());
process.once("SIGTERM", () => app.exit());
let driver: Driver | undefined;

async function execute(request: Request) {
  if (request.kind === "open") {
    await app.whenReady();
    const limits = new Set<string>();
    const window = await openWindow(request, limits);
    driver = new Driver(window, request.config, limits);
    return driver.start();
  }
  if (!driver) throw Error("no window");
  if (request.kind === "step") return driver.step(request.operation);
  return driver.listen(request.afterEvent, request.timeoutMs);
}

// Only the parent has an IPC handle. No preload or renderer message channel.
process.on("message", async (request: Request) => {
  try {
    const reply = await execute(request);
    process.send?.(reply);
  } catch {
    process.send?.({
      result: request.kind === "open" ? "load_failed" : "disconnected",
      announcements: [],
      limitations: [],
    });
  }
});
