# Readable IL and Lowered Form: Keyword Reference

LD, FBD, SFC and ST. Each entry shows the readable IL and the lowered form it becomes.

## Program files

Every wrapped source file describes one POU. By default the editor shows it without its outer
wrapper, which is implicit:

```il
VAR
	motor : bool;
	motor_ok : bool;
END_VAR;

RUNG motor_indication
	XIC motor;
	OTE motor_ok;
END_RUNG;
```

The file on disk, which is what another editor such as Notepad shows, keeps a POU wrapper around the
same text, indented one level. The wrapper can be `PROGRAM ... END_PROGRAM;`,
`FUNCTION_BLOCK ... END_FUNCTION_BLOCK;` or `FUNCTION ... END_FUNCTION;`:

```il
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

The editor hides the wrapper by default and can show it with the **Show wrapper** toggle beside the
Format button at the bottom-right of the text pane. That toggle only changes the view; the stored
file always keeps the full wrapper. Formatting and graphical edits preserve the wrapper while it is
visible; `IL.parse` accepts the wrapper natively and `IL.print` writes it back.

File names use lowercase-kebab-case (for example, `set-idle-program.st`); POU identifiers use
lowercase_snake_case (for example, `set_idle_program`). When a file has no wrapper name, its name is
derived from the file name by converting hyphens to underscores. This applies to `.il`, `.ld`, `.fbd`,
`.sfc` and `.st` files; `.hd`, `.decl` and `.iec` files are not wrapped. Only `PROGRAM` files are
runnable program instances in a project; `FUNCTION_BLOCK` and `FUNCTION` files describe reusable
units.

### Project layout and automatic lookup

Definitions are never embedded inline inside another POU:

- Each `FUNCTION_BLOCK` or `FUNCTION` lives in its own wrapped source file and contains its
  interface sections and body together.
- Custom types (`TYPE ... END_TYPE;`) and interface-only `FUNCTION_BLOCK` declarations live in
  `.decl` files.
- A wrapped source file containing an inline `TYPE` or `FUNCTION_BLOCK` declaration is rejected by
  validation and the compiler; the editor reports it in the status line.
- The project automatically looks up reusable declarations by name across all `.decl` files and
  wrapped `FUNCTION_BLOCK`/`FUNCTION` source files. `resolveType`/`projectTypes` supply custom
  interfaces and data types to the editors and renderers; duplicate names are reported and resolved
  deterministically by path order.

## Functions

A function is a stateless POU with a return type. It lives in its own wrapped source file; the
wrapper header declares the result type:

```il
FUNCTION scale_value : real
	VAR_INPUT
		x : real;
		gain : real;
	END_VAR;
	LOOP main
		scale_value := x * gain;
	END_LOOP;
END_FUNCTION;
```

- Inside the body, the function name is the writable result variable (IEC-style).
- The body may be written in LD, FBD, SFC or ST, chosen by the file extension.
- A function may declare `VAR_INPUT`, temporary `VAR` locals and local `VAR_CONST`; it cannot
  declare `VAR_OUTPUT`, `VAR_IN_OUT`, `RETAIN`/`PERSISTENT` storage, or inline declarations.
- Functions are stateless: no persistent local state, and no timers, counters, triggers, bistables,
  function-block instances or stateful custom blocks in the body. They may call other functions and
  read/write project globals directly, as common PLC editors allow.
- Functions are called directly by name in every language; no call-instance variable is declared:
  ```il
  // FBD / LD diagram call: result goes to the out pin target
  scale_value(x := a, gain := 2.0, out => scaled);

  // ST expression call
  scaled := scale_value(x := a, gain := 2.0);
  ```
  Multiple calls to the same function in one diagram are allowed; the editor and layout use internal
  call keys, not source-level instance declarations.
- Each `FUNCTION` source file lowers to its own standalone unit using the same `inputs`, `states`,
  `outputs`, `operations` shape; a program unit does not embed function definitions. FBD/LD calls
  lower as pin wiring with a generated dotted call namespace such as
  `a |> scale_value._call_1.x`, `scale_value._call_1.gain <| 2.0`, and
  `scaled <| scale_value._call_1.out`; `_call_N` is numbered per lowered unit and the runtime/project
  loader resolves `scale_value` by function name. Inside a function unit, local `VAR`s appear in its
  `states` as call-local scratch variables; the runtime creates them for the call and discards them
  on return, so they are never retained between scans.

### Copy helper

`copy` is a pure built-in pass-through helper for FBD/LD bodies and diagrams. It needs no
declaration and has no identity or memory of its own:

```il
copy(in := previous, out => out);
copy(in := in, out => previous);
```

It simply copies the input value to the output target in the same scan and lowers directly to an
assignment (`out <| previous`, `previous <| in`). Multiple `copy` calls are allowed; its only pins
are `in` and `out`. Stateful behavior comes from the surrounding function block's persistent
internal `VAR`s, not from `copy`. Repeated direct calls stay visually distinct in the diagram
without source numbering; the renderer and layout metadata use internal call keys (`copy#1`,
`copy#2`, ...) while displaying the plain `copy` label.

### Function blocks

A custom `FUNCTION_BLOCK` also lives in its own wrapped source file. Its `VAR_INPUT` sections form
the input pins, `VAR_OUTPUT` sections form the output pins, and internal `VAR` declarations are
persistent per-instance state retained between scans:

```il
FUNCTION_BLOCK delay_real
	VAR_INPUT
		in : real;
	END_VAR;
	VAR_OUTPUT
		out : real;
	END_VAR;
	VAR
		previous : real;
	END_VAR;
	DIAGRAM delay
		copy(in := previous, out => out);
		copy(in := in, out => previous);
	END_DIAGRAM;
END_FUNCTION_BLOCK;
```

- Each `FUNCTION_BLOCK` source file lowers to its own standalone unit with `inputs`, `states`,
  `outputs`, `operations`. Internal `VAR`s appear in the unit's `states` and are allocated separately
  for every instance by the runtime.
- A program declares an instance in its `VAR` section (`delay1 : delay_real;`); that declaration stays
  in the program's `states` (`delay1:delay_real`). The runtime resolves the type to the standalone
  function-block unit and allocates its per-instance internal state.
