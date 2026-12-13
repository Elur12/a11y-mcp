# Reading tables and grids

Use `reader_commands` with `{"group":"table"}` to see the shortcuts in table
context. Start with `find.table.next` or select a table in the rotor. Then
send each command below in a separate `reader_step` without parameters.

| Command | Effect |
| --- | --- |
| `table.summary` | Read the name and dimensions, including the available row count when the total differs or is unknown |
| `table.cell.first`, `table.cell.last` | Move to the first or last cell in reading order |
| `table.cell.current` | Read the enclosing cell, its one-based coordinates, merged ranges and any declared sort order |
| `table.row.next`, `table.row.previous` | Move vertically while keeping the same column |
| `table.column.next`, `table.column.previous` | Move horizontally while keeping the same row |
| `table.row.first`, `table.row.last` | Move to the top or bottom available cell in this column |
| `table.column.first`, `table.column.last` | Move to the leftmost or rightmost available cell in this row |
| `table.row.header`, `table.column.header` | Read associated headers without moving |
| `table.row.read`, `table.column.read` | Read from here to the end of the row or column in one phrase, subject to the [speech limit](protocol.md#reading-and-input) |
| `table.sort` | Jump to an enabled button in an associated header, preferring the column. Repeat to return to the original cell if it still exists |

The [VoiceOver table guide](https://support.apple.com/guide/voiceover/tables-graphs-and-charts-mchlp2723/10/mac/27)
informs these simulated commands. They move only the virtual cursor.
A header button can have a different purpose. Check its announced name,
transfer focus with `focus.toCursor`, and confirm with `read.focus` before
using `item.activate` in test mode. Check the header and data again afterward.
A declared sort order alone cannot establish that the rows changed order.

## Loading another window of rows

Some sites expose only a few rows or list items at a time. In test mode, place
the virtual cursor on the grid, list or an item inside it. Use one of these
commands from the `keyboard` group without parameters.

| Command | Effect |
| --- | --- |
| `scroll.pageDown`, `scroll.pageUp` | Scroll one visible page down or up |
| `scroll.start`, `scroll.end` | Scroll to the top or the current bottom |

These commands scroll the nearest vertical scroll area in the cursor’s
document. At its edge, `end_of_group` leaves the outer page in place.
The [browser scroll operation](https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTo)
uses the area's own dimensions. It sends no keystrokes or focus changes.
The site can still respond by loading content, changing focus or recycling rows.

1. Use `find.table.next` and `table.summary`. Check a rendered row with
   `table.cell.first` and remember its announced index.
2. Try `scroll.pageDown`. A `moved` result confirms scrolling. If the current
   row was replaced or reused for a different index, `cursor_lost` can occur.
   Recover with `item.first` and search for the grid again.
3. Use `table.cell.first` or `find.text` again to verify what became available.
   For delayed updates, listen with `reader_listen` and repeat the search.

When a feed grows on demand, its current bottom can change after each scroll.
The reader never loops to fetch the entire feed. Sites that require custom
wheel gestures, canvas interactions or a separate “Load more” button may
need another action. Scrolling does not access hidden data or reveal rows that
the site has yet to expose to accessibility APIs.

## Dragging a column

In test mode, call `drag.mark` on a visible column header with explicit
`draggable="true"`. Move to a second header in that table, then request
`drag.before` or `drag.after`. For a general drop in the same document, use
`drag.drop`. To forget a mark, use `drag.cancel`. These commands simulate HTML
drag events with an initially empty transfer object. The page can reject them.
Check actual header order afterward. Files, native dragging and arbitrary
coordinates are unavailable.

## Limits

Navigation follows rows and cells exposed by Chromium in the nearest table,
grid or treegrid. It skips unrendered entries, keeps the entry coordinate across
merged cells and stops at `end_of_group`. Moving the virtual cursor cannot
load missing rows or reorder columns. Explicit HTML header references take precedence over scope,
header roles and cell positions. Unusual header associations can differ from
native VoiceOver. Conflicting row indexes or overlapping explicit cell positions
can return `table_structure_unavailable`. If metadata is unavailable, coordinates
inferred from reading order can miss spans or gaps.

[Unit tests](../tests/unit/tables.test.ts) exercise spans, nested tables,
explicit headers and sparse indexes. The [Electron test](../tests/e2e/tables.test.ts)
covers a real header button, an input with a suppressed value and an ARIA grid.
The [scroll tests](../tests/e2e/scroll.test.ts) exercise a grid that reuses
rows, a growing list, isolated frame scrolling and read-mode restrictions.
