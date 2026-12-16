# Project roadmap and architectural recommendations

This document records the recommended development order and future architectural considerations for the IEC language editor. It is a planning guide, not a promise that every item will be implemented, and it does not replace the language specifications in `specification/` or the implementation checklist in [TODO.md](TODO.md). It owns direction: why the work is ordered this way. Concrete tasks and open decisions live in [TODO.md](TODO.md).

## Current objective: graphical-editor MVP

The immediate goal is a useful, dependable graphical editor for the currently supported readable IL constructs. Do not let compiler or runtime work delay this milestone unless a particular change is necessary for the editor to work correctly.

A reasonable MVP acceptance checklist is:

- Open a supported `.il`, `.ld`, `.fbd`, `.sfc` or `.st` file. The current editor supports loading by dropping one file onto the editor.
- Display the parsed program in the appropriate graphical view where a graphical view exists.
- Edit supported LD, FBD and SFC structures graphically: create, rename, move, connect, update and delete elements as applicable.
- Edit the IL text directly and keep the diagram synchronised whenever the text parses.
- Switch between the text and graphical workflows without silently losing program content.
- Undo and redo editing operations reliably.
- Save or download the resulting IL text. A simple local file download is enough for the first MVP; a backend, cloud project store or multi-user collaboration is not required.
- Reopen a saved file and recover the same supported program structure and graphical representation.
- Keep representative examples and automated parser/printer/editor tests for the supported constructs.

For ST, a good first milestone is a solid text-editing experience and the previews already supported by the editor. A full graphical ST editor is not required for this MVP.

When the source is temporarily invalid while the user is typing, preserve the text. The status should explain the parse error; any old preview should not be mistaken for a current, valid rendering. Improving the visual treatment of a stale preview is a useful editor refinement, but it need not grow into a compiler-grade diagnostic system.

## Current architecture: keep it simple

The current implementation is deliberately text-backed:

1. The IL text in the textarea is the authoritative, persistent editing state.
2. `IL.parse(text)` builds an AST for the current operation.
3. The render modules turn that AST into SVG. The graph is a derived view, not an independent program model.
4. A graphical command parses the text, changes the AST, prints canonical IL back into the textarea, and runs the normal update/parse/render path again.

This is a reasonable architecture for the browser MVP. There is no need to replace it with a permanently mutable AST or introduce a framework/build system just for its own sake.

Keep these boundaries clear:

- The parser and printer define the text/AST round-trip contract.
- Editor commands change program structure; renderers display it.
- Renderers and visual layout must never determine execution semantics.
- Keep the compiler independent of the textarea, DOM, SVG and toolbar. When compiler work starts, it should consume the parsed program representation directly.
- The AST is currently syntax-oriented, not yet a complete typed semantic model. Do not assume that storing an expression as text is sufficient for compilation forever.

## After the MVP: IL-to-lowered-form pipeline

The next major engineering phase should be the correctness of the translation from readable IL to the lowered form. The lowered form is the contract that a future runtime will execute. A runtime cannot compensate for a lowering pass that changes the meaning of the user's program.

A sensible pipeline is:

```text
Readable IL
    -> parser / AST
    -> semantic analysis
    -> IL-to-lowered-form translation
    -> lowered-form validation
    -> future runtime
```

The lowerer should be deterministic and testable independently of the editor. For every supported source construct, tests should establish what lowered operations are produced and in what order. Include edge cases and interactions, not only happy-path examples. In particular, cover:

- Boolean and numeric rung evaluation, branch and split/join behaviour, and function-block pin connections.
- FBD execution order derived from signal dependencies, not from the blocks' visual positions or source display order.
- Timer, counter, trigger and function-block state and update behaviour.
- SFC transition snapshots, parallel steps, joins, entry/exit behaviour, final scans, action qualifiers and RST priority.
- Variable initialisation, arrays, strings, time values, type rules and address/I/O handling.
- Task boundaries and any shared state that can be affected by task scheduling.

The lowered-form specification is currently a design document; the existence of the specification and reference tests does not mean that a working lowerer or runtime exists. Treat each language rule as a contract and add translation tests as implementation proceeds.

## Future architecture considerations

These points are worth preserving in the design, but they are not blockers for the graphical-editor MVP.

### 0. IEC 61499 holon blocks: runtime entry point (open)

The language core for `.hd` files (BASIC, COMPOSITE, SERVICE) exists; see rule 19 in `specification/readable_il.ebnf`. Still open for runtime design:

- The runtime fires `manage`-type input events of a top-level holon once at start-up. Decided in principle; the exact order and what a restart does are open.
- How `call` and `respond` inputs of a top-level holon get their events: from variables, from a timer service block, from another holon?
- How `project.iec` references a `.hd` block (as a program instance, or a new kind of entry).
- Decided: there is no event queue. An event is a boolean that is true for one scan. A block handles every event that is true in a scan one after the other, in the declaration order of its input events, each to completion, so nothing is lost. The validator warns (`SIMULTANEOUS_EVENTS`) when two input events of one instance are wired. IEC 61499 itself describes queued event occurrences; revisit this only if events must outlive a scan.

### 0a. project.iec: one file, two models (design note)

Option A: the first keyword decides

The current `project.iec` starts with `CONFIGURATION`, and the sketch starts with `SYSTEM`. The parser looks at the first token and picks the grammar:

- `CONFIGURATION` means the IEC 61131 model: resources with tasks and `PROGRAM instance WITH task : program;`.
- `SYSTEM` means the IEC 61499 model: devices, resources and `MAP`.

Status: both forms now have a grammar (`specification/project_iec.ebnf`), a parser, printer and validator (`js/project-file.js`) and a graphical editor (the Project File mode, `.iec` files). Still open: a runtime for the `SYSTEM` form, how the function block instances of an application (the `MAP` names) are tied to `.hd` blocks and run on a resource, and the layout of a `SYSTEM` is automatic (no layout sidecar yet).

### 0b. Holon block graphics: what is still missing

Done: the block symbol, the composite canvas with free placement, the ECC state chart and graphical ECC editing (add/update steps, transitions and actions), the block index (`js/hd-index.js`) that gives instances their full pins and checks composite wiring, and graphical interface editing. Composite routes can be edited with double-click jog insertion and draggable segment handles; manual bendpoints are saved in the `.hd` layout sidecar and share the FBD line-jump toggle. Toolbars use consistent action-category groups across LD, FBD, SFC and HD.

- The ECC is drawn in one row of states; a chart with many states gets wide. Wrapping into rows is not done.
- The index is filled when a folder is opened or refreshed, when a file is saved and from the text of the active tab. An unsaved edit in another tab is used as soon as that tab has been active once.
- Algorithm programs (`.ld`, `.fbd`, `.st`) used as types in a BASIC block are not indexed yet, so `ACTION` and `VAR` types of a BASIC block are only checked by name.
- Wires are routed without avoiding blocks; a wire can cross an instance.
- A connection is made by clicking two pins; dragging from one pin to the other is not done.
- Connect mode checks a connection with the validator, so for an instance whose block is not in the index (dashed outline) nothing is checked.
- The pins of an algorithm (a program used as a type in a BASIC block) cannot be connected graphically; they are written as `CONNECT` lines in the source.
- A new instance is placed automatically in a column; it is not dropped where you click.
- `motor.hd` and `motor.fbd` in one folder would share `motor.json`.

### 1. Build a structured expression representation

Many current AST fields are intentionally stored as text: operands, function-block argument values, transition conditions, type references and initial values. ST `LOOP` bodies are also retained as raw source text. This keeps the parser and graphical editor manageable.

A compiler will eventually need to understand expressions rather than treating them as opaque strings. Plan for expression nodes that represent literals, variable references, array/member access, calls, unary operations and binary operations with well-defined precedence. The lowerer and type checker should use that representation. ST will need either a real parser or a clearly defined supported ST subset before its contents can be compiled reliably.

Do not build a full expression/type system solely to finish the editor MVP. Introduce it when implementing semantic analysis and lowering.

### 2. Preserve source locations through compilation

The current AST primarily carries line information (`line` and `endLine`) for selection and parse diagnostics. A compiler will benefit from richer source spans: start/end line, column and source offsets. Lowered operations should retain a reference to the source construct that produced them, so a runtime or compiler diagnostic can point back to the relevant IL text.

Stable node identifiers may also help later with selection preservation and mapping generated operations back to source constructs. They are useful future improvements, not a reason to delay the MVP.

### 3. Keep FBD layout separate from execution order

The visual position of a block must not decide when it executes. FBD execution order must be derived from connections and data dependencies, with explicit handling for stateful blocks and feedback loops. The renderer may arrange the blocks for readability, but its layout algorithm must not become the compiler's execution-order algorithm.

### 4. Integrate semantic validation as a distinct pass

The parser should answer whether the text is structurally valid. Semantic analysis should answer whether names, types, references, task relationships and writes are valid. Keep these responsibilities separate and give diagnostics a stable structure (severity, code, message and source span).

The shared writer-analysis core and the agreed SET/RST exception are groundwork, not a complete project-wide validator. Full GEN-2 validation, control-flow proof for mutually exclusive writers and analysis of raw ST bodies can be completed after the MVP, alongside the compiler pipeline.

### 5. Define project and execution configuration before runtime work

The `project.iec` format, task scheduling, target/I/O mapping, shared variables, watchdog behaviour and overrun handling affect runtime semantics. Resolve these as part of a deliberate runtime design, not as prerequisites for drawing LD, FBD or SFC diagrams.

### 6. Decide retention semantics before implementing persistent storage

`RETAIN` and `PERSISTENT` affect restart behaviour, save consistency, variable identity and potentially active SFC state. Their runtime meaning depends on the task model and storage strategy. Keep the questions in TODO item 6 open until the execution model is ready to be specified and tested as a whole.

## Recommended priority order

1. **Finish the graphical-editor MVP.** Prioritise editing workflows, text/graph consistency, undo/redo, file loading and saving, and loss-safe error handling.
2. **Stabilise the language contract.** Keep the grammar, AST documentation, canonical printer and tests aligned for supported constructs.
3. **Implement the compiler pipeline.** Add structured expressions and semantic analysis as needed, then implement and test IL-to-lowered-form translation.
4. **Specify and implement the runtime.** Only after the lowered-form contract is stable, settle task execution, I/O, persistence, watchdogs and other runtime concerns.

This ordering is intentional: a polished editor is useful on its own, while a correct lowerer is essential for a future executing runtime. They are separate milestones and should not be pursued as one large implementation effort.
