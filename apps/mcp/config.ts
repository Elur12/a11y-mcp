import { parseArgs } from "node:util";
import type { Launch } from "../../packages/protocol.js";

export const usage = `a11y-mcp (--demo a|b|c|d | --url URL) [--mode read|test] [--local-only] [--allow-origin https://host ...] [--max-steps N] [--minutes N] [--fixture key=value ...]
Read-only by default. The demo is offline. Use synthetic data only.`;

export function configure(args: string[]): Launch {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      demo: { type: "string" },
      mode: { type: "string", default: "read" },
      "local-only": { type: "boolean" },
      "max-steps": { type: "string", default: "60" },
      minutes: { type: "string", default: "5" },
      "allow-origin": { type: "string", multiple: true },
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
  function count(raw: string, high: number) {
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > high) throw Error("budget");
    return Number(raw);
  }
  const origins = (values["allow-origin"] ?? []).map((raw) => {
    const origin = new URL(raw);
    if (
      demo ||
      values["local-only"] ||
      origin.protocol !== "https:" ||
      origin.href !== `${origin.origin}/`
    )
      throw Error("origin");
    return origin.origin;
  });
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
    origins,
    maxSteps: count(values["max-steps"], 1000),
    durationMs: count(values.minutes, 60) * 60_000,
  };
}