- Calls use ordinary block pin wiring: `x |> delay1.in`, `y <| delay1.out`.
- Body calls execute in source order, so `copy` assignments read old state before writing new state.
- `copy` is the pure built-in pass-through helper; it does not create memory itself.
- Statefulness is inspected from the inspectable body, not from an annotation. Built-in timers,
  counters, triggers and bistables are known stateful; a custom `FUNCTION_BLOCK` is directly stateful
  when its body declares internal `VAR`s and transitively stateful when it calls another inspectable
  stateful block. Interface-only declarations in `.decl` files are opaque and cannot break a loop.
- A feedback loop is legal only through an inspectable stateful block: its outgoing wire is read
  from the previous scan. A loop through only stateless or opaque blocks is rejected by the compiler.

## Comments

Line comments use `//` and extend to the end of the line. Block comments use `(* ... *)` and may span multiple lines, but they cannot be nested: a second `(*` before the matching `*)` is a parsing error. Both forms are preserved in the AST. The printer keeps line comments in their existing leading/trailing positions and moves block comments onto their own lines. A block comment written between tokens in an instruction is moved immediately before that instruction; a block comment before an `END_` keyword remains immediately before the closing keyword. Comments inside a named ST `LOOP` body remain part of its verbatim source text.

## Declarations

```il
VAR_INPUT
start_pb : bool;
END_VAR;

VAR_CONST
hundred : int := 100; // read-only
END_VAR;

VAR
timer1 : ton := T#5s; // preset with :=
levels : array[0..9] of int;
	cycle_time : time := T#250ms;
	label : string[40] := 'Main pump';
	wide_label : wstring := "温度";
	thresholds : array[0..2] of real := [10.0, 12.5, 15.0];
END_VAR;

TYPE motor_state_t : (stopped, starting, running, faulted); END_TYPE;

TYPE sr_percent : int (0..100) := 50; END_TYPE;
TYPE a_temps : array[1..10] of real; END_TYPE;
TYPE my_counter : uint; END_TYPE;

TYPE motor_data_t : STRUCT
	speed : real;
	targets : array[0..2] of real;
	label : string[40];
END_STRUCT;
END_TYPE;

FUNCTION_BLOCK door_ctrl // interface only, in a .decl file
	VAR_INPUT
		open_cmd : bool;
		close_cmd : bool;
	END_VAR;
	VAR_OUTPUT
		is_open : bool;
	END_VAR;
END_FUNCTION_BLOCK;

VAR
	state : motor_state_t := motor_state_t#stopped;
	data : motor_data_t;
	door : door_ctrl;
END_VAR;
```

The runtime supplies the behavior of native timers, counters and bistables. A PID controller is not a built-in block: declare it as a user-defined `FUNCTION_BLOCK` and provide its implementation in the target runtime. Program variables are declared in `VAR` sections; a function block's interface and local variables are declared inside its `FUNCTION_BLOCK` definition. A block's own members are reached with `timer1.x`, `door.is_open` or `self.x`.

### Arrays, time and strings

`time` is an elementary type. Its literals start with `T#` and contain one or more integer time parts: `T#250ms`, `T#5s`, `T#1m30s` or `T#2h`. The same literal can initialize a `time` variable, be used as a function-block pin value, or appear in an instruction operand.

`string` and `wstring` are elementary character-string types. A single-quoted literal is a `STRING`; a double-quoted literal is a `WSTRING`. A maximum length may be written in square brackets, for example `string[40]` or `wstring[80]`. IEC `$` escapes are preserved as written: `$$` for `$`, `$'` and `$"` for quotes, `$L`/`$N` for line feed, `$R` for carriage return, `$T` for tab, `$P` for form feed, and `$` followed by two hexadecimal digits in `STRING` or four in `WSTRING` for a character code. The editor also continues to accept doubled quote delimiters in a literal.

An array type gives one or more index ranges and an element type. Array initial values are bracketed comma-separated lists; lists may be nested for multi-dimensional layouts. Values are preserved in the AST as text, so the parser checks their shape but does not yet check that the number of values, element types or index bounds match the declaration.

```il
VAR
	started_at : time := T#1m30s;
	message : string := 'Pump $'A ready';
	status_text : wstring := "温度 $N 正常 $20AC";
	steps : array[1..3] of int := [10, 20, 30];
	grid : array[0..1, 0..1] of real := [[1.0, 2.0], [3.0, 4.0]];
END_VAR;
```

Array elements can be referred to with an index, for example `steps[i]` or `grid[row, column]` for a multi-dimensional array.

### User-defined types

Every `TYPE` declaration ends with `END_TYPE;`, and a `STRUCT` ends with `END_STRUCT;` before it. The semicolons are required. See `examples/example-type.decl` for one of each kind. In a `.decl` file these types can be combined with `VAR_GLOBAL` declarations; global variable names follow the project convention `UPPERCASE_SNAKE_CASE`.

| Kind | Form | Default value |
| --- | --- | --- |
| Structure | `TYPE name : STRUCT member : type [:= value]; ... END_STRUCT; END_TYPE;` | Per member; a variable can override components with `:= (member := value, ...)` |
| Enumeration | `TYPE name : (value_a, value_b); END_TYPE;` | `:= value_a` after the list, optional |
| Subrange | `TYPE name : int (0..100) := 50; END_TYPE;` | `:= value` after the type, optional |
| Array | `TYPE name : array[1..10] of real; END_TYPE;` | An array initializer, optional |
| Alias (derived type) | `TYPE name : uint; END_TYPE;` | `:= value`, optional |

- A subrange is a base type plus inclusive bounds. The bounds are integer literals and may be negative (`dint (-5..5)`). The editor does not yet check that the bounds are ordered, that the default lies inside them, or that a value assigned later stays inside them.
- An enumeration default must be one of the listed values. A struct, array or alias default is stored as written and not checked against the type yet.
- Values may be initialized with a type-qualified enum literal such as `motor_state_t#running`. By convention enumeration values are written in lowercase (`stopped`, `starting`), like the examples.
- A STRUCT variable can override individual components with a named aggregate, for example `settings : settings_t := (enabled := TRUE, limits := (low := 5));`. The variable table expands STRUCT rows to edit those component values; the STRUCT row itself has no Initial Value field. Component RETAIN/PERSISTENT state is inherited from the containing variable.

