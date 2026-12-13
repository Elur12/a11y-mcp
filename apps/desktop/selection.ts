import type { BrowserWindow } from "electron";
import type { Item } from "../../packages/chromium/ax.js";

type Mark = { anchor: Item; extent?: Item; context: number };

// Fixed function executed on the resolved anchor inside Chromium's isolated
// world. Only a grapheme count or an error code may leave the renderer.
function selectText(
  this: Text,
  action: string,
  end: Text,
  prior: Text | null,
  anchorName: string,
  endName: string,
  priorName: string | undefined,
) {
  const selection = window.getSelection();
  if (!selection || document.designMode === "on") return "unsupported_action";
  const excluded =
    "input,textarea,select,iframe,object,embed,script,style,template,noscript,[hidden],[inert],[aria-hidden=true i],[contenteditable],[role=textbox i],[role=searchbox i]";
  // Blink can report a focused field's selection through window.getSelection().
  if (document.activeElement?.closest(excluded)) return "unsupported_action";
  const sameText = (node: Text, name: string) => {
    const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
    return (
      node instanceof Text &&
      node.getRootNode() === document &&
      normalize(node.data) === normalize(name)
    );
  };
  if (!sameText(this, anchorName) || !sameText(end, endName)) return "selection_lost";
  const reverse = (other: Text) =>
    !!(this.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING);
  const matches = (extent: Text | null) => {
    const backwards = extent && reverse(extent);
    return (
      selection.rangeCount === 1 &&
      selection.anchorNode === this &&
      selection.anchorOffset === (backwards ? this.length : 0) &&
      selection.focusNode === (extent ?? this) &&
      selection.focusOffset === (extent && !backwards ? extent.length : 0)
    );
  };
  if (action !== "selection.start" && action !== "selection.item") {
    if ((prior && !sameText(prior, priorName ?? "")) || !matches(prior)) return "selection_lost";
    if (action === "selection.clear") {
      selection.removeAllRanges();
      return selection.rangeCount === 0 ? 0 : "selection_lost";
    }
  }

  // Check intermediate nodes too. A DOM range can cross a hidden subtree,
  // password field, editor or another frame absent from virtual reading order.
  const seen = new Set<Element>();
  function safe(node: Node) {
    for (
      let element = node instanceof Element ? node : node.parentElement;
      element && !seen.has(element);
      element = element.parentElement
    ) {
      if (element.matches(excluded) || element.shadowRoot) return false;
      const style = getComputedStyle(element);
      if (
        style.display === "none" ||
        style.visibility !== "visible" ||
        style.contentVisibility === "hidden" ||
        style.opacity === "0" ||
        style.userSelect === "none" ||
        style.getPropertyValue("-webkit-text-security") !== "none"
      )
        return false;
      seen.add(element);
    }
    if (node instanceof Text && node.data.trim()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0);
    }
    return true;
  }
  const backwards = reverse(end);
  const first = backwards ? end : this;
  const last = backwards ? this : end;
  const walker = document.createTreeWalker(
    document,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  walker.currentNode = first;
  for (;;) {
    if (!safe(walker.currentNode)) return "unsupported_action";
    if (walker.currentNode === last) break;
    if (!walker.nextNode()) return "selection_lost";
  }

  if (action === "selection.start") selection.collapse(this, 0);
  else if (action !== "selection.status")
    selection.setBaseAndExtent(this, backwards ? this.length : 0, end, backwards ? 0 : end.length);
  const extent = action === "selection.start" ? null : action === "selection.status" ? prior : end;
  if (!matches(extent)) return "selection_lost";
  let count = 0;
  for (const _ of new Intl.Segmenter("ru", { granularity: "grapheme" }).segment(
    selection.toString(),
  ))
    count++;
  return count;
}

function silent(result: string) {
  return { result, speech: [] as string[] };
}

export class PageSelection {
  private mark?: Mark;
  constructor(private win: BrowserWindow) {}

  async perform(command: string, target: Item) {
    const start = command === "selection.start" || command === "selection.item";
    const extend = command === "selection.extend";
    if (!start && !extend && command !== "selection.status" && command !== "selection.clear")
      return silent("unsupported_command");
    if ((start || extend) && (target.role !== "StaticText" || !target.backend))
      return silent("unsupported_action");
    const prior = start ? undefined : this.mark;
    if (!start && !prior) return silent("not_found");
    const anchor = prior?.anchor ?? target;
    const end = extend ? target : (prior?.extent ?? anchor);
    if (
      !target.frameId ||
      anchor.frameId !== target.frameId ||
      anchor.sessionId !== target.sessionId
    )
      return silent("unsupported_action");
    const page = this.win.webContents;
    const send = (method: string, params: Record<string, unknown>) =>
      page.debugger.sendCommand(method, params, target.sessionId);
    const objectGroup = "a11y-selection";
    try {
      const context: number =
        prior?.context ??
        (
          await send("Page.createIsolatedWorld", {
            frameId: target.frameId,
            worldName: "a11y-selection",
          })
        ).executionContextId;
      // Resolve both ends again at every step. Never reuse a previous node handle
      // or find an element by name when a page replaces a matching passage.
      const resolve = async (item: Item) => {
        const { object } = await send("DOM.resolveNode", {
          backendNodeId: item.backend,
          executionContextId: context,
          objectGroup,
        });
        if (!object?.objectId) throw Error("Missing text node");
        return object.objectId as string;
      };
      const objectId = await resolve(anchor);
      const endId = end === anchor ? objectId : await resolve(end);
      const previousId = prior?.extent
        ? prior.extent === end
          ? endId
          : await resolve(prior.extent)
        : undefined;
      if (page.isLoadingMainFrame()) return silent("selection_lost");
      const { result } = await send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: selectText.toString(),
        returnByValue: true,
        arguments: [
          { value: command },
          { objectId: endId },
          previousId ? { objectId: previousId } : { value: null },
          { value: anchor.name },
          { value: end.name },
          { value: prior?.extent?.name ?? "" },
        ],
      });
      const size = result?.value;
      if (size === "unsupported_action") return silent(size);
      if (!Number.isSafeInteger(size) || size < 0) throw Error("Selection changed");
      if (command === "selection.clear") {
        this.mark = undefined;
        return { result: "cleared", speech: ["Выделение снято"] };
      }
      if (start || extend)
        this.mark = { anchor, extent: command === "selection.start" ? undefined : end, context };
      if (command === "selection.start") return { result: "marked", speech: ["Начало выделения"] };
      return {
        result: command === "selection.status" ? "read" : "selected",
        speech: [`Выделено символов ${size}`],
      };
    } catch {
      this.mark = undefined;
      return silent("selection_lost");
    } finally {
      await send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => {});
    }
  }
}
