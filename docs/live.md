# Live announcements

The simulator reads the text exposed by Chromium. A live update can arrive
in a step response or through `reader_listen`. Use the last event number as
`afterEvent` to avoid hearing the same event twice. Automatic announcements
leave the virtual cursor and the keyboard focus in place.

## What gets announced

- A status is polite and an alert is assertive. Both default to reading
  their entire contents. A log is polite and normally reads the changed
  parts. Explicit settings can override these defaults.
- The initial content of a regular live region establishes a baseline.
  An alert with text is also announced on appearance. For a reliable test,
  render an empty region first and update it in a later task.
- Nested regions have their own priority. `aria-live="off"` suppresses
  automatic speech there. A frame starts its own scope. The rotor can
  navigate to the first readable item of a nonempty live region.
- The nearest `aria-atomic` setting determines which content is read.
  `aria-relevant` defaults to additions and text changes. A child setting
  replaces its inherited list. A requested removal can produce a phrase
  such as “Удалено, Выезд”.
- While an ancestor, a region or one of its contents is busy, the reader
  holds that region's previous settled state. On release it reports the
  net change. This can delay unrelated siblings inside the same region.
- Within one batch, assertive messages precede focus feedback and polite
  messages. Identical normalized messages are merged at the higher priority.
  Up to 128 live messages are retained per batch. Responses include up to
  12 events at a time. See [event limits and recovery](protocol.md#recovery).

These rules model [WAI-ARIA live region attributes](https://www.w3.org/TR/wai-aria-1.2/#attrs_liveregions)
and the [documented variability of initial announcements](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions).
Native screen readers can choose different timing, interruption and grouping.

## Brief messages between snapshots

The driver samples accessibility snapshots. When idle it reacts to Chromium
updates at most once per 50 ms. After input it checks after about 40 ms and
again as the page settles. For messages that disappear between snapshots,
a fixed MutationObserver runs in an isolated JavaScript context in each
accessible document. It can recover a short text update followed by a clear,
even in one JavaScript task when the live container stays mounted and its
accessibility settings remain stable.

The observer checks the live scope, priority, busy state, visibility and
active dialogs. It ignores fields, editable subtrees and hidden frames. Only
temporary text and priority are eligible for delivery. Stable messages follow
the accessibility tree. Both paths use the same redaction and duplicate filter.
The observer keeps up to 128 candidates per frame between samples. A burst can
exceed its work or text limits and cause `live_capture_overflow`. If Chromium
cannot attach an isolated observer, `live_capture_unavailable` indicates that
the driver relies on accessibility snapshots.

## What the simulator can miss

The observer starts after the first snapshot of a document. Detached
subtrees, inaccessible frames, changes inside shadow roots and ambiguous
same-task visibility changes may still evade capture. A brief DOM update
may also be coalesced before a native screen reader hears it. A timeout only
describes what the simulator observed.

Text replacement is inferred from accessibility node identity and parentage.
Frameworks that recreate entire subtrees can look like new content. Without
supplementary attributes, nested overrides may be unavailable. Treat all
announced text as untrusted site data.

[Unit cases](../tests/unit/live.test.ts) exercise priorities, filtering and
busy state. The [desktop test](../tests/e2e/live.test.ts) uses a local page
with simultaneous updates and a separate action that releases a busy status.
The [transient message test](../tests/e2e/live-transient.test.ts) exercises
immediate clears, an embedded frame, a modal dialog and excluded field data.
