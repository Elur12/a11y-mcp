import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { catalog } from "../../packages/commands/index.js";

function expand(pattern: string): string[] {
  const match = pattern.match(/\{([^{}]+)\}/);
  if (!match?.[1]) return [pattern];
  return match[1].split(",").flatMap((value) => expand(pattern.replace(match[0], value)));
}

it("keeps the web coverage matrix and registered operations in sync", () => {
  const text = readFileSync(new URL("../../docs/voiceover-coverage.md", import.meta.url), "utf8");
  const documented = new Set<string>();
  for (const row of text.split("\n")) {
    if (!row.startsWith("| ") || row.startsWith("| Task ") || row.startsWith("| ---")) continue;
    const [, , commands, status] = row.split("|").map((value) => value.trim());
    expect(["simulated", "partial", "missing", "outside web"], row).toContain(status);
    if (status === "missing" || status === "outside web") {
      expect(commands, row).toBe("—");
      continue;
    }
    const names = Array.from(commands?.matchAll(/`([^`]+)`/g) ?? [], (match) => match[1] ?? "");
    expect(names.length, row).toBeGreaterThan(0);
    for (const pattern of names) {
      if (pattern === "reader_commands") continue;
      for (const id of expand(pattern)) documented.add(id);
    }
  }
  expect([...documented].sort()).toEqual(catalog.map(({ id }) => id).sort());
});
