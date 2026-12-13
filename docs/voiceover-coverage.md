# VoiceOver web command coverage

This matrix compares the Russian `vo-web-ru@2` profile with the browser tasks
in seven sections of the **VoiceOver User Guide for Mac, macOS 27**. It groups
related actions and names a few MCP extensions that support them. This is a
documentary comparison. A [separate check on macOS 26](voiceover-check.md)
compares a subset of the actions with a running copy of VoiceOver.

- **simulated** — the reader implements the action in its virtual browsing model.
- **partial** — the reader supports part of the task, with the constraint shown.
- **missing** — a browser task has no corresponding operation.
- **outside web** — a system, application or hardware task beyond the page.

Use `reader_commands` to check the [catalog](../packages/commands/index.ts) and
`reader_step` to run a command. Braces show alternatives. For example,
`find.heading.{next,previous}` means `find.heading.next` or `find.heading.previous`.
Use the group to disambiguate shortcuts. In text, VO-C reads a character.
In a table, it reads a column header. The [protocol](protocol.md) explains the
session limits and the distinction between the virtual cursor and keyboard focus.

## Web commands

[Apple web commands](https://support.apple.com/guide/voiceover/web-commands-vo27972/10/mac/27)
are listed here by task, with both directions on the same row.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Move between columns | `table.column.{next,previous}` | partial | VO-Command-Y and its reverse work inside a table. CSS newspaper columns have no independent cursor. |
| Move between frames | `find.frame.{next,previous}` | partial | Only loaded frames with a readable accessibility tree participate. Check for skipped frames. |
| Read from here to the end or from the beginning to here | `read.{fromCursor,fromStart,continue,stop}` | partial | One item per step within the current scope. Each step consumes session budget. |
| Inspect a link destination | `read.link` | partial | Only the HTTP or HTTPS host is announced. |
| Move by sentence | `text.sentence.{next,previous}` | simulated | Uses accessible text and paragraph boundaries. |
| Summarize a page | `page.statistics` | partial | Counts the accessible items the reader can reach. Omitted frames or modal content affect totals. |
| Read the window title | `read.title` | partial | Reads the top document's accessible name. |
| Return to a page or reveal the current item | `browser.{back,forward,scrollToCursor}` | partial | Browser helpers in test mode. History belongs to the current run. Scrolling may load new content. |
| Page through virtual lists and grids | `scroll.{pageDown,pageUp,start,end}` | partial | The nearest vertical scroll area within the same document. Requires test mode. The site decides when to render rows. |
| Change table grouping | `table.group.toggle` | simulated | Switch between rows and individual cells when interacting with a table. |
| Toggle single-key navigation | `quickNav.single` | simulated | Independent of the arrow-key mode. |

## Navigation and interaction

The [navigation guide](https://support.apple.com/guide/voiceover/navigation-commands-cpvokys04/10/mac/27)
includes window and system commands. This section separates those from controls
inside the current web document.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Move through items and reach scope boundaries | `item.{next,previous,first,last}` | simulated | Sequential access without wrapping. |
| Enter or leave nested content | `group.{enter,exit,exitAll}` | simulated | Explicit interaction uses the hierarchy exposed by Chromium. |
| Choose a named item | `item.chooser`, `rotor.{filter,select,cancel}` | simulated | Inspect one match at a time in the active scope. |
| Inspect the cursor, keyboard focus or last phrase | `read.{cursor,focus}`, `speech.repeat` | simulated | Reading a focus report leaves a valid cursor in place. |
| Move between focus and cursor | `cursor.toFocus`, `focus.toCursor` | partial | Setting real focus requires test mode and an eligible target. |
| Activate, tab, navigate controls or dismiss a popup | `item.activate`, `keyboard.press` | partial | Only supported keys and controls in test mode. A dispatched key alone cannot confirm the effect. |
| Navigate dialogs and composite widgets | `find.{dialog,widget,button,textField,invalid}.{next,previous}`, `read.active`, `cursor.toActive` | partial | Depends on roles, focus, active descendants and page handling of keyboard events. |
| Find and inspect changing regions | `find.liveRegion.{next,previous}`, `live.{current,toggle}` | partial | [Live announcements](live.md) combine snapshots and transient text updates. Detached regions and shadow roots can still hide changes. |
| Store a numbered location and return to it | `spot.{set,go}` | partial | Slots 0–9 belong to this document. |
| Navigate page landmarks and saved spots | `find.{landmark,article,webSpot}.{next,previous}`, `webSpot.toggle` | partial | Automatic spots use page structure. Saved locations depend on the target surviving updates. |
| Watch numbered spots or open a dedicated chooser | `spot.{watch,read,clear,chooser,next,previous,select}` | partial | Reports changes to the marked object at refresh time, invalidates a replaced object. |
| Move by layout, toggle tracking or wrapping and request a shortcut menu | `spatial.{up,down,left,right}`, `cursor.{tracking,wrapping}`, `item.contextMenu` | partial | Heuristic layout within one frame. A context key can open a page menu. Browser chrome is unavailable. |
| Operate the Dock, menu bar, desktop, other apps or system pointer | — | outside web | The reader controls one browser window. |

## Search

The [search guide](https://support.apple.com/guide/voiceover/search-commands-cpvokys08/10/mac/27)
covers structured items and formatted text. A failed search describes the current
projection and scope. It cannot establish that an item is absent from the site.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Find and repeat a text search | `find.text`, `find.text.{next,previous}` | partial | Matches a substring in a masked accessible name. No cross-item matches or query history. |
| Choose a search command | `reader_commands` | partial | Search help by shortcut or name instead of opening a native menu. |
| Find headings, links and controls | `find.{heading,sameLevelHeading,link,control}.{next,previous}` | simulated | Same-level search starts from a heading with a level. |
| Find graphics, lists, tables and quotations | `find.{graphic,list,table,blockquote,sameLevelBlockquote}.{next,previous}` | simulated | Quotation levels follow nested accessible blockquotes. |
| Match or change the current item type | `find.{sameType,differentType}.{next,previous}` | simulated | Compares accessibility roles. |
| Find a visited link | `find.visitedLink.{next,previous}` | partial | Uses visits from this run only. |
| Find emphasis or plain text | `find.{bold,italic,underlined,plainText}.{next,previous}` | partial | Uses available font weight, style and decoration for each item. |
| Find a formatting change | `find.{styleChange,fontChange,colorChange}.{next,previous}` | partial | Compares available styles to those of the current item. |
| Find spelling errors | `find.misspelled.{next,previous}` | partial | Requires an exposed spelling marker. The reader runs no proofreader. |

## Rotor and Quick Nav

The [rotor guide](https://support.apple.com/guide/voiceover/voiceover-rotor-mchlp2719/10/mac/27)
distinguishes preview menus from direct movement. [Quick Nav](https://support.apple.com/guide/voiceover/quick-nav-vo27943/10/mac/27)
offers its own arrow navigation and letter shortcuts.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Browse a rotor menu | `rotor.{open,category,item,filter,select,cancel}` | simulated | Filter by name and heading level. Selection moves the cursor without activation. |
| Change category and move immediately | `rotor.{mode,move}.{next,previous}` | simulated | Direct navigation skips the selection step. |
| Read help or an address while previewing | `read.help`, `read.link` | partial | Depends on an accessible description or supported link host. |
| Choose and order categories | `rotor.configure` | partial | The web profile defines the available categories. Native app-specific lists are excluded. |
| Navigate by letter, level or arrow combination | `quickNav.{single,arrows,key}` | simulated | Virtual keys select targets. Activation still requires test mode and matching focus. |
| Choose layouts, bind letters and reset | `quickNav.{configure,bind,reset}` | partial | Latin and Russian layouts, with letter bindings to predefined targets. |
| Change system key assignments, gestures or Braille settings | — | outside web | Settings apply only inside the reader. |

## Text and fields

The [text guide](https://support.apple.com/guide/voiceover/text-commands-cpvokys06/10/mac/27)
covers reading and selection. [Field editing](editing.md) also uses browser
editor actions. Every `edit.` command requires test mode and a matching editable
text or search input or textarea. Position reports exclude field contents.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Read and move through text | `text.{character,word,sentence,paragraph}.{current,next,previous}` | simulated | Characters use grapheme boundaries. Paragraphs can include inline links. |
| Spell or identify letters | `text.word.spell`, `text.{character,word}.phonetic` | partial | Textual spelling and code words approximate a spoken rendition. |
| Read lines, count them or find edge words | `text.line.{current,next,previous}`, `text.lines.count`, `text.word.{first,last}` | partial | Layout bounds approximate visibility. Line counts describe the current item. |
| Inspect formatting | `read.attributes` | partial | Only available attributes of the accessible text run are reported. |
| Inspect or move the caret | `edit.position`, `edit.{character,word,line}.{next,previous}`, `edit.line.{start,end}`, `edit.{start,end}` | partial | Logical line and grapheme counts can differ from wrapped visual movement. |
| Select or adjust a range | `edit.selection.toggle`, `edit.selectAll`, `edit.select.{character,word,line}.{next,previous}`, `edit.select.line.{start,end}`, `edit.select.{start,end}` | partial | Selection applies to the focused field. |
| Enter, replace or remove test data | `keyboard.typeFixture`, `edit.{replaceFixture,lineBreak,deleteBackward,deleteForward,deleteWordBackward,deleteWordForward,undo,redo}` | partial | Inserts use configured fixture values. Sites may intercept edits or group history. |
| Edit text in a formatting-aware HTML field | `edit.{position,selectAll,replaceFixture,lineBreak,undo,redo}` | partial | The same field commands apply to supported contenteditable roots. The selection must stay within the editing host. |
| Edit around a protected inline mention | `edit.{position,character.next,character.previous,replaceFixture}` | partial | The selection must stay on one side of the insert. A custom beforeinput handler can transform an edit. |
| Control a private editor document model | — | missing | Model-specific transactions outside the browser's editable DOM are unavailable. |
| Select page text | `selection.{start,extend,item,status,clear}` | partial | Static text in one frame. Reports size, without clipboard access or rich text editing. |
| Manage ruler tab stops in TextEdit | — | outside web | Desktop application controls. |

## Tables

See [Apple’s table guide](https://support.apple.com/guide/voiceover/tables-graphs-and-charts-mchlp2723/10/mac/27)
and the [table walkthrough](tables.md) for a concrete example.

| Task | Reader operations | Status | Scope |
| --- | --- | --- | --- |
| Inspect dimensions and reach cells | `table.summary`, `table.cell.{first,current,last}` | partial | Only accessible rows and cells are navigable. Virtual grids may declare more. |
| Move within a row or column | `table.{row,column}.{next,previous,first,last}` | simulated | Preserves the entry coordinate across merged cells. |
| Read headers or the rest of an axis | `table.{row,column}.{header,read}` | partial | Explicit references and header roles inform associations. Long phrases can be truncated. |
| Locate a sort control and return | `table.sort` | partial | Jumps to a header button. Inspect the button before explicitly activating it. |
| Mark, drop or reorder a column | `drag.{mark,before,after,drop,cancel}` | partial | Simulated HTML drag events in one document. Requires an explicitly draggable item and a cooperating destination. |
| Extend a grid selection | `keyboard.press` | partial | Shift and Control variants depend on the focused widget and its keyboard handler. |
| Play a native audio graph | — | outside web | This profile emits text only. |

The [catalog check](../tests/unit/voiceover-coverage.test.ts) expands operation
patterns and checks them against registered IDs. It detects documentation drift.
Behavior still requires browser tests and comparison with people using VoiceOver.