### Structures, enumerations and member access

`TYPE ... STRUCT` declares a structure with named members. A simple enumeration uses the form `TYPE name : (value_a, value_b); END_TYPE;`. Values may be initialized with a type-qualified enum literal such as `motor_state_t#running`.

Member selection uses dot notation for both structure values and function-block instances. It can be combined with array selection: `data.speed`, `door.is_open`, `machine.channels[index].temperature`. The same dotted path is accepted as an assignment target and as an operand in LD/FBD instructions. ST `LOOP` bodies are preserved as raw source, so their dot notation is not parsed by this editor yet. Member existence, type compatibility, enum ranges and nested structure semantics are not yet validated; the AST query module offers basic member lookup for future validation.

## Ladder Diagram (LD)

| **Keyword** | **IL** | **Lowered** |
|-------------|--------|-------------|
| XIC, XIO, OTE | `XIC start_pb;`<br>`XIO stop_pb;`<br>`OTE motor;` | `? (start_pb & !stop_pb) : (motor)` |
| XIP, XIN | `XIP start_pb;`<br>`OTE pulse;` | `? (start_pb^r._start_pb) : (pulse)` |
| NOT | `XIC a;`<br>`NOT;`<br>`OTE y;` | `? (!(a)) : (y)` |
| OTD | `XIC a;`<br>`OTD x;` | `? (!(a)) : (x)` |
| OTP, OTN | `XIC a;`<br>`OTP x;` | `? ((a)^r.__x) : (x)` |
| BRANCH | `BRANCH`<br>`XIC start_pb;`<br>`END_BRANCH;`<br>`BRANCH`<br>`XIC motor;`<br>`END_BRANCH;`<br>`XIO stop_pb;`<br>`OTE motor;` | `? ((start_pb \| motor) & !stop_pb) : (motor)` |
| SPLIT | `XIC a;`<br>`SPLIT`<br>`OTE led2;`<br>`END_SPLIT;`<br>`OTE led1;` | `? (a) : (led1, led2)` |
| OTL, OTU (set and reset coils) | `XIC a;`<br>`OTL motor;`<br>`XIC b;`<br>`OTU motor;` | `? (a) : (motor')`<br>`? (b) : (motor")` |
| TON, TOF, TP, RTO, TONR, TOFR, RTOR | `XIC start_pb;`<br>`TON timer1();`<br>`OTE lamp;` | `? (start_pb \|> timer1.IN) : (lamp)` |
| CTU, CTD, CTUD | `XIC pulse;`<br>`CTU c1();`<br>`OTE full;` | `? (pulse \|> c1.CU) : (full)` |
| R_TRIG, F_TRIG | `XIC a;`<br>`R_TRIG edge1();`<br>`OTE one_shot;` | `? (a \|> edge1.CLK) : (one_shot)` |
| SR, RS | `XIC set_pb;`<br>`SR latch1(R := reset_pb);`<br>`OTE latched;` | `? (set_pb \|> latch1.S1) : (latched)` |
| RES | `XIC clear;`<br>`RES timer1;` | `? (clear) : (timer1")` |
| RISING, FALLING | `XIC start_pb;`<br>`RISING start_prev;`<br>`OTL alarm;` | `? (start_pb^start_prev) : (alarm')` |
| ADD, SUB, MUL, DIV | `XIC input;`<br>`ADD offset;`<br>`MUL gain;`<br>`OTE result;` | `? (...) : (result <\| ((input + offset) * gain))` |
| EQ, NEQ, GRT, GEQ, LES, LEQ | `XIC input;`<br>`GRT limit;`<br>`OTE high;` | `? (input > limit) : (high)` |
| MOV | `XIC enable;`<br>`MOV 100;`<br>`OTE register;` | `? (enable) : (register <\| 100)` |
| JOIN | `NMI input_number;`<br>`BRANCH`<br>`ADD 5;`<br>`END_BRANCH;`<br>`BRANCH`<br>`MUL 2;`<br>`END_BRANCH;`<br>`JOIN ADD;`<br>`NMO out_num;` | `out_num <\| ((input_number + 5) + (input_number * 2))` |

`NMI` loads the numeric accumulator shared as the starting value for each branch in a numeric JOIN group. `JOIN ADD`, `JOIN SUB`, `JOIN MUL` and `JOIN DIV` combine the resulting branch values; for `SUB` and `DIV`, the first branch is the initial left-hand value and later branches are applied in source order. `NMO` writes the final numeric accumulator. `JOIN OR` is the boolean alternative and combines boolean branch results; it is not a numeric operator. See `examples/join-numeric.ld` for the numeric operators and a comparison after a numeric JOIN, and `examples/join-or.ld` for boolean joins.

The hidden-state names in the XIP/XIN and OTP/OTN rows (`r._start_pb`, `r.__x`) belong to rung `r`; the sharing, numbering and dotted-operand flattening rules are in [`tests/lowering/README.md`](../tests/lowering/README.md).

## SCOPE (function block pins)

`SCOPE` connects logic to one pin of a function block instance. The last item of the list is the value.
In a rung, name the instance first with its block instruction or `FUN instance();`. The rung wire enters a block's first input pin implicitly (for `FUN`, the default boolean `in` pin); in a series chain, the preceding block's first output feeds the next block's first input. Do not repeat that connection as a named argument. The following consecutive `SCOPE` blocks connect the other named pins. A `SCOPE` must immediately follow the matching call.

A side input may instead be given a direct value with `pin := operand`. An output may be assigned directly to a variable with `pin => variable`, using the same notation as FBD. These direct assignments are written on the block-call line. In the graphical editor, select the corresponding pin and use **Set value**; **Clear value** removes only that direct assignment, while **Delete selected** / **Clear pin network** removes the selected pin's attached SCOPE logic as well.

```il
// IL
XIC open_door;
SR door_latch(R := close_door, Q1 => door_lamp);

XIC start_pb;
TONR timer1(R := clear, PT := preset_time, Q => timer_done, ET => elapsed_time);

// or use SCOPE to draw the side-pin logic explicitly
SR door_latch();
SCOPE door_latch R XIC close_door; END_SCOPE;
SCOPE door_latch Q1 OTE door_lamp; END_SCOPE;
```

