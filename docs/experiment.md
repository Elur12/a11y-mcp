# Can the next developer reproduce the barrier?

Give a fresh agent the same task on each checkout variant. Keep this page and
the implementation out of its context. Record which command first revealed
the required format. Have a developer try to reproduce the observation from
only the redacted handoff. Ask whether they needed extra information.

The control is a two-by-two design. Association includes both aria-describedby
and aria-invalid, so the experiment cannot separate their individual effects.

| Case | Return focus | Associate error | Immediately after Enter | On returning to the field |
| --- | --- | --- | --- | --- |
| a | no | no | button | no hint |
| b | yes | no | field without hint | no hint |
| c | no | yes | button | hint |
| d | yes | yes | field with hint | hint |

Start with **b** and **d**. Compare **a** with **b** and **c** with **d** to isolate focus.
The visible error exists in all four cases. It disappears after a valid submission.

## Baselines on macOS 26.7.3 arm64

- Chrome 155.0.8059.85, Playwright Core 1.66.0. The [CDP test](../tests/e2e/fixture.test.ts)
  confirmed the four focus and description combinations and successful correction.
- [Guidepup probe](../examples/guidepup/probe.mjs), virtual-screen-reader 0.33.0,
  JSDOM 29.1.1 and Node 24.22.3. After Enter the field in **b** spoke
  “textbox, Почтовый индекс, 123” and **d** spoke
  “textbox, Почтовый индекс, 123, Введите шесть цифр, invalid”.
  In **a** and **c** it stayed on the button until Shift+Tab. Two next commands
  from the field reached the hint in every case.

Guidepup already distinguishes the cases in JSDOM. The additional question for
this project is whether keyboard input and Chromium's accessibility tree in a
live site make that observation reproducible over MCP. Neither baseline measures
a native screen reader. Native comparisons and independent handoffs are separate tests.
