# Code layout

Open implementation tasks are in [TODO.md](../TODO.md). Project priorities and future compiler/runtime recommendations are in [ROADMAP.md](../ROADMAP.md).

The page needs no build step: `index.html` loads plain `<script defer>` files in dependency order.
Every file is a small UMD module (the same pattern as `js/il.js`), so it also works with `require` in node.
In the browser each module registers itself on the global `IEC` object (`IEC.svg`, `IEC.ladder`, ...).

```text
IL source text (authoritative editor state)
        | parse (js/il.js)
        v
AST (temporary parsed representation)
        | render
        v
Graph (derived SVG in js/render/)

Toolbar command: source text -> parse -> change AST -> print -> replace source text -> update()
```

The textarea is the current source of truth for editing. The editor does not keep one mutable AST as its persistent document model: `update()` parses the current text, and graphical commands parse it again, edit that AST, print it back to text, and redraw. The renderer is a projection of the parsed program, not a source of execution semantics. This is an intentional, simple architecture for the graphical-editor MVP.

A textarea cannot colour its own text, so `js/editor/highlight.js` paints a read-only copy of the source in a `<pre>` layer behind it (`#srcwrap` in `index.html`); `styles/main.css` makes the textarea's own text transparent and keeps its caret and native selection visible. The layer is rebuilt on edits and scrolls with the textarea. The palette follows VS Code Dark+: keywords and operators purple, types teal, names light blue, numbers light green, strings orange with gold `$` escapes, and comments green; the same green is used for comments in the graphical editors (`svg .diagram-comment-text`). Tokenizing is tolerant: it never throws while a person is mid-edit.

## js/render/ (pure: AST in, SVG string out, no DOM)

| File         | Purpose                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `svg.js`     | `line`, `txt`, `rect`, `circle`, `hit`, `lineGroup` string helpers                                                                                                 |
| `block.js`   | the function block symbol (name, type, pins, pin circles) and the pin names of the block types; used by `fbd.js` and `ladder.js` so a block looks the same in both |
| `ladder.js`  | contacts, coils, function blocks, branch groups, splits, fans: `series(list, top)`                                                                                 |
| `fbd.js`     | function block diagrams: `layoutFbd(diagram, types, opts)`; locked auto-layout and optional free-layout projection                                                                 |
| `fbd-layout.js` | versioned, presentation-only FBD sidecar schema, normalization, tolerant AST reconciliation and block-key migration |
| `sfc.js`     | sequential function charts: `layoutSfc(steps, joins, opts)`                                                                                                        |
| `program.js` | the whole page: LD/FBD/SFC blocks and named ST loop previews via `renderProgram(ast, opts)`                                                                                                                         |

## js/editor/ (the page: DOM, selection, toolbar)

| File                          | Purpose                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `editor.js`                   | `createEditor(document)`: builds the shared context `ed`, the `update()` loop, `commit`/`rewrite`/`edit` helpers |
| `selection.js`                | the selection state and clicks in the diagram and the text                                                       |
| `modes.js`                    | editor modes (`il`, `ld`, `fbd`, `sfc`, `st`, `hd`, `proj`, `decl`): which toolbar controls are shown; `ed.mode`                       |
| `toolbar-state.js`            | which controls are enabled, and what the fields show, for the current selection                                  |
| `source.js`, `history.js`     | textarea helpers (gutter, select lines), unified undo/redo for source text and graphical layout snapshots       |
| `highlight.js`                | syntax highlighting of the text editor: a tolerant tokenizer plus the backdrop layer that paints keywords, types and comments |
| `splitter.js`                 | the draggable divider (`#split`) between the IL text and the diagram: mouse, touch, keyboard, remembered size    |
| `validation.js`               | name, reference, time, string/value and condition rules and messages                                               |
| `render/holon.js`             | draws BASIC, COMPOSITE and SERVICE blocks as SVG: symbols, composite outlines, routed wires, line-jump bridges and editable route handles |
| `hd-event-blocks.js`           | predefined IEC 61499 event-function-block interfaces used by the holon palette, renderer and validator; interface metadata only, no runtime execution |
| `render/ecc.js`               | the ECC of a BASIC block as a state chart: states in a row, straight arrows, arcs above and below in lanes |
| `hd-index.js`                 | block name -> parsed block for the `.hd` files of the folder; keeps the last good block of a file that stops parsing |
| `render/hd-layout.js`         | the layout document of a `.hd` file (instance positions, outline size and wire bendpoints), kept in a companion `.json`; tolerant parsing |
| `editor/commands/hd.js`       | holon toolbar and mouse: drag instances and wire segments, insert route jogs, resize/reset the outline, add interface elements and event FB instances, connect pins, delete and rename |
| `editor/hd-edit.js`           | pure AST edits of a holon block: add, connect, delete and rename with cleanup of every reference |
| `validation/holon.js`         | semantic checks for IEC 61499 blocks (`.hd`): event types and directions, names, the ECC; pure, with an optional `resolve` callback |
| `validation/writers.js`       | shared normalized writer analysis for LD, FBD and SFC; collects AST writes and applies the proven SET/RST exception |
| `../project-file.js`          | `project.iec`: parser, printer and validator for the IEC 61131 `CONFIGURATION` and IEC 61499 `SYSTEM` forms; comments are kept; pure |
| `render/project.js`           | draws a project file: configuration > resources > tasks/programs, or system > devices > resources > applications with device links; pure |
| `project-edit.js`             | pure edits of a project file AST (add, map, link, rename with references, move, delete), addressed by selection paths |
| `commands/project.js`         | the Project File mode (`.iec`): own parse/draw loop (`ed.proj.update`), click and caret selection, toolbar |
| `declaration-file.js`, `commands/declaration.js` | pure edits and the graphical Declaration File mode (`.decl`): type cards, STRUCT members, enumerations, derived types; global variables use `commands/vars.js` |
| `ast-query.js`, `ast-edit.js` | pure helpers: find nodes by line, remove/rename/declare (no DOM, unit tested)                                    |
| `commands/*.js`               | one `install(ed)` per toolbar group: `ladder`, `fbd`, `sfc`, `hd`, `rename`, `move`, `delete`, `document`          |
| `commands/vars.js`            | the variable table, a pull-down drawer (`#vartable`) above the diagram (also used for `.decl` global variables and `VAR_GLOBAL` declarations in IEC 61131 `.iec` CONFIGURATION files): pure `scopesOf`/`setField`/`addVar`/`removeVar`/`renameVar`/`usageLines`/`tryChange` plus the drawer; edits go through the text and are re-parsed before they are written; configuration globals are adapted from the project-file AST and written back through the `.iec` project printer (the table is hidden for IEC 61499 SYSTEM files); in a COMPOSITE the `VAR` entries are block instances, so their Address and Initial value cells are drawn disabled (`unusedFields`; `setField` refuses those edits too); the variable whose declaration is under the caret, or whose table row has focus, lights up its uses in the diagram (`.usevar`) |

