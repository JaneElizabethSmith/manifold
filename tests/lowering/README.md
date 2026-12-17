# Lowering golden pairs

Each file here is the agreed lowered form of an example in `examples/`.
`tests/compiler/test_lowering.js` compares the compiler output with the golden file
byte for byte, so formatting is part of the contract.

This file is the canonical home for the lowering workflow and the naming
conventions. The language contract itself is `specification/lowered_form.ebnf`;
the keyword tables are in `specification/REFERENCE.md`.

## Adding the next pair

The remaining examples are taken in this order:

1. `function-blocks.fbd`
2. `feedback-state.fbd`

Locked pairs: `not-element`, `numeric-rung`, `iec-contacts-coils`, `join-or`,
`block-pin-boundaries`, `function-blocks`, `split-tail-block-scope`,
`branches-splits`, `scope-ladder`, `join-numeric`, `variable-highlight`,
`scope-fbd`.

For each one:

1. Write the lowered form by hand and agree on it before touching the compiler.
2. Save it here as `<example-name>.lowered`.
3. Add the comparison to `tests/compiler/test_lowering.js`.
4. Extend `js/compiler/lower.js` only as far as that pair requires, keeping the
   rule general for the supported subset.

## Conventions fixed by the golden pairs

- Section order is `inputs`, `states`, `outputs`, `operations`; a section with no
  entries is omitted, not printed empty.
- `states` holds everything internal to the unit: `VAR` locals, the hidden
  previous-scan values for edges, and block or step state. It is the section for
  the values the unit carries between scans, not only for explicit state
  machines.
- Hidden state is namespaced by its container: `first._go`, not a global `a_p`.
- Declarations keep the source type spelling (`bool`, not `BOOL`) and are
  comma-separated on one line.
- A coil inside a `BRANCH` is a sink: it does not change the branch's join value.
- `JOIN OR` folds to `|` with no temporary variable.
- A numeric `JOIN ADD`, `SUB`, `MUL` or `DIV` folds its branch values
  left-to-right with that operator, with no accumulator temporary
  (`branch1 / branch2 / branch3` means `((branch1 / branch2) / branch3)`).
- `...` is the empty path, not a `TRUE` literal: it passes the incoming value
  through, and at the rail it is true. A bypass branch appears as a path in
  parallel with `...`.
- An explicit `NOT` always parenthesises its operand: `!(a)`, `!(a | b)`.
  `XIO` uses the minimal form `!a`.
- `SPLIT` operations follow the editor's top-to-bottom path order: the main
  tail stays on the main rung line and comes first, then the side paths as the
  editor stacks them. Consecutive `SPLIT`s with a tail therefore appear in
  reverse source order; without a tail, `SPLIT` paths stay in source order.
  A single `SPLIT` still lists the main path first (`? (a) : (led1, led2)`).
- Boolean coils use the short form `? (c) : (x)`, not `? (c) : (x <| c)`.
- Block pins are always named. The operator shows the role:
  - `value |> block.pin` drives a pin from a wire, block output or `...`
    (for example `value |> first_block.CU`, `value |> timer1.IN`);
  - `block.pin <| literal` sets a pin to a literal value, keeping the affected
    pin on the left (for example `t_on.PT <| T#2s`).
  Bare `|>` is source sugar and is never emitted.
- `NMI`...`NMO` fold into one expression; there are no accumulator temporaries.
- The pure `copy(in := value, out => target)` helper lowers directly to
  `target <| value`; it is source sugar for an assignment and has no runtime
  block identity or state. Multiple copy calls are allowed.
- Every FUNCTION_BLOCK source file lowers to its own standalone unit with the
  same four sections: `VAR_INPUT` -> `inputs`, `VAR_OUTPUT` -> `outputs`, and
  internal `VAR` -> per-instance persistent `states`. Program instance
  declarations stay in program `states` as `instance:block_type`, and calls use
  ordinary pin wiring (`value |> instance.pin`, `target <| instance.out`).
  Function-block body calls execute in source order.
