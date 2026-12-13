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
