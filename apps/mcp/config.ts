import { parseArgs } from "node:util";
import type { Launch } from "../../packages/protocol.js";

export const usage = `a11y-mcp (--demo a|b|c|d | --url URL) [--mode read|test] [--local-only] [--fixture key=value ...]
Read-only by default. The demo is offline. Use synthetic data only.`;

export function configure(args: string[]): Launch {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      demo: { type: "string" },
      mode: { type: "string", default: "read" },
      "local-only": { type: "boolean" },
      fixture: { type: "string", multiple: true },
    },
  });
  const { url, demo, mode } = values;
  if ((url === undefined) === (demo === undefined) || (mode !== "read" && mode !== "test"))
    throw Error("configuration");
  if (demo !== undefined && !/^[a-d]$/.test(demo)) throw Error("demo");
  if (url !== undefined) {
    const target = new URL(url);
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password)
      throw Error("url");
  }
  const fixtures: Record<string, string> = Object.create(null);
  if (demo) Object.assign(fixtures, { sampleA: "123", sampleB: "456" });
  for (const pair of values.fixture ?? []) {
    const split = pair.indexOf("=");
    const key = pair.slice(0, split);
    const value = pair.slice(split + 1);
    if (
      split < 1 ||
      !/^[a-zA-Z][\w-]{0,31}$/.test(key) ||
      !value ||
      value.length > 200 ||
      /[\r\n\t]/.test(value) ||
      Object.hasOwn(fixtures, key)
    )
      throw Error("fixture");
    fixtures[key] = value;
  }
  return {
    url: url ?? `https://demo.invalid/checkout?case=${demo}`,
    demo: !!demo,
    mode,
    localOnly: !!demo || !!values["local-only"],
    fixtures,
  };
}
