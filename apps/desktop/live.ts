import type { WebContents } from "electron";
import type { Snapshot } from "../../packages/chromium/ax.js";

type Message = NonNullable<Snapshot["transient"]>[number];
type Batch = { messages: Message[]; overflow: boolean };
type Monitor = { objectId: string; session?: string };
export type LiveFrame = {
  id: string;
  loader: string;
  session?: string;
  host?: string;
};

// This fixed function runs in a CDP isolated world. The page has no reference
// to the observer or the returned function. Only short-lived, eligible live
// messages can cross back to the driver. Stable text is left to Chromium AX.
function watchLiveText() {
  const selector =
    "[aria-live],[role=status i],[role=alert i],[role=log i],[role=timer i],[role=marquee i],output";
  const excluded =
    "input,textarea,select,option,datalist,iframe,object,embed,script,style,template,noscript,[hidden],[inert],[aria-hidden=true i],[contenteditable],[role=textbox i],[role=searchbox i],[role=combobox i],[role=spinbutton i]";
  type Entry = Message & { source: WeakRef<Node>; region: WeakRef<Element> };
  let queue: Entry[] = [];
  let overflow = false;
  const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
  const attr = (node: Element, key: string) => node.getAttribute(key)?.trim().toLowerCase();
  const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

  function visible(element: Element) {
    const style = getComputedStyle(element);
    return (
      style.display !== "none" &&
      style.visibility === "visible" &&
      style.contentVisibility !== "hidden" &&
      style.opacity !== "0" &&
      style.getPropertyValue("-webkit-text-security") === "none"
    );
  }

  function exposed(target: Element, region: Element) {
    if (
      target.getRootNode() !== document ||
      document.designMode === "on" ||
      target.closest(excluded) ||
      target.closest("[aria-busy=true i]") ||
      region.querySelector("[aria-busy=true i]")
    )
      return false;
    for (let node: Element | null = target; node; node = node.parentElement)
      if (node.shadowRoot || !visible(node)) return false;
    const modals = document.querySelectorAll(
      "dialog:modal,[aria-modal=true i]:is(dialog,[role=dialog i],[role=alertdialog i])",
    );
    for (const modal of modals) if (visible(modal) && !modal.contains(target)) return false;
    return true;
  }

  // Read only simple text runs. Do not fetch HTML, computed labels, controls'
  // values or text inside a nested live scope. The optional replacement is a
  // verified intermediate value of a plain text node in this same container.
  function project(source: Node, region: Element, replace?: Element, value?: string) {
    let count = 0;
    let size = 0;
    const parts: string[] = [];
    function append(text: string) {
      size += text.length;
      if (size > 4096) {
        overflow = true;
        return;
      }
      const clean = normalize(text);
      if (clean) parts.push(clean);
    }
    function collect(node: Node, depth: number) {
      if (++count > 256 || depth > 48) {
        count = 257;
        overflow = true;
        return;
      }
      if (node instanceof Text) {
        append(node.data);
        return;
      }
      if (!(node instanceof Element) || node.matches(excluded) || node.shadowRoot || !visible(node))
        return;
      if (node !== region && node.matches(selector)) return;
      if (node === replace) {
        if (value) append(value);
        return;
      }
      for (const child of node.childNodes) {
        if (count > 256 || size > 4096) break;
        collect(child, depth + 1);
      }
    }
    collect(source, 0);
    if (count > 256 || size > 4096) return "";
    const text = parts.join(" ");
    if (text.length > 1000) {
      overflow = true;
      return "";
    }
    return text;
  }

  function capture(node: Node, kind: "text" | "addition" | "replacement", intermediate?: string) {
    const target = elementOf(node);
    const region = target?.closest(selector);
    if (!target || !region) return;
    const role = attr(region, "role");
    const mode =
      attr(region, "aria-live") ??
      (role === "alert" ? "assertive" : role === "timer" || role === "marquee" ? "off" : "polite");
    if (mode !== "polite" && mode !== "assertive") return;
    const relevant = target.closest("[aria-relevant]");
    const tokens = (relevant && attr(relevant, "aria-relevant"))?.split(/\s+/);
    if (
      tokens &&
      !tokens.includes("all") &&
      !(kind !== "text" && tokens.includes("additions")) &&
      !(kind !== "addition" && tokens.includes("text"))
    )
      return;
    if (!exposed(target, region)) return;
    const atomic = target.closest("[aria-atomic]");
    const group =
      atomic && region.contains(atomic)
        ? attr(atomic, "aria-atomic") === "true" && atomic
        : (role === "alert" || role === "status" || region.matches("output")) && region;
    const source = group || node;
    const text =
      intermediate === undefined
        ? project(source, region)
        : project(source, region, target, intermediate);
    if (!text) return;
    if (queue.length >= 128) {
      overflow = true;
      if (mode === "polite") return;
      const index = queue.findLastIndex((item) => item.priority === "polite");
      if (index < 0) return;
      queue.splice(index, 1);
    }
    queue.push({ priority: mode, text, source: new WeakRef(source), region: new WeakRef(region) });
  }

  const observer = new MutationObserver((records) => {
    // Limit work during large rerenders. The ordinary AX path remains active.
    if (!records.some((record) => record.type !== "attributes")) return;
    if (records.length > 1024) {
      overflow = true;
      return;
    }
    const changed = new Set<Node>();
    const removed = new Map<Node, Node | null>();
    const modified = new Set<Node>();
    let nodeCount = 0;
    let modalChanged = false;
    for (const record of records) {
      if (record.type === "attributes") {
        changed.add(record.target);
        if (record.attributeName === "aria-modal" || record.attributeName === "open")
          modalChanged = true;
      }
      if (record.type === "characterData") modified.add(record.target);
      nodeCount += record.addedNodes.length + record.removedNodes.length;
      if (nodeCount > 2048) {
        overflow = true;
        return;
      }
      for (const node of record.removedNodes)
        removed.set(node, removed.has(node) ? null : record.target);
    }
    // A same-task text replacement may disappear before the observer runs.
    // Reconstruct only a direct text run in an unchanged, mounted container.
    // Detached element subtrees cannot be verified and must never be read.
    function simple(element: Element) {
      if (
        modalChanged ||
        element.childElementCount ||
        element.childNodes.length > 1 ||
        !element.isConnected
      )
        return false;
      for (let e: Element | null = element; e; e = e.parentElement)
        if (changed.has(e) || removed.has(e)) return false;
      return true;
    }
    const seen = new Set<Text>();
    for (const record of records) {
      const target = record.target;
      if (record.type === "characterData" && target instanceof Text) {
        const element = target.parentElement;
        if (!element?.closest(selector) || removed.has(target)) continue;
        if (seen.has(target) && record.oldValue && simple(element))
          capture(element, "text", record.oldValue);
        seen.add(target);
      }
      if (record.type !== "childList" || !(target instanceof Element)) continue;
      const live = target.closest(selector);
      for (const added of record.addedNodes) {
        if (added instanceof Element && added.matches("[role=alert i]") && added.isConnected)
          capture(added, "addition");
        else if (live && added.parentNode === target)
          capture(added, added instanceof Text ? "replacement" : "addition");
        else if (
          live &&
          added instanceof Text &&
          !added.parentNode &&
          removed.get(added) === target &&
          !modified.has(added) &&
          simple(target)
        )
          capture(target, "replacement", added.data);
      }
    }
    for (const text of seen) capture(text, "text");
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    characterDataOldValue: true,
    attributes: true,
    attributeFilter: [
      "style",
      "class",
      "hidden",
      "inert",
      "role",
      "open",
      "contenteditable",
      "aria-hidden",
      "aria-live",
      "aria-relevant",
      "aria-atomic",
      "aria-busy",
      "aria-modal",
    ],
  });
  return function drain(close: boolean): Batch {
    if (close) observer.disconnect();
    const messages: Message[] = [];
    if (!close) {
      for (const { source, region, text, priority } of queue) {
        const node = source.deref();
        const owner = region.deref();
        if (owner?.isConnected && !exposed(owner, owner)) continue;
        if (node?.isConnected && owner) {
          const element = elementOf(node);
          if (!element || element.closest(selector) !== owner || !exposed(element, owner)) continue;
          if (project(node, owner) === text) continue;
        }
        messages.push({ priority, text });
      }
    }
    queue = [];
    const result = { messages, overflow };
    overflow = false;
    return result;
  };
}

