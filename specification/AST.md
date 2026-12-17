# AST for the readable IL (declarations, LD, FBD, SFC and ST)

## Role in the current editor

The current editor is text-backed: the IL source in the textarea is the authoritative, persistent editing state. The AST is a parsed representation created from that text; the graph is rendered from the AST. The AST is not currently kept as a separate, long-lived source of truth.

```text
IL source text (current editor state)
        | parse(text)
        v
AST (temporary parsed representation)
        | render
        v
Graph (derived SVG view)

Graphical command: source text -> parse -> change AST -> print -> replace source text -> parse/render again
```

`parse(text)` returns an AST. `print(ast)` writes canonical IL. `print(parse(text))` is the canonical form of the input, and parsing that again gives an equivalent AST (the tests check this round-trip). The printer intentionally normalises formatting; arbitrary whitespace is not preserved, and blank lines are kept only between the items of a holon block (see `blankBefore`). Comments have the preservation rules described below.

This design keeps the browser MVP simple: text editing and graphical commands both end by updating the source text, and the graph is always derived from the latest parseable text. A future compiler should consume the parsed program representation directly; it should not depend on the textarea, SVG, or editor UI. See [ROADMAP.md](../ROADMAP.md) for the planned separation between editor, lowering pipeline and runtime.

The AST covers declarations, LD, FBD, SFC and named Structured Text regions. SFC fork and join nodes are part of the same program tree. Today it is primarily a syntax-oriented representation: some operands, expressions, type references, initial values, transition conditions and ST loop bodies are still stored as text. That is sufficient for parsing, printing and graphical editing of the supported constructs, but it is not yet a fully typed semantic representation for compilation.

## Common fields

Every node can carry these fields. They are only present when they have a value.

| Field | Meaning |
|---|---|
| `line` | First source line of the node, for error messages and for selecting it in the editor. Not part of the content. |
| `endLine` | Last source line of the node (for a block, its `END_` line; for a `BranchGroup`, the last branch or the `JOIN`). Not part of the content. |
| `leading` | Comments associated with the node and printed on their own lines immediately before it. Line comments are strings (without `//`); block comments are `{ kind: 'block', text }` objects containing the complete `(* ... *)` spelling. A block comment found inside an instruction is moved here. |
| `trailing` | Line comment at the end of the node's line. For a block, the line of its opening keyword. |
| `dangling` | Blocks only. Comments after the last child and before the `END_` keyword. It uses the same comment entries as `leading`. |
| `endTrailing` | Blocks only. Comment at the end of the `END_` line. |

Line comments retain their existing leading/trailing placement. A block comment is a structured AST comment and is always printed on its own line; if it appeared between tokens in one instruction, it is moved immediately before that instruction. A block comment immediately before an `END_` keyword is kept in the block's `dangling` list. Nested block comments are rejected with a parsing error. Blank lines between a comment and its node are not kept.

## Program

```
Program { kind?, name?, returnType?, items: [VarBlock | StructType | EnumType | DerivedType | FunctionBlockDecl | Rung | Diagram | Chart | Loop], eofComments?: [Comment] }
Comment = string | { kind: 'block', text: string }
```

`kind` (`PROGRAM`, `FUNCTION_BLOCK` or `FUNCTION`) and `name` are present when the parsed text
carries an explicit POU wrapper. `returnType` is present on wrapped functions
(`FUNCTION name : type`). They are absent on the bare editor text and on old files without a
wrapper. A top-level `FUNCTION_BLOCK` whose body contains only `VAR` blocks stays a
`FunctionBlockDecl` (an interface declaration) unless it is empty, which can only be a POU wrapper.
In the project layout, `Program` items of a wrapped source file contain executable blocks and
`VarBlock`s only; `StructType`, `EnumType`, `DerivedType` and `FunctionBlockDecl` belong in `.decl`
files (and remain in the AST so `.decl` files can still be parsed and edited).

## Declarations

```
VarBlock { kind, retain: boolean, persistent: boolean, vars: [VarDecl] }
VarDecl  { name, address: string | null, typeRef: string, init: string | null }
StructType { name, vars: [VarDecl] }
EnumType { name, values: [string] }
FunctionBlockDecl { name, blocks: [VarBlock] }
```