## Function Block Diagram (FBD)

A diagram is a list of block calls. Wires carry values, and every block runs once per scan, so there is no enable input. Every block instance is declared.

- Names carry the type: `add_real`, `gt_int`, `int_to_real`. The names are fixed, not generic.
- A diagram holds block calls and nothing else. Inputs are wired with `pin := operand`, outputs with `pin => variable`, both inside the call of the block. A lone statement such as `total := limit1.out;` is a syntax error.
- An output pin that is read by another block needs no `=>`: write `block.pin` as that block's input value. Use `=>` only to write an output into a variable (a `VAR_OUTPUT`, a local variable or a member such as `plant.level`).
- The same output pin may be written to several variables: `sum1(in1 := a, in2 := b, out => q1, out => q2);`.
- The transpiler sorts blocks by their connections. Blocks that do not depend on each other keep their text order.
- An unconnected input uses the default declared in the `.decl` file, otherwise `0` or `false`.
- A literal is allowed on a pin and lowers to `block.pin <| literal`. `|>` drives a pin from a value or wire, while `<|` sets a variable or pin with the affected name on the left.
- Every pin input names its pin: `value |> block.pin` drives it, or `block.pin <| literal` sets it. The first input pin of a timer is `.IN`; of a counter, `.CU` (CTU/CTUD) or `.CD` (CTD); of a trigger, `.CLK`.
- A feedback loop is legal only through a block that keeps state. The transpiler detects it and adds a comment saying which wire reads the previous scan. A loop with no stateful block is an error.
- Inputs are printed before outputs when the editor rewrites a call.

```il
// IL
VAR sum1 : add_real; mul1 : mul_real; END_VAR;
DIAGRAM calc
sum1( in1 := a, in2 := b );
mul1( in1 := sum1.out, in2 := c, out => result );
END_DIAGRAM;

// lowered
(a |> sum1.in1), (b |> sum1.in2)
(sum1.out |> mul1.in1), (c |> mul1.in2)
result <| mul1.out
```

### Edge detector and latch

```il
// IL
VAR trig1 : r_trig; latch1 : sr; END_VAR;
trig1( CLK := start_pb );
latch1( S1 := trig1.Q, R := stop_pb, Q1 => alarm );

// lowered
(start_pb |> trig1.CLK)
(trig1.Q |> latch1.S1), (stop_pb |> latch1.R)
alarm <| latch1.Q1
```

### Delay in a feedback loop

```il
// IL
FUNCTION_BLOCK delay_real
    VAR_INPUT in : real; END_VAR;
    VAR_OUTPUT out : real; END_VAR;
END_FUNCTION_BLOCK;

VAR sum1 : add_real; delay1 : delay_real; END_VAR;
sum1( in1 := input, in2 := delay1.out );
delay1( in := sum1.out );
total := sum1.out;

// lowered
(input |> sum1.in1), (delay1.out |> sum1.in2) // previous scan
(sum1.out |> delay1.in)
total <| sum1.out
```

### Literal on a pin

The example uses `controller1`, an application-defined function block whose interface declares a `gain` input.

```il
// IL
controller1( gain := 2.5 );

// lowered
controller1.gain <| 2.5
```

## Built-in blocks

`T` stands for the data type suffix: `real` or `lreal` (floating point); `sint`, `int`, `dint` or `lint` (signed integers); `usint`, `uint`, `udint` or `ulint` (unsigned integers). So `add_T` is `add_real`, `add_int`, `add_udint`, and so on. The editor's "Add block" menu groups the functions by category and has a separate menu for the data type.

| **Group** | **Blocks** | **Pins** |
|-----------|------------|----------|
| Math | `add_T`, `sub_T`, `mul_T`, `div_T`, `mod_T`, `min_T`, `max_T` | in `in1`, `in2`; out `out` |
| Math, one input | `neg_T`, `abs_T` | in `in`; out `out` |
| Gates | `and`, `or`, `xor`, `nand`, `nor`, `xnor`, `imply`, `nimply` | in `in1`, `in2`; out `out` |
| Gates, one input | `not` | in `in`; out `out` |
| Logic | `gt_T`, `ge_T`, `lt_T`, `le_T`, `eq_T`, `ne_T` | in `in1`, `in2`; out `out` (bool) |
| Select | `sel_T` | in `g`, `in0`, `in1`; out `out` (`g` true gives `in1`) |
| Limit | `limit_T` | in `in`, `min`, `max`; out `out` |
| Conversion | `int_to_real`, `real_to_int`, ... | in `in`; out `out` |
| Edge | `r_trig`, `f_trig` | in `CLK`; out `Q` |
| Timers | `ton`, `tof`, `tp`, `rto` | in `IN`, `PT`; out `Q`, `ET` |
| Retentive timers | `tonr`, `tofr`, `rtor` | in `IN`, `R`, `PT`; out `Q`, `ET` |
| Count up | `ctu` | in `CU`, `R`, `PV`; out `Q`, `CV` |
| Count down | `ctd` | in `CD`, `LD`, `PV`; out `Q`, `CV` |
| Up/down counter | `ctud` | in `CU`, `CD`, `R`, `LD`, `PV`; out `QU`, `QD`, `CV` |
| Bistable, set dominant | `sr` | in `S1`, `R`; out `Q1` |
| Bistable, reset dominant | `rs` | in `S`, `R1`; out `Q1` |

- `nand`, `nor` and `xnor` are `and`, `or` and `xor` with the output inverted. `imply` is `!in1 | in2` (false only when `in1` is true and `in2` is false); `nimply` is `in1 & !in2`.
- Every block uses the IEC 61131-3 pin names, also the ones that come from Rockwell (`rto`, `rtor`). `Q` is done, `ET` the elapsed time (the accumulated time of a retentive timer), `CV` the current count; `PT` and `PV` are the preset time and the preset value.
- `sr`: if `S1` and `R` are both true, `S1` wins. `rs`: if `S` and `R1` are both true, `R1` wins.
- `tp` is a pulse timer, `tonr`/`tofr` are the retentive on/off-delay timers and `rtor` is the retentive timer with reset.
- `rto` has no reset pin: like the Rockwell instruction it is cleared by `RES` (ladder). `rtor` is the same timer with the reset pin `R`. The Rockwell `EnableIn`/`EnableOut`, `EN` and `TT` pins are not modelled: `EN` is `IN`, and `TT` is `IN` while `Q` is false.
- Pin names are case sensitive: `PT`, not `pt`.
- `real_to_int`: rounds to the nearest whole number, and `x.5` goes to the nearest even number (as Rockwell documents).
- Error and delay behavior are not built-in blocks. Declare and implement a user-defined `FUNCTION_BLOCK` (see `examples/helpers/delay-real.fbd`), then instantiate it as a user-defined type. `delay_real` is inspected as stateful because its body declares internal `VAR previous` and reads it before updating it. Any initial-state behavior belongs in the user-defined block implementation.
- `and`, `or`: two inputs. Chain blocks for more.
- Your own blocks: see [TODO.md](../TODO.md) (FBD-4, TR-5).

