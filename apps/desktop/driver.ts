import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import { type Item, snapshot } from "../../packages/chromium/ax.js";
import { catalog, type Operation } from "../../packages/commands/index.js";
import type { Announcement, Launch, Observation } from "../../packages/protocol.js";
import { type Outcome, Reader } from "../../packages/reader/index.js";

const keyCodes = { Tab: 9, Enter: 13, Space: 32, End: 35 };
const current = { command: "read.cursor", params: {} };

// Limit what crosses the IPC boundary. Arbitrary natural language may still be sensitive.
function redact(text: string) {
  return text
    .replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replace(
      /\b(bearer\s+|(?:access[_-]?token|password|api[_-]?key|secret|token)\s*[:=]\s*)\S+/gi,
      "[скрыто]",
    )
    .replace(/\b[a-z0-9_-]{32,}\b/gi, "[скрыто]")
    .replace(/\s+/gu, " ")
    .trim();
}

export class Driver {
  private reader!: Reader;
  private generation = 1;
  private documentChanged = false;
  private events: Announcement[] = [];
  private sequence = 0;
  private changedAt = 0;

  constructor(
    private win: BrowserWindow,
    private config: Launch,
    private limits: Set<string>,
  ) {
    const page = win.webContents;
    page.on("did-navigate", () => {
      this.generation++;
      this.documentChanged = true;
    });
    page.debugger.on("message", (_event, method) => {
      if (method === "Accessibility.nodesUpdated" || method === "Accessibility.loadComplete")
        this.changedAt = Date.now();
      if (method === "Page.fileChooserOpened") this.limits.add("file_chooser_blocked");
    });
  }

  private send(method: string, params?: Record<string, unknown>) {
    return this.win.webContents.debugger.sendCommand(method, params);
  }

  private async tree() {
    const { nodes } = await this.send("Accessibility.getFullAXTree");
    const tree = snapshot(nodes, this.generation);
    if (tree.limited) this.limits.add("partial_tree");
    return tree;
  }

  private record(outcome: Outcome) {
    for (const phrase of outcome.speech.slice(0, 12)) {
      const text = redact(phrase);
      if (text.length > 1000) this.limits.add("speech_truncated");
      this.events.push({ event: ++this.sequence, text: text.slice(0, 1000), origin: "site" });
    }
    if (outcome.speech.length > 12) this.limits.add("speech_truncated");
    if (this.events.length > 128) this.events.splice(0, this.events.length - 128);
    return outcome.result;
  }

  private reply(result: string, after: number): Observation {
    if (after < this.sequence - this.events.length) this.limits.add("event_gap");
    return {
      result,
      announcements: this.events.filter((item) => item.event > after).slice(0, 12),
      limitations: [...this.limits],
    };
  }

  async start() {
    this.reader = new Reader(await this.tree());
    this.record(this.reader.perform(current));
    return this.reply("started", 0);
  }

  private async update() {
    const next = await this.tree();
    if (this.documentChanged) {
      this.documentChanged = false;
      this.reader = new Reader(next);
      this.record(this.reader.perform(current));
      return "document_changed";
    }
    return this.record(this.reader.refresh(next));
  }

  async listen(after: number, timeoutMs: number) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      await this.update();
      if (this.sequence > after) return this.reply("heard", after);
      if (Date.now() >= until) break;
      await delay(Math.min(100, until - Date.now()));
    }
    return this.reply("timeout", after);
  }

  // Inspect only the active element. No selector or code can be provided by the caller.
  private async matchesFocus(target: Item, ordinaryText: boolean) {
    if (!target.backend) return false;
    const { root } = await this.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await this.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: ":focus",
    });
    if (!nodeId) return false;
    const { node } = await this.send("DOM.describeNode", { nodeId });
    if (node.backendNodeId !== target.backend || this.documentChanged) return false;
    if (!ordinaryText) return true;
    const attributes: string[] = node.attributes ?? [];
    const attrs = new Map<string, string>();
    for (let i = 0; i < attributes.length; i += 2)
      attrs.set(attributes[i] ?? "", attributes[i + 1] ?? "");
    return (
      node.nodeName === "INPUT" &&
      (attrs.get("type") ?? "text").toLowerCase() === "text" &&
      !attrs.has("readonly") &&
      !attrs.has("disabled")
    );
  }

  private async dispatch({ key, target }: NonNullable<Outcome["input"]>, fixtureKey?: string) {
    const page = this.win.webContents;
    if (page.isLoadingMainFrame() || this.documentChanged) return "focus_unavailable";
    if (target && !(await this.matchesFocus(target, key === "Type" || key === "End")))
      return "focus_unavailable";
    if (key === "Type") {
      if (!fixtureKey || !Object.hasOwn(this.config.fixtures, fixtureKey))
        return "permission_denied";
      await this.send("Input.insertText", { text: this.config.fixtures[fixtureKey] });
    } else {
      const code = key === "Shift+Tab" ? "Tab" : key;
      if (!Object.hasOwn(keyCodes, code)) return "unsupported_action";
      const fields = {
        code,
        key: code === "Space" ? " " : code,
        modifiers: key === "Shift+Tab" ? 8 : 0,
        windowsVirtualKeyCode: keyCodes[code as keyof typeof keyCodes],
      };
      await this.send("Input.dispatchKeyEvent", {
        ...fields,
        type: code === "Enter" || code === "Space" ? "keyDown" : "rawKeyDown",
        commands: code === "End" ? ["moveToEndOfLine"] : undefined,
        text: code === "Enter" ? "\r" : code === "Space" ? " " : undefined,
      });
      await this.send("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
    }
    return "sent";
  }

  async step(operation: Operation) {
    const after = this.sequence;
    const keyboard = catalog.some((c) => c.id === operation.command && c.group === "keyboard");
    if (keyboard && this.config.mode !== "test") return this.reply("permission_denied", after);
    const change = await this.update();
    if (keyboard && ["focus_changed", "document_changed", "cursor_lost"].includes(change))
      return this.reply(change, after);
    const action = this.reader.perform(operation);
    if (!action.input) return this.reply(this.record(action), after);
    if (this.config.mode !== "test") return this.reply("permission_denied", after);
    const sent = await this.dispatch(action.input, operation.params.key);
    if (sent !== "sent") return this.reply(sent, after);

    const deadline = Date.now() + 2000;
    this.changedAt = Date.now();
    while (Date.now() < deadline) {
      await delay(50);
      if (Date.now() - this.changedAt >= 150 && !this.win.webContents.isLoadingMainFrame()) break;
    }
    if (this.win.webContents.isLoadingMainFrame()) this.limits.add("navigation_pending");
    const updated = await this.update();
    return this.reply(updated === "unchanged" ? "sent" : updated, after);
  }
}