`retain` and `persistent` are mutually exclusive qualifiers of the whole variable block. The printer emits `VAR RETAIN` or `VAR PERSISTENT`; neither flag means an ordinary variable block.

- `kind` is one of `VAR`, `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_GLOBAL`, `VAR_EXTERNAL`, `VAR_CONST`. `VAR_EXTERNAL` imports a `VAR_GLOBAL` variable declared in the `CONFIGURATION` of `project.iec`; see `specification/project_iec.ebnf`.
- `typeRef` is the type as text, for example `bool`, `time`, `string[80]`, `ton` or `array[0..9] of int`.
- `init` is the initial value after `:=` as text. It can be a scalar literal (`T#5s`, `100`, `'ready'` or `"ready"`), an array initializer (`[10, 20, 30]`), or a named STRUCT initializer (`(enabled := TRUE, limits := (low := 1))`). Nested array and STRUCT initializers are kept as canonical text. The parser preserves the source value; matching it to the declared type and checking array dimensions/member names are semantic-validation work.
- `address` is the text after `AT`, for example `%IX0.0`, or `%I*` for an address that the project configuration assigns. It is `null` when there is none. In the IL it is written `name AT %IX0.0 : bool;`.
- `StructType` is declared with `TYPE name : STRUCT ... END_STRUCT; END_TYPE;`. Its members are ordinary `VarDecl` nodes, so they support the same type references, array declarations and initializers as global variables. A variable of that type can override individual members with a named aggregate initializer; nested STRUCT values use nested named aggregates.
- `EnumType` is declared with `TYPE name : (ValueA, ValueB, ValueC); END_TYPE;`. Enumerators are kept in declaration order. A value may be written as `state_t#Running` in an initializer or operand. Explicit numeric assignments on enumerators and enum representation/range checks are not implemented yet.
- `EnumType` also has `init`: the default value written after the list (`TYPE e : (a, b) := a;`), or `null`. It must be one of the listed values.
- `DerivedType { name, kind, typeRef, init }` covers the other `TYPE` forms. `kind` is `subrange` (`TYPE name : int (0..100) := 50;`, `typeRef` is `int (0..100)`), `array` (`typeRef` is `array[1..10] of real`) or `alias` (`typeRef` is the other type, e.g. `uint`). `init` is the default after `:=` as text, or `null`. Bounds, defaults and the base type are not validated yet.
- `FunctionBlockDecl` records a user-defined function-block interface. Its `blocks` contain `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT` and other ordinary declaration sections. The editor uses input/output sections to draw known pins; the declaration does not contain executable FB behaviour.
- User-defined types are syntax-level declarations for now. The parser does not yet reject duplicate type/member names, unknown type references, invalid enum initializers or incompatible member assignments.

## Rung

```
Rung { name, body: [Element] }
```

An element is any of the nodes below. Instructions run in order, left to right.

## Instructions

Operands are kept as text: a variable, a dotted member path such as `fb1.variable1`, `structure2.variable2` or `self.x`, an array element such as `data[i]`, a mixed path such as `machine.channels[2].temperature`, or a literal (`100`, `-1.5`, `T#5s`, `TRUE`, `'ready'`, `"ready"`). The parser accepts dotted and indexed access in operands and assignment targets; it does not yet type-check that each member exists or that its type is valid in the surrounding expression. Single-quoted literals are `STRING`; double-quoted literals are `WSTRING`.