## Sequential Function Chart (SFC)

```il
CHART example
	// IL
	INITIAL STEP start
	TRANSITION TO (left, right) WHEN go; // fork: activate both
	END_STEP;

	STEP left
	TRANSITION TO left_done WHEN left_ok;
	END_STEP;

	STEP right
	TRANSITION TO right_done WHEN right_ok;
	END_STEP;

	TRANSITION FROM (left_done, right_done) TO finish WHEN ready; // join

	STEP finish
	TRANSITION TO (left, right) WHEN again; // a join may also fork
	END_STEP;

	// lowered state model (conceptual)
	states: [start.X:bool, start.N:bool, start.P:bool, start.T:time,
	left.X:bool, left.N:bool, left.P:bool, left.T:time, ...]
	operations: [
	// copy every .X flag to .N before evaluating transitions
	? (start.X & go) : (start.N", left.N', right.N')
	? (left_done.X & right_done.X & ready)
	: (left_done.N", right_done.N", finish.N')
END_CHART;
```

// final(s) = !s.X & s.P; visit(s) = s.X | final(s)
// every action is visited while active and once in the final scan;
// the qualifier still decides whether that visit has an output effect
// commit: copy .X to .P, then .N to .X; runtime updates .T

| **IL qualifier** | **Graphic** | **Meaning** | **Lowered** |
|------------------|-----------|-------------|-------------|
| NOW | N | On while the step is active; final visit does not extend the output | `? (s.X) : (out)` |
| SET | S | Latches on while active; final visit does not set it again | `? (s.X) : (out')` |
| RST | R | Resets while active and once on the final visit | `? (s.X | (!s.X & s.P)) : (out")` |
| PUL | P | On for one scan on entry | `? (s.X & !s.P) : (out)` |
| LIM T#5s | L T#5s | On for 5 s after entry; off at once if the step ends | `? (s.X & (s.T < T#5s)) : (out)` |
| DEL T#2s | D T#2s | On 2 s after entry, while the step is still active | `? (s.X & (s.T >= T#2s)) : (out)` |
| STO DEL T#2s | SD T#2s | Latches on 2 s after entry, even if the step ended meanwhile | stored until RST |
| DEL STO T#2s | DS T#2s | Latches on 2 s after entry, only if the step is still active then | stored until RST |
| STO LIM T#5s | SL T#5s | Latches on at entry, switches off 5 s later | stored, cleared by timeout or RST |
| PUL RIS | P1 | On for one scan when the step becomes active | `? (s.X & !s.P) : (out)` |
| PUL FAL | P0 | On for one scan in the final scan after the step becomes inactive | `? (!s.X & s.P) : (out)` |

The IL text uses the qualifier keyword; the graphical editor shows the letter code instead.

Each `FOR` line is one atomic operation and has exactly one target. An action can contain several independent operations, each on its own line:

```il
ACTION NOW
    FOR heartbeat := TRUE;
    FOR operation_mode := idle;
END_ACTION;
```

Do not combine targets with commas on one `FOR` line. Use a separate `FOR` line for every operation.

**Final scan.** `final(s)` is the derived condition `!s.X & s.P`; it is not another stored flag. Every action attached to the step is visited while `s.X` is true and once more when `final(s)` is true. Since transitions write `.N` and only commit `.X` afterward, the transition-firing scan still uses the current active `.X`; the final scan follows after deactivation. The final visit does not extend ordinary active-step output behaviour: `NOW`, `SET`, `LIM` and `DEL` retain their active-only effects. `PUL` and `PUL RIS` remain entry pulses. `PUL FAL` is the exit pulse. `RST` gets one final cleanup visit, so it can clear stored state when its step ends. The `ACTION` that holds a `SCOPE` still gets its final visit, but the `SCOPE` pin binding remains gated only by `.X`, so the pin is released when the step ends.

**RST overrides.** `RST` (R) is an overriding reset. While any step with an `RST` action on a target is active or in its final scan, that target is forced off after all other actions have run, whatever other qualifiers (`NOW`, `SET`, `LIM`, `DEL`, the stored forms, the pulses) would otherwise drive it in the same scan. Text order does not matter for this. It is also the only thing that clears a stored (`SET`, `STO DEL`, `DEL STO`, `STO LIM`) action: the usual pattern is `SET` in one step and `RST` on the same target in a later step.

**SET/RST writer-warning exception.** The intentional latch/unlatch pattern is not automatically treated as a conflict. The validator may suppress the multiple-writer warning for exactly one SFC `SET` plus one SFC `RST` in different steps, or one LD `OTL` plus one LD `OTU` in different rungs, but only when it can prove those owners cannot execute together. For SFC this proof must include the final-scan visit after a step becomes inactive; proving only that the `.X` flags never overlap is insufficient. A lack of proof is treated conservatively and keeps the warning. A third writer, multiple SET/RST operations, a pair in the same step/rung, or a pair crossing languages is not exempt. The shared writer checker accepts explicit mutual-exclusion proof from the language control-flow analysis; it does not infer exclusivity from different owner names alone.

A fork activates all listed target steps together. A join waits until all listed source steps are active, then deactivates all sources and activates all targets. A join may also fork to multiple targets. Transition conditions read the current `.X` snapshot and write next-scan `.N` flags, so independent branches can progress in the same scan.

### SCOPE in a step

