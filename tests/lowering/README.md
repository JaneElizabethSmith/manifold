# Lowering golden pairs

Each file here is the agreed lowered form of an example in `examples/`.
`tests/test_lowering.js` compares the compiler output with the golden file
byte for byte, so formatting is part of the contract.

## Adding the next pair

1. Pick the next example from the agreed order (see the lowering discussion in
   `TODO.md` / the project notes).
2. Write the lowered form by hand and agree on it before touching the compiler.
3. Save it here as `<example-name>.lowered`.
4. Add the comparison to `tests/test_lowering.js`.
5. Extend `js/compiler/lower.js` only as far as that pair requires, keeping the
   rule general for the supported subset.

## Conventions fixed by `not-element.lowered`

- Section order is `inputs`, `states`, `outputs`, `operations`; a section with no
  entries is omitted, not printed empty.
- Declarations keep the source type spelling (`bool`, not `BOOL`) and are
  comma-separated on one line.
- A coil inside a `BRANCH` is a sink: it does not change the branch's join value.
- `JOIN OR` folds to `|` with no temporary variable.
- An explicit `NOT` always parenthesises its operand: `!(a)`, `!(a | b)`.
  `XIO` uses the minimal form `!a`.
- A `SPLIT` side path is emitted after the main path, following the `SPLIT`
  example in `REFERENCE.md` (`? (a) : (led1, led2)` lists the main `led1` first).
- Boolean coils use the short form `? (c) : (x)`, not `? (c) : (x <| c)`.

## Supported subset of the first slice

Declarations: `VAR_INPUT`, `VAR_OUTPUT`, `VAR`.
Elements: `XIC`, `XIO`, `NOT`, `OTE`, `OTD`, `OTL`, `OTU`, `BRANCH`/`JOIN OR`,
`SPLIT`.

Everything else raises `LowerError` with "not supported by this compiler
version" rather than producing a guessed result.