| Node | Fields | IL |
|---|---|---|
| `Contact` | `op` (`XIC`, `XIO`, `XIP`, `XIN`), `operand` | `XIC start_pb;` |
| `Edge` | `op` (`RISING`, `FALLING`), `operand` (previous-value variable) | `RISING start_prev;` |
| `Not` | `op` (`NOT`), no operand | `NOT;` — inverts the rung value. Drawn as `--| NOT |--`. |
| `NumberIn` | `operand` | `NMI input_number;` — loads a numeric rung accumulator. Drawn as `--| # |--`, with the operand labelled above. |
| `NumberOut` | `operand` | `NMO output_number;` — writes the numeric rung accumulator. Drawn as `--( # )--`, with the operand labelled above. |
| `Coil` | `op` (`OTE`, `OTD`, `OTL`, `OTU`, `OTP`, `OTN`), `operand` | `OTE motor;` |
| `Math` | `op` (`ADD`, `SUB`, `MUL`, `DIV`), `operand` | `ADD offset;` |
| `Compare` | `op` (`EQ`, `NEQ`, `GRT`, `GEQ`, `LES`, `LEQ`), `operand` | `GRT limit;` |
| `Reset` | `op` (`RES`), `operand` | `RES timer1;` |
| `Move` | `op` (`MOV`), `operand` | `MOV 100;` |
| `Timer` | `op` (`TON`, `TOF`, `TP`, `RTO`, `TONR`, `TOFR`, `RTOR`), `instance`, `args` | `TON timer1(PT := T#5s);` |
| `Counter` | `op` (`CTU`, `CTD`, `CTUD`), `instance`, `args` | `CTU counter1();` |
| `Trigger` | `op` (`R_TRIG`, `F_TRIG`), `instance`, `args` | `R_TRIG edge1(clk := start_pb);` |
| `Bistable` | `op` (`SR`, `RS`), `instance`, `args` | `SR latch1(s1 := set_pb, r := reset_pb);` |
| `FbCall` | `name`, `args` | `controller1(error := error1.out);` |
| `FunCall` | `instance`, `args` | `FUN gate1();` |

`args` is a list of `{ name, value }`, where `value` is an operand.

## Diagram (FBD)

```
Diagram { name, body: [FbCall] }
FbCall  { name, args: [{ name, value }], outputs: [{ name, target }] }
```

- A diagram is a list of block calls (`FbCall`, as in the table above). There are no separate assignment statements.
- `args` are the inputs, written `pin := value;` where `value` is a variable, a literal, or a block output such as `controller1.signal`.
- `outputs` are the output pins wired to variables, written `pin => target` inside the call, e.g. `limit1(in := sum1.out, out => total);`. `target` is a variable or a member/element reference. The same pin may appear more than once, once per variable. `outputs` is always present (possibly empty) on an FBD call; the ladder `FbCall` has no `outputs`.
- The printer writes the inputs first, then the outputs.
- A lone `target := block.pin;` statement is a parse error: the output is always declared in the call of its block.
- The order of statements is not the execution order. The transpiler sorts by the connections.

## Loop (ST)

```text
Loop { name, source: string }
```

A `.st` file may contain multiple named `LOOP` blocks after its variable declarations:

```text
LOOP set_true
    reset_pb := TRUE;
END_LOOP;
```

`source` is the Structured Text between the loop name and `END_LOOP`, kept as source text rather than parsed into the narrower FBD statement nodes. This lets ordinary ST assignments, expressions, calls and control-flow statements remain valid within each named region. Each `LOOP` has its own matching `END_LOOP;`.

## Chart (SFC)

```
Chart      { name, body: [Step | JoinTransition] }
```

Steps and joins exist only inside a `Chart` (`CHART name ... END_CHART;`), so one file can
hold several charts. Chart names are unique in a file. Step names are unique only within
their chart; transitions and joins refer to steps of the same chart. Each chart has exactly
one initial step.

## Step (SFC)

```
Step       { name, initial: boolean, body: [Action | Transition] }
Action     { qual, time: string | null, targets: [{ target, value: string | null }], scopes?: [Scope] }
Scope      { instance, pin, targets: [{ target, value: string | null }] }   (SFC form; see below)
Transition { to: [string], cond: string }
JoinTransition { from: [string], to: [string], cond: string }
```