A SCOPE is written inside an ACTION and holds only `FOR` lines. It takes the action's qualifier, and each SCOPE is drawn as its own box, so the action below shows as two N boxes, `controller1.setpoint: speed_target` and `controller1.out: motor_speed`. A SCOPE directly in a step is not allowed.

The pin is driven only while the step is active. The action that holds the scope still receives the step's final visit, but the pin binding itself is not extended into that scan; the pin is released as soon as the step becomes inactive.

```il
CHART example
	// IL
	STEP running
	ACTION NOW
		SCOPE controller1 setpoint
			FOR speed_target;
		END_SCOPE;
		SCOPE controller1 out
			FOR motor_speed;
		END_SCOPE;
	END_ACTION;
	END_STEP;

	// lowered
	? (running.X) : (speed_target |> controller1.setpoint)
	? (running.X) : (motor_speed <| controller1.out)
END_CHART;
```

## Holon blocks (IEC 61499, .hd)

A `.hd` file holds one block and is not wrapped in a POU wrapper. There are three kinds: `BASIC` (events, data, an
execution control chart and its algorithms), `COMPOSITE` (instances of other blocks wired together) and `SERVICE`
(the interface of a block whose behavior is built into the runtime). The example files are
`examples/holon-basic.hd`, `holon-composite.hd` and `holon-service.hd`.

Events have a type, and only events of the same type connect (and only from an input to an output):

| Type | Input pin | Output pin |
|---|---|---|
| `manage` | INIT | INITO |
| `call` | REQ | CNF |
| `respond` | RSP | IND |

```text
BASIC counter_block
	EVENT_INPUT
		start : call;
	END_EVENT;
	EVENT_OUTPUT
		started : call;
	END_EVENT;
	VAR_INPUT
		speed : real;
	END_VAR;
	VAR
		prepare : prepare_program;
	END_VAR;

	CHART
		INITIAL STEP idle
			TRANSITION TO running WHEN start AND speed > 0.0;
		END_STEP;
		STEP running
			ACTION prepare
				FOR started;
			END_ACTION;
			TRANSITION TO idle WHEN NOT start;
		END_STEP;
	END_CHART;

	CONNECT FROM self.start TO self.speed;
END_BASIC;
```

An ECC action runs an algorithm, emits output events after it, or both (`ACTION run`, `ACTION FOR done;`,
`ACTION run FOR done; FOR also_done;`). An action that emits output events without naming an algorithm is
legal but produces a warning. Events are usable as booleans in a transition. See rule 19 in
`readable_il.ebnf` for the rules and the execution model.

## Structured Text (ST)

A `.st` file can contain variable declarations followed by one or more named `LOOP` blocks. The outer wrapper names each independently executable ST region; statements inside it remain standard Structured Text and are retained as source text.

```il
LOOP set_true
    reset_pb := TRUE;
END_LOOP;
```

Expressions stay full expressions in the lowered form. Strings and dates: see [TODO.md](../TODO.md) (GEN-9, ST-6).

| **Construct** | **Lowered** |
|---------------|-------------|
| Assignment: `x := a + b * c;` | `x <\| a + b * c` |
| Write TRUE or FALSE: `IF c THEN alarm := TRUE; END_IF;` | `? (c) : (alarm <\| TRUE)` |
| If, no else | `? (c) : (x <\| e)` |
| For loop | `<i, 0, 9> ? (data[i] > limit) : (alarm')` |
| For loop with step | `<i, 0, 9, 2> total <\| total + data[i]` |
| While loop | `<(n > 0)> n <\| n - 1` |
| Repeat until | `{ n <\| n + 1 } <(n >= 3)>` |
| Block of several operations | `{ ... }` |
| Function block call: `controller1(error := e);` | `e \|> controller1.error` |
| Read a block output: `y := controller1.signal;` | `y <\| controller1.signal` |

| **ST operator** | **Lowered** |
|-----------------|-------------|
| AND, OR, NOT | `&`, `\|`, `!` |
| XOR | `xor` |
| MOD | `mod` |
| `**` | `**` |
| square root: `SQRT(x)` | `x ** 0.5` |
| `<>` | `!=` |

Built-in functions are a fixed list, like the FBD blocks.

If / else if / else is a chain. A trailing `:` continues onto the next line. CASE becomes the same kind of chain.

```il
? (mode = 1) : (y <| 10) :
? (mode = 2) : (y <| 20) :
(y <| 0)

// CASE mode OF 1: y := 10; 2..4: y := 20; ELSE y := 0; END_CASE;
? (mode = 1) : (y <| 10) :
? ((mode >= 2) & (mode <= 4)) : (y <| 20) :
(y <| 0)
```

## Break, continue, return

Three symbols in the target spot of a ternary. `#` and `$` outside a loop are an error.

| **Symbol** | **Meaning** |
|------------|-------------|
| `#` | Break: leave the innermost loop |
| `$` | Continue: skip to the next iteration of the innermost loop |
| `@` | Return: leave the enclosing unit, here the `.st` file. Later programs of the task still run, and outputs are still written at the end of the task's scan. |

```il
// FOR i := 0 TO 9 DO
// IF data[i] > limit THEN EXIT; END_IF;
// IF data[i] < 0 THEN CONTINUE; END_IF;
// total := total + data[i];
// END_FOR;
<i, 0, 9> {
? (data[i] > limit) : (#)
? (data[i] < 0) : ($)
total <| total + data[i]
}

// IF fault THEN RETURN; END_IF;
? (fault) : (@)
```

## Symbols

| **Symbol** | **Meaning** |
|------------|-------------|
| `? (c) : (x)` | If `c` then `x` is true, else `x` is false |
| `x'` and `x"` | Set and reset |
| `x <\| e` | Write a value, only when the condition is true |
| `a \|> pin` | Drive a function block pin |
| `s^prev` and `s~prev` | Rising edge and falling edge |
| `...` | Empty path: passes the incoming value through; true at the rail |
| `a : b : c` | Chain: if, else if, else |
| `xor mod **` | Exclusive or, modulo, power |
| `= != > >= < <=` | Comparison |
| `<i, a, b, s>` | For-loop header (start, end, optional step) |
| `<(c)>` | While header, or until footer after a block |
| `{ }` | Block of several operations |
| `# $ @` | Break, continue, return |
| `self` | The enclosing function block instance |
| `.X .T` | Step active, time in step |
| `.IN .PT .ET .Q` | Timer pins (`.R` on the retentive ones) |
| `.CU .CD .R .LD .PV .CV .Q .QU .QD` | Counter pins |
| `// ...` | Comment |

