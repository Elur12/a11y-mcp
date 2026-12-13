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

test("only the launcher can raise budgets or add specific public origins", () => {
  const base = ["--url", "https://example.test/"];
  expect(
    configure([
      ...base,
      "--max-steps",
      "240",
      "--minutes",
      "30",
      "--allow-origin",
      "https://booking.example.test/",
    ]),
  ).toMatchObject({
    maxSteps: 240,
    durationMs: 1800000,
    origins: ["https://booking.example.test"],
  });
  for (const flags of [
    ["--max-steps", "0"],
    ["--max-steps", "1001"],
    ["--minutes", "61"],
    ["--minutes", "-2"],
    ["--allow-origin", "https://user:pass@booking.example.test"],
    ["--allow-origin", "https://example.test/path"],
    ["--allow-origin", "http://booking.example.test"],
    ["--local-only", "--allow-origin", "https://example.test"],
  ])
    expect(() => configure([...base, ...flags])).toThrow();
});