- `qual` is `NOW`, `SET`, `RST`, `PUL`, `LIM`, `DEL`, `STO DEL`, `DEL STO`, `STO LIM`, `PUL RIS` or `PUL FAL` (two-word qualifiers are stored as one string with a single space). `time` is the duration of `LIM`, `DEL`, `STO DEL`, `DEL STO` and `STO LIM` actions, for example `T#5s`; it is `null` for the others. The graphical editor shows the letter codes N, S, R, P, L, D, SD, DS, SL, P1 and P0 (`IL.QUALIFIERS` holds the table).
- A target is one atomic `FOR name` or `FOR name := value` operation. Every `FOR` line contains exactly one target; an action can contain multiple `FOR` lines, and the printer emits one line per operation.
- A `Scope` sits inside an `Action` (`action.scopes`; the key is absent when there are none) and binds one function block pin to its own `FOR` targets. It takes the qualifier of its action, so `ACTION NOW` holding two scopes is one action with two scopes, drawn as two separate N boxes. With `NOW` the pin is driven only while the step is active. A `Scope` directly in a step is a parse error. An action may hold its own `FOR` lines and scopes together; the printer writes the action's own `FOR` lines first, then its scopes. (Not to be confused with the rung `Scope`, whose body is a list of rung elements.)
- `cond` is the transition condition as text, with single spaces around operators, for example `stopping.T >= T#2s`.
- `to` is a list of step names. One name is an ordinary transition. Two or more is a **fork**: the transition switches on all of those steps at once. In the IL it is written `TRANSITION TO (left, right) WHEN go;`.
- A `JoinTransition` sits between steps, not inside one. It waits until **all** the steps in `from` are active, then switches them off and switches on `to`: `TRANSITION FROM (left_done, right_done) TO finish WHEN ready;`. `to` can also be a fork.
- The order of the transitions in a step is their priority.
- On an `Action`, comments on the `FOR` line are kept as `forLeading` and `forTrailing`, for the first `FOR` only.

### IEC ladder symbols

`Contact` and `Coil` use the IEC 61131-3 symbols. The graph draws the symbol with its letter.

| Op | Symbol | Meaning |
|---|---|---|
| `XIC` | `--\| \|--` | Normally open: conducts when the variable is TRUE |
| `XIO` | `--\|/\|--` | Normally closed: conducts when the variable is FALSE |
| `XIP` | `--\|P\|--` | Conducts for one scan when the variable goes FALSE to TRUE |
| `XIN` | `--\|N\|--` | Conducts for one scan when the variable goes TRUE to FALSE |
| `OTE` | `--( )--` | Writes the rung value |
| `OTD` | `--(/)--` | Writes the inverse of the rung value |
| `OTL` | `--(S)--` | Sets the variable TRUE and keeps it |
| `OTU` | `--(R)--` | Sets the variable FALSE and keeps it |
| `OTP` | `--(P)--` | TRUE for one scan when the rung value goes FALSE to TRUE |
| `OTN` | `--(N)--` | TRUE for one scan when the rung value goes TRUE to FALSE |

`XIP`, `XIN`, `OTP` and `OTN` need no previous-value variable: the runtime keeps that memory. `Edge` (`RISING`, `FALLING`) is the older form with an explicit previous-value variable.

## Holon blocks (.hd)

```
Program.items also holds: BasicBlock | CompositeBlock | ServiceBlock
BasicBlock     { name, body: [EventBlock | VarBlock | Chart | Connect] }
CompositeBlock { name, body: [EventBlock | VarBlock | Connect] }
ServiceBlock   { name, body: [EventBlock | VarBlock] }
EventBlock { direction: 'input' | 'output', events: [EventDecl] }
EventDecl  { name, eventType: 'manage' | 'call' | 'respond' }
Connect    { from: string, to: [string] }            // 'self.speed', 'impl.run'; to has one or more entries
Chart      { name: null, body: [Step] }              // the ECC of a BasicBlock never has a name
Step       { name, initial, body: [EccAction | Transition] }
EccAction  { algorithm: string | null, events: [string] }   // at least one of the two
```

The body keeps the source order, so the printer reproduces it. Every item of a parsed holon body also carries
`blankBefore: boolean`, whether the author left a blank line before it (before its first leading comment, if it
has one). `print(ast)` honors that flag, so an edit made in the graphical editor leaves the block's spacing alone.
An item created by an edit has no `blankBefore`; it gets a blank line when its kind changes from the previous item
(declarations, ECC, CONNECT). `print(ast, { sortConnects: true })`, used by the Format button, ignores the flag and
lays the spacing out itself: one blank line between declarations, the ECC and each CONNECT group. The CONNECT
groups are, in order: events into the block, events out of it, algorithm-to-variable, and the remaining port wires;
then, in a COMPOSITE, one pair of groups for every pair of block instances that are wired together (the pair's
event wires, then its data wires, both directions together), the pairs in the order of their first CONNECT. That
keeps all the wires of one plug/socket (adapter) connection side by side. A connection added in the graphical editor (`hd-edit.js` `addConnection`) is placed by the same rule without sorting the
rest of the text: an event wire goes after the event wires of its pair of instances, a data wire after the data wires of that pair, and a
pair with no wires yet starts a new cluster after the last CONNECT, separated by a blank line. The text is therefore what the Format button
would write for it. An ECC `Step` reuses the SFC node, but a transition has exactly one target,
and `EccAction` replaces the SFC `Action` (there are no qualifiers). `Scope` and `JoinTransition` cannot occur
in an ECC. `js/validation/holon.js` checks the semantic rules (event types, directions, names, the ECC);
it takes an optional `resolve(typeName)` callback to look up the blocks of instances.

