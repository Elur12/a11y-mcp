import type { BrowserWindow } from "electron";
import type { Item } from "../../packages/chromium/ax.js";
import { editorKeys } from "../../packages/commands/edit.js";
import type { Operation } from "../../packages/commands/index.js";
import { sameItem } from "../../packages/reader/items.js";

type Position = {
  line: number;
  column: number;
  selected: number;
  multiline: boolean;
  changed: boolean;
};
type Guard = "whole" | "backward" | "forward" | null;

// Runs in a named isolated world. The node comes from the current AX snapshot.
// No user source code, selectors or field text cross this boundary.
function monitorField(this: HTMLElement, guard: Guard) {
  const field = this;
  const control =
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field : null;
  // Both the document selection and Blink's proposed edit have to stay
  // in one editable run. Checking the endpoints alone misses whole mentions.
  function safeRange(range: AbstractRange, inserts: HTMLElement[]) {
    if (!field.contains(range.startContainer) || !field.contains(range.endContainer)) return false;
    if (!inserts.length) return true;
    try {
      const live = document.createRange();
      live.setStart(range.startContainer, range.startOffset);
      live.setEnd(range.endContainer, range.endOffset);
      if (live.collapsed !== range.collapsed) return false;
      return !inserts.some(
        (insert) =>
          insert.contains(range.startContainer) ||
          insert.contains(range.endContainer) ||
          live.intersectsNode(insert),
      );
    } catch {
      // The page can rewrite a StaticRange's nodes during beforeinput.
      return false;
    }
  }
  // Editors often remove a mention on keydown, before any beforeinput
  // event. Do not send a destructive key at the edge of such an insert.
  function protectedAction(range: Range, inserts: HTMLElement[]) {
    if (!guard || !inserts.length) return false;
    if (guard === "whole") return true;
    if (!range.collapsed) return false;
    const backward = guard === "backward";
    const adjacent = backward
      ? inserts.findLast((insert) => range.comparePoint(insert, 0) < 0)
      : inserts.find((insert) => range.comparePoint(insert, 0) > 0);
    if (!adjacent) return false;
    const gap = range.cloneRange();
    if (backward) gap.setStartAfter(adjacent);
    else gap.setEndBefore(adjacent);
    return gap.toString().length === 0;
  }
  function richHost() {
    const selection = document.getSelection();
    if (
      !field.isContentEditable ||
      !field.hasAttribute("contenteditable") ||
      field.parentElement?.isContentEditable ||
      document.designMode === "on" ||
      field !== document.activeElement ||
      field.shadowRoot ||
      !selection ||
      selection.rangeCount !== 1
    )
      return null;
    const inserts: HTMLElement[] = [];
    for (const element of field.querySelectorAll("*")) {
      if (
        !(element instanceof HTMLElement) ||
        element.shadowRoot ||
        element.matches(
          "input,textarea,select,button,iframe,object,embed,script,style,template,[hidden],[inert],[tabindex],[role=textbox i],[role=searchbox i],[role=combobox i],[aria-hidden=true i],[aria-disabled=true i],[aria-readonly=true i]",
        )
      )
        return null;
      if (element.isContentEditable !== element.parentElement?.isContentEditable) {
        // A nested editing host is a different target. Only explicit,
        // non-editable islands are safe to navigate around.
        if (element.contentEditable !== "false") return null;
        inserts.push(element);
      }
      const style = getComputedStyle(element);
      if (
        style.display === "none" ||
        style.visibility !== "visible" ||
        style.contentVisibility === "hidden" ||
        style.opacity === "0" ||
        style.getPropertyValue("-webkit-text-security") !== "none"
      )
        return null;
    }
    return { selection, inserts };
  }
  const focused = () =>
    field.isConnected &&
    field.matches(":focus") &&
    document.hasFocus() &&
    !field.matches(":disabled") &&
    !field.closest(
      "[hidden],[inert],[aria-hidden=true i],[aria-readonly=true i],[aria-disabled=true i]",
    ) &&
    field.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true,
    }) &&
    getComputedStyle(field).getPropertyValue("-webkit-text-security") === "none" &&
    (!control ||
      (!control.readOnly &&
        (control instanceof HTMLTextAreaElement || ["text", "search"].includes(control.type))));
  if (!focused()) return null;

  // Native undo/redo history is shared by the document. Blink can deliver
  // beforeinput to a previously edited field even when a different one has focus.
  let blocked = false;
  let pending: InputEvent | undefined;
  let changed = false;
  let saved: { range: Range; backward: boolean } | undefined;
  // A custom editor can cancel the browser default and update its own
  // nodes without firing a trusted input. Observe activity, never text.
  const observer = control
    ? null
    : new MutationObserver(() => {
        changed = true;
      });
  observer?.observe(field, { childList: true, subtree: true, characterData: true });
  function block(event: InputEvent) {
    blocked = true;
    event.preventDefault();
  }
  // A beforeinput handler can redirect insertion by moving focus. Cancel
  // the in-flight default while its event is still being dispatched.
  function blur() {
    if (pending?.eventPhase) block(pending);
  }
  function before(event: InputEvent) {
    if (!event.isTrusted || event.defaultPrevented) return;
    pending = event;
    if (!focused() || event.composedPath()[0] !== field) return block(event);
    if (control) return;
    const host = richHost();
    const ranges = event.getTargetRanges();
    if (
      !host ||
      !safeRange(host.selection.getRangeAt(0), host.inserts) ||
      ranges.some((range) => !safeRange(range, host.inserts)) ||
      (host.inserts.length &&
        (event.inputType.startsWith("history") ||
          (event.inputType.startsWith("delete") && !ranges.some((range) => !range.collapsed))))
    )
      block(event);
  }
  function input(event: Event) {
    if (event.isTrusted && event.composedPath()[0] === field) changed = true;
  }
  function close() {
    window.removeEventListener("beforeinput", before, true);
    window.removeEventListener("beforeinput", before);
    field.removeEventListener("beforeinput", before);
    field.removeEventListener("blur", blur);
    window.removeEventListener("input", input, true);
    observer?.disconnect();
    window.clearTimeout(timer);
  }
  window.addEventListener("beforeinput", before, true);
  window.addEventListener("beforeinput", before);
  field.addEventListener("beforeinput", before);
  field.addEventListener("blur", blur);
  window.addEventListener("input", input, true);
  const timer = window.setTimeout(close, 5000);
  const segmenter = new Intl.Segmenter("ru", { granularity: "grapheme" });
  const count = (text: string) => {
    let n = 0;
    for (const _ of segmenter.segment(text)) n++;
    return n;
  };
  // Range.toString() drops BR and block boundaries. Walk up to the active
  // endpoint without moving the caret or rewriting the site's markup.
  function richPrefix(selection: Selection) {
    let prefix = "";
    const block = (node: Node) =>
      node instanceof HTMLElement &&
      ["block", "list-item"].includes(getComputedStyle(node).display);
    const visit = (node: Node): boolean => {
      const at = node === selection.focusNode;
      if (node instanceof HTMLElement && node.contentEditable === "false") prefix += "\uFFFC";
      else if (node instanceof Text)
        prefix += at ? node.data.slice(0, selection.focusOffset) : node.data;
      else if (node instanceof HTMLBRElement && node.nextSibling) prefix += "\n";
      else {
        let index = 0;
        for (const child of node.childNodes) {
          if (at && index++ === selection.focusOffset) return true;
          if (child.previousSibling && (block(child) || block(child.previousSibling)))
            prefix += "\n";
          if (visit(child)) return true;
        }
      }
      return at;
    };
    visit(field);
    return prefix;
  }
  return {
    close,
    position(): Position | null | "blocked" {
      if (!focused()) return blocked ? "blocked" : null;
      let prefix: string;
      let selected: number;
      if (control) {
        if (blocked) return "blocked";
        const { selectionStart: start, selectionEnd: end, selectionDirection, value } = control;
        if (start === null || end === null) return null;
        prefix = value.slice(0, selectionDirection === "backward" ? start : end);
        selected = count(value.slice(start, end));
      } else {
        const host = richHost();
        if (!host) return "blocked";
        const { selection, inserts } = host;
        const range = selection.getRangeAt(0);
        if (!safeRange(range, inserts)) {
          // A native Shift movement can cross a chip. Roll back the
          // selection only while the original range is still safe.
          if (saved && !changed && safeRange(saved.range, inserts)) {
            const { startContainer, startOffset, endContainer, endOffset } = saved.range;
            if (saved.backward)
              selection.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset);
            else selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
          }
          return "blocked";
        }
        if (blocked || (!saved && protectedAction(range, inserts))) return "blocked";
        saved = { range: range.cloneRange(), backward: selection.direction === "backward" };
        prefix = richPrefix(selection);
        selected = count(selection.toString());
      }
      return {
        line: prefix.split("\n").length,
        column: count(prefix.slice(prefix.lastIndexOf("\n") + 1)) + 1,
        selected,
        multiline: !(field instanceof HTMLInputElement),
        changed,
      };
    },
  };
}