`js/sample.js` is the program shown on first load; `js/main.js` starts the editor.

In IEC 61131 `CONFIGURATION` diagrams, the outer configuration frame is selected only from its title,
and each resource frame is selected only from its resource-name handle. Resource frames are
pointer-inert layout wrappers: their task and program-instance cards remain independent click
and selection targets, so clicking inside a resource cannot steal selection from a child card.
Selecting the resource handle still outlines the complete resource frame.

In the IEC 61499 `SYSTEM` view a `DEVICE` is titled like a 61131 `RESOURCE`: a grey description eyebrow (`DEVICE`), the name in the white title style, and a green target pill showing the target without the word `ON` (the `ON` survives only in the tooltip). The per-device `RESOURCE` and the `APPLICATION` chip use the same grey-description / white-name header. The IEC 61499 `SYSTEM` view follows the same rule for `DEVICE` and per-device `RESOURCE` frames:
only the visible device/resource name handles select those containers. Their surrounding frames are
pointer-inert, while application and `MAP` cards inside a resource remain independent selection
targets. Selecting a handle outlines its complete corresponding frame.

The holon toolbar's **Event function blocks** palette adds predefined IEC 61499 FBs as ordinary
instances in a COMPOSITE `VAR` block. `hd-event-blocks.js` provides BasicBlock-shaped interface
metadata so each instance renders its event and data pins and participates in connection validation.
The supported blocks and their rough purpose are listed in
[BLOCKS.md](BLOCKS.md). These definitions do not
implement runtime scheduling, state or event propagation.

The parser stores block comments as `{ kind: 'block', text }` entries alongside existing line-comment metadata. Block comments are non-nesting and produce a source-located parse error if nested or unterminated. The printer moves them onto their own lines; comments inside a structured instruction move immediately before that instruction. Named ST `LOOP` bodies remain verbatim source, so their comments keep their original spelling and placement.

## Semantic writer analysis

`js/validation/writers.js` is a pure, shared analysis module intended for the GEN-2 semantic validator. `collectWriters(ast, { unitId })` translates supported LD coils, scopes, implicit rung-driven pins and explicit block-pin arguments; FBD output wiring (`pin => variable` inside a block call) and function-block input pins; and SFC actions and the scopes inside them into normalized writer records. `analyzeWriters(records, { mutuallyExclusivePairs })` groups them by exact (case-sensitive) target and emits one `MULTIPLE_WRITERS` warning per conflicting target. The same `operationId` groups lower-level records that are one logical operation, so an LD chain is not counted repeatedly.

Only an exactly two-writer SET/RST pair is eligible for the exception: SFC `SET`/`RST` in different steps or LD `OTL`/`OTU` in different rungs, in the same unit. The pair must also be present in `mutuallyExclusivePairs`, which is proof supplied by control-flow analysis. Different owner names alone are not proof. For SFC, the proof must account for final-scan action visits as well as active-step overlap. If analysis cannot prove exclusivity, the warning remains. The checker deliberately does not implement the full SFC/LD reachability analysis or parse raw ST loop bodies; those belong to the broader GEN-2 validator and its language-specific analyses.

## Adapter bundles (visual plug/socket)

