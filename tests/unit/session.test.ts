import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { configure } from "../../apps/mcp/config.js";
import { desktop } from "../../apps/mcp/desktop.js";
import { Controller } from "../../apps/mcp/session.js";

vi.mock("../../apps/mcp/desktop.js", () => ({ desktop: vi.fn() }));

const signal = new AbortController().signal;
const send = vi.fn<ReturnType<typeof desktop>["send"]>();
const close = vi.fn<ReturnType<typeof desktop>["close"]>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(desktop).mockReturnValue({ send, close });
  send.mockImplementation(async (request) => ({
    result: request.kind === "open" ? "started" : "sent",
    announcements: [],
    limitations: [],
  }));
  close.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function start() {
  const controller = new Controller(configure(["--demo", "a", "--mode", "test"]));
  const { runId } = await controller.start(signal);
  if (!runId) throw Error("No run");
  const step = (expectedStep: number) =>
    controller.step(signal, {
      runId,
      expectedStep,
      actionId: `a${expectedStep}`,
      command: "keyboard.typeFixture",
      params: { key: "sampleA" },
    });
  return { controller, runId, step };
}

test("serialize retries and stop at 60 unique actions, including a retry of the final step", async () => {
  const { controller, runId, step } = await start();
  const [first, retry] = await Promise.all([step(0), step(0)]);
  expect(retry).toEqual(first);
  expect(first).toMatchObject({ step: 1, remainingSteps: 59 });
  for (let i = 1; i < 59; i++) await step(i);
  const last = await step(59);
  expect(last).toMatchObject({ step: 60, remainingSteps: 0 });
  expect(await step(60)).toMatchObject({ result: "step_limit", step: 60 });
  expect(await step(59)).toEqual(last);
  expect(send.mock.calls.filter(([req]) => req.kind === "step")).toHaveLength(60);
  await controller.finish(runId);
});

test("expiry is absolute and an old window callback cannot end a newer run", async () => {
  const { controller, runId, step } = await start();
  const onEnd = vi.mocked(desktop).mock.calls[0]?.[1];
  await vi.advanceTimersByTimeAsync(299999);
  expect((await step(0)).result).toBe("sent");
  await vi.advanceTimersByTimeAsync(1);
  expect(close).toHaveBeenCalledOnce();
  expect((await step(0)).result).toBe("disconnected");
  const next = await controller.start(signal);
  expect(next.runId).not.toBe(runId);
  onEnd?.();
  expect(await controller.start(signal)).toMatchObject({
    result: "already_running",
    runId: next.runId,
  });
  await controller.shutdown();
});

test("unknown input outcome ends the run without replaying queued steps", async () => {
  const { step } = await start();
  send.mockResolvedValueOnce({ result: "timeout", announcements: [], limitations: [] });
  const [first, retry] = await Promise.all([step(0), step(0)]);
  expect(first.result).toBe("timeout");
  expect(retry.result).toBe("disconnected");
  expect(send).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
});

test("a quiet listen keeps the run alive but a lost IPC connection ends it", async () => {
  const { controller, runId, step } = await start();
  send.mockResolvedValueOnce({ result: "timeout", announcements: [], limitations: [] });
  expect(await controller.listen(signal, runId, 0, 100)).toMatchObject({
    result: "timeout",
    runId,
    step: 0,
  });
  expect(close).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({ result: "disconnected", announcements: [], limitations: [] });
  expect((await controller.listen(signal, runId, 0, 100)).result).toBe("disconnected");
  expect((await step(0)).result).toBe("disconnected");
  expect(close).toHaveBeenCalledOnce();
});

test.each(["restart", "shutdown"])(
  "%s waits for an in-progress finish to release its profile",
  async (action) => {
    const { controller, runId } = await start();
    let release!: () => void;
    close.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const finishing = controller.finish(runId);
    const done = vi.fn();
    const next = (action === "restart" ? controller.start(signal) : controller.shutdown()).then(
      done,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    expect(desktop).toHaveBeenCalledOnce();
    release();
    await Promise.all([finishing, next]);
    expect(close).toHaveBeenCalledOnce();
    expect(desktop).toHaveBeenCalledTimes(action === "restart" ? 2 : 1);
    await controller.shutdown();
  },
);

test("honors configured limits and expires a long run without changing the defaults", async () => {
  const controller = new Controller(
    configure(["--demo", "a", "--max-steps", "1", "--minutes", "10"]),
  );
  const result = await controller.start(signal);
  if (!result.runId) throw Error("No run");
  expect(result).toMatchObject({ durationMs: 600000, remainingSteps: 1 });
  await vi.advanceTimersByTimeAsync(300001);
  const request = {
    runId: result.runId,
    expectedStep: 0,
    actionId: "first",
    command: "read.cursor",
    params: {},
  };
  expect(await controller.step(signal, request)).toMatchObject({ remainingSteps: 0 });
  expect(
    (await controller.step(signal, { ...request, actionId: "second", expectedStep: 1 })).result,
  ).toBe("step_limit");
  await vi.advanceTimersByTimeAsync(300000);
  expect(close).toHaveBeenCalledOnce();
});
