import { expect, test } from "vitest";
import { z } from "zod";
import { connect } from "./client.js";

const field = "Почтовый индекс";
const hint = "Введите шесть цифр";
const announcements = z.array(z.object({ event: z.number().int(), text: z.string() }));

function speech(reply: Record<string, unknown>) {
  return announcements
    .parse(reply.announcements)
    .map((item) => item.text)
    .join(" ");
}

test.each([
  { variant: "a", refocus: false, linked: false },
  { variant: "b", refocus: true, linked: false },
  { variant: "c", refocus: false, linked: true },
  { variant: "d", refocus: true, linked: true },
])(
  "MCP checkout $variant: refocus=$refocus, linked=$linked",
  async ({ variant, refocus, linked }) => {
    const { client, call, close } = await connect(
      "--demo",
      variant,
      "--mode",
      "test",
      "--local-only",
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "reader_commands",
        "reader_finish",
        "reader_listen",
        "reader_start",
        "reader_step",
      ]);
      const help = JSON.stringify(await call("reader_commands"));
      expect(help).toContain("item.next");
      expect(help).not.toContain(hint);
      const start = await call("reader_start");
      const runId = z.string().min(1).parse(start.runId);
      expect(start.step).toBe(0);
      expect(JSON.stringify(start)).not.toContain(hint);

      let step = 0;
      async function act(command: string, key?: string) {
        const request = {
          runId,
          expectedStep: step,
          actionId: `action-${step}`,
          command,
          params: key ? { key } : {},
        };
        const reply = await call("reader_step", request);
        step++;
        expect(reply).toMatchObject({ runId, step, source: "simulated" });
        if (command === "keyboard.typeFixture" && key === "sampleA") {
          // A retry must reuse the response without appending another three digits.
          expect(await call("reader_step", request)).toEqual(reply);
          const conflict = await call("reader_step", { ...request, params: { key: "sampleB" } });
          expect(conflict.result).toBe("action_conflict");
          const stale = await call("reader_step", { ...request, actionId: "out-of-date" });
          expect(stale.result).toBe("stale_step");
        }
        return reply;
      }

      const first = await act("keyboard.press", "Tab");
      expect(speech(first)).toContain(field);
      expect(speech(first)).not.toContain(hint);
      await act("keyboard.typeFixture", "sampleA");
      expect(speech(await act("keyboard.press", "Tab"))).toContain("Проверить");
      const activated = await act("item.activate");
      expect(speech(activated).includes(hint)).toBe(refocus && linked);

      const focus = await act("read.focus");
      expect(speech(focus)).toContain(refocus ? field : "Проверить");
      expect(speech(focus).includes(hint)).toBe(refocus && linked);
      const returned = refocus ? focus : await act("keyboard.press", "Shift+Tab");
      expect(speech(returned)).toContain(field);
      expect(speech(returned).includes(hint)).toBe(linked);

      const next = await act("item.next");
      expect(speech(next)).toContain(hint);
      const afterEvent = announcements.parse(next.announcements).at(-1)?.event;
      const late = await call("reader_listen", { runId, afterEvent, timeoutMs: 100 });
      expect(late.announcements).toEqual([]);
      if (variant === "d") {
        expect(speech(await act("item.previous"))).toContain(field);
        await act("keyboard.press", "End");
        await act("keyboard.typeFixture", "sampleB");
        const tab = await act("keyboard.press", "Tab");
        expect(speech(tab)).toContain("Проверить");
        const beforeSubmit = announcements.parse(tab.announcements).at(-1)?.event;
        const submit = await act("item.activate");
        const live = await call("reader_listen", {
          runId,
          afterEvent: beforeSubmit,
          timeoutMs: 1_000,
        });
        expect(`${speech(submit)} ${speech(live)}`).toContain("Доставка доступна");
        const corrected = await act("keyboard.press", "Shift+Tab");
        expect(speech(corrected)).toContain(field);
        expect(speech(corrected)).not.toContain(hint);
      }
      expect((await call("reader_finish", { runId })).result).toBe("finished");
    } finally {
      await close();
    }
  },
  45_000,
);

test("default mode permits virtual navigation and isolates a fresh run", async () => {
  const { call, close } = await connect("--demo", "b", "--local-only");
  try {
    const { runId } = await call("reader_start");
    const move = {
      runId,
      expectedStep: 0,
      actionId: "find",
      command: "find.control.next",
      params: {},
    };
    const found = await call("reader_step", move);
    expect(speech(found)).toContain(field);
    const denied = await call("reader_step", {
      runId,
      expectedStep: 1,
      actionId: "tab",
      command: "keyboard.press",
      params: { key: "Tab" },
    });
    expect(denied.result).toBe("permission_denied");
    expect((await call("reader_finish", { runId })).result).toBe("finished");
    const fresh = await call("reader_start");
    expect(fresh.runId).not.toBe(runId);
    expect(fresh.step).toBe(0);
    expect((await call("reader_step", move)).result).toBe("disconnected");
    const unknown = await call("reader_step", {
      ...move,
      runId: fresh.runId,
      command: "missing.command",
    });
    expect(unknown.result).toBe("unsupported_command");
    expect((await call("reader_finish", { runId: fresh.runId })).result).toBe("finished");
  } finally {
    await close();
  }
}, 55_000);