IEC 61499 adapters bundle several connections between two blocks into one plug/socket connection. Here that is a
**presentation option only**: the `.hd` source keeps its ordinary `CONNECT` lines, and the grammar and AST are unchanged.
A bundle `{ a, b, wires, expanded }` in the `iec-hd-layout` sidecar (written only when present; `js/hd-bundles.js`,
pure) says that the listed wires between instances `a` and `b` are drawn as one **orange** wire. Collapsed, the
renderer hides the pins that only bundled wires use, adds a plug (filled, output side) on `a` and a socket (hollow, input
side) on `b`, and draws one wire with the usual route handles (its bends are keyed `a.adapter->b.adapter`). Expanded
(per bundle, or with the layout's `expandAdapters` flag) every pin and wire is drawn as usual, with an orange halo on
the wires of a bundle. Wires that disappear from the source drop out of their bundle automatically.

Toolbar (holon mode, **Adapters**): click a block, Shift+click a second one and **Bundle as adapter** (the first picked
block gets the plug; it bundles every wire between the two, later wires join the same bundle); **Expand adapters**
toggles all bundles; select a bundle wire (or a wire of an expanded bundle) for **Expand/Collapse selected** and
**Ungroup**; Delete on a bundle wire ungroups it. Every change goes through Undo/Redo and never touches the text.
Bundles exist between two instances only, not for the composite's own border pins.

Selection follows the bundle in both directions. A collapsed bundle's wire carries `data-bundle-lines`, the source
lines of the `CONNECT`s it stands for. Selecting one of those lines in the text lights the plug/socket wire (an
expanded bundle has no such wire, so the actual wire lights up as for any `CONNECT`). Clicking the plug/socket wire (or
one of its route handles) marks all those lines in the text as read-only strips (`markText(lines, { readonly: true })`,
which Cut/Delete in the text ignore, since Delete on the wire ungroups and never edits the text). The lines are looked up
by number, so they need not be next to each other; the formatter (Format button) does put the wires of each instance
pair together: its events, a blank line, its data, then the next pair.

## FBD locked and free layouts

FBD has two per-diagram presentation modes. **Locked** is the default and uses the existing automatic dependency-layer layout. **Free** is selected with the FBD toolbar's per-diagram layout toggle; it seeds missing block coordinates from the locked layout, then allows blocks to be positioned independently. Switching back to locked does not discard the free coordinates, so switching to free again restores the previous arrangement. Layout never changes FBD execution order or connection semantics: the `.fbd` source and parsed AST remain authoritative.

Free-layout presentation data is stored beside the source file: `pid_controller.fbd` is paired with `pid_controller.json`. The JSON uses format `iec-fbd-layout` (currently version 2), has a version number, and is keyed first by `DIAGRAM` name and then by block instance name. Each diagram may store `layout`, block `{x, y}` coordinates, legacy compact `inputOrder`/`outputOrder` lists, fixed-row `inputSlots`/`outputSlots` arrays (where `null` represents an empty slot), and `wires` bendpoints. Block instance names are stable within a diagram; the rename command migrates the associated coordinate and wire keys. No graphical IDs or comments are added to the IL source.

Sidecar reconciliation is deliberately tolerant. Missing block positions are seeded from the automatic layout, unknown keys do not prevent rendering, and stale diagram/block/wire entries are pruned only when saving a valid source document. This means temporary edits in the text pane (including a rename that is later undone) do not immediately destroy saved layout metadata. A malformed sidecar produces a notice and the editor starts with a fresh layout rather than rejecting the `.fbd` file.

In free mode, declared `VAR_INPUT` variables appear in a fixed left column and `VAR_OUTPUT` variables in a fixed right column. Each column starts with 20 fixed row slots; unused rows are shown as empty, muted inactive slots, and the column grows if the interface declares more than 20 variables. Drag a variable onto any slot (including an inactive slot) to move it there; the entries between the source and destination shift to leave the moved variable in its chosen row. The up/down controls and Arrow Up/Arrow Down keys move a focused variable one slot at a time. Slot positions are persisted as nullable `inputSlots`/`outputSlots` arrays; the compact order fields remain for compatibility. Wires and short stubs follow the variable's actual row and still reflect only real pin references and output wiring (`pin => variable` in the block call). A variable can also be selected then applied to a compatible block pin, or dragged directly onto a pin. The `+` control in either column adds an interface variable, double-click renames a row, and right-click deletes the variable together with its FBD uses. The columns and their connection stubs scroll with the FBD canvas. They are presentation/connection affordances only; the resulting connection is written back into `.fbd` source syntax: an input as `pin := value`, an output as `pin => variable` inside the call of its block. A diagram holds only block calls; there is no stand-alone `variable := block.pin;` statement. A selected output stub deleted in the diagram removes just that `pin => variable` from its call.

Free-layout wires use obstacle-aware orthogonal routing. The router treats every function-block rectangle as an obstacle with a small clearance and uses a Manhattan-grid path search to find a path around blocks; output pins leave to the right and input pins are approached from the left. Input-pin routes prefer a vertical riser beside the destination block and a short horizontal pin lead, rather than a long horizontal run along the input-label row. The fixed VAR_INPUT and VAR_OUTPUT bars are also hard routing obstacles: routes may terminate exactly at a bar edge, but may not cross the bar body. Output-variable wires route through a vertical riser in the canvas before a short horizontal stub enters the selected VAR_OUTPUT row; the entire route is constrained to the canvas side of the output column, so it can never detour around the column’s right edge or loop back to the terminal. The riser is never placed on the column boundary, so it remains visibly separate from the bar and has an editable vertical handle. Blocks are clamped to the canvas area to the right of VAR_INPUT so older sidecars cannot leave them underneath the fixed input bar. Each automatic route shows one draggable handle on its most movable interior vertical segment; endpoint leads and horizontal segments do not get default handles. Handle placement considers available travel in both directions, so it does not select a segment that is locked by nearby obstacles. Double-clicking a wire inserts an orthogonal jog and reveals draggable handles for the movable segments of that manually edited wire. Dragging a handle keeps the endpoints attached, preserves a minimum connector length, and prevents adjacent legs from reversing. When a requested drag reaches a block/column clearance, it is clamped to the nearest safe position instead of rejecting the whole movement. Terminal stubs are checked against the actual attached variable-column edge rather than the expanded clearance margin. Handles are painted above line-jump bridges, and jump overlays do not intercept pointer input. **Reset wire route** removes the stored bendpoints and restores the single default vertical handle while returning the wire to automatic routing. Perpendicular crossings use line-jump bridges in both locked and free modes. The bridge and the restored crossing segment preserve the dash pattern of dashed previous-scan feedback wires and dashed variable-column connections. Routes are keyed by their source/target block pins (or by the input/output variable row for sidebar connections).

Saved wire bendpoints are routing waypoints only; the live block pins and variable-row stubs remain the authoritative endpoints. When a block moves, the renderer reroutes each part between those waypoints around the current block and column obstacles, rather than blindly connecting old coordinates or moving a pin endpoint. Saved waypoints are no longer rewritten to the pin-row Y coordinates; the router connects them to a local pin-approach corridor. A saved waypoint that has become enclosed by a block or sidebar is ignored so stale manual geometry cannot force the wire through an obstacle. Bend insertion uses the closest actual segment (including short first/last segments), and segment dragging changes only the selected orthogonal segment. Wire waypoint coordinates may be negative relative to the diagram origin and are preserved as-is in the sidecar.

Graphical layout edits participate in the same Undo/Redo history as source edits. Each history entry captures the active source text and the relevant serialized layout snapshot (`.fbd` or `.hd`), so double-click bend insertion, segment moves, block moves, variable-row changes, route resets and layout-mode changes can be undone and redone without changing the source logic. Switching workspace tabs resets history to that tab's source and sidecar snapshot.

The workspace loads and saves the sidecar automatically when a folder is opened through the File System Access API. The sidecar is a sibling file and participates in tab dirty-state and Save All. In directory-picker fallback or single-file mode, the browser cannot overwrite the sibling JSON file; source edits can still be downloaded, but the editor warns that graphical layout metadata cannot be saved until the project folder is reopened in a File System Access-capable browser.

## Holon composite layout and wire editing

A `.hd` file can have a presentation-only companion JSON file. The `iec-hd-layout` sidecar is version 2 and stores the composite outline size, instance positions, and manual wire bendpoints keyed by `from->to` pin references. Version 1 sidecars are upgraded in memory; saving writes the version 2 shape. None of this metadata changes the `.hd` source or connection semantics.

Composite wires use the same orthogonal-route helpers as free-layout FBD. Double-click a wire to insert an orthogonal jog; drag a route handle to move an interior segment while keeping the endpoints attached and respecting instance clearances. Automatic forward routes also treat the two shoulders beside the outline's stepped neck as walls, so a wire from a border pin runs inside the block instead of along the outside of the step. Handles are painted above line-jump bridges. The shared **Line jumps** checkbox controls crossing bridges in both FBD and composite Holon diagrams. Select a wire and use **Reset wire route** to remove its manual bends; **Reset layout** also clears all wire routes. Wire and instance layout edits are part of the same Undo/Redo history as source edits.

## Pins in ladder

A function block in a rung (TON, CTU, R_TRIG, SR, ... or a called `FbCall`/`FUN`) is drawn with `block.js`, exactly like in the FBD.
The rung wire enters the first input pin and leaves by the first output pin. The incoming rung signal is the implicit value of that first input pin for every function block; do not repeat it as a named argument (for example, omit `S1 := set_pb` after `XIC set_pb`). In a series chain, the preceding block’s first output therefore feeds the next block’s first input. `FUN instance();` calls a user-defined function or function block; its declared type supplies known pins, `in` is added as its default boolean rung input, and pin names used by `SCOPE` are inferred when the type is not in the built-in library. Every pin circle is clickable (`data-ld`).
Select a pin, then press a contact (input pin) or coil (output pin) button (`attachToPin` in `commands/ladder.js`):

- On the main pins (the ones the rung wire runs through) the element goes into the rung itself: a contact before the block, a coil after it.
- On any other pin it becomes a `SCOPE` of that pin, immediately after the block. `SCOPE` is source syntax only: no frame or label is drawn in the ladder graph. The block draws side pins on their own rows and stretches vertically (`pinOffsets`) so each scoped pin sits at the height of its row and every wire is straight. Side-pin connections follow the block's position in the rung: the first block's side inputs are fed from the left power rail, while its side outputs end in a coil and a small continuation square; middle blocks use a square before each side-input row and a coil-plus-square after each side-output row; the last block uses the same square-started side inputs, but its side outputs continue to the right power rail. A block that is both first and last uses the first-block input rule and the last-block output rule. The last block's output rows stretch downward when needed to clear later rung content. The default pins remain on the straight rung wire, so the previous block's default output feeds the next block's default input. A `SCOPE` on a main pin is drawn inline with the rung.

## Ladder column grid

Rungs are laid out on one grid shared by the whole program, with the spacing rule of the Siemens TIA Portal
editor: **equal columns, whole rows, one coil column.** The constants are at the top of `render/ladder.js`.

- **Equal columns.** Every column is `PITCH` px wide (`PITCH_MIN` = 150, or more when a contact/coil name is too
  long for it; `gridColumns` rounds the widest symbol up to `GRID` = 10 and uses that for every rung). The width of
  a column never depends on the names or neighbours of its cells, so contacts, coils and blocks of different rungs
  line up, and a long name only widens all columns equally.
- **Where things stand.** The first element of every rung is in column 0, the next in column 1, and so on. A
  contact, coil, NOT or numeric symbol is centred in its column. A function block is centred in the columns it
  needs, but always in at least `BLOCK_MIN_COLS` (2) so that blocks with and without constants on their pins stand
  at the same x; up to `LABEL_ROOM` px of those constants may hang out to the left without widening the block.
- **Bars on boundaries.** A BRANCH group takes whole columns (each of its columns is a multiple of `PITCH`, shared
  by all its paths) and its vertical bars stand on column boundaries, with no padding. The element after a group is
  in the column after it, and two groups side by side share the bar between them. A group at the start of a rung
  uses the left power rail as its bar.
- **Whole rows.** The paths of a group or of a fan are stacked a whole number of `ROW_PITCH` (100) px apart
  (`rowStep`): one row when the paths clear each other (`ROW_MIN_GAP`), more for a tall block.
- **One coil column.** The coil column comes after `max(MIN_COLS, longest rung)` columns of logic, so coils stand
  at the same x in every rung (at least `MIN_COLS` = 4 columns before them). Coils are centred in it, so the gap to
  the right rail mirrors the gap to the first contact. It holds the coils that end a rung, the coils at the end
  of each path of a SPLIT fan (a coil directly before a SPLIT joins the fan as a path of its own, so
  `OTE motor; SPLIT OTD lamp;` draws two parallel coils), and the coils read from the side outputs of the last block.
  A fan that holds only coils puts its bar on the left boundary of the coil column. Output-pin coils on earlier
  blocks stay beside their block and end in continuation squares.
- A fan that holds more than coils (a block, say) puts its bar after the previous cell, and what its paths hold is
  centred in whole columns after the bar.
- A BRANCH group directly followed by the output fan shares its JOIN bar with it (`group(g, ctl)` with `merged`):
  path i leaves on the row of branch i, as in the Siemens editor. `NOT;` is a leaf symbol (`--| NOT |--`).
- A joined BRANCH group nested at the end of a branch shares its parent's convergence bus. The nested paths are wired
  directly to that bus, so nested JOIN operations do not produce a sequence of short, offset vertical bars.
- Contacts that feed the other input pins of a block (`SCOPE bay CD XIC ...`) stand in the column before the block,
  in line with the contact on the main pin. The first block's side-input rows are fed from the left power rail;
  side-input rows on later blocks start with a continuation square.
- `gridRung(list)` returns a plan; `gridColumns(plans)` picks the pitch, builds every plan with it (`build(pitch)`)
  and returns the shared grid `{ P, N, W, zoneW }`; `plan.layout(grid)` then places the rung. `series(list, top)`
  without a grid is the older sequential layout, still used inside SPLIT paths and SCOPEs; BRANCH groups use the
  same pitch and row rule there too.

## Selecting in the text lights up the diagram

Moving the caret in the text calls `selection.mark(line)`. `highlight()` lights the drawn element that carries that line (`g[data-line]`); `extend()` then covers lines that have no element of their own:

- A top-level keyword line (or its `END_` line) lights the whole block through its `rect.bframe[data-block-line]` frame (drawn by `program.js`). A `RUNG` also becomes the selected rung, so it can be renamed and moved. In a `.hd` file the BASIC/COMPOSITE/SERVICE line enables Rename for the block itself; in a `.st` file the rename field is shown so a `LOOP` can be renamed.
- `SCOPE` in a rung lights the pin it drives or reads (`ed.fbd.showScope`, the same pin selection as a click on the pin row) and the logic inside it.
- In an SFC, the `ACTION` line (or its `END_ACTION`) lights every box drawn for that action (all boxes share `data-line` = the action's line; one box per `SCOPE`, plus one for the action's own `FOR` lines). A `SCOPE` line (or `END_SCOPE`) lights only the `instance.pin` label of its box (`.scoperow[data-scope-line]`). A `FOR` line lights only its own row (`.forrow[data-for-line]`, from the non-enumerable `line` of each target), whether the FOR is in the action or in a scope.
- In a `.hd` file a `CONNECT` line lights all the wires it draws (`.hd-wire-group`) or, in a BASIC block, its WITH association (`.hd-assoc[data-assoc-lines]`); an ECC transition lights its arrow.

Painted source-line highlights are owner-scoped. `selection.markText(lines)` writes the default
diagram-selection channel; features such as the Holon event table use a named channel (`owner: 'events'`).
The overlay draws the union of active channels, and `clearTextMarks(owner)` removes only
that owner's lines. Editing source clears every channel because line positions may have changed.
This prevents a caret/select event handled by one feature from erasing another feature's highlight.

## Adding a toolbar command

1. Put any tree manipulation in `ast-edit.js` (and a test in `tests/test_editor_modules.js`).
2. In the matching `commands/*.js`, add the button handler: `ed.parseOrNote()` -> change the AST -> `ed.commit(ast)` (keeps the selection) or `ed.rewrite(fn)` (clears it).
3. If the button depends on the selection, enable it in `toolbar-state.js`.

## The PROGRAM wrapper (`js/program-file.js`)

Every source file is one program, and the editor treats that as implicit: the text area, the parser and
all commands see only the declarations and the rungs, diagrams, charts or loops. On disk the same file is
wrapped, the way any other editor (Notepad, say) shows it:

On disk (what another editor shows):

```text
PROGRAM simple_program
    VAR
        motor : bool;
        motor_ok : bool;
    END_VAR;

    RUNG motor_indication
        XIC motor;
        OTE motor_ok;
    END_RUNG;
END_PROGRAM;
```

In this editor (the same file, wrapper hidden):

```text
VAR
    motor : bool;
    motor_ok : bool;
END_VAR;

RUNG motor_indication
    XIC motor;
    OTE motor_ok;
END_RUNG;
```

File names use lowercase-kebab-case and their `PROGRAM` identifiers use lowercase_snake_case;
`defaultName` converts the file-name form to the program-name form. `unwrap` strips the wrapper when a file
is opened or dropped on the editor and remembers the program name on the tab; `wrap` writes it back,
indented one level, on Save (and for the download fallback). It applies to
`.il`, `.ld`, `.fbd`, `.sfc` and `.st` files only; `.hd` holon files are never wrapped. A file without a wrapper (an older file) is shown as it is
and gets a wrapper named after the file when it is next saved; a new file starts as an empty program. A
wrapper that is incomplete (no name, no `END_PROGRAM;`, code after it) is reported and the file is shown and
saved exactly as it is, so nothing is lost. Comments outside the wrapper end up at the start or end of the
editor text. `IL.parse` itself does not accept `PROGRAM`: it is a file-storage convention, not part of the
language the editor edits. The example files in `examples/` are stored in the wrapped form, and tests read
them through `tests/example_files.js`, which unwraps them.

## Block labels are handles

Every drawn block starts with a bold `RUNG name`, `DIAGRAM name` or `CHART name` label, and a `LOOP name`
card carries its own header. The label is the graphical handle of the block: a click selects it (a rung
through `sel.rung`, the others through `sel.line`, which is the line of the keyword; see `q.blockAt`), and
then Rename, Delete selected and Move earlier/later work on the whole block. Move swaps a block with the
previous or next block of the same kind. Renaming a diagram also moves its entry in the FBD layout
document. Block names are unique per kind.

## Modes

The toolbar shows only the controls of the current mode. Graphical commands are organized into shared bordered `.tool-cluster` sections with small category headings; use the same pattern for new controls across LD, FBD, SFC and HD. Mark a control or a `<div class="grp">` in
`index.html` with `data-modes="ld sfc"`; it is shown in exactly those modes. Plain text (`text`) is the default mode and shows none of them.
Dropping a file selects the mode from its extension. Only an `.il` file can switch mode, with the select
in the header; `.ld`, `.fbd`, `.sfc`, `.st` and `.hd` fix it. ST files can contain multiple named `LOOP` blocks; their source is retained as plain Structured Text. Put a new button in the group of its language.

## Tests and formatting

`npm test` runs all tests. `npm run format` runs Prettier (`npm install` first).

## Editing parallel ladder paths

The LD toolbar exposes **Add parallel branch** (`PAR`) and **Add output branch** (`OUT`).
Selecting an ordinary instruction and choosing Add parallel branch wraps it in a `BRANCH`
group with a second path. Selecting a branch frame or an instruction inside a branch adds a
sibling path to that same group. **Nest parallel branch** wraps the selected instruction in a
new nested group, including when the instruction is already inside another branch. The paths reconnect automatically at the group's right edge;
no explicit graphical join button is required for ordinary boolean ladder paths.

Add output branch inserts a `SPLIT` path after the selected instruction. Selecting an existing
`SPLIT` path and choosing the command again adds another path beside it. Selecting the fan's
main/tail path inserts a new side path before that main path. **Delete selected** removes the
selected branch or split path without deleting the other paths.

For a branch group at the start of a rung, the left power rail itself is used as the
common source: every parallel path leaves the rail directly, and the paths merge at one
vertical connector after their contacts. No separate splitter bar is drawn inside the
rung. The same rail-aware rule applies to a leading `BRANCH` in an input `SCOPE` whose
input row is fed from the left rail: each alternative is wired directly from that rail,
without a redundant inner splitter. A branch group after preceding logic in the rung or
inside a `SCOPE` retains its own local splitter and merge connectors.
Fan order (`fanOrder` in `ladder.js`): what follows the SPLITs is not a SPLIT, so it is the part that carries on
along the main rung line and it is drawn level with the main line. The SPLIT paths drop below it, stacked bottom-up in
source order (the last SPLIT directly under the tail, the first SPLIT at the bottom). A fan with no tail keeps source
order, with its first path on the main line. This holds in the grid layout (`gridRung`) and in the sequential
layout (`fan`).
Consecutive output `SPLIT` paths share a right-side vertical junction trunk, with junction
dots at each output row and each path continuing to the right power rail.
Free-layout FBD input variables are labelled in the VAR_INPUT column only; their duplicate pin-side literal text is suppressed so dashed variable wires remain unobstructed. Literal constants continue to be labelled beside block pins.

**Auto-arrange** is available in FBD (free). It rebuilds a presentation layout from the existing AST dependency graph without modifying `.fbd` source. The arranger assigns blocks to left-to-right dependency layers (using the same feedback-edge analysis as the locked renderer), then runs alternating barycenter sweeps to reduce crossings between blocks in adjacent layers. It places blocks with enough width for wire lanes and input labels, vertically centers shorter layers, and leaves space for the fixed input/output columns. After applying the new positions, stored manual wire bends are cleared so obstacle-aware orthogonal routing can find fresh paths for the new geometry. The operation is one combined source/layout Undo step; Undo restores both the previous block positions and manual routes. The algorithm is deterministic so pressing Auto-arrange repeatedly produces the same layout for unchanged source.


### FBD (free) variable-column routing

Connections to `VAR_INPUT` and `VAR_OUTPUT` rows use short horizontal terminal stubs. Their routing lanes remain outside an 8 px clearance envelope around each variable column, so automatically routed or manually edited vertical segments do not run along the column boundary. Input-variable wires leave the right edge of `VAR_INPUT` horizontally before turning into the canvas; output-variable wires approach the left edge of `VAR_OUTPUT` horizontally. These terminal stubs remain attached to the selected variable row when column entries are reordered.


### IEC 61499 project-view selection

DEVICE, device RESOURCE and APPLICATION frames are layout wrappers, not selection targets. Each
frame is selected only through its title/name handle. MAP rows remain separate selectable elements
inside the application wrapper, so clicking a mapped function block cannot be intercepted by the
application frame. Selecting an application title highlights its enclosing frame without making
that frame pointer-active. The SYSTEM renderer gives each nesting level generous insets and uses
separate gaps between sibling resources, applications and MAP rows, so the DEVICE > RESOURCE >
APPLICATION > MAP hierarchy reads as distinct layers rather than tightly nested outlines.

## Floating toolbar (js/editor/floating-toolbar.js)

The old button bar (`#bar`) and the header buttons Save, Delete selected, Undo, Redo and Format are no longer visible. They stay in `index.html` as a hidden command layer, so each command keeps a single implementation and its enabled/disabled state; `floating-toolbar.js` is the only visible way to reach them. It provides the floating tool strip (select, connect, branch, split, nest, fork, sync, add, more), the add-element palette and "more" menu, the right-click horizontal menu, double-click renaming, the Ctrl+Y and Delete shortcuts (Ctrl+S, Ctrl+Z existed), the format icon at the bottom-left of the text pane, the view-option icons (line jumps, hide actions, return arrows, layout lock, auto-arrange), the empty `.iec` chooser and the dashed "add a type" dock of Declaration Files.

Undo/redo: the textarea keeps the browser's own undo while the person types, but a graphical or toolbar edit is written programmatically, which the browser's undo stack never sees. So the editor marks such writes (`ed.programmaticWrite`, cleared on the next `input`), and `commands/document.js` handles Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y with the editor history whenever the textarea holds focus and the last change was one of those (`js/editor/history.js`).

`js/editor/reorder.js` adds drag-to-reorder in the diagram pane: block labels (rungs, charts, diagrams, loops, holon blocks) move the item in the AST, Declaration File cards move their `TYPE` item, and project-file name handles dropped on a sibling press Move earlier/later (an application dropped on a resource, another application or a map re-maps it there (`moveApplication`), a mapped block dropped on a resource, an application or another map re-maps it (`mapBlock`) — dropping it on an empty resource creates the application block there with just that cell, and a drop on a whole DEVICE resolves to its nearest RESOURCE frame, and a resource dropped on a device moves it (`moveDeviceResource`); while dragging, the DEVICE / RESOURCE / APPLICATION frames become pointer targets and highlight (`#view.reorder-project`), and the frame under the pointer is also resolved by bounding box (`frameAt`) so a drop lands even where a frame is pointer-inert, the application drags as its whole chip (its title, header text, eyebrow and chip body are all handles), and the move plays a keyed FLIP). Reorders use the same live displacement as the variable table: the grabbed element follows the pointer while the elements between the old and the new slot slide one place aside (`nearestCenter` / `nearestCenterY` / `displacement`), then it settles into its slot before the edit is written. Top-level blocks are wrapped in one `<g>` each (`wrapBlocksList`) so a whole block — frame, comments, label and drawing — slides as a unit. Double-click editing (in `floating-toolbar.js`) picks what to edit from the word under the pointer and the current selection: a name, a pin value, a block type, a transition condition, an ECC algorithm, an SFC action value or scope, a timer preset, a project field, or (ladder contacts and coils) a variant chooser. Delete clears a selected pin before deleting the element.

`js/editor/nodes.js` implements the ladder connection nodes. `ladder.js` draws a dot (`.ld-node`, with `data-node-after` / `data-node-before` holding the source line of the neighbouring element) after every element and before the first element of every path, but only when `renderProgram` gets `nodes: true` (the editor always does; tests do not). The dots are hidden by CSS until the view-options toggle is on, Ctrl is held, or an element is being dragged. A selected node is handed to the ladder commands with `ed.nodes.take()` (`useNode()` in `commands/ladder.js`): it becomes "insert after that element" (or `sel.insertBefore` at the start of a path), and branch/split/nest then work at that spot. Dragging an element onto a node moves it (`moveToNode`).

In a project file a task-to-program link has no line of its own: it lives on the program's `PROGRAM ... WITH ...` line, so `commands/project.js` selects a link without moving the text caret onto that line, keeps the selection when the caret does land there (`update`/`follow`), and removes only the link on Delete/Backspace (`removeSelectedLink`, reached from both the textarea and the document key handler; the textarea's own Delete would remove the whole program line). Connecting a task to a background program through the Connect tool gives it that task (a WITH).

