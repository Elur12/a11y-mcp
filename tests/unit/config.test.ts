import { expect, test } from "vitest";
import { configure } from "../../apps/mcp/config.js";

test("the selected URL defaults to read mode with no typing keys", () => {
  expect(configure(["--url", "https://example.test/"])).toMatchObject({
    mode: "read",
    fixtures: {},
    localOnly: false,
  });
  expect(configure(["--demo", "a"]).localOnly).toBe(true);
  expect(
    configure(["--url", "http://localhost:3000", "--local-only", "--fixture", "key=x=y"]),
  ).toMatchObject({ localOnly: true, fixtures: { key: "x=y" } });
});

test.each(
  [
    [],
    ["--demo", "e"],
    ["--demo", "d", "--url", "https://example.test"],
    ["--url", "file:///tmp/checkout"],
    ["--url", "https://name:password@example.test"],
    ["--demo", "a", "--mode", "write"],
    ["--demo", "a", "--fixture", "sampleA=override"],
    ["--demo", "a", "--fixture", "__proto__=x"],
    ["--demo", "a", "--fixture", "key=one\ntwo"],
  ].map((args) => ({ args })),
)("rejects invalid launch options $args", ({ args }) => {
  expect(() => configure(args)).toThrow();
});
