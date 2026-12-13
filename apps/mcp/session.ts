import { randomUUID } from "node:crypto";
import { makePolicy, type Policy } from "../../packages/chromium/network.js";
import { type Operation, type Profile, profile } from "../../packages/commands/index.js";
import type { Launch, Observation, Request } from "../../packages/protocol.js";
import { desktop } from "./desktop.js";

const maxSteps = 60;
const durationMs = 300_000;
type Output = Observation & {
  source: "simulated";
  runId?: string;
  step?: number;
  remainingSteps?: number;
  profile?: string;
  mode?: "read" | "test";
  durationMs?: number;
  localOnly?: boolean;
};
type Step = Operation & { runId: string; expectedStep: number; actionId: string };
type Run = {
  runId: string;
  step: number;
  budget: number;
  window: ReturnType<typeof desktop>;
  expiry: NodeJS.Timeout;
  actions: Map<string, { signature: string; reply: Output }>;
};

function result(code: string, run?: Run): Output {
  return {
    result: code,
    source: "simulated",
    announcements: [],
    limitations: [],
    ...(run && { runId: run.runId, step: run.step, remainingSteps: run.budget - run.step }),
  };
}

export class Controller {
  private run?: Run;
  private queue = Promise.resolve();
  private closing = Promise.resolve();
  private shuttingDown = false;
  constructor(private config: Launch) {}

  private serialize(signal: AbortSignal, task: () => Promise<Output>) {
    const work = this.queue.then(async () => {
      if (signal.aborted || this.shuttingDown) return result("disconnected");
      const abort = () => void this.stop();
      signal.addEventListener("abort", abort, { once: true });
      try {
        return await task();
      } catch {
        await this.stop();
        return result("disconnected");
      } finally {
        signal.removeEventListener("abort", abort);
      }
    });
    this.queue = work.then(() => {});
    return work;
  }

  private async request(run: Run, request: Request) {
    const reply = await run.window.send(request);
    if (
      ["disconnected", "load_failed", "timeout"].includes(reply.result) &&
      !(request.kind === "listen" && reply.result === "timeout")
    ) {
      if (this.run === run) await this.stop();
      return result(reply.result);
    }
    if (this.run !== run) return result("disconnected");
    return { ...result(reply.result, run), ...reply };
  }

  start(signal: AbortSignal, selected: Profile = profile) {
    return this.serialize(signal, async () => {
      if (this.run) return result("already_running", this.run);
      await this.closing;
      if (signal.aborted || this.shuttingDown) return result("disconnected");
      const config = { ...this.config, profile: selected };
      let policy: Policy | undefined;
      try {
        if (!config.demo) policy = await makePolicy(config.url, config.localOnly, config.origins);
      } catch {
        return result("target_denied");
      }
      if (signal.aborted || this.shuttingDown) return result("disconnected");
      const runId = randomUUID();
      const window = desktop(policy, () => {
        if (this.run?.runId === runId) void this.stop();
      });
      const run: Run = {
        runId,
        step: 0,
        budget: config.maxSteps ?? maxSteps,
        window,
        actions: new Map(),
        expiry: setTimeout(() => void this.stop(), config.durationMs ?? durationMs),
      };
      this.run = run;
      const reply = await this.request(run, { kind: "open", config, policy });
      return {
        ...reply,
        profile: selected,
        mode: config.mode,
        localOnly: config.localOnly,
        durationMs: config.durationMs ?? durationMs,
      };
    });
  }

  step(signal: AbortSignal, step: Step) {
    return this.serialize(signal, async () => {
      const run = this.run;
      if (!run || step.runId !== run.runId) return result("disconnected");
      const { expectedStep, actionId, command, params } = step;
      const signature = JSON.stringify([
        expectedStep,
        command,
        Object.entries(params).sort(([a], [b]) => a.localeCompare(b)),
      ]);
      const prior = run.actions.get(actionId);
      if (prior)
        return prior.signature === signature ? prior.reply : result("action_conflict", run);
      if (expectedStep !== run.step) return result("stale_step", run);
      if (run.step >= run.budget) return result("step_limit", run);
      run.step++;
      const reply = await this.request(run, { kind: "step", operation: { command, params } });
      run.actions.set(actionId, { signature, reply });
      return reply;
    });
  }

  listen(signal: AbortSignal, id: string, afterEvent: number, timeoutMs: number) {
    return this.serialize(signal, async () => {
      if (!this.run || id !== this.run.runId) return result("disconnected");
      return this.request(this.run, { kind: "listen", afterEvent, timeoutMs });
    });
  }

  async finish(id: string) {
    const run = this.run;
    if (!run || run.runId !== id) return result("disconnected");
    await this.stop();
    return result("finished", run);
  }

  private stop() {
    const run = this.run;
    if (!run) return this.closing;
    // Revoke access immediately. Restart and shutdown must still await profile cleanup.
    this.run = undefined;
    clearTimeout(run.expiry);
    this.closing = run.window.close();
    return this.closing;
  }

  async shutdown() {
    this.shuttingDown = true;
    await this.stop();
  }
}