## Project files

A project folder holds the program files (`.ld`, `.fbd`, `.sfc`, `.st`), the `.decl` files, `project.toml` and `project.iec`.

- `project.iec` says what runs, in which task and in which order.
- `project.toml` holds the rest: the project name and the address assignments (Modbus and so on) for the `%I*`, `%Q*` and `%M*` wildcards.
- `.decl` files only declare things. They may contain user-defined `TYPE` declarations, `FUNCTION_BLOCK` interfaces and `VAR_GLOBAL` blocks. All of them are loaded first, and none is listed anywhere.
- A `.decl` file opens in **Declaration File** mode. The graphical editor creates STRUCTs, enumerations, aliases, arrays and subranges; STRUCT members are edited in their type cards, while global variables use the shared Variables table (new rows are `VAR_GLOBAL`). Function-block interfaces are displayed as declarations and remain editable in source text.
- A program is a runnable file, named by its file name without the extension, so `batch.sfc` is the program `batch`.

```toml
name = "motor_plant"
# address assignments stay here, unchanged
```

- Mixing languages: LD, FBD and SFC all lower to the same forms, and every name is global, so the programs of a task join into one list of operations in the order of their `PROGRAM` lines. They talk to each other through plain variables.
- Two drivers: if multiple distinct operations can write the same variable, or drive the same function block pin, warn. Within a task the last one in the order wins. The narrow SET/RST exception described above applies to both LD and SFC, but only within the same program unit: the two operations cannot be paired across files or tasks. Otherwise the warning applies across LD, FBD and SFC, and across tasks.
- Late read: if a program reads a variable that a later program of the same task writes, the read sees the previous scan's value. The transpiler gives a quiet note, not a warning, because it is up to the user whether the read or the write comes first.
- Shared between tasks: tasks can preempt each other, so a variable that another task writes can change during a scan. Variables of a basic type are read and written as a whole. If one is written in one task and read or written in another, the transpiler gives a quiet note. For an array, a structure or a function block instance it gives a warning.

## Execution configuration (project.iec)

The file follows the IEC 61131-3 configuration model. It holds no program code. The grammar is in `project_iec.ebnf`.

```il
CONFIGURATION plant
  RESOURCE plc1 ON plc_cpu
    TASK fast  (interval := T#10ms, priority := 1);
    TASK slow  (interval := T#1s,   priority := 5);
    TASK alarm (single := alarm_trigger, priority := 0);

    PROGRAM p_control WITH fast  : control;
    PROGRAM p_log     WITH slow  : logging;
    PROGRAM p_alarm   WITH alarm : alarm_handler;
    PROGRAM p_init               : setup;
  END_RESOURCE;
END_CONFIGURATION;
```

`PROGRAM instance WITH task : program;` runs the file `program` in `task`. The instances of one task run in the order of the `PROGRAM` lines. Each execution of a task is one scan: the inputs its programs use are read, the programs run in order, then the outputs they write are written.

Tasks are preempted. When a task becomes due while a task with a higher priority number is running, the running task is suspended and continues when no more urgent task is due. Tasks of equal priority never preempt each other and start in the order in which they became due.

An instance without `WITH` is a background program: it runs repeatedly at the lowest priority, below every task. It does not run once at startup. A freewheeling task is always due, so it starves every task and background program of a higher priority number, which gives a warning.

Every program has at most one instance, because all variables are global and a second instance would drive the same outputs. Runnable files with no instance give one warning for all of them ("24 runnable files have no instance"; it is about the folder, so the drawing does not mark it), and an instance whose file does not exist is an error. `ON` names the target and is not checked yet. For now the runtime runs exactly one `RESOURCE`.

### The IEC 61499 form: SYSTEM

The same file may start with `SYSTEM` instead of `CONFIGURATION`. It describes the physical deployment: devices, the resources of each device, and the applications. An application is not part of a device. It maps its function block instances onto resources, so one application may run on resources of several devices.

```il
SYSTEM plant
	DEVICE plc1 ON plc_cpu
		RESOURCE res1;
	END_DEVICE;
	DEVICE edge1 ON edge_cpu
		RESOURCE res1;
	END_DEVICE;

	APPLICATION line_control
		MAP conveyor    TO plc1.res1;
		MAP vision      TO edge1.res1;
		MAP safety_loop TO plc1.res1;
	END_APPLICATION;
END_SYSTEM;
```

`DEVICE name ON target` is required for every device. The target is an identifier naming the kind of deployment target assigned to that device. `MAP instance TO device.resource;` puts a function block instance of the application on a resource. One instance runs on one resource; an application with no `MAP` does not run (warning). There is no keyword to connect devices: devices that run instances of the same application are connected through it, and the editor draws that. There is no runtime for this form yet.

Target definitions are planned for `project.toml`. For example, the future file may contain a table like this:

```toml
[targets.plc_cpu]
# The target's IP address and other target-specific settings will be defined here.
```

That table will eventually describe what the target is and carry target-specific settings, for example an IP address and other properties. The table structure and its fields are not defined or consumed yet; currently `project.iec` only requires the target name to be present.

### Project File mode (the editor)

A `.iec` file opens in the Project File mode, which draws the file and edits it. For a `CONFIGURATION` it shows the configuration, the resources in it, and in each resource the tasks above the program instances that run in them (a line joins a task to each of its instances; instances of a task are numbered in run order; background instances stand apart without a line). For a `SYSTEM` it shows the devices as boxes and the resources as boxes inside them. Inside a resource, each application with instances mapped there is a coloured box with one row per instance; a dashed line joins the boxes of an application that spans resources, and a wire over the top joins devices that share an application (named after it). Select an element, then use the toolbar to add, map, rename, reorder or delete (to map an instance, select the application, type the instance in the name field, pick the resource and press Map); the text is rewritten and Undo works as usual. A second `RESOURCE` in a configuration is drawn, but the validator warns that the runtime starts one.

### Task parameters