- Every FUNCTION source file lowers to its own standalone unit with the same
  four sections; a PROGRAM unit does not embed function definitions. FBD/LD
  function calls lower as pin wiring with a generated dotted call namespace:
  `value |> fn._call_1.input`, `fn._call_1.literal_input <| literal`, and
  `target <| fn._call_1.out`; `_call_N` is numbered per lowered unit. The
  runtime/project loader resolves `fn` to the function unit and `.out` is its
  result pin. Inside a function unit, `states` are call-local scratch
  variables (not retained between scans); functions remain stateless and may
  only call other functions.
- FBD has no implicit rung wire. Each wired input pin is explicit, literals use
  `block.pin <| literal`, wires use `value |> block.pin`, and outputs use
  `target <| block.pin`. Calls follow connection order; blocks that do not
  depend on each other keep their source-text order.
- Parentheses are precedence-minimal, like `x <| a + b * c` in `REFERENCE.md`.

## Names and namespaces

A dotted declaration name places a member in a named container:

- `first._go:bool` is the previous value of `go`, owned by rung `first`;
- `first.__go:bool` is the previous rung condition at a transition coil on
  `go`, owned by rung `first`;
- `start.X:bool` is the X flag of SFC step `start`.

Rules:

- Container names (rungs, and later diagrams, charts, steps and loops) are
  unique within a unit and may not also name a variable or block instance.
- Member names are unique within their container.
- A name without a dot is a unit-level variable.
- Source names never contain a dot and may not start with `_`, so every dotted
  name and every `_` member is compiler-generated. The lowerer rejects a
  reserved name at every position: declarations, container (rung) names,
  operands and dotted members.
- The lowerer rejects duplicate declarations and container/variable collisions
  instead of emitting an ambiguous form.

An edge in rung `first` on `go` therefore declares `first._go`; the `_` stays
inside the rung namespace, so it does not collide with a top-level variable.

Hidden cells follow one rule per kind:

- **Contacts** are keyed by operand. Every `XIP`/`XIN` on the same operand in a
  rung shares `r._<operand>`, because they all read the same previous value.
- **Coils** are keyed by element and use a double underscore: `r.__<target>`.
  Two `OTP`/`OTN` elements on the same target get `r.__<target>`,
  `r.__<target>_2`, … in source order, because each stores the rung value at its
  own position.
- A dotted operand is flattened with `_`, so `XIP timer1.done` declares
  `r._timer1_done` and `OTP timer1.done` declares `r.__timer1_done`.

## Why minimal parentheses are safe

The lowered grammar defines precedence and associativity, so a shorter form is
unambiguous. The printer must still respect both:

- left-associative operators keep parentheses on a right operand of equal
  precedence: `a - (b + c)`, but `a - b - c`;
- exponentiation is right-associative: `a ** b ** c`, but `(a ** b) ** c`;
- comparisons are non-associative: `(a < b) = c`;
- the grammar allows one unary operator per primary, so `!(!a)` is required.

`tests/compiler/test_lowering.js` has one case for each of these.

## Supported subset of the current slice

Declarations: `VAR_INPUT`, `VAR_OUTPUT`, `VAR`.
Elements: `XIC`, `XIO`, `XIP`, `XIN`, `NOT`, `OTE`, `OTD`, `OTL`, `OTU`, `OTP`,
`OTN`, `BRANCH`/`JOIN OR`, numeric `JOIN ADD`/`SUB`/`MUL`/`DIV`, `SPLIT`.
Numeric: `NMI`, `ADD`, `SUB`, `MUL`, `DIV`, `NMO`.
Comparison: `EQ`, `NEQ`, `GRT`, `GEQ`, `LES`, `LEQ`.
Blocks: timers (`TON`, `TOF`, `TP`, `RTO`, `TONR`, `TOFR`, `RTOR`), counters
(`CTU`, `CTD`, `CTUD`), triggers (`R_TRIG`, `F_TRIG`), bistables (`SR`, `RS`),
and `SCOPE` on their pins.
FBD: `DIAGRAM`/`FbCall` with direct pin wiring, typed built-in math, logic,
comparison, select, limit and conversion blocks, the pure `copy` helper, the
built-in timer, counter, trigger and bistable pin sets shared with LD, direct
function calls, and user-defined function-block instance calls. Dependency
cycles are allowed only through an inspectable stateful block.

Direction-dependent `SCOPE` classification for user-defined types and body
lowering for SFC/ST are not supported yet.

Everything else raises `LowerError` with "not supported by this compiler
version" rather than producing a guessed result.