Project connection points: `render/project.js` draws a point (`.pj-port`, `data-port="kind|a|b"`) at the bottom of every task and of the new BACKGROUND block (a task-sized card for programs without a task), at the top of every program instance, and, in an IEC 61499 system, on every mapped block and device resource. `js/editor/connect.js` is the Connect tool of the floating toolbar for `.iec` files: click two points (or drag from one to the other) to map a program to a task / the background, or a block to a resource, through `ed.proj.apply`. A point is the dot itself or the element's own box (`portFor` / `portKeyForPid`): clicking the `slow` task box and then the `p_loops` program box links them, as does clicking their dots. Points that fit the pending one are outlined; Esc cancels, then leaves the mode.

Also in `floating-toolbar.js`: double-click on a JOIN label or an SFC action qualifier opens a row of choices (operator with its symbol, or the qualifier); right-click adds "Add ..." chips for the elements that fit the selection (SFC/ECC transition and action, project kinds); a selected or hovered FBD pin shows a small tooltip with its type; Shift+click on an FBD wire resets its route; every FBD diagram name has a lock icon; hovering an SFC step slowly shows "+ Action" and "Make initial". In `reorder.js`, a task and the program instances that run in it move as one entity. The holon's ECC section is headed CHART, and the resource target in a configuration is shown as a green cell without "ON".