| **Parameter** | **Value** | **Meaning** |
|---------------|-----------|-------------|
| `interval` | `T#10ms` | Cyclic: runs every period. Greater than zero. |
| `single` | bool variable | Runs once on each rising edge of the variable. |
| `type` | `cyclic` or `freewheeling` | `freewheeling` starts again as soon as the last run ended. `cyclic` needs `interval`. |
| `priority` | `0` to `31` | Required. `0` is the highest. When several tasks are due, the lowest number goes first. |
| `watchdog_time` | `T#20ms` | Basis of the watchdog timeout. Greater than zero. |
| `watchdog_sensitivity` | `1` or more | Multiplies `watchdog_time`. Default `1`. Needs `watchdog_time`. |
| `core` | `0` or more | CPU core the task is pinned to. Checked against the target when the project is loaded. |

Every task has exactly one trigger: `interval`, `single` or `type := freewheeling`. None, or two, is an error. `type` is not allowed with `single`. Parameter names are lowercase and are not reserved words, so a variable may still be called `status`. A parameter may appear once per task.

### Timing faults

Two faults are kept apart.

| | **Overrun** | **Watchdog timeout** |
|---|---|---|
| Severity | Recoverable | Fatal |
| When | A cyclic task is still running when its next period is due. A rising edge of a `single` variable while the task runs counts the same way. | One execution has run for `watchdog_time` times `watchdog_sensitivity`. |
| Reaction | The due activation is skipped, not queued, so there are no catch-up runs. The next execution starts at the first period boundary after the running one ends. The runtime records it and increments the overrun counter of the task. The task keeps running. | The resource is stopped: all of its tasks and background programs. The runtime reports the fault. |
| After | Nothing to do. | The resource is not started again automatically, also not by a restart of the runtime, until the fault has been handled. |

The watchdog time is measured from the start of an execution to its end, so time spent preempted counts. A freewheeling task cannot overrun. How a watchdog fault is handled is up to the runtime and is not defined by `project.iec`.

### Global variables

`VAR_GLOBAL` in the configuration declares variables, and a program file reaches them with `VAR_EXTERNAL`. The name and the type must match exactly. As a project naming convention, global variable names use `UPPERCASE_SNAKE_CASE` (for example, `MAX_SPEED` and `READINGS`); matching `VAR_EXTERNAL` declarations use the same spelling. `VAR_EXTERNAL` has no initial value and no address, and is not allowed in `.decl` files. A configuration global that a program uses without `VAR_EXTERNAL` is undeclared there. A name declared both in a file and in the configuration is an error. Addresses (`AT`) are not allowed in the configuration: `%I`, `%Q` and `%M` variables stay in `VAR_INPUT`, `VAR_OUTPUT` and `VAR` of the program files.

```il
// project.iec
CONFIGURATION config
  VAR_GLOBAL
    MAX_SPEED : int := 100;
    READINGS : array[1..3] of int;
  END_VAR;
  RESOURCE resource1 ON PLC
    TASK plc_task (interval := T#100ms, priority := 1);
    PROGRAM plc_task_instance WITH plc_task : main;
  END_RESOURCE;
END_CONFIGURATION;

// main.st
VAR_EXTERNAL
  max_speed : int;
  readings : array[1..3] of int;
END_VAR;
VAR
  current_speed : int;
  first_reading : int;
END_VAR;
LOOP main_loop
  current_speed := max_speed;
  first_reading := readings[1];
END_LOOP;
```

## Rules in short

- Scan: read all inputs, run the operations in text order, then write all outputs. One execution of a task is one scan of its programs.
- Writers: a central validator checks normalized writes from LD, FBD and SFC. If multiple distinct operations can write the same variable or drive the same block pin, warn. A chain counts as one operation. There is one narrow exception: exactly one SFC `SET` and one SFC `RST` on the same target, owned by different steps of the same chart, or exactly one LD `OTL` and one LD `OTU`, owned by different rungs of the same program, may be exempt when control-flow analysis proves the owners mutually exclusive. If exclusivity is unknown, warn. Any third writer, same-owner pair, same-kind pair, or cross-language pair warns. This exception is only a diagnostic policy; it does not change SFC `RST` priority.
- Types: no implicit conversion, and mixed types in one rung are an error.
- Atomic: every instruction takes at most one operand, which can be a literal.
- Newlines: a newline ends an operation, except after a trailing `:` and inside `( )` and index brackets.
- A loop that runs for a long time gives a grave warning, but is not stopped.

## SFC alternative and parallel branches

An alternative branch selects one path. When several transitions leave the same step, they are evaluated in text order and the first true condition wins. Paths may converge on the same later step.

```il
CHART example
	INITIAL STEP S1
	TRANSITION TO S2 WHEN t1;
	TRANSITION TO S3 WHEN t2;
	END_STEP;

	STEP S2
	TRANSITION TO S4 WHEN t3;
	END_STEP;

	STEP S3
	TRANSITION TO S4 WHEN t4;
	END_STEP;

	STEP S4
	END_STEP;
END_CHART;
```

A parallel fork activates every target step. Each branch progresses independently. A join fires only when all its source steps are active; it deactivates all sources and activates all targets together.

```il
CHART example
	INITIAL STEP S1
	TRANSITION TO (S2, S3) WHEN t1;
	END_STEP;

	STEP S2
	TRANSITION TO S2_done WHEN t2;
	END_STEP;

	STEP S3
	TRANSITION TO S3_done WHEN t3;
	END_STEP;

	STEP S2_done
	END_STEP;

	STEP S3_done
	END_STEP;

	TRANSITION FROM (S2_done, S3_done) TO S4 WHEN t4;

	STEP S4
	END_STEP;
END_CHART;
```

In the diagram, alternative branches use a single divergence/convergence line. Parallel branches use the IEC double-bar fork and join notation.


### Numeric ladder endpoints

`NMI variable;` loads a numeric rung accumulator and `NMO variable;` writes its final value. They are distinct from boolean `XIC`/`XIO` contacts and `OTE` coils: the numeric contact is drawn `--| # |--` and the numeric coil `--( # )--`, with the variable name above each symbol. Arithmetic (`ADD`, `SUB`, `MUL`, `DIV`) and comparisons can follow `NMI`; a comparison produces a boolean rung result that can be written with `OTE`.
