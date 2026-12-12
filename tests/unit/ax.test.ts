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

  it.each(["Iframe", "dialog", "alertdialog"])("reports a coverage limit for %s", (role) => {
    const tree = snapshot(
      [
        root("boundary"),
        node("boundary", role, "", ["nested"]),
        { ...node("nested", "button", "Never read"), properties: [property("focused", true)] },
      ],
      2,
    );
    expect(tree).toMatchObject({ limited: true, items: [], focus: null });
  });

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
