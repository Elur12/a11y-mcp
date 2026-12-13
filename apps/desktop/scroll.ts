import type { BrowserWindow } from "electron";
import type { AXNode, Item } from "../../packages/chromium/ax.js";
import { scrollCommands } from "../../packages/commands/scroll.js";

// Serialized into a fixed isolated world. No offsets, selectors or script come from the client.
function scrollNearest(this: Node, command: string) {
  if (!this.isConnected || this.ownerDocument !== document) return "unsupported_action";
  function parent(node: Node) {
    if ((node instanceof Element || node instanceof Text) && node.assignedSlot)
      return node.assignedSlot;
    const root = node.getRootNode();
    return node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }

  const viewport = document.scrollingElement;
  const start = this instanceof Element ? this : parent(this);
  let area: Element | undefined;
  for (let node = start; node; node = parent(node)) {
    if (
      node.matches("input,textarea,select,[inert],[hidden],[aria-hidden=true i]") ||
      (node instanceof HTMLElement && node.isContentEditable)
    )
      return "unsupported_action";
    if (area) continue;

    const overflow = getComputedStyle(node).overflowY;
    if (node === viewport) {
      // When the root allows overflow, body overflow may instead control the viewport.
      const effective =
        overflow === "visible" && document.body
          ? getComputedStyle(document.body).overflowY
          : overflow;
      if (effective === "hidden" || effective === "clip") return "unsupported_action";
      area = node;
    } else if (
      (overflow === "auto" || overflow === "scroll") &&
      node.clientHeight > 0 &&
      node.scrollHeight > node.clientHeight
    ) {
      area = node;
    } else if (node.matches("dialog:modal,[aria-modal=true i]")) {
      // Never scroll the page behind a modal.
      return "end_of_group";
    }
  }
  if (!area?.clientHeight) return "unsupported_action";
  const before = area.scrollTop;
  // Let Chromium clamp to the actual range, including negative positions in reversed lists.
  const top =
    command === "scroll.start"
      ? -area.scrollHeight
      : command === "scroll.end"
        ? area.scrollHeight
        : before + (command === "scroll.pageUp" ? -area.clientHeight : area.clientHeight);
  area.scrollTo({ top, behavior: "instant" });
  return area.scrollTop === before ? "end_of_group" : "moved";
}

export async function scrollPage(
  win: BrowserWindow,
  command: string,
  target: Item,
): Promise<string> {
  if (!scrollCommands.some((entry) => entry.id === command)) return "unsupported_command";
  const { backend: backendNodeId, frameId, sessionId } = target;
  if (!backendNodeId || !frameId) return "unsupported_action";
  const page = win.webContents;
  const send = (method: string, params: Record<string, unknown>) =>
    page.debugger.sendCommand(method, params, sessionId);
  const objectGroup = "a11y-scroll";
  let dispatched = false;
  try {
    const { executionContextId } = await send("Page.createIsolatedWorld", {
      frameId,
      worldName: objectGroup,
    });
    const { object } = await send("DOM.resolveNode", {
      backendNodeId,
      executionContextId,
      objectGroup,
    });
    if (!object?.objectId) return "unsupported_action";

    // A virtual list can remove or repurpose the backend between snapshot and dispatch.
    const { nodes }: { nodes: AXNode[] } = await send("Accessibility.getPartialAXTree", {
      backendNodeId,
      fetchRelatives: false,
    });
    const node = nodes.find((item) => item.backendDOMNodeId === backendNodeId);
    if (
      !node ||
      node.ignored ||
      !target.id.endsWith(`:${node.nodeId}`) ||
      node.role?.value !== target.role ||
      (target.name && String(node.name?.value ?? "").trim() !== target.name)
    )
      return "unsupported_action";

    dispatched = true;
    const { result } = await send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: scrollNearest.toString(),
      arguments: [{ value: command }],
      returnByValue: true,
    });
    return ["moved", "end_of_group", "unsupported_action"].includes(result?.value)
      ? result.value
      : "input_uncertain";
  } catch {
    return dispatched ? "input_uncertain" : "unsupported_action";
  } finally {
    await send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => undefined);
  }
}
