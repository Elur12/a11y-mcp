import type { Policy } from "./chromium/network.js";
import type { Operation, Profile } from "./commands/index.js";

export type Launch = {
  profile?: Profile;
  url: string;
  demo: boolean;
  mode: "read" | "test";
  localOnly: boolean;
  fixtures: Record<string, string>;
  maxSteps?: number;
  durationMs?: number;
  origins?: string[];
};

export type Request =
  | { kind: "open"; config: Launch; policy?: Policy }
  | { kind: "step"; operation: Operation }
  | { kind: "listen"; afterEvent: number; timeoutMs: number };

export type Announcement = { event: number; text: string; origin: "site" };
export type Observation = {
  result: string;
  announcements: Announcement[];
  limitations: string[];
};
