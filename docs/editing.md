# Editing a test field

Use a synthetic form in `--mode test`. Discover the commands with
`reader_commands` and `{"group":"edit"}`. The usual `reader_step` arguments
apply. The virtual cursor and keyboard focus must point at the same editable
text or search input or textarea. Confirm this with `read.cursor` and
`read.focus`. Passwords, read-only controls and rich-text editors are excluded.

## Replace part of a field

1. Call `edit.start` to place the caret before the first character.
2. Use `edit.select.word.next` to select through the end of the next word.
3. Check `edit.position`. For example, “Строка 1, столбец 4, выделено 3”
   means the active end is at column four of line one with three characters selected.
4. Call `edit.replaceFixture` with `{"key":"sampleA"}` if that key was configured.
   An empty selection returns `not_found`. Use `keyboard.typeFixture` to insert
   at a caret or replace a selection.
5. Recheck the position and any site announcements. `sent` only confirms that
   the command went to Chromium. The site may reject or transform the edit.

## Moving and selecting

| Operation | Effect |
| --- | --- |
| `edit.character.previous` / `next` | Move by a character |
| `edit.word.previous` / `next` | Move to a word boundary |
| `edit.line.previous` / `next` | Move vertically by a visual line |
| `edit.line.start` / `end` | Reach either edge of the current visual line |
| `edit.start` / `end` | Reach either end of the field |
| `edit.selection.toggle` | Start or stop extending a selection with caret motions |
| `edit.selectAll` | Select the entire field |
| `edit.deleteBackward` / `edit.deleteForward` | Delete the selection or one adjacent character |
| `edit.deleteWordBackward` / `edit.deleteWordForward` | Delete the selection or to a word boundary |
| `edit.lineBreak` | Insert a newline in a textarea |
| `edit.undo` / `edit.redo` | Request browser history in the focused field |

For one extending movement, insert `select.` after `edit.`, as in
`edit.select.line.end`. Tracking stops on a focus change or edit. The
[VoiceOver text guide](https://support.apple.com/guide/voiceover/text-commands-cpvokys06/10/mac/27)
and [Mac shortcut guide](https://support.apple.com/en-us/102650) provide
the key references. The implementation uses Chromium editor commands.

## Limits

Positions use one-based logical lines split at newlines and grapheme columns.
Wrapping affects visual movement. The response exposes counts, including the
size of a selection, while keeping field text out of the position report.
A site may echo input in its own content. Use only non-sensitive fixtures.
The reader checks focus again inside the frame and cancels observed
`beforeinput` events directed at another field. Native undo can group edits
and sites can intercept keyboard events. Check focus on `focus_unavailable`.
Stop on `input_uncertain` and do not replay a possible edit.
