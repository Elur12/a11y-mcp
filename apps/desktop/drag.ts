import type { BrowserWindow } from "electron";
import type { AXNode, Item } from "../../packages/chromium/ax.js";

type Gesture = "drag.mark" | "drag.drop" | "drag.before" | "drag.after";

// Serialized into a fixed isolated world. Only a command and resolved node references enter it.
function dispatchDrag(this: HTMLElement, command: Gesture, target: HTMLElement | null) {
  const fields =
    "input,textarea,select,option,[contenteditable],[role=textbox i],[role=searchbox i],[role=combobox i],[role=spinbutton i]";
  const blocked = `${fields},:disabled,[inert],[hidden],[aria-hidden=true i],[aria-disabled=true i]`;
  const directional = command === "drag.before" || command === "drag.after";
  const table = "table,[role=table i],[role=grid i],[role=treegrid i]";

  function point(node: HTMLElement) {
    if (
      !(node instanceof HTMLElement) ||
      node.ownerDocument !== document ||
      !node.isConnected ||
      node.isContentEditable ||
      node.closest(blocked) ||
      node.querySelector(fields) ||
      !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return null;
    const bounds = node.getBoundingClientRect();
    const left = Math.max(0, bounds.left);
    const right = Math.min(innerWidth, bounds.right);
    const top = Math.max(0, bounds.top);
    const bottom = Math.min(innerHeight, bounds.bottom);
    if (left >= right || top >= bottom) return null;
    let clientX = (left + right) / 2;
    if (directional && node === target) {
      const start = (command === "drag.before") !== (getComputedStyle(node).direction === "rtl");
      clientX = bounds.left + bounds.width * (start ? 0.25 : 0.75);
      if (clientX < left || clientX >= right) return null;
    }
    const clientY = (top + bottom) / 2;
    return node.contains(document.elementFromPoint(clientX, clientY)) ? { clientX, clientY } : null;
  }
  const draggable = () =>
    this instanceof HTMLElement &&
    this.getAttribute("draggable")?.toLowerCase() === "true" &&
    this.draggable &&
    point(this);
  if (!draggable()) return command === "drag.mark" ? "unsupported_action" : "drag_source_lost";
  if (command === "drag.mark") return "marked";
  if (!target || this.contains(target)) return "unsupported_action";
  const owner = directional ? this.closest(table) : null;
  const transfer = new DataTransfer();
  const ready = () =>
    !transfer.files.length &&
    draggable() &&
    point(target) &&
    (!directional || (owner && this.closest(table) === owner && target.closest(table) === owner));
  if (!ready()) return "unsupported_action";

  function fire(node: HTMLElement, type: string) {
    return node.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        composed: true,
        cancelable: type !== "dragend" && type !== "dragleave",
        dataTransfer: transfer,
        view: window,
        ...point(node),
      }),
    );
  }

  if (!fire(this, "dragstart")) return "drag_rejected";
  let entered = false;
  let dropped = false;
  try {
    // Page handlers may disconnect, hide or disable either endpoint between events.
    if (!ready() || !fire(this, "drag") || !ready()) return "drag_rejected";
    entered = true;
    fire(target, "dragenter");
    // An HTML drop requires the target to cancel dragover.
    if (!ready() || fire(target, "dragover") || !ready()) return "drag_rejected";
    fire(target, "drop");
    dropped = true;
    return "sent";
  } finally {
    if (transfer.files.length) transfer.items.clear();
    if (entered && !dropped) fire(target, "dragleave");
    fire(this, "dragend");
  }
}

function reply(result: string) {
  return { result, speech: [] as string[] };
}

export class PageDrag {
  private marked?: Item;

  constructor(private win: BrowserWindow) {}

  reset() {
    this.marked = undefined;
  }

  async perform(command: string, target: Item) {
    const marked = this.marked;
    this.reset();
    if (command === "drag.cancel") return reply(marked ? "cancelled" : "not_marked");
    if (!["drag.mark", "drag.drop", "drag.before", "drag.after"].includes(command))
      return reply("unsupported_command");
    const mark = command === "drag.mark";
    const source = mark ? target : marked;
    if (!source) return reply("not_marked");
    const documentOf = (item: Item) => item.id.slice(0, item.id.lastIndexOf(":"));
    if (
      source.frameId !== target.frameId ||
      source.sessionId !== target.sessionId ||
      documentOf(source) !== documentOf(target)
    )
      return reply("drag_source_lost");
    if (
      !target.frameId ||
      !target.backend ||
      target.disabled ||
      (!mark && source.backend === target.backend) ||
      ((command === "drag.before" || command === "drag.after") &&
        (source.role !== "columnheader" || target.role !== "columnheader"))
    )
      return reply("unsupported_action");

    const page = this.win.webContents;
    const send = (method: string, params: Record<string, unknown>) =>
      page.debugger.sendCommand(method, params, target.sessionId);
    const objectGroup = "a11y-drag";
    let failure = mark ? "unsupported_action" : "drag_source_lost";
    try {
      const { executionContextId } = await send("Page.createIsolatedWorld", {
        frameId: target.frameId,
        worldName: objectGroup,
      });
      const resolve = async (item: Item): Promise<string | undefined> => {
        const backendNodeId = item.backend;
        const { nodes }: { nodes: AXNode[] } = await send("Accessibility.getPartialAXTree", {
          backendNodeId,
          fetchRelatives: false,
        });
        const node = nodes.find((n) => n.backendDOMNodeId === backendNodeId);
        if (
          !node ||
          node.ignored ||
          !item.id.endsWith(`:${node.nodeId}`) ||
          node.role?.value !== item.role ||
          String(node.name?.value ?? "").trim() !== item.name ||
          node.properties?.some((p) => p.name === "disabled" && p.value.value === true)
        )
          return;
        const { object } = await send("DOM.resolveNode", {
          backendNodeId,
          executionContextId,
          objectGroup,
        });
        return object?.objectId;
      };
      const objectId = await resolve(source);
      if (!objectId) return reply(failure);
      failure = "unsupported_action";
      const destination = mark ? undefined : await resolve(target);
      if ((!mark && !destination) || page.isLoadingMainFrame()) return reply(failure);
      if (!mark) failure = "input_uncertain";
      const { result } = await send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: dispatchDrag.toString(),
        arguments: [{ value: command }, destination ? { objectId: destination } : { value: null }],
        returnByValue: true,
      });
      const allowed = mark
        ? ["marked", "unsupported_action"]
        : ["sent", "drag_rejected", "drag_source_lost", "unsupported_action"];
      if (!allowed.includes(result?.value)) return reply(failure);
      if (result.value === "marked") this.marked = target;
      return reply(result.value);
    } catch {
      return reply(failure);
    } finally {
      await send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => undefined);
    }
  }
}
