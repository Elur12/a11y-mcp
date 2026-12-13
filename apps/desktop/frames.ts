import type { WebContents } from "electron";
import type { AXNode, Item } from "../../packages/chromium/ax.js";
import { tableAttributes } from "../../packages/chromium/tables.js";
import type { LiveFrame } from "./live.js";

type Frame = {
  id: string;
  parentId?: string;
  loaderId: string;
  url: string;
  unreachableUrl?: string;
};
type FrameTree = { frame: Frame; childFrames?: FrameTree[] };
type Document = {
  frame: Frame;
  session?: string;
  owner?: number;
  nodes: AXNode[];
};
const styleNames = [
  "font-weight",
  "font-style",
  "text-decoration-line",
  "font-family",
  "font-size",
  "color",
];
type Layout = {
  strings: string[];
  documents: {
    scrollOffsetX?: number;
    scrollOffsetY?: number;
    layout: { nodeIndex: number[]; styles: number[][]; bounds: number[][] };
    nodes: {
      backendNodeId: number[];
      nodeName: number[];
      parentIndex: number[];
      attributes: number[][];
    };
  }[];
};

const attributes = new Set([
  ...tableAttributes,
  "aria-live",
  "aria-busy",
  "aria-atomic",
  "aria-relevant",
  "aria-modal",
  "aria-posinset",
  "aria-setsize",
  "aria-current",
  "aria-haspopup",
  "aria-orientation",
  "aria-roledescription",
]);

// Retain only the attributes used by the reader. Do not copy field values or page markup.
function metadata(layout: Layout, width: number, height: number) {
  const values = new Map<number, Record<string, string>>();
  const { strings } = layout;
  for (const {
    nodes,
    layout: boxes,
    scrollOffsetX: x = 0,
    scrollOffsetY: y = 0,
  } of layout.documents) {
    const positions = new Map(boxes.nodeIndex.map((node, i) => [node, i]));
    for (let i = 0; i < nodes.backendNodeId.length; i++) {
      const backend = nodes.backendNodeId[i];
      if (!backend) continue;
      const list = nodes.attributes[i] ?? [];
      const attrs: Record<string, string> = Object.create(null);
      const at = positions.get(i);
      if (at !== undefined) {
        const [left = 0, top = 0, w = 0, h = 0] = boxes.bounds[at] ?? [];
        if (w > 0 && h > 0 && left < x + width && left + w > x && top < y + height && top + h > y)
          attrs["#visible"] = "true";
        if (w > 0 && h > 0) attrs["#bounds"] = [left, top, w, h].join(",");
        const style = boxes.styles[at] ?? [];
        for (const [offset, key] of styleNames.entries())
          attrs[`#${key}`] = strings[style[offset] ?? -1] ?? "";
      }
      if (strings[nodes.nodeName[i] ?? -1] === "TR") {
        const parent = nodes.parentIndex[i] ?? -1;
        if (["THEAD", "TBODY", "TFOOT"].includes(strings[nodes.nodeName[parent] ?? -1] ?? ""))
          attrs["#rowgroup"] = String(nodes.backendNodeId[parent]);
      }
      let inputType = "text";
      for (let j = 0; j < list.length; j += 2) {
        const key = strings[list[j] ?? -1];
        const value = strings[list[j + 1] ?? -1];
        if (key === "type" && value) inputType = value.toLowerCase();
        if (key && attributes.has(key) && value !== undefined) attrs[key] = value;
      }
      const tag = strings[nodes.nodeName[i] ?? -1];
      if (tag === "INPUT" && ["text", "search"].includes(inputType))
        attrs["#ordinaryText"] = "true";
      if (Object.keys(attrs).length) values.set(backend, attrs);
    }
  }
  return values;
}

const autoAttach = {
  autoAttach: true,
  flatten: true,
  waitForDebuggerOnStart: false,
  filter: [{ type: "iframe", exclude: false }, { exclude: true }],
};