Holon canvas items: in Connect mode an event pin followed by data pins stays selected (stitching, `hd.js` `onViewClick`) until Esc, which builds a WITH association with one `CONNECT` line. A right-click on a COMPOSITE canvas, then "Add...", places the next added instance or event function block at that point (`ed.hd.setPlacement`; the outline grows to fit through the existing minimum-size rule). The view options show the adapter toggle (selected adapter, else all), bundle, ungroup and an outline-size slider (`ed.hd.setOutline`); each block name has a line-jump icon. Double-clicking an ECC action offers the algorithm instances of the block, or, on an event name, its output events.

FBD connect: clicking an output pin and an input pin already connected them (`clickPin` in `commands/fbd.js`). The floating toolbar's Connect tool (`ed.fbdConnectActive()`) keeps the output pin selected after each connection so it can feed several inputs; Esc leaves the mode. Whenever an FBD pin is selected, `markCompatible` outlines (`.pin.compat`) the opposite-direction pins for which `pinConnectionError` reports no problem.

SFC multi-selection (`js/editor/sfc-multi.js`): Ctrl+click on steps builds an ordered pick list (a plain click clears it; a step that is already selected counts as the first pick). With three or more picks the Fork tool uses the first as the basis and the rest as targets, and the Sync tool uses all but the last as sources and the last as the target. The tool asks for the transition condition and then presses the existing `Add fork` / `Add sync join` command, so the edit is the same as with the tick-lists, which remain the fallback with fewer picks.