## Structures

```
BranchGroup { branches: [Branch], join: Join | null }
Branch      { body: [Element] }
Join        { op, line, leading?, trailing? } op: OR | ADD | SUB | MUL | DIV
Split       { body: [Element] }
Scope       { instance, pin, body: [Element] }
```

- A `BranchGroup` is a run of `BRANCH` blocks. The branches are alternatives. A `JOIN` after them closes the group, so two groups can follow each other. `join` is `null` when there is no `JOIN` line. When present, `join.line` is the source line of the `JOIN` keyword so the graphical editor can select and delete it independently.
- A `Branch` with an empty `body` is a bypass wire.
- Branches can be nested.
- A `Join` with `OR` merges bool branches. The other operators merge numeric branches, with the first branch first.
- A `Split` is a side path that gets the same value as the main path at that point. The main path continues after it.
- A `Scope` connects its body to the pin `pin` of the block instance `instance`.
- In a rung, a `Scope` must immediately follow the matching function/function-block call; multiple scopes for that instance may follow consecutively. `FUN` calls a user-defined function or function block by instance name. Its default boolean `in` pin receives the rung wire, while pins from the instance's declared type can be connected with `SCOPE`. For built-in and called function blocks, the first input pin is likewise implicit: the rung wire drives it, and in a series chain the previous block's first output feeds it.

## Example

IL:

```
RUNG seal_in
	BRANCH
		XIC start_pb;
	END_BRANCH;
	BRANCH
		XIC motor; // seal-in
	END_BRANCH;
	XIO stop_pb;
	OTE motor;
END_RUNG;
```

AST (without `line`):

```json
{
  "type": "Rung",
  "name": "seal_in",
  "body": [
    {
      "type": "BranchGroup",
      "join": null,
      "branches": [
        { "type": "Branch", "body": [ { "type": "Contact", "op": "XIC", "operand": "start_pb" } ] },
        { "type": "Branch", "body": [ { "type": "Contact", "op": "XIC", "operand": "motor", "trailing": "seal-in" } ] }
      ]
    },
    { "type": "Contact", "op": "XIO", "operand": "stop_pb" },
    { "type": "Coil", "op": "OTE", "operand": "motor" }
  ]
}
```

## Canonical form

- One tab per level, one instruction per line, a `;` after every statement.
- One blank line between top-level blocks.
- Line comments are written as `// text`, with a single space after the `//`.
- Block comments keep their complete `(* ... *)` text and are written on their own lines. They are not nested.
- Arguments are written as `pin := value`, separated by `, `.

## SFC parallel execution model

Each step has its own active flag (`.X`), next-scan flag (`.N`), previous-scan flag (`.P`) and elapsed-time value (`.T`). Forks and joins therefore do not require a single global step index. Transition conditions read the current `.X` snapshot and write `.N`; the runtime commits the new active flags after transition and action processing. `.P` supports entry-pulse detection and derives the final-scan condition (`!step.X & step.P`). Each action receives one final visit; its qualifier determines whether that visit has an output effect. See the lowered-form specification for the qualifier rules.

An unmatched fork is a warning rather than a parse error. Structural checks such as one initial step, valid source/target names and fork/join matching belong to validation, not parsing.

## Open points

Open points, including block-comment attachment outside raw ST source, type checking, the future runtime implementation of SFC final scans, and integration of semantic validation with the editor, are collected in [TODO.md](../TODO.md). The shared writer-analysis core is in `js/validation/writers.js`; it accepts normalized writes from language adapters and only suppresses the narrow SET/RST warning when explicit mutual-exclusion proof is supplied.
