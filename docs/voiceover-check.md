# Russian VoiceOver comparison on Путешествуем.рф

On 13 December 2026, the default `vo-web-ru@2` profile matched **28 selected
Russian captions** on [Путешествуем.рф](https://путешествуем.рф/), including its
embedded RUSSPASS map. One more action moved the cursor without a fresh caption.
These are checkpoints on a route used to tune the profile. Repeated phrases
count as separate observations. The result gives no percentage of total
VoiceOver coverage.

## What was compared

The reference was the [VoiceOver caption panel](https://support.apple.com/en-euro/guide/voiceover/unac078/mac)
on a Russian Mac running macOS 26.7.3 (25G342). Both passes used the same
Electron 45.7.0 browser engine. Safari, audio, timing and pronunciation were
outside the comparison. With VoiceOver enabled by the operator, we sent
[keyboard commands](https://support.apple.com/ru-ru/guide/voiceover/mchlp2740/10/mac/27)
to the foreground test window and transcribed the panel, joining wrapped lines.
We excluded steps interrupted by a system prompt. We then replayed the route
through the stdio MCP server and compared the returned announcement strings
with the transcriptions, including punctuation and case.

The application builds its own phrases from Chromium accessibility data. It
has no dependency on VoiceOver, caption capture or speech synthesis. The
reference images and machine-specific logs stay outside this repository.

## Repeat the route

Use the [client instructions](../README.md) with the public URL and test mode
for the keyboard steps. Start with `reader_start` and the default profile.
Wait for the map controls to be available. In the scored pass the temporary
cookie notice had disappeared. Neither pass clicked any button or entered
data. VO means Control + Option.

| Action in VoiceOver | Operation in MCP | Matched captions |
| --- | --- | ---: |
| VO + Command + H, then VO + Right five times | `find.heading.next`, then `item.next` five times | 6 |
| VO + Command + F | `find.frame.next` | 1 |
| VO + Shift + Down | `group.enter` | Unscored |
| VO + Right five times, then VO + Left three times | `item.next` five times, then `item.previous` three times | 8 |
| Tab, then Shift + Tab at the search field | `keyboard.press` with `Tab` then `Shift+Tab` | 2 |
| VO + Command + H inside the map | `find.heading.next` | 1 |
| VO + Shift + Up twice, then VO + Home | `group.exit` twice, then `item.first` | 3 |
| VO + U, then Right four times | `rotor.open` without a category, then `rotor.category` with direction `next` four times | 5 |
| Down, then Escape | `rotor.item` with direction `next`, then `rotor.cancel` | 2 |

Use `focus.toCursor` before Tab and check `read.focus`. The virtual cursor
can move independently of keyboard focus. These setup and diagnostic calls
are excluded from the count. The heading search in the map returned
`not_found` with the expected phrase. Escape restored the heading.

## Observations and limits

- The first heading read “уровень заголовка: 1, РОССИЯ”. Each of the next
  two destination links included an image description. Neither required
  a separate stop on the nested graphic.
- Entering the map left the previous hint on the panel. MCP reported
  `moved` with no announcement. The next steps reached “изображение” and
  “Направление, место или событие можно редактировать текст, пустой”.
- The next control read only “кнопка” in both passes. Its purpose cannot
  be inferred from that phrase. The next two controls read “Все, кнопка”
  and “Жилье, кнопка”. Leaving the map passed through “main” before
  announcing the exit from the frame.
- Home went to the notice while it was present and to the heading after
  it disappeared. We confirmed the change in a shared browser window. If
  the current target vanishes during a rotor operation, recover the cursor
  before retrying. While a frame loads, VoiceOver may add “сайт кадр занят”.
  The profile uses the child document's busy state when Chromium exposes it.
- The first five menus were Ссылки, Заголовки, Элементы управления,
  Ориентиры and Кадры. Subsequent categories, the initial selection within
  a long list and remembered rotor positions can differ. Passing an explicit
  category is an MCP shortcut with a position and count.

The [local route](../tests/e2e/captions.test.ts) and
[frame tests](../tests/e2e/frames.test.ts) use independent pages so that
changes to public content cannot break CI. See the [coverage matrix](voiceover-coverage.md)
for unverified commands and the limits of [editing](editing.md),
[live updates](live.md) and [virtual tables](tables.md).
