# Project TODO

> **Current project focus:** deliver the graphical-editor MVP first. Compiler and runtime recommendations are recorded separately in [ROADMAP.md](ROADMAP.md); they are not all immediate TODOs.

This file owns the work queue: concrete tasks, decisions and open questions. Direction and priority order live in [ROADMAP.md](ROADMAP.md).

1. Block comments — implemented

Block comments `(* ... *)` are preserved as structured AST comment entries and printed back by the canonical printer. The tokenizer reports unterminated comments and rejects nested block comments with a source location. The existing line-comment AST and printer behaviour remains unchanged.

Agreed design:
- Preserve block comments in the AST as `{ kind: 'block', text }` entries in the relevant comment list.
- Do not support nesting; reject a second `(*` before the closing `*)` with a clear parse error.
- Move block comments to their own lines when printing. If one appeared within an instruction, place it immediately before that instruction. Comments before a block's closing keyword remain before the closing keyword.
- Keep ST `LOOP` source verbatim, including any block comments inside its body.

Implemented in `js/il.js` and `js/render/program.js`; grammar and AST/reference documentation updated. Parser/printer tests cover declarations, LD, FBD, SFC, ST, multiline comments, EOF comments, inline comments, nesting rejection and unterminated comments.

------------------------------------------------------------------------------------------------------------------------------------------

2. AST validation and type checking
Implement a semantic validation pass for the IEC 61131-3 editor.

Currently, the parser checks syntax, but does not check whether names, types and references are semantically correct.

The validator should be a separate module that produces diagnostics with severity (error, warning or note) and source line information. It should eventually also be reusable by the transpiler.

The planned validation rules are:

- Every used variable must be declared.
- Rung and step names must be unique.
- Names are case-sensitive.
- No implicit type conversions.
- Mixed types in a rung are errors.
- OTE target type must match the rung value type.
- OTL and OTU require Boolean values.
- Numeric branches require a JOIN.
- Conflicting timer or counter presets produce a warning; the instruction preset takes precedence.
- RISING and FALLING operands must be declared Boolean variables.
- Multiple operations writing to the same output or driving the same block pin must produce a warning across LD, FBD and SFC. A chain counts as one operation. The shared normalized analysis core now exists in `js/validation/writers.js`; connecting it to the future project-wide validator and supplying proven mutual-exclusion relationships remain pending.
- Every SFC chart must have exactly one INITIAL STEP; chart names must be unique in a file.
- SFC transition targets and join sources must exist in their own chart.
- Unmatched SFC forks produce warnings.
- Ambiguous transition structures must be reported.
- FBD blocks must be declared.
- Loops without a stateful block in FBD are errors.
- Blocks without runtime implementations are errors.
- Address rules must be checked: %I only in VAR_INPUT, %Q only in VAR_OUTPUT, %M only in VAR. Only one variable per address.
- Wildcard addresses without a project.toml assignment are errors.
- Atomic operations may have at most one operand.
- RETAIN and PERSISTENT: only in VAR, VAR_OUTPUT and VAR_GLOBAL; never on VAR_INPUT, VAR_IN_OUT, VAR_EXTERNAL or VAR_CONST; never on a %I or %Q address; never both on one block. (The existing parser test uses `VAR_CONST RETAIN`, which the validator will report.)

Discuss the architecture, diagnostic format, severity of each rule, and testing strategy before implementation. Do not implement everything in one large change.

------------------------------------------------------------------------------------------------------------------------------------------

3. SFC final scan of actions — semantics specified; runtime pending

Design decisions agreed:
- Derive the final-scan condition from existing flags: `!step.X & step.P`. Do not add another stored step flag.
- Every action attached to the step is visited once more during this final scan.
- The final visit does not extend ordinary active-step output behaviour. Qualifier-specific effects remain distinct: active-only effects stop, `PUL FAL` pulses, and `RST` gets one final cleanup visit.
- `RST` remains overriding and wins after all other actions, including actions in their final scan.

The lowered-form and language reference now define this model. A scan-level reference test covers normal active execution, deactivation, exactly one final scan, the exit pulse, final RST cleanup/priority, and the following inactive scan.

Remaining implementation work: this repository currently has no SFC transpiler or runtime. When one is added, it must lower/evaluate each action using the derived final-scan condition and apply the qualifier-specific effects described in `specification/lowered_form.ebnf`. The parser and AST are unaffected.

------------------------------------------------------------------------------------------------------------------------------------------

4. SET/RST and the two-writers warning — rule agreed; shared analysis core implemented

Design decisions:
- Exempt exactly one intentional SET/RST pair targeting the same variable.
- The operations must belong to different owners: different SFC steps or different LD rungs.
- Different owners are not enough: the owners must be proven unable to execute together. For SFC, proof must include the final-scan visit, not just non-overlapping `.X` flags. If the validator cannot prove this, it warns.
- A third writer restores the warning. Two SETs, two RSTs, same-owner pairs, and cross-language pairs are not exempt.
- Apply the exception to SFC `SET`/`RST` and LD `OTL`/`OTU`. Do not infer equivalents from ordinary assignments or FBD blocks.
- Use one central writer checker in GEN-2. Language-specific analyses provide normalized writes and any proven mutual-exclusion relationships.

