import { describe, expect, it } from "vitest";
import { type AXNode, snapshot } from "../../packages/chromium/ax.js";

function node(nodeId: string, role: string, name = "", childIds: string[] = []): AXNode {
  return { nodeId, role: { value: role }, name: { value: name }, childIds };
}

function property(name: string, value: unknown) {
  return { name, value: { value } };
}

function root(...children: string[]): AXNode {
  return {
    ...node("root", "RootWebArea", "Site", children),
    properties: [property("focused", true)],
  };
}

describe("Chromium AX projection", () => {
  it("scopes nested modals to their own documents and drops the background frame's alerts", () => {
    const modal = (id: string, children: string[], frameId?: string) => ({
      ...node(id, "dialog", id, children),
      properties: [property("modal", true)],
      frameId,
    });
    const frame = (id: string) => ({ ...node(id, "Iframe", id, [`${id}main`]), frameLoaded: true });
    const contents = (frameId: string) => [
      { ...node(`${frameId}main`, "main", "hidden", [`${frameId}dialog`]), frameId },
      modal(`${frameId}dialog`, [`${frameId}alert`], frameId),
      { ...node(`${frameId}alert`, "alert", `${frameId} update`), frameId },
    ];
    const tree = snapshot(
      [
        root("behind", "outer"),
        frame("behind"),
        ...contents("behind"),
        modal("outer", ["inside"]),
        frame("inside"),
        ...contents("inside"),
      ],
      1,
    );
    expect(tree.items.map((item) => item.name)).toEqual(["outer", "inside", "insidedialog"]);
    expect(tree.items.at(-1)?.parent).toBe("1:inside");
    expect([...tree.live.values()]).toEqual(["inside update"]);
  });

  it("excludes field-derived names and hints from alerts and reading in the same frame", () => {
    const ref = (name: string) => ({ name, value: { relatedNodes: [{ backendDOMNodeId: 7 }] } });
    const tree = snapshot(
      [
        root("field", "alert", "hint", "frame"),
        { ...node("field", "textbox", "City"), backendDOMNodeId: 7 },
        { ...node("alert", "alert", "private"), properties: [ref("labelledby")] },
        {
          ...node("hint", "button", "Details"),
          description: { value: "private" },
          properties: [ref("describedby")],
        },
        { ...node("frame", "Iframe", "Map", ["button"]), frameLoaded: true },
        { ...node("button", "button", "Safe"), frameId: "child", properties: [ref("labelledby")] },
      ],
      1,
    );
    expect(tree.items.map((item) => item.name)).toEqual(["City", "Details", "Map", "Safe"]);
    expect(tree.items[1]?.description).toBe("");
    expect(tree.live.size).toBe(0);
  });

  it("keeps group ancestry across transparent wrappers in flat reading order", () => {
    const tree = snapshot(
      [
        root("main"),
        node("main", "main", "", ["article", "empty"]),
        node("article", "article", "News", ["box"]),
        node("box", "generic", "", ["group"]),
        node("group", "group", "Highlights", ["ignored", "quote"]),
        { ...node("ignored", "none", "", ["list"]), ignored: true },
        node("list", "list", "", ["item"]),
        node("item", "listitem", "", ["photo"]),
        node("photo", "image", "Lake"),
        node("quote", "blockquote", "", ["message"]),
        node("message", "StaticText", "Enjoy!"),
        node("empty", "navigation", "Empty"),
      ],
      7,
    );
    expect(tree.items.map(({ id, parent, container }) => [id, parent, !!container])).toEqual([
      ["7:main", undefined, true],
      ["7:article", "7:main", true],
      ["7:group", "7:article", true],
      ["7:list", "7:group", true],
      ["7:item", "7:list", true],
      ["7:photo", "7:item", false],
      ["7:quote", "7:group", true],
      ["7:message", "7:quote", false],
      ["7:empty", "7:main", false],
    ]);
  });

  it("ties inline links to their paragraph and accepts only exact text box splits", () => {
    const tree = snapshot(
      [
        root("first", "second"),
        node("first", "paragraph", "", ["text", "link", "end"]),
        node("text", "StaticText", "Before wrapping ", ["a", "b"]),
        node("a", "InlineTextBox", "Before "),
        node("b", "InlineTextBox", "wrapping "),
        node("link", "link", "Read", ["caption"]),
        node("caption", "StaticText", "Read"),
        node("end", "StaticText", " now."),
        node("second", "paragraph", "", ["mismatch"]),
        node("mismatch", "StaticText", "Other paragraph", ["x", "y"]),
        node("x", "InlineTextBox", "Other "),
        node("y", "InlineTextBox", "private"),
      ],
      3,
    );
    expect(tree.items.map(({ paragraph }) => paragraph)).toEqual([
      "3:first",
      "3:first",
      "3:first",
      "3:second",
    ]);
    expect(tree.items[0]?.lines).toEqual(["Before ", "wrapping"]);
    expect(tree.items.at(-1)?.lines).toBeUndefined();
    expect(JSON.stringify(tree.items)).not.toContain("private");
  });

  it.each(["table", "grid", "treegrid"])("exposes rows and cells in a %s once", (role) => {
    const tree = snapshot(
      [
        root("t"),
        node("t", role, "Travel", ["rows"]),
        node("rows", "rowgroup", "", ["row"]),
        node("row", "row", "Stops City North", ["header", "place", "cell", "empty"]),
        node("header", "columnheader", "Stops", ["s"]),
        node("s", "StaticText", "Stops"),
        node("place", "rowheader", "City", ["c"]),
        node("c", "StaticText", "City"),
        node("cell", role === "table" ? "cell" : "gridcell", "North", ["n"]),
        node("n", "StaticText", "North"),
        node("empty", "cell"),
      ],
      4,
    );
    expect(tree.items.map(({ name, parent }) => [name, parent])).toEqual([
      ["Travel", undefined],
      ["", "4:t"],
      ["Stops", "4:row"],
      ["City", "4:row"],
      ["North", "4:row"],
      ["", "4:row"],
    ]);
  });

  it("does not repeat interactive cells or leak values in computed row and cell names", () => {
    const tree = snapshot(
      [
        root("live"),
        node("live", "status", "", ["grid"]),
        node("grid", "grid", "Code", ["row"]),
        node("row", "row", "Index private Next", ["edit", "visit"]),
        node("edit", "gridcell", "Index private", ["label", "wrap"]),
        node("label", "StaticText", "Index"),
        node("wrap", "generic", "", ["input"]),
        { ...node("input", "textbox", "City", ["value"]), value: { value: "private" } },
        node("value", "StaticText", "private"),
        node("visit", "gridcell", "Next", ["link"]),
        node("link", "link", "Next", ["text"]),
        node("text", "StaticText", "Next"),
      ],
      2,
    );
    expect(tree.items.map(({ name }) => name)).toEqual([
      "Code",
      "",
      "",
      "Index",
      "City",
      "",
      "Next",
    ]);
    expect(tree.items.at(-1)?.parent).toBe("2:visit");
    expect(tree.live.get("2:live")).toBe("Code Index City Next");
  });

  it("keeps explicit labels on editable cells while hiding their computed contents", () => {
    const tree = snapshot(
      [
        root("row"),
        node("row", "row", "", ["named", "unnamed"]),
        {
          ...node("named", "gridcell"),
          name: {
            value: "Town",
            sources: [
              { type: "attribute", value: { value: "Town" } },
              { type: "contents", value: { value: "private" }, superseded: true },
            ],
          },
          properties: [property("editable", "richtext")],
        },
        {
          ...node("unnamed", "gridcell", "private"),
          properties: [property("editable", "richtext")],
        },
      ],
      1,
    );
    expect(tree.items.map(({ name }) => name)).toEqual(["", "Town", ""]);
    expect(JSON.stringify(tree.items)).not.toContain("private");
  });

  it("limits deeply nested trees and rejects ambiguous focus", () => {
    const tree = snapshot(
      [
        root("a", "b", "0"),
        ...["a", "b"].map((id) => ({
          ...node(id, "button", id),
          properties: [property("focused", true)],
        })),
        ...Array.from({ length: 600 }, (_, i) => node(String(i), "generic", "", [String(i + 1)])),
        node("600", "button", "Too deep"),
      ],
      1,
    );
    expect(tree.limited).toBe(true);
    expect(tree.focus).toBeNull();
    expect(tree.items).toHaveLength(2);
  });

  it("uses document order, flattens ignored wrappers and keeps only one copy of each name", () => {
    const tree = snapshot(
      [
        root("wrap"),
        { ...node("wrap", "none", "", ["main"]), ignored: true },
        node("main", "main", "", ["title", "label", "field", "action", "icon"]),
        node("action", "button", "Check", ["caption"]),
        node("caption", "StaticText", "Check"),
        { ...node("title", "heading", "Delivery", ["text"]), properties: [property("level", 2)] },
        node("text", "StaticText", "Delivery"),
        { ...node("label", "LabelText", "", ["postal"]), backendDOMNodeId: 7 },
        node("postal", "StaticText", "Postal code"),
        {
          ...node("field", "textbox", "Postal code"),
          properties: [{ name: "labelledby", value: { relatedNodes: [{ backendDOMNodeId: 7 }] } }],
        },
        node("icon", "button"),
        node("detached", "StaticText", "Unreachable"),
      ],
      4,
    );
    expect(tree.items.map(({ role, name }) => [role, name])).toEqual([
      ["main", ""],
      ["heading", "Delivery"],
      ["textbox", "Postal code"],
      ["button", "Check"],
      ["button", ""],
    ]);
    expect(tree.items[1]?.level).toBe(2);
    expect(tree.focus).toBeNull();
    expect(tree.limited).toBe(false);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("separates error association (%s) from focus return (%s)", (linked, returned) => {
    const tree = snapshot(
      [
        root("field", "error", "button"),
        {
          ...node("field", "textbox", "Postal code", ["value"]),
          backendDOMNodeId: 42,
          value: { value: "private" },
          description: { value: linked ? "Six digits" : "" },
          properties: [property("focused", returned), property("invalid", String(linked))],
        },
        node("value", "StaticText", "private"),
        node("error", "paragraph", "", ["message"]),
        node("message", "StaticText", "Six digits", ["inline"]),
        node("inline", "InlineTextBox", "Six digits"),
        { ...node("button", "button", "Check"), properties: [property("focused", !returned)] },
      ],
      3,
    );
    expect(tree.focus).toBe(returned ? "3:field" : "3:button");
    expect(tree.items.map((item) => item.name)).toEqual(["Postal code", "Six digits", "Check"]);
    expect(tree.items[0]).toMatchObject({
      backend: 42,
      invalid: linked,
      description: linked ? "Six digits" : "",
    });
    expect(JSON.stringify(tree.items)).not.toContain("private");
    expect(tree.live.size).toBe(0);
  });

  it("collects live text separately, including descendants, without exposing field values", () => {
    const tree = snapshot(
      [
        root("status", "alert", "count", "busy", "off"),
        node("status", "status", "", ["message", "input"]),
        node("message", "StaticText", "Delivered"),
        node("input", "textbox", "", ["secret"]),
        node("secret", "StaticText", "private"),
        node("alert", "alert", "Warning"),
        {
          ...node("count", "generic", "", ["one", "two"]),
          properties: [property("live", "polite")],
        },
        node("one", "StaticText", "Two"),
        node("two", "StaticText", "results"),
        { ...node("busy", "status", "Loading"), properties: [property("busy", true)] },
        { ...node("off", "alert", "Muted"), properties: [property("live", "off")] },
      ],
      1,
    );
    expect([...tree.live]).toEqual([
      ["1:status", "Delivered"],
      ["1:alert", "Warning"],
      ["1:count", "Two results"],
    ]);
  });

  it.each(["Iframe", "IframePresentational", "iframe"])(
    "reports a coverage limit for %s",
    (role) => {
      const tree = snapshot(
        [
          root("boundary"),
          node("boundary", role, "", ["nested"]),
          { ...node("nested", "button", "Never read"), properties: [property("focused", true)] },
        ],
        2,
      );
      expect(tree).toMatchObject({ limited: true, items: [], focus: null });
    },
  );

  it("scopes identity to a document and preserves tri-state controls", () => {
    const nodes = [
      root("choice"),
      {
        ...node("choice", "checkbox", "All"),
        properties: [property("checked", "mixed"), property("disabled", true)],
      },
    ];
    const first = snapshot(nodes, 1).items[0];
    const second = snapshot(nodes, 2).items[0];
    expect(first?.id).not.toBe(second?.id);
    expect(second).toMatchObject({ checked: "mixed", disabled: true });
  });
});

it("distinguishes a skipped frame and passes explicitly reported control states", () => {
  const tree = snapshot(
    [
      root("frame", "toggle", "field", "choice"),
      node("frame", "Iframe"),
      {
        ...node("toggle", "button", "Menu"),
        properties: [property("expanded", false), property("pressed", "mixed")],
      },
      { ...node("field", "textbox", "City"), properties: [property("required", true)] },
      { ...node("choice", "option", "North"), properties: [property("selected", true)] },
    ],
    1,
  );
  expect([...(tree.skipped ?? [])]).toEqual(["frame_skipped"]);
  expect(tree.items[0]).toMatchObject({ expanded: false, pressed: "mixed" });
  expect(tree.items[1]?.required).toBe(true);
  expect(tree.items[2]?.selected).toBe(true);
  expect(tree.items[2]?.expanded).toBeUndefined();
});