SFC variable edit areas: when `renderProgram` gets `varBars: true` (the editor always does), every FOR row of an action box carries transparent edit areas: `.actvar` over the variable, `.actval` over its assigned value and `.actscope` over a SCOPE's `instance.pin` label, plus a small bar (`.actvar-bar`, blue, fading in on hover) before the variable of rows without a SCOPE. Double-clicking one of these *sets* that field (a local edit, never a file-wide rename): a plain variable offers "Set value..." and "Add scope..." (`applyScope`; the printer tolerates an action whose FOR lines have all moved into SCOPEs), a scoped variable sets the target, the value sets the literal and the scope label sets `instance.pin`. The whole-word rename of transition conditions (`astEdit.renameInExpression`) is only used when a declaration or function-block instance is renamed.

Drag copy: while a rung/chart/diagram/loop/holon block or a project element is dragged, `reorder.js` shows a translucent copy of its drawn parts (`.reorder-ghost`, a fixed-position SVG cloned from the parts between its `bframe` and the next one) that follows the pointer. The ghost and every cloned child get `pointer-events: none` (both in CSS and inline), so `elementFromPoint` returns the real drop target underneath rather than the ghost. A drop reports what it did in the status line, and dims the original. Declaration cards are dragged like the variable-table rows: the grabbed card follows the pointer while the cards between the old and the new slot slide one place aside (`nearestCenter` / `displacement` in `reorder.js`), then the card settles into its slot before the edit is written.