function guardFor(command: string): Guard {
  if (["edit.selectAll", "edit.undo", "edit.redo"].includes(command)) return "whole";
  if (["edit.deleteBackward", "edit.deleteWordBackward"].includes(command)) return "backward";
  if (["edit.deleteForward", "edit.deleteWordForward"].includes(command)) return "forward";
  return null;
}

function silent(result: string) {
  return { result, speech: [] as string[] };
}
function report(result: string, at: Position, mode?: boolean) {
  const prefix = mode === undefined ? "" : mode ? "Выделение включено. " : "Выделение выключено. ";
  return {
    result,
    speech: [`${prefix}Строка ${at.line}, столбец ${at.column}, выделено ${at.selected}`],
  };
}

export class Editor {
  private tracking?: Item;
  constructor(
    private win: BrowserWindow,
    private fixtures: Record<string, string>,
  ) {}

  reset() {
    this.tracking = undefined;
  }

  async perform({ command, params }: Operation, target: Item) {
    if (
      !target.backend ||
      target.disabled ||
      !["textbox", "searchbox", "combobox"].includes(target.role)
    )
      return silent("unsupported_action");
    if (!sameItem(this.tracking, target)) this.tracking = undefined;
    const key = editorKeys.get(command);
    const type = command === "keyboard.typeFixture";
    const fixture = type || command === "edit.replaceFixture";
    if (!key && !fixture && command !== "edit.position" && command !== "edit.selection.toggle")
      return silent("unsupported_command");
    if (fixture && (!params.key || !Object.hasOwn(this.fixtures, params.key)))
      return silent("permission_denied");
    const page = this.win.webContents;
    const send = (method: string, params: Record<string, unknown> = {}) =>
      page.debugger.sendCommand(method, params, target.sessionId);
    const objectGroup = "a11y-editor";
    let monitor: string | undefined;
    let dispatched = false;
    try {
      const frameId = target.frameId ?? (await send("Page.getFrameTree")).frameTree.frame.id;
      const { executionContextId } = await send("Page.createIsolatedWorld", {
        frameId,
        worldName: "a11y-editor",
      });
      const { object } = await send("DOM.resolveNode", {
        backendNodeId: target.backend,
        executionContextId,
        objectGroup,
      });
      const { result } = await send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: monitorField.toString(),
        arguments: [{ value: guardFor(command) }],
        objectGroup,
      });
      monitor = result?.objectId;
      if (!monitor) return silent("focus_unavailable");
      const position = async (): Promise<Position | null | "blocked"> => {
        const { result } = await send("Runtime.callFunctionOn", {
          objectId: monitor,
          functionDeclaration: "function() { return this.position(); }",
          returnByValue: true,
        });
        return result?.value ?? null;
      };
      const initial = await position();
      if (!initial || initial === "blocked" || page.isLoadingMainFrame())
        return silent("focus_unavailable");
      if (command === "edit.position") return report("read", initial);
      if (command === "edit.selection.toggle") {
        this.tracking = this.tracking ? undefined : target;
        return report(this.tracking ? "enabled" : "disabled", initial, !!this.tracking);
      }
      if (command === "edit.lineBreak" && !initial.multiline) return silent("unsupported_action");
      if (command === "edit.replaceFixture" && !initial.selected) return silent("not_found");
      dispatched = true;
      if (fixture && params.key) {
        await send("Input.insertText", { text: this.fixtures[params.key] });
      } else if (key) {
        const extend = !!(key.extend && this.tracking);
        const code = key.key.length === 1 ? `Key${key.key.toUpperCase()}` : key.key;
        const fields = { key: key.key, code, modifiers: key.modifiers | (extend ? 8 : 0) };
        await send("Input.dispatchKeyEvent", {
          ...fields,
          type: "rawKeyDown",
          commands: [extend ? key.extend : key.native],
        });
        await send("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
      }
      const after = await position();
      if (fixture || key?.changesText) this.reset();
      if (after === "blocked") return silent("focus_unavailable");
      if (!after || type) return silent("sent");
      if (fixture || key?.changesText) {
        return report(after.changed ? "sent" : "unchanged", after);
      }
      const stationary =
        initial.line === after.line &&
        initial.column === after.column &&
        initial.selected === after.selected;
      return report(stationary ? "end_of_group" : after.selected ? "selected" : "moved", after);
    } catch {
      return silent(dispatched ? "input_uncertain" : "focus_unavailable");
    } finally {
      if (monitor)
        await send("Runtime.callFunctionOn", {
          objectId: monitor,
          functionDeclaration: "function() { this.close(); }",
        }).catch(() => {});
      await send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => {});
    }
  }
}
