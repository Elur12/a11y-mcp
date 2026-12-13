import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import { snapshot } from "../../packages/chromium/ax.js";
import { type Operation, profile, requiresInput } from "../../packages/commands/index.js";
import type { Announcement, Launch, Observation, Request } from "../../packages/protocol.js";
import { type Outcome, Reader } from "../../packages/reader/index.js";
import { redact } from "../../packages/reader/privacy.js";
import { PageDrag } from "./drag.js";
import { Editor } from "./edit.js";
import type { FrameSource } from "./frames.js";
import { LiveCapture } from "./live.js";
import { scrollPage } from "./scroll.js";
import { PageSelection } from "./selection.js";

const keyCodes = {
  Tab: 9,
  Enter: 13,
  Space: 32,
  End: 35,
  Escape: 27,
  ContextMenu: 93,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  PageUp: 33,
  PageDown: 34,
};

export class Driver {
  private reader!: Reader;
  private editor: Editor;
  private selection: PageSelection;
  private drag: PageDrag;
  private live: LiveCapture;
  private busy = false;
  private sample?: Promise<void>;
  private sampledAt = 0;
  private generation = 1;
  private documentChanged = false;
  private treeLimits: string[] = [];
  private events: Announcement[] = [];
  private sequence = 0;
  private changedAt = 0;

  constructor(
    private win: BrowserWindow,
    private config: Launch,
    private limits: Set<string>,
    private frames: FrameSource,
  ) {
    this.editor = new Editor(win, config.fixtures);
    this.selection = new PageSelection(win);
    this.drag = new PageDrag(win);
    const page = win.webContents;
    this.live = new LiveCapture(page, limits);
    let url = new URL(page.getURL());
    this.visited.add(url.href);
    const changeDocument = (next: URL) => {
      url = next;
      this.generation++;
      this.visited.add(next.href);
      this.documentChanged = true;
    };
    page.on("did-navigate", (_event, target) => changeDocument(new URL(target)));
    page.on("did-navigate-in-page", (_event, target, main) => {
      if (!main) return;
      const next = new URL(target);
      // An anchor can leave the document intact. Paths and hash routes may replace the whole view.
      if (
        next.pathname !== url.pathname ||
        (next.hash !== url.hash && [url.hash, next.hash].some((hash) => /^#!?\//.test(hash)))
      ) {
        changeDocument(next);
      } else {
        url = next;
      }
    });
    page.debugger.on("message", (_event, method) => {
      if (method === "Accessibility.nodesUpdated" || method === "Accessibility.loadComplete")
        this.changedAt = Date.now();
      if (
        method === "Accessibility.nodesUpdated" &&
        this.reader &&
        !this.busy &&
        !this.documentChanged &&
        !this.sample &&
        Date.now() - this.sampledAt > 50
      ) {
        this.sampledAt = Date.now();
        this.sample = this.observe().finally(() => {
          this.sample = undefined;
        });
      }
      if (method === "Page.fileChooserOpened") this.limits.add("file_chooser_blocked");
    });
  }

  private visited = new Set<string>();

  private async observe() {
    try {
      const data = await this.tree();
      if (!this.documentChanged) this.reader.observe(data);
    } catch {
      this.limits.add("live_sample_missed");
    }
  }

  async run(request: Extract<Request, { kind: "step" | "listen" }>) {
    this.busy = true;
    try {
      await this.sample;
      return request.kind === "step"
        ? await this.step(request.operation)
        : await this.listen(request.afterEvent, request.timeoutMs);
    } finally {
      this.busy = false;
    }
  }

  private async tree() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const generation = this.generation;
      const { nodes, live } = await this.frames.nodes();
      if (generation !== this.generation) continue;
      const tree = snapshot(nodes, generation, this.visited, this.config.profile ?? profile);
      tree.transient = await this.live.take(live, tree, generation);
      if (generation !== this.generation) continue;
      this.treeLimits = tree.limited ? ["partial_tree", ...(tree.skipped ?? [])] : [];
      if (!tree.items.length) this.treeLimits.push("no_readable_items");
      return tree;
    }
    throw Error("Unstable document");
  }

  private record(outcome: Outcome) {
    for (const phrase of outcome.speech.slice(0, 128)) {
      const text = redact(phrase).replace(/\s+/gu, " ").trim();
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
      limitations: [
        ...this.limits,
        ...this.treeLimits,
        ...(this.frames.navigationPending
          ? ["navigation_pending"]
          : this.win.webContents.isLoading()
            ? ["resources_loading"]
            : []),
      ],
    };
  }

  async start() {
    this.reader = new Reader(await this.tree());
    this.record(this.reader.initial());
    return this.reply("started", 0);
  }

  private async update() {
    const next = await this.tree();
    if (this.documentChanged) {
      this.documentChanged = false;
      this.reader = new Reader(next, this.reader.settings);
      this.editor.reset();
      this.selection = new PageSelection(this.win);
      this.drag.reset();
      this.record(this.reader.initial());
      return "document_changed";
    }
    const updated = this.reader.refresh(next);
    if (["focus_changed", "cursor_lost"].includes(updated.result)) this.editor.reset();
    return this.record(updated);
  }