export class FrameSource {
  navigationPending = false;
  private sessions = new Map<string, string>();
  private setup = new Set<Promise<void>>();
  private contexts = new Map<string, Promise<number>>();

  constructor(
    private page: WebContents,
    private limits: Set<string>,
    private viewport: () => number[],
  ) {
    // isLoadingMainFrame() stays true for pending images even after DOM ready.
    // Block actions while the document itself is being replaced.
    page.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.navigationPending = true;
    });
    const ready = () => {
      this.navigationPending = false;
    };
    page.on("dom-ready", ready);
    page.on("did-stop-loading", ready);
    page.debugger.on("message", (_event, method, params) => {
      if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") {
        const session = params.sessionId;
        this.sessions.set(params.targetInfo.targetId, session);
        const ready = Promise.all([
          this.send("Accessibility.enable", {}, session),
          this.send("Page.enable", {}, session),
          this.send("Target.setAutoAttach", autoAttach, session),
        ])
          .then(() => {})
          .catch(() => {
            this.limits.add("frame_setup_incomplete");
          })
          .finally(() => this.setup.delete(ready));
        this.setup.add(ready);
      }
      if (method === "Target.detachedFromTarget") {
        for (const [id, session] of this.sessions)
          if (session === params.sessionId) this.sessions.delete(id);
      }
      if (method === "Page.frameNavigated" || method === "Page.frameDetached")
        this.contexts.clear();
    });
  }

  private send(method: string, params: Record<string, unknown> = {}, session?: string) {
    return this.page.debugger.sendCommand(method, params, session);
  }

  async attach() {
    await this.send("Target.setAutoAttach", autoAttach).catch(() =>
      this.limits.add("frame_setup_incomplete"),
    );
  }

  // Local and out-of-process frames can reuse AX node ids. Include the document loader
  // so a child navigation also invalidates stale controls and rotor selections.
  async nodes(): Promise<{ nodes: AXNode[]; live: LiveFrame[] }> {
    await Promise.all([...this.setup]);
    const documents = new Map<string, Document>();
    const sessions = [undefined, ...this.sessions.values()];
    await Promise.all(
      sessions.map(async (session) => {
        try {
          const { frameTree } = await this.send("Page.getFrameTree", {}, session);
          const collect = ({ frame, childFrames }: FrameTree) => {
            if (
              this.sessions.get(frame.id) !== undefined &&
              this.sessions.get(frame.id) !== session
            )
              return;
            if (!frame.unreachableUrl && !frame.url.startsWith("chrome-error:"))
              documents.set(frame.id, { frame, session, nodes: [] });
            for (const child of childFrames ?? []) collect(child);
          };
          collect(frameTree);
        } catch (error) {
          if (!session) throw error;
        }
      }),
    );
    const layouts = new Map<string | undefined, Promise<ReturnType<typeof metadata>>>();
    const layout = (session?: string) => {
      let result = layouts.get(session);
      if (!result) {
        const [width = 0, height = 0] = this.viewport();
        result = this.send("DOMSnapshot.captureSnapshot", { computedStyles: styleNames }, session)
          .then((data) => metadata(data, width, height))
          .catch(() => {
            this.limits.add("metadata_unavailable");
            return new Map<number, Record<string, string>>();
          });
        layouts.set(session, result);
      }
      return result;
    };
    await Promise.all(
      [...documents.values()].map(async (doc) => {
        const { frame, session } = doc;
        const parent = documents.get(frame.parentId ?? "");
        if ((session || frame.parentId) && !parent) return;
        try {
          const [{ nodes }, attrs, owner] = await Promise.all([
            this.send("Accessibility.getFullAXTree", { frameId: frame.id }, session),
            layout(session),
            parent
              ? this.send("DOM.getFrameOwner", { frameId: frame.id }, parent.session)
              : undefined,
          ]);
          doc.owner = owner?.backendNodeId;
          const prefix = `${frame.id}:${frame.loaderId}:`;
          doc.nodes = (nodes as AXNode[]).map((node) => ({
            ...node,
            nodeId: prefix + node.nodeId,
            parentId: node.parentId ? prefix + node.parentId : undefined,
            childIds: node.childIds?.map((id) => prefix + id),
            sessionId: session,
            frameId: frame.id,
            attrs: node.backendDOMNodeId ? attrs.get(node.backendDOMNodeId) : undefined,
          }));
        } catch (error) {
          if (!parent) throw error;
        }
      }),
    );
    const main = [...documents.values()].find((doc) => !doc.session && !doc.frame.parentId);
    if (!main) return { nodes: [], live: [] };
    const live: LiveFrame[] = [{ id: main.frame.id, loader: main.frame.loaderId }];
    for (const doc of documents.values()) {
      if (doc === main || !doc.owner) continue;
      const parent = documents.get(doc.frame.parentId ?? "");
      const host = parent?.nodes.find((n) => n.backendDOMNodeId === doc.owner);
      const root = doc.nodes.find((n) => n.role?.value === "RootWebArea");
      if (!host || host.ignored || !root) continue;
      host.frameLoaded = true;
      // Chromium exposes loading on the child document, not its iframe host.
      host.frameBusy = root.properties?.some(
        (property) =>
          property.name === "busy" && (property.value.value === true || property.value.value === 1),
      );
      live.push({
        id: doc.frame.id,
        loader: doc.frame.loaderId,
        session: doc.session,
        host: host.nodeId,
      });
      host.childIds = root.childIds ?? [];
      if (!host.name?.value && root.name?.value) host.name = root.name;
      for (const node of doc.nodes) if (node.parentId === root.nodeId) node.parentId = host.nodeId;
    }
    const result = [...main.nodes];
    for (const doc of documents.values()) {
      if (doc !== main && doc.owner)
        for (const node of doc.nodes) if (node.role?.value !== "RootWebArea") result.push(node);
    }
    return { nodes: result, live };
  }

  // Resolve only the expected AX backend, including shadow roots and nested frames.
  // The expression is fixed and its builtins belong to an isolated execution world.
  async matchesFocus(target: Item, ordinaryText: boolean) {
    const { frameId, sessionId, backend } = target;
    if (!frameId || !backend) return false;
    let objectId: string | undefined;
    try {
      let context = this.contexts.get(frameId);
      if (!context) {
        context = this.send(
          "Page.createIsolatedWorld",
          { frameId, worldName: "a11y-reader-focus" },
          sessionId,
        ).then((r) => r.executionContextId as number);
        this.contexts.set(frameId, context);
      }
      const { object } = await this.send(
        "DOM.resolveNode",
        { backendNodeId: backend, executionContextId: await context },
        sessionId,
      );
      objectId = object.objectId;
      if (!objectId) return false;
      const { result } = await this.send(
        "Runtime.callFunctionOn",
        {
          objectId,
          returnByValue: true,
          arguments: [{ value: ordinaryText }],
          functionDeclaration: `function(ordinary) {
          if (!this.matches(':focus') || !this.ownerDocument.hasFocus() || this.matches(':disabled') || this.closest('[inert]')) return false;
          if (!ordinary) return true;
          if (this instanceof HTMLElement && this.hasAttribute("contenteditable") &&
            this.isContentEditable && !this.parentElement?.isContentEditable &&
            !(this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement)) return true;
          return !this.readOnly && (this instanceof HTMLTextAreaElement ||
            (this instanceof HTMLInputElement && ['text','search'].includes(this.type)));
        }`,
        },
        sessionId,
      );
      return result.value === true;
    } catch {
      this.contexts.delete(frameId);
      return false;
    } finally {
      if (objectId)
        await this.send("Runtime.releaseObject", { objectId }, sessionId).catch(() => {});
    }
  }
}