export class LiveCapture {
  private monitors = new Map<string, Monitor>();
  constructor(
    private page: WebContents,
    private limits: Set<string>,
  ) {}

  private async install({ id, session }: LiveFrame) {
    const { executionContextId } = await this.page.debugger.sendCommand(
      "Page.createIsolatedWorld",
      { frameId: id, worldName: "a11y-live" },
      session,
    );
    const { result } = await this.page.debugger.sendCommand(
      "Runtime.callFunctionOn",
      { executionContextId, functionDeclaration: watchLiveText.toString() },
      session,
    );
    if (!result?.objectId || result.type !== "function") throw Error("No live observer");
    return { objectId: result.objectId, session };
  }

  private async read({ objectId, session }: Monitor, close = false): Promise<Batch> {
    const { result } = await this.page.debugger.sendCommand(
      "Runtime.callFunctionOn",
      {
        objectId,
        functionDeclaration: "function(close) { return this(close); }",
        arguments: [{ value: close }],
        returnByValue: true,
      },
      session,
    );
    if (!result?.value?.messages) throw Error("Live observer unavailable");
    return result.value;
  }

  private async release(monitor: Monitor) {
    await this.read(monitor, true).catch(() => {});
    await this.page.debugger
      .sendCommand("Runtime.releaseObject", { objectId: monitor.objectId }, monitor.session)
      .catch(() => {});
  }

  async take(documents: LiveFrame[], snapshot: Snapshot, generation: number) {
    const items = new Set(snapshot.items.map((item) => item.id));
    const visible = new Map<string, LiveFrame>();
    for (const doc of documents) {
      if (doc.host && !items.has(`${generation}:${doc.host}`)) continue;
      visible.set(`${generation}:${doc.id}:${doc.loader}:${doc.session ?? ""}`, doc);
    }
    for (const [key, monitor] of this.monitors) {
      if (visible.has(key)) continue;
      this.monitors.delete(key);
      void this.release(monitor);
    }
    const events = await Promise.all(
      [...visible].map(async ([key, frame]) => {
        const monitor = this.monitors.get(key);
        try {
          if (!monitor) {
            this.monitors.set(key, await this.install(frame));
            return [];
          }
          const { messages, overflow } = await this.read(monitor);
          if (overflow) this.limits.add("live_capture_overflow");
          return messages;
        } catch {
          if (monitor) void this.release(monitor);
          this.monitors.delete(key);
          this.limits.add("live_capture_unavailable");
          return [];
        }
      }),
    );
    return events.flat();
  }
}