New block in a 61499 application: every application (in a resource, or in the "not mapped" strip) has a connection point. In the project Connect tool, joining it to a device resource asks for the function block instance name (`ed.floating.ask`) and maps it there (`mapBlock`).

Follow-up fixes (see `ui/issues.txt`): project texts carry `data-pj-field` (`name`/`value`) so a double-click edits exactly that field (`openProjectField`); SFC scope labels are editable and the qualifier menu matches the drawn abbreviation as well as the full name; the context-menu "Add ..." rows include the shared name/operand field (LD/FBD); the SFC Chart and Action rows carry their own labelled fields, so an action's name/target is explicit; the ladder **Join** tool (`#ldJoinBranch`) inserts a JOIN after the branch selected by its dot, splitting the group there (`addJoinAtBranch`; the branches up to and including it become one group, the rest continue in series; the operator comes from `#ldJoinOp`). The right-click menu offers the five operators as "Set JOIN OR/ADD/SUB/MUL/DIV" chips when a branch is selected. **Nest** (`#ldNestBranch`) is separate and only wraps a single instruction in a new nested parallel group; the top-level name box is tight to its text (`labelWidth`), so the lock / jump icon hugs the name; `Delete` never deletes a block while a pin is selected (it clears the pin value, then its network); and a block-type change (`applyBlockType`) keeps the pins the new type shares with the old one (so a timer keeps its `PT` preset) and drops the rest: for a ladder instruction it changes the op shown on the line (`TONR t_off(...)`) and keeps the instance's declared type in step, for an FBD call it changes the declared type. In `reorder.js` tasks and programs are separate drag entries (a program dropped on another task or program changes its task), the drop target falls back to a pointer-inert DEVICE/RESOURCE/APPLICATION frame's name handle, and reorders use a keyed FLIP that wraps a whole block so it slides as one. In `connect.js` a half-made connection survives the redraw a selection causes.