  private async listen(after: number, timeoutMs: number) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const change = await this.update();
      if (change === "document_changed" || change === "cursor_lost")
        return this.reply(change, after);
      if (this.sequence > after) return this.reply("heard", after);
      if (Date.now() >= until) break;
      await delay(Math.min(100, until - Date.now()));
    }
    return this.reply("timeout", after);
  }

  private async dispatch({ key, target }: NonNullable<Outcome["input"]>, op: Operation) {
    const page = this.win.webContents;
    if (this.frames.navigationPending || this.documentChanged) return "focus_unavailable";
    if (key === "browser.back" || key === "browser.forward") {
      const history = page.navigationHistory;
      const index = history.getActiveIndex() + (key === "browser.back" ? -1 : 1);
      if (index < 0 || index >= history.length()) return "not_found";
      const entry = history.getEntryAtIndex(index);
      // Exclude the initial about:blank used to attach the debugger.
      if (!entry || !/^https?:\/\//i.test(entry.url)) return "not_found";
      history.goToIndex(index);
      return "sent";
    }
    if (key === "browser.scrollToCursor") {
      if (!target?.backend) return "unsupported_action";
      try {
        await page.debugger.sendCommand(
          "DOM.scrollIntoViewIfNeeded",
          { backendNodeId: target.backend },
          target.sessionId,
        );
        return "sent";
      } catch {
        return "unsupported_action";
      }
    }
    if (key.startsWith("scroll.") && target) return scrollPage(this.win, key, target);
    if (key === "Focus") {
      if (!target?.backend) return "focus_unavailable";
      try {
        await page.debugger.sendCommand(
          "DOM.focus",
          { backendNodeId: target.backend },
          target.sessionId,
        );
        return "sent";
      } catch {
        return "focus_unavailable";
      }
    }
    if (key === "Drag" && target)
      return this.record(this.reader.accept(await this.drag.perform(op.command, target)));
    if (key === "Selection" && target)
      return this.record(this.reader.accept(await this.selection.perform(op.command, target)));
    const edit = key === "Edit" || key === "Type";
    if (
      target &&
      (!(await this.frames.matchesFocus(target, edit)) ||
        this.documentChanged ||
        this.frames.navigationPending)
    )
      return "focus_unavailable";
    if (edit && target) {
      const outcome = await this.editor.perform(op, target);
      return this.record(this.reader.accept(outcome));
    }
    const code = key.replace(/^(Shift|Control)[+]/, "");
    if (!Object.hasOwn(keyCodes, code)) return "unsupported_action";
    const fields = {
      code,
      key: code === "Space" ? " " : code,
      modifiers: key.startsWith("Shift+") ? 8 : key.startsWith("Control+") ? 2 : 0,
      windowsVirtualKeyCode: keyCodes[code as keyof typeof keyCodes],
    };
    await page.debugger.sendCommand(
      "Input.dispatchKeyEvent",
      {
        ...fields,
        type: code === "Enter" || code === "Space" ? "keyDown" : "rawKeyDown",
        commands: code === "End" && target?.role === "textbox" ? ["moveToEndOfLine"] : undefined,
        text: code === "Enter" ? "\r" : code === "Space" ? " " : undefined,
      },
      target?.sessionId,
    );
    await page.debugger.sendCommand(
      "Input.dispatchKeyEvent",
      { ...fields, type: "keyUp" },
      target?.sessionId,
    );
    return "sent";
  }

  private async step(operation: Operation) {
    const after = this.sequence;
    const keyboard = requiresInput(operation);
    if (keyboard && this.config.mode !== "test") return this.reply("permission_denied", after);
    const change = await this.update();
    if (change === "document_changed" || change === "cursor_restored")
      return this.reply(change, after);
    if (keyboard && ["focus_changed", "state_changed", "cursor_lost"].includes(change)) {
      return this.reply(change, after);
    }
    const action = this.reader.perform(operation);
    if (!action.input) return this.reply(this.record(action), after);
    if (this.config.mode !== "test") return this.reply("permission_denied", after);
    const sent = await this.dispatch(action.input, operation);
    if (
      !["sent", "moved", "marked", "cleared", "selected", "unchanged", "end_of_group"].includes(
        sent,
      )
    )
      return this.reply(sent, after);

    const deadline = Date.now() + 2000;
    this.changedAt = Date.now();
    let lastSample = 0;
    while (Date.now() < deadline) {
      await delay(40);
      if (!this.documentChanged && !this.frames.navigationPending && lastSample < this.changedAt) {
        lastSample = Date.now();
        await this.observe();
      }
      if (Date.now() - this.changedAt >= 150 && !this.frames.navigationPending) break;
    }
    let updated = await this.update();
    // A widget can handle Tab itself and focus its destination in a later task.
    // Wait for the first observable change without ever dispatching a second key.
    if (action.input.key === "Tab" || action.input.key === "Shift+Tab") {
      const focusDeadline = Math.min(deadline, Date.now() + 500);
      while (updated === "unchanged" && Date.now() < focusDeadline) {
        await delay(50);
        updated = await this.update();
      }
    }
    if (action.input.key === "Focus" && action.input.target && updated !== "document_changed") {
      if (updated === "cursor_lost") return this.reply(updated, after);
      if (
        !this.reader.hasFocus(action.input.target) ||
        !(await this.frames.matchesFocus(action.input.target, false))
      ) {
        return this.reply("focus_unavailable", after);
      }
      if (updated !== "focus_changed")
        this.record(this.reader.perform({ command: "read.focus", params: {} }));
      return this.reply("focused", after);
    }
    return this.reply(updated === "unchanged" ? sent : updated, after);
  }
}
