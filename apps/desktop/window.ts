import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, Menu, session } from "electron";
import { permits, startProxy } from "../../packages/chromium/network.js";
import type { Request } from "../../packages/protocol.js";
import { FrameSource } from "./frames.js";

export async function openWindow(
  { config, policy }: Extract<Request, { kind: "open" }>,
  limits: Set<string>,
) {
  Menu.setApplicationMenu(null);
  const guest = session.fromPartition("reader", { cache: false });
  guest.setPermissionCheckHandler(() => false);
  guest.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  guest.setDevicePermissionHandler(() => false);
  guest.setDisplayMediaRequestHandler((_request, respond) => respond({}));
  guest.on("will-download", (event) => {
    event.preventDefault();
    limits.add("download_blocked");
  });

  if (config.demo) {
    const html = await readFile(
      new URL("../../../fixtures/checkout.html", import.meta.url),
      "utf8",
    );
    guest.protocol.handle(
      "https",
      (request) =>
        new Response(request.url === config.url ? html : "", {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:",
          },
        }),
    );
  } else {
    if (!policy) throw Error("missing policy");
    const target = new URL(policy.origin);
    const proxy = await startProxy(policy);
    app.once("will-quit", () => proxy.close());
    app.on("login", (event, _contents, _details, info, respond) => {
      event.preventDefault();
      if (info.isProxy && info.host === "127.0.0.1" && info.port === proxy.port)
        respond("a11y", proxy.password);
      else respond();
    });
    const direct =
      policy.local && target.protocol === "http:"
        ? `;${target.hostname}:${target.port || "80"}`
        : "";
    await guest.setProxy({
      mode: "fixed_servers",
      proxyRules: `http://127.0.0.1:${proxy.port}`,
      proxyBypassRules: `<-loopback>${direct}`,
    });
  }

  const allowed = (url: string, top: boolean) => {
    const ok = policy
      ? permits(policy, url, top)
      : url === config.url || (!top && url.startsWith("data:"));
    if (!ok) limits.add(top ? "navigation_blocked" : "resource_blocked");
    return ok;
  };
  const frameAllowed = (url: string) => {
    if (url === "about:blank" || url === "about:srcdoc") return true;
    const target = URL.parse(url);
    const ok =
      !!policy &&
      !!target &&
      ["http:", "https:"].includes(target.protocol) &&
      permits(policy, url, false);
    if (!ok) limits.add("frame_blocked");
    return ok;
  };
  guest.webRequest.onBeforeRequest((request, done) => {
    const ok =
      request.resourceType === "subFrame"
        ? frameAllowed(request.url)
        : allowed(request.url, request.resourceType === "mainFrame");
    done({ cancel: !ok });
  });

  const win = new BrowserWindow({
    width: 1060,
    height: 760,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      session: guest,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      disableDialogs: true,
      spellcheck: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
      allowRunningInsecureContent: false,
    },
  });
  const page = win.webContents;
  page.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  page.setWindowOpenHandler(() => {
    limits.add("popup_blocked");
    return { action: "deny" };
  });
  page.on("will-attach-webview", (event) => event.preventDefault());
  page.on("will-frame-navigate", (event) => {
    if (!(event.isMainFrame ? allowed(event.url, true) : frameAllowed(event.url)))
      event.preventDefault();
  });
  page.on("will-redirect", (event) => {
    if (!(event.isMainFrame ? allowed(event.url, true) : frameAllowed(event.url)))
      event.preventDefault();
  });
  page.on("will-prevent-unload", (event) => event.preventDefault());
  page.on("render-process-gone", () => app.exit(1));
  // Initialize the renderer before attaching CDP. A fresh, hidden window may not have a target yet.
  await win.loadURL("about:blank");
  page.debugger.attach("1.3");
  page.debugger.on("detach", () => app.exit());
  await page.debugger.sendCommand("Accessibility.enable");
  // Keep the page active while the user is in their chat. Input still checks DOM and AX focus.
  if (config.mode === "test") {
    await page.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  }
  await page.debugger.sendCommand("Page.enable");
  await page.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true });
  const frames = new FrameSource(page, limits, () => win.getContentSize());
  await frames.attach();
  // A slow tracker, frame or image need not hold up an already readable document.
  const ready = new Promise<void>((resolve) => page.once("dom-ready", () => resolve()));
  await Promise.race([win.loadURL(config.url), ready.then(() => delay(1200))]);
  win.show();
  page.focus();
  return { win, frames };
}