Implemented in `js/validation/writers.js`:
- `collectWriters()` adapts currently represented LD rung coils, scopes, implicit rung-driven pins and explicit block-pin arguments, FBD output wiring (`pin => variable`) and function-block input pins, and SFC actions and the scopes inside them to normalized writer records.
- `analyzeWriters()` groups writes by exact, case-sensitive target, counts records sharing one `operationId` as one logical operation, and reports `MULTIPLE_WRITERS` warnings.
- The SET/RST exception requires an explicit pair in `mutuallyExclusivePairs`; the checker never guesses based only on different step/rung names.
- `tests/compiler/test_writer_validation.js` covers accepted and rejected pairs, missing proof, a third writer, same-owner and same-kind pairs, cross-language pairs, chain grouping, case-sensitive targets, and the AST adapters.

Remaining integration work: item 2's full project-wide semantic validator is not implemented yet. It must call this shared checker for all program files and produce the mutual-exclusion proof using SFC/LD control-flow analysis. Raw ST loop bodies are source text in the current AST and need a separate ST write-analysis strategy if they are to participate in cross-language writer detection.

------------------------------------------------------------------------------------------------------------------------------------------

5. project.iec: parser, validator and open runtime questions
The file format is specified in specification/project_iec.ebnf and described in specification/REFERENCE.md. The parser, printer, validator (`js/project-file.js`) and the graphical Project File mode exist; the transpiler and runtime are not part of this repository. Not yet checked: that a `single` variable is a declared bool, and the VAR_GLOBAL contents (kept as text).

(Done for the rules that need only the file and the folder's file names.) Implement a parser and a validator for project.iec as a separate module. The validator should report the rules of project_iec.ebnf (shape, unique names, existing program files, one instance per program, exactly one trigger per task, parameter ranges, VAR_EXTERNAL against VAR_GLOBAL) with the diagnostic format of item 2. Add tests for each rule.

Decided: tasks are preempted (equal priorities do not preempt each other); an overrun is recoverable (the missed cycle is skipped and counted) and a watchdog timeout is fatal (the resource stops and is not resumed automatically until the fault is handled). external_event and status are not part of the file.

Questions to settle before the runtime relies on the file:
- Watchdog: the timeout is watchdog_time times watchdog_sensitivity for a single execution, measured including preempted time. Confirm this, or choose the alternative of counting consecutive executions that exceed watchdog_time (a hung execution never ends, so that needs a second trigger).
- Fault handling: how is a watchdog fault acknowledged (runtime command, hardware input), where is the latched fault stored so that it survives a restart, and what state do the outputs take when the resource stops?
- Overrun counter: it is recorded by the runtime. Should programs be able to read it, and how?
- Single tasks: a rising edge lost while the task runs counts as an overrun. Is losing an event acceptable for alarm triggers, or should it be queued once?
- Shared variables: the validator needs a rule for arrays, structures and function block instances shared between tasks (warning now). Should the runtime copy them per task, or lock them?
- core: tasks on different cores run in parallel, not only interleaved. Should the validator warn when two tasks on different cores share a variable?
- Target definitions: device declarations in IEC 61499 SYSTEM files now require `DEVICE <name> ON <target>`. Define the future `[targets.<target-name>]` tables in `project.toml` (including IP address and other target-specific settings), then validate that every referenced target exists and that its settings match the selected target type.
- Background programs: an instance without WITH runs repeatedly at the lowest priority, as IEC 61131-3 defines it. If a run-once startup program is wanted (a name like setup suggests it), it needs its own syntax.
- `.decl` files now support graphical `VAR_GLOBAL` declarations as well as user-defined types and function-block interfaces. Runtime/project-wide semantics for overlapping `.decl` and configuration `VAR_GLOBAL` names still need to be specified before compilation.
- Implemented for readable-IL program variable blocks: array initial values (`:= [10, 20, 30]`) are now part of `var_decl`. Nested lists, TIME values and STRING/WSTRING literals parse and round-trip. The separate `project.iec` parser is still pending.

------------------------------------------------------------------------------------------------------------------------------------------

6. Retentive variables: runtime implementation
The declaration/editor layer now parses and prints both mutually exclusive `RETAIN` and `PERSISTENT` VarBlock qualifiers. The variable table exposes Retain and Persistent checkboxes, locks out the opposite checkbox while one is selected, and moves variables into the matching declaration block.

The runtime persistence behaviour is still pending. The semantics are specified in readable_il.ebnf (rule 18) and specification/REFERENCE.md. Before implementing storage, settle the following questions:

Questions to settle:
- Storage: where are retained and persistent values kept, and how are they restored as one consistent set (a snapshot with a version, written atomically)?
- Save points: when are values saved (end of every scan, periodically, on shutdown)? With preemptive tasks, which instant counts as one save point? How much can a power loss cost?
- Cold start, warm restart and clear-persistent: which runtime commands or inputs trigger them? Which start type follows after a watchdog fault has been handled?
- Project changes: how are persistent values matched when the project is loaded (by name and type, with a notice for every variable that was initialised because of a change)? Renames then lose the value; is a rename mapping needed?
- %M variables: may they be retained? Values written from outside (Modbus) and a restored value can disagree after a restart.
- SFC: should the active steps be retainable, so a chart can resume after a warm restart instead of beginning at its initial step?
- Outputs: what state do the outputs take during a restart, before the first scan?
- NON_RETAIN: not included. Needed only if a block qualifier has to be overridden for a single variable.

------------------------------------------------------------------------------------------------------------------------------------------

7. FBD variable rename and delete — implemented

Double-clicking a variable in the FBD VAR_INPUT / VAR_OUTPUT columns now opens the in-app dialog (`js/editor/dialog.js`) with a validated name field; rename updates the declaration, its uses and the layout metadata. Clicking a variable row highlights and focuses it, and Del deletes that variable with its FBD connections and assignments. Right-click no longer deletes the entry. Covered by automated checks and verified in the browser.
