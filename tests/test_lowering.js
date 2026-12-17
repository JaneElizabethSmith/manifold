/*
 * Lowering tests: readable IL AST -> lowered form.
 *
 * Each example is a golden pair: the source lives in examples/ and the agreed
 * lowered text lives in tests/lowering/. The comparisons are exact, so the
 * formatting conventions (section order, main-path-first SPLIT order, `!(...)`
 * for an explicit NOT, precedence-minimal parentheses) are part of the contract.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../js/il.js');
const compiler = require('../js/compiler/lower.js');
const statefulness = require('../js/statefulness.js');
const { readExample } = require('./example_files.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + e.message);
    process.exitCode = 1;
  }
}

function lowerText(text) {
  return compiler.lowerProgram(IL.parse(text));
}

function lowerExample(name) {
  return compiler.lowerProgram(IL.parse(readExample(path.join(__dirname, '..', 'examples', name))));
}

function operationsOf(lowered) {
  return lowered.split('\n').filter((line) => line.startsWith('? ') || line.includes(' <| '));
}

// ---------------------------------------------------------------- golden pairs

test('not-element.ld matches the agreed lowered form', () => {
  const actual = lowerExample('not-element.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'not-element.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('not-element.ld omits the states section', () => {
  assert.ok(!/^states:/m.test(lowerExample('not-element.ld')), 'states must be omitted when there is no state');
});

test('not-element.ld emits four operations in main-path-first order', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('not-element.ld')), [
    '? (req_a) : (lamp_a)',
    '? (req_b) : (lamp_b)',
    '? (req_a | req_b) : (accepted)',
    '? (!(req_a | req_b)) : (rejected)',
  ]);
});

test('numeric-rung.ld matches the agreed lowered form', () => {
  const actual = lowerExample('numeric-rung.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'numeric-rung.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('numeric-rung.ld folds each rung into one expression', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('numeric-rung.ld')), [
    'output_number <| (input_number + magic_number - magic_number) * magic_number / magic_number',
    '? ((input_number + magic_number - magic_number) * magic_number / magic_number > comparison_number) : (output_bool)',
  ]);
});

test('numeric-rung.ld puts VAR locals in states', () => {
  assert.ok(
    lowerExample('numeric-rung.ld').includes('states: [magic_number:real, comparison_number:real],'),
    lowerExample('numeric-rung.ld'),
  );
});

test('iec-contacts-coils.ld matches the agreed lowered form', () => {
  const actual = lowerExample('iec-contacts-coils.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'iec-contacts-coils.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('iec-contacts-coils.ld emits every contact and coil form in source order', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('iec-contacts-coils.ld')), [
    '? (start_pb & !stop_pb) : (motor)',
    '? (!(start_pb & !stop_pb)) : (idle_lamp)',
    "? (sensor) : (alarm')",
    '? (stop_pb) : (alarm")',
    '? (start_pb^on_press._start_pb) : (started)',
    '? (start_pb~on_release._start_pb) : (stopped)',
    '? ((sensor)^sensor_edges.__counted) : (counted)',
    '? ((sensor)~sensor_clear_edge.__counted) : (counted)',
  ]);
});

test('iec-contacts-coils.ld namespaces hidden state by rung', () => {
  const lowered = lowerExample('iec-contacts-coils.ld');
  assert.ok(
    lowered.includes(
      'states: [on_press._start_pb:bool, on_release._start_pb:bool, sensor_edges.__counted:bool, sensor_clear_edge.__counted:bool],',
    ),
    lowered,
  );
});

test('join-or.ld matches the agreed lowered form', () => {
  const actual = lowerExample('join-or.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'join-or.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('join-or.ld composes branch groups in series', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('join-or.ld')), [
    "? ((a & b | c) & d | (a & b | c) & !e) : (alarm')",
    '? (a & b | ...) : (alarm)',
    '? (a & b | a & c | d) : (alarm)',
  ]);
});

test('join-or.ld omits the states section', () => {
  assert.ok(!/^states:/m.test(lowerExample('join-or.ld')), 'states must be omitted when there is no state');
});

test('block-pin-boundaries.ld matches the agreed lowered form', () => {
  const actual = lowerExample('block-pin-boundaries.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'block-pin-boundaries.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('block-pin-boundaries.ld names every pin drive and chains the first outputs', () => {
  const lowered = lowerExample('block-pin-boundaries.ld');
  assert.ok(
    lowered.includes(
      [
        '... |> first_block.CU',
        'first_count_down |> first_block.CD',
        '? (first_block.QD) : (first_down_done)',
        'first_block.QU |> middle_block.CU',
        'middle_count_down |> middle_block.CD',
        '? (middle_block.QD) : (middle_down_done)',
        'middle_block.QU |> last_block.CU',
        'last_count_down |> last_block.CD',
        '? (last_block.QD) : (last_down_done)',
      ].join('\n'),
    ),
    lowered,
  );
});

test('function-blocks.ld matches the agreed lowered form', () => {
  const actual = lowerExample('function-blocks.ld');
  const expected = fs.readFileSync(path.join(__dirname, 'lowering', 'function-blocks.lowered'), 'utf8');
  assert.strictEqual(actual, expected);
});

test('function-blocks.ld keeps presets and lowers each pin by its role', () => {
  const lowered = lowerExample('function-blocks.ld');
  assert.ok(lowered.includes('t_on:ton := T#2s'), lowered);
  assert.ok(lowered.includes('c_both:ctud'), lowered);
  assert.ok(lowered.includes('start_pb |> t_on.IN'), lowered);
  assert.ok(lowered.includes('t_on.PT <| T#2s'), lowered);
  assert.ok(lowered.includes('pulse |> c_up.CU'), lowered);
  assert.ok(lowered.includes('c_up.PV <| 10'), lowered);
  assert.ok(lowered.includes('clear |> c_both.CD'), lowered);
  assert.ok(lowered.includes('? (c_both.QU) : (full)'), lowered);
});

test('split-tail-block-scope.ld matches the agreed lowered form', () => {
  const actual = lowerExample('split-tail-block-scope.ld');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'split-tail-block-scope.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('split-tail-block-scope.ld emits the main tail then side paths top-to-bottom', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('split-tail-block-scope.ld')), [
    '? (ok_latch.Q1) : (motor_ok)',
    '? (horn_latch.Q1) : (horn)',
    '? (run_latch.Q1) : (run_lamp)',
  ]);
});

test('branches-splits.ld matches the agreed lowered form', () => {
  const actual = lowerExample('branches-splits.ld');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'branches-splits.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('branches-splits.ld folds the branch group and keeps the fan top-to-bottom', () => {
  const lowered = lowerExample('branches-splits.ld');
  assert.ok(lowered.includes('outputs: [motor:bool, run_lamp:bool, horn:bool, motor_ok:bool]'), lowered);
  assert.ok(lowered.includes('timer1:ton := T#3s'), lowered);
  assert.deepStrictEqual(operationsOf(lowered), [
    '? ((start_pb | motor) & !stop_pb & guard_closed) : (motor)',
    '? (motor) : (motor_ok)',
    'timer1.PT <| T#3s',
    '? (timer1.Q) : (horn)',
    '? (motor) : (run_lamp)',
  ]);
});

test('scope-ladder.ld matches the agreed lowered form', () => {
  const actual = lowerExample('scope-ladder.ld');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'scope-ladder.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('scope-ladder.ld lowers SCOPE input and output pins to named pins', () => {
  const lowered = lowerExample('scope-ladder.ld');
  assert.ok(lowered.includes('bay:ctud'), lowered);
  assert.ok(lowered.includes('part_in |> bay.CU'), lowered);
  assert.ok(lowered.includes('bay.PV <| 10'), lowered);
  assert.ok(lowered.includes('part_out |> bay.CD'), lowered);
  assert.ok(lowered.includes('reset_pb |> bay.R'), lowered);
  assert.ok(lowered.includes('? (bay.QU) : (bay_full)'), lowered);
  assert.ok(lowered.includes('? (bay.QD) : (bay_empty)'), lowered);
  assert.ok(lowered.includes('part_in |> latch1.S1'), lowered);
  assert.ok(lowered.includes('reset_pb | manual_unload |> latch1.R'), lowered);
  assert.ok(lowered.includes('? (latch1.Q1) : (not_empty_lamp)'), lowered);
});

test('join-numeric.ld matches the agreed lowered form', () => {
  const actual = lowerExample('join-numeric.ld');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'join-numeric.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('join-numeric.ld folds each numeric JOIN left to right', () => {
  assert.deepStrictEqual(operationsOf(lowerExample('join-numeric.ld')), [
    'add_result <| input_number + add_offset + input_number * scale_factor',
    'subtract_result <| (input_number + minuend_offset) * minuend_scale - (input_number + subtrahend_offset)',
    'multiply_result <| (input_number + left_offset) * (input_number + right_offset)',
    'divide_result <| (input_number + numerator_offset) * numerator_scale / (input_number + denominator_offset)',
    '? (input_number + add_offset + input_number * scale_factor > trip_threshold) : (over_threshold)',
  ]);
});

test('variable-highlight.ld matches the agreed lowered form', () => {
  const actual = lowerExample('variable-highlight.ld');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'variable-highlight.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('variable-highlight.ld preserves presets, edge state, and block pins', () => {
  const lowered = lowerExample('variable-highlight.ld');
  assert.ok(lowered.includes('run_time:time := T#3s'), lowered);
  assert.ok(lowered.includes('start_edge._start_pb:bool'), lowered);
  assert.ok(lowered.includes('seal |> t_run.IN'), lowered);
  assert.ok(lowered.includes('run_time |> t_run.PT'), lowered);
  assert.ok(
    lowered.includes('? ((start_pb | seal) & !stop_pb & door_closed) : (seal)'),
    lowered,
  );
});

// ------------------------------------------------------------------------ FBD

test('scope-fbd.fbd matches the agreed lowered form', () => {
  const actual = lowerExample('scope-fbd.fbd');
  const expected = fs.readFileSync(
    path.join(__dirname, 'lowering', 'scope-fbd.lowered'),
    'utf8',
  );
  assert.strictEqual(actual, expected);
});

test('scope-fbd.fbd lowers direct pin wiring by role and dependency order', () => {
  const lowered = lowerExample('scope-fbd.fbd');
  assert.ok(lowered.includes('bay.PV <| 10'), lowered);
  assert.ok(lowered.includes('bay_full <| bay.QU'), lowered);
  assert.ok(lowered.includes('reset_pb |> unload_or.in1'), lowered);
  assert.ok(lowered.includes('unload_or.out |> latch1.R'), lowered);
  assert.ok(
    lowered.indexOf('unload_or.in1') < lowered.indexOf('latch1.S1'),
    lowered,
  );
});

test('FBD calls follow connections before source order', () => {
  const lowered = lowerText(
    'VAR\n\ta : or;\n\tb : or;\nEND_VAR;\nDIAGRAM d\n\tb(in1 := a.out, in2 := y);\n\ta(in1 := x, in2 := y);\nEND_DIAGRAM;\n',
  );
  assert.ok(
    lowered.includes('x |> a.in1\ny |> a.in2\na.out |> b.in1\ny |> b.in2'),
    lowered,
  );
});

test('independent FBD calls keep their source order', () => {
  const lowered = lowerText(
    'VAR\n\ta : or;\n\tb : or;\nEND_VAR;\nDIAGRAM d\n\tb(in1 := x, in2 := y);\n\ta(in1 := x, in2 := y);\nEND_DIAGRAM;\n',
  );
  assert.ok(
    lowered.includes('x |> b.in1\ny |> b.in2\nx |> a.in1\ny |> a.in2'),
    lowered,
  );
});

test('an FBD block instance must be declared', () => {
  assert.throws(
    () => lowerText('DIAGRAM d\n\tmissing(in1 := x);\nEND_DIAGRAM;\n'),
    (e) => e instanceof compiler.LowerError && /block 'missing' is not declared/.test(e.message),
  );
});

test('an FBD pin must exist on the block type', () => {
  assert.throws(
    () => lowerText('VAR\n\ta : or;\nEND_VAR;\nDIAGRAM d\n\ta(in3 := x);\nEND_DIAGRAM;\n'),
    (e) =>
      e instanceof compiler.LowerError &&
      /block 'a' has no input pin 'in3'/.test(e.message),
  );
});

// ------------------------------------------------------------- blocks and SCOPE

test('a block first input is always named, even at the rail', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tTON t1(PT := T#2s);\n\tOTE y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('a |> t1.IN'), lowered);
  assert.ok(lowered.includes('t1.PT <| T#2s'), lowered);
  assert.ok(lowered.includes('? (t1.Q) : (y)'), lowered);
});

test('a literal pin argument is set with <|, keeping the pin on the left', () => {
  const lowered = lowerText(
    'RUNG r\n\tXIC a;\n\tCTU c1(R := FALSE, PV := 10);\n\tOTE full;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('a |> c1.CU'), lowered);
  assert.ok(lowered.includes('c1.R <| FALSE'), lowered);
  assert.ok(lowered.includes('c1.PV <| 10'), lowered);
  assert.ok(!lowered.includes('FALSE |> c1.R'), lowered);
  assert.ok(!lowered.includes('10 |> c1.PV'), lowered);
});

test('a SCOPE input pin drives its pin and an output pin is read', () => {
  const lowered = lowerText(
    'RUNG r\n\tCTUD c();\n\tSCOPE c CD\n\t\tXIC down;\n\tEND_SCOPE;\n\tSCOPE c QU\n\t\tOTE full;\n\tEND_SCOPE;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('... |> c.CU'), lowered);
  assert.ok(lowered.includes('down |> c.CD'), lowered);
  assert.ok(lowered.includes('? (c.QU) : (full)'), lowered);
});

test('a block call named argument becomes its own named pin drive', () => {
  const lowered = lowerText('RUNG r\n\tCTUD c(CD := clear, PV := 10);\nEND_RUNG;\n');
  assert.ok(lowered.includes('... |> c.CU'), lowered);
  assert.ok(lowered.includes('clear |> c.CD'), lowered);
  assert.ok(lowered.includes('c.PV <| 10'), lowered);
});

test('a block first input cannot also be a named argument', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tCTUD c(CU := a);\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /first input 'CU'/.test(e.message),
  );
});

test('a SCOPE pin that the block does not have is rejected', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tCTUD c();\n\tSCOPE c Q\n\t\tOTE y;\n\tEND_SCOPE;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /has no pin 'Q'/.test(e.message),
  );
});

test('a block output assignment writes the named pin', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tCTU c(Q => done);\nEND_RUNG;\n');
  assert.ok(lowered.includes('a |> c.CU'), lowered);
  assert.ok(lowered.includes('done <| c.Q'), lowered);
});

// ------------------------------------------------------------- simple shapes

test('a single contact and coil is one ternary', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n');
  assert.strictEqual(lowered, '{\noperations: [\n? (a) : (y)\n]\n}\n');
});

test('XIO prints the minimal negation', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tXIO b;\n\tOTE y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('? (a & !b) : (y)'), lowered);
});

test('NOT parenthesises the whole incoming value', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tNOT;\n\tOTE y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('? (!(a)) : (y)'), lowered);
});

test('BRANCH with JOIN OR folds to a single expression', () => {
  const lowered = lowerText(
    'RUNG r\n\tBRANCH\n\t\tXIC a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC b;\n\tEND_BRANCH;\n\tJOIN OR;\n\tOTE y;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('? (a | b) : (y)'), lowered);
});

test('a SPLIT side path is emitted after the main path', () => {
  const lowered = lowerText(
    'RUNG r\n\tXIC a;\n\tSPLIT\n\t\tOTE side;\n\tEND_SPLIT;\n\tOTE main;\nEND_RUNG;\n',
  );
  assert.deepStrictEqual(operationsOf(lowered), ['? (a) : (main)', '? (a) : (side)']);
});

test('consecutive SPLITs with a tail are emitted top-to-bottom like the editor', () => {
  const lowered = lowerText(
    'RUNG r\n\tXIC a;\n\tSPLIT\n\t\tOTE first;\n\tEND_SPLIT;\n\tSPLIT\n\t\tOTE second;\n\tEND_SPLIT;\n\tOTE main;\nEND_RUNG;\n',
  );
  assert.deepStrictEqual(operationsOf(lowered), [
    '? (a) : (main)',
    '? (a) : (second)',
    '? (a) : (first)',
  ]);
});

test('consecutive SPLITs without a tail stay in source order', () => {
  const lowered = lowerText(
    'RUNG r\n\tXIC a;\n\tSPLIT\n\t\tOTE first;\n\tEND_SPLIT;\n\tSPLIT\n\t\tOTE second;\n\tEND_SPLIT;\nEND_RUNG;\n',
  );
  assert.deepStrictEqual(operationsOf(lowered), ['? (a) : (first)', '? (a) : (second)']);
});

test('VAR declarations go to the states section', () => {
  const lowered = lowerText('VAR\n\tx : bool;\nEND_VAR;\nRUNG r\n\tXIC x;\n\tOTE y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('states: [x:bool],'), lowered);
});

// ---------------------------------------------------------------- edge cells

test('XIP and XIN on the same operand share one cell per rung', () => {
  const lowered = lowerText(
    'RUNG r\n\tBRANCH\n\t\tXIP a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIN a;\n\tEND_BRANCH;\n\tJOIN OR;\n\tOTE y;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('states: [r._a:bool],'), lowered);
  assert.ok(lowered.includes('? (a^r._a | a~r._a) : (y)'), lowered);
});

test('two XIPs on the same operand share one cell', () => {
  const lowered = lowerText(
    'RUNG r\n\tBRANCH\n\t\tXIP a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIP a;\n\tEND_BRANCH;\n\tJOIN OR;\n\tOTE y;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('states: [r._a:bool],'), lowered);
});

test('a transition contact and a transition coil on the same target get distinct cells', () => {
  const lowered = lowerText('RUNG r\n\tXIP x;\n\tOTE y;\n\tXIC q;\n\tOTP x;\nEND_RUNG;\n');
  assert.ok(lowered.includes('states: [r._x:bool, r.__x:bool],'), lowered);
  assert.ok(lowered.includes('? ((x^r._x & q)^r.__x) : (x)'), lowered);
});

test('two transition coils on the same target are numbered in source order', () => {
  const lowered = lowerText('RUNG r\n\tXIC a;\n\tOTP x;\n\tXIC b;\n\tOTP x;\nEND_RUNG;\n');
  assert.ok(lowered.includes('states: [r.__x:bool, r.__x_2:bool],'), lowered);
  assert.ok(lowered.includes('? ((a)^r.__x) : (x)'), lowered);
  assert.ok(lowered.includes('? ((a & b)^r.__x_2) : (x)'), lowered);
});

test('a dotted operand is flattened inside the rung namespace', () => {
  const lowered = lowerText(
    'RUNG r\n\tXIP timer1.done;\n\tOTE y;\nEND_RUNG;\nRUNG s\n\tXIC timer1.done;\n\tOTP timer1.done;\nEND_RUNG;\n',
  );
  assert.ok(
    lowered.includes('states: [r._timer1_done:bool, s.__timer1_done:bool],'),
    lowered,
  );
  assert.ok(lowered.includes('? (timer1.done^r._timer1_done) : (y)'), lowered);
  assert.ok(lowered.includes('? ((timer1.done)^s.__timer1_done) : (timer1.done)'), lowered);
});

// --------------------------------------------------------- numeric lowering

test('a math chain folds left to right', () => {
  const lowered = lowerText('RUNG r\n\tNMI a;\n\tADD b;\n\tMUL c;\n\tNMO y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('y <| (a + b) * c'), lowered);
});

test('a comparison becomes the coil condition', () => {
  const lowered = lowerText('RUNG r\n\tNMI a;\n\tGRT b;\n\tOTE y;\nEND_RUNG;\n');
  assert.ok(lowered.includes('? (a > b) : (y)'), lowered);
});

test('a math instruction without NMI is rejected', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tADD b;\n\tNMO y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /needs a value from NMI/.test(e.message),
  );
});

test('a numeric JOIN folds more than two branches left to right', () => {
  const lowered = lowerText(
    'RUNG r\n\tNMI n;\n\tBRANCH\n\t\tADD a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tADD b;\n\tEND_BRANCH;\n\tBRANCH\n\t\tMUL c;\n\tEND_BRANCH;\n\tJOIN DIV;\n\tNMO y;\nEND_RUNG;\n',
  );
  assert.ok(lowered.includes('y <| (n + a) / (n + b) / (n * c)'), lowered);
});

test('an unsupported element is rejected instead of guessed', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tXIC a;\n\tRISING b;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /not supported by this compiler version/.test(e.message),
  );
});

// ------------------------------------------------------- duplicate declarations

function functionScope(fnText) {
  const ast = IL.parse(fnText);
  const decl = {
    type: 'FunctionDecl',
    name: ast.name,
    returnType: ast.returnType || null,
    blocks: ast.items.filter((item) => item.type === 'VarBlock'),
    body: ast.items,
  };
  return (name) => (name === decl.name ? decl : null);
}

test('a function call is lowered as pin wiring with a generated call namespace', () => {
  const fn = `FUNCTION scale_value : real
	VAR_INPUT
		x : real;
		gain : real;
	END_VAR;
	RUNG body
		NMI x;
		MUL gain;
		NMO scale_value;
	END_RUNG;
END_FUNCTION;
`;
  const caller = `VAR_INPUT
	a : real;
END_VAR;
VAR_OUTPUT
	scaled : real;
END_VAR;
DIAGRAM d
	scale_value(x := a, gain := 2.0, out => scaled);
END_DIAGRAM;
`;
  const lowered = compiler.lowerProgram(IL.parse(caller), { resolveType: functionScope(fn) });
  assert.strictEqual(
    lowered,
    '{\ninputs: [a:real],\noutputs: [scaled:real],\noperations: [\na |> scale_value._call_1.x\nscale_value._call_1.gain <| 2.0\nscaled <| scale_value._call_1.out\n]\n}\n',
  );
  assert.ok(!lowered.includes('functions:'), 'the program unit does not embed function definitions');
  const unit = compiler.lowerFunction(IL.parse(fn));
  assert.strictEqual(
    unit,
    '{\ninputs: [x:real, gain:real],\noutputs: [scale_value:real],\noperations: [\nscale_value <| x * gain\n]\n}\n',
  );
});

test('lowerProgram dispatches a FUNCTION source file to its standalone lowered unit', () => {
  const fn = `FUNCTION twice : real
	VAR_INPUT
		x : real;
	END_VAR;
	RUNG body
		NMI x;
		ADD x;
		NMO twice;
	END_RUNG;
END_FUNCTION;
`;
  assert.strictEqual(
    compiler.lowerProgram(IL.parse(fn)),
    '{\ninputs: [x:real],\noutputs: [twice:real],\noperations: [\ntwice <| x + x\n]\n}\n',
  );
});

test('a function local VAR stays local to the function definition states', () => {
  const fn = `FUNCTION add_then_double : real
	VAR_INPUT
		x : real;
	END_VAR;
	VAR
		tmp : real;
	END_VAR;
	RUNG body
		NMI x;
		ADD x;
		NMO tmp;
		NMI tmp;
		ADD 1.0;
		NMO add_then_double;
	END_RUNG;
END_FUNCTION;
`;
  const caller = `VAR_INPUT
	a : real;
END_VAR;
VAR_OUTPUT
	y : real;
END_VAR;
DIAGRAM d
	add_then_double(x := a, out => y);
END_DIAGRAM;
`;
  const lowered = compiler.lowerProgram(IL.parse(caller), { resolveType: functionScope(fn) });
  assert.ok(lowered.includes('a |> add_then_double._call_1.x'), lowered);
  assert.ok(lowered.includes('y <| add_then_double._call_1.out'), lowered);
  assert.ok(!/^states:/m.test(lowered), 'the caller does not get the function local state');
  const unit = compiler.lowerFunction(IL.parse(fn));
  assert.strictEqual(
    unit,
    '{\ninputs: [x:real],\nstates: [tmp:real],\noutputs: [add_then_double:real],\noperations: [\ntmp <| x + x\nadd_then_double <| tmp + 1.0\n]\n}\n',
  );
});

test('multiple calls to one function stay call expressions and need no per-call caller state', () => {
  const fn = `FUNCTION twice : real
	VAR_INPUT
		x : real;
	END_VAR;
	RUNG body
		NMI x;
		ADD x;
		NMO twice;
	END_RUNG;
END_FUNCTION;
`;
  const caller = `VAR_INPUT
	a : real;
	b : real;
END_VAR;
VAR_OUTPUT
	y : real;
	z : real;
END_VAR;
DIAGRAM d
	twice(x := a, out => y);
	twice(x := b, out => z);
END_DIAGRAM;
`;
  const lowered = compiler.lowerProgram(IL.parse(caller), { resolveType: functionScope(fn) });
  assert.ok(lowered.includes('a |> twice._call_1.x'), lowered);
  assert.ok(lowered.includes('y <| twice._call_1.out'), lowered);
  assert.ok(lowered.includes('b |> twice._call_2.x'), lowered);
  assert.ok(lowered.includes('z <| twice._call_2.out'), lowered);
  assert.ok(!lowered.includes('functions:'), 'the program unit embeds no definitions');
  const unit = compiler.lowerFunction(IL.parse(fn));
  assert.strictEqual((unit.match(/^outputs: \[twice:real\],$/m) || []).length, 1, 'one standalone unit per function file');
});

test('stateful blocks and recursive calls inside functions are rejected', () => {
  const timerFn = `FUNCTION bad_timer : bool
	VAR_INPUT
		x : bool;
	END_VAR;
	RUNG body
		TON t1(PT := T#1s);
		OTE bad_timer;
	END_RUNG;
END_FUNCTION;
`;
  assert.throws(
    () => compiler.lowerProgram(IL.parse('DIAGRAM d\n\tbad_timer(x := a, out => y);\nEND_DIAGRAM;\n'), {
      resolveType: functionScope(timerFn),
    }),
    (e) => e instanceof compiler.LowerError && /cannot use stateful element/.test(e.message),
  );
  const fnText = `FUNCTION loop_fn : bool
	VAR_INPUT
		x : bool;
	END_VAR;
	RUNG body
		FUN loop_fn(x := x, out => loop_fn);
	END_RUNG;
END_FUNCTION;
`;
  assert.throws(
    () => compiler.lowerProgram(IL.parse('DIAGRAM d\n\tloop_fn(x := a, out => y);\nEND_DIAGRAM;\n'), {
      resolveType: functionScope(fnText),
    }),
    (e) => e instanceof compiler.LowerError && /recursive function call/.test(e.message),
  );
});

test('copy lowers directly to assignment without a block or call identity', () => {
  const caller = `VAR_INPUT
	a : real;
END_VAR;
VAR_OUTPUT
	y : real;
END_VAR;
DIAGRAM d
	copy(in := a, out => y);
	copy(in := 2.0, out => y);
END_DIAGRAM;
`;
  assert.strictEqual(
    compiler.lowerProgram(IL.parse(caller)),
    '{\ninputs: [a:real],\noutputs: [y:real],\noperations: [\ny <| a\ny <| 2.0\n]\n}\n',
  );
  const fn = `FUNCTION pass_through : real
	VAR_INPUT
		x : real;
	END_VAR;
	DIAGRAM d
		copy(in := x, out => pass_through);
	END_DIAGRAM;
END_FUNCTION;
`;
  assert.strictEqual(
    compiler.lowerProgram(IL.parse(fn)),
    '{\ninputs: [x:real],\noutputs: [pass_through:real],\noperations: [\npass_through <| x\n]\n}\n',
  );
});

test('copy validates its fixed in/out pins', () => {
  const bad = (text, pattern) =>
    assert.throws(
      () => compiler.lowerProgram(IL.parse(`DIAGRAM d\n\t${text}\nEND_DIAGRAM;\n`)),
      (e) => e instanceof compiler.LowerError && pattern.test(e.message),
    );
  bad('copy(in := a);', /needs out => target/);
  bad('copy(out := a);', /no input pin 'out'/);
  bad('copy(in := a, extra := b, out => y);', /only one input/);
  bad('copy(in := a, foo => y);', /no output pin 'foo'/);
});

test('inline TYPE and FUNCTION_BLOCK declarations are rejected', () => {
  assert.throws(
    () => lowerText('TYPE local_t : int; END_TYPE;\nRUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /must live in a \.decl file/.test(e.message),
  );
  assert.throws(
    () => lowerText('FUNCTION_BLOCK local_fb\n\tVAR_INPUT\n\t\tx : bool;\n\tEND_VAR;\nEND_FUNCTION_BLOCK;\nRUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /must live in a \.decl file/.test(e.message),
  );
});

test('delay-real.fbd lowers to a standalone function-block unit', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'examples', 'helpers', 'delay-real.fbd'), 'utf8');
  const ast = IL.parse(source);
  assert.strictEqual(
    compiler.lowerFunctionBlock(ast),
    '{\ninputs: [in:real],\nstates: [previous:real],\noutputs: [out:real],\noperations: [\nout <| previous\nprevious <| in\n]\n}\n',
  );
  assert.strictEqual(compiler.lowerProgram(ast), compiler.lowerFunctionBlock(ast));
});

test('a program calls a custom function block through its instance pins and type declaration', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'examples', 'helpers', 'delay-real.fbd'), 'utf8');
  const fbAst = IL.parse(source);
  const declaration = {
    type: 'FunctionBlockDecl',
    name: fbAst.name,
    blocks: fbAst.items.filter((item) => item.type === 'VarBlock'),
    body: fbAst.items,
  };
  const caller = `VAR_INPUT
	x : real;
END_VAR;
VAR_OUTPUT
	y : real;
END_VAR;
VAR
	delay1 : delay_real;
END_VAR;
DIAGRAM d
	delay1(in := x, out => y);
END_DIAGRAM;
`;
  const lowered = compiler.lowerProgram(IL.parse(caller), {
    resolveType: (name) => (name.toLowerCase() === 'delay_real' ? declaration : null),
  });
  assert.strictEqual(
    lowered,
    '{\ninputs: [x:real],\nstates: [delay1:delay_real],\noutputs: [y:real],\noperations: [\nx |> delay1.in\ny <| delay1.out\n]\n}\n',
  );
});

function functionBlockScope(fbText) {
  const ast = IL.parse(fbText);
  const decl = {
    type: 'FunctionBlockDecl',
    name: ast.name,
    blocks: ast.items.filter((item) => item.type === 'VarBlock'),
    body: ast.items.slice(),
  };
  return (name) => (String(name).toLowerCase() === decl.name.toLowerCase() ? decl : null);
}

function scopeOf(...resolvers) {
  return (name) => {
    for (const resolve of resolvers) {
      const found = resolve(name);
      if (found) return found;
    }
    return null;
  };
}

test('statefulness inspection recognizes internal VAR and transitive custom block calls', () => {
  const delay = functionBlockScope(`FUNCTION_BLOCK delay_real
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
`);
  assert.strictEqual(statefulness.isStatefulType('delay_real', { resolveType: delay }), true);
  assert.strictEqual(statefulness.isStatefulType('DELAY_REAL', { resolveType: delay }), true);
  const outer = functionBlockScope(`FUNCTION_BLOCK outer
	VAR_OUTPUT
		inner1 : delay_real;
	END_VAR;
	DIAGRAM run
		inner1(in := x, out => y);
	END_DIAGRAM;
END_FUNCTION_BLOCK;
`);
  assert.strictEqual(
    statefulness.isStatefulType('outer', { resolveType: scopeOf(outer, delay) }),
    true,
    'a function block calling another inspectable stateful block is stateful',
  );
});

test('stateless inspectable blocks and interface-only declarations do not break loops', () => {
  const pass = functionBlockScope(`FUNCTION_BLOCK pass_fb
	VAR_INPUT
		in : real;
	END_VAR;
	VAR_OUTPUT
		out : real;
	END_VAR;
	DIAGRAM body
		copy(in := in, out => out);
	END_DIAGRAM;
END_FUNCTION_BLOCK;
`);
  assert.strictEqual(statefulness.isStatefulType('pass_fb', { resolveType: pass }), false);
  const opaque = {
    type: 'FunctionBlockDecl',
    name: 'opaque_fb',
    blocks: [
      {
        kind: 'VAR_INPUT',
        vars: [{ name: 'in', typeRef: 'real' }],
      },
      {
        kind: 'VAR_OUTPUT',
        vars: [{ name: 'out', typeRef: 'real' }],
      },
    ],
  };
  const resolveType = (name) =>
    String(name).toLowerCase() === 'opaque_fb' ? opaque : null;
  assert.strictEqual(statefulness.isStatefulType('opaque_fb', { resolveType }), false);
  assert.strictEqual(statefulness.isOpaqueType('opaque_fb', { resolveType }), true);
});

test('a feedback loop is legal only through an inspectable stateful block', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'examples', 'feedback-state.fbd'), 'utf8');
  const delay = functionBlockScope(
    fs.readFileSync(path.join(__dirname, '..', 'examples', 'helpers', 'delay-real.fbd'), 'utf8'),
  );
  const lowered = compiler.lowerProgram(IL.parse(source), { resolveType: delay });
  assert.ok(lowered.includes('increment |> sum1.in1'), lowered);
  assert.ok(lowered.includes('delay1.out |> sum1.in2'), lowered);
  assert.ok(lowered.includes('sum1.out |> limit1.in'));
  assert.ok(lowered.includes('limit1.out |> delay1.in'));
  assert.ok(
    lowered.indexOf('increment |> sum1.in1') < lowered.indexOf('delay1.out |> sum1.in2') &&
      lowered.indexOf('delay1.out |> sum1.in2') < lowered.indexOf('sum1.out |> limit1.in') &&
      lowered.indexOf('limit1.out |> delay1.in') > lowered.indexOf('total <| limit1.out'),
    'the stateful block wire is read from the previous scan and its update runs last',
  );
});

test('a feedback loop without an inspectable stateful block is rejected', () => {
  const source = `VAR_INPUT
	x : real;
END_VAR;
VAR_OUTPUT
	y : real;
END_VAR;
VAR
	a1 : add_real;
	b1 : add_real;
END_VAR;
DIAGRAM loop
	a1(in1 := b1.out, in2 := x, out => y);
	b1(in1 := a1.out, in2 := 1.0);
END_DIAGRAM;
`;
  assert.throws(
    () => compiler.lowerProgram(IL.parse(source)),
    (e) =>
      e instanceof compiler.LowerError &&
      /feedback loop through 'a1' without an inspectable stateful block/.test(e.message),
  );
});

test('interface-only and stateless inspectable blocks cannot break a feedback loop', () => {
  const loop = `VAR_INPUT
	x : real;
END_VAR;
VAR_OUTPUT
	y : real;
END_VAR;
VAR
	a1 : add_real;
	x1 : custom_fb;
END_VAR;
DIAGRAM loop
	a1(in1 := x1.out, in2 := x, out => y);
	x1(in := a1.out);
END_DIAGRAM;
`;
  const opaque = {
    type: 'FunctionBlockDecl',
    name: 'custom_fb',
    blocks: [
      { kind: 'VAR_INPUT', vars: [{ name: 'in', typeRef: 'real' }] },
      { kind: 'VAR_OUTPUT', vars: [{ name: 'out', typeRef: 'real' }] },
    ],
  };
  const opaqueResolve = (name) =>
    String(name).toLowerCase() === 'custom_fb' ? opaque : null;
  assert.throws(
    () => compiler.lowerProgram(IL.parse(loop), { resolveType: opaqueResolve }),
    (e) => e instanceof compiler.LowerError && /without an inspectable stateful block/.test(e.message),
  );
  const stateless = functionBlockScope(`FUNCTION_BLOCK custom_fb
	VAR_INPUT
		in : real;
	END_VAR;
	VAR_OUTPUT
		out : real;
	END_VAR;
	DIAGRAM body
		copy(in := in, out => out);
	END_DIAGRAM;
END_FUNCTION_BLOCK;
`);
  assert.throws(
    () => compiler.lowerProgram(IL.parse(loop), { resolveType: stateless }),
    (e) => e instanceof compiler.LowerError && /without an inspectable stateful block/.test(e.message),
  );
});

test('a duplicate declaration across sections is rejected', () => {
  assert.throws(
    () => lowerText('VAR_INPUT\n\ta : bool;\nEND_VAR;\nVAR\n\ta : int;\nEND_VAR;\nRUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /duplicate declaration 'a'/.test(e.message),
  );
});

test('a duplicate declaration in one block is rejected', () => {
  assert.throws(
    () => lowerText('VAR\n\ta : bool;\n\ta : int;\nEND_VAR;\nRUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /duplicate declaration 'a'/.test(e.message),
  );
});

test('a rung name colliding with a variable is rejected', () => {
  assert.throws(
    () => lowerText('VAR\n\tfirst : bool;\nEND_VAR;\nRUNG first\n\tXIC first;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /collides with a declared variable/.test(e.message),
  );
});

test('duplicate rung names are rejected', () => {
  assert.throws(
    () => lowerText('RUNG first\n\tXIC a;\n\tOTE y;\nEND_RUNG;\nRUNG first\n\tXIC b;\n\tOTE z;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /duplicate rung 'first'/.test(e.message),
  );
});

test('a source declaration starting with "_" is rejected', () => {
  assert.throws(
    () => lowerText('VAR\n\t_go : bool;\nEND_VAR;\nRUNG r\n\tXIC _go;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /reserved for generated state/.test(e.message),
  );
});

test('a rung name starting with "_" is rejected', () => {
  assert.throws(
    () => lowerText('RUNG _first\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /reserved for generated state/.test(e.message),
  );
});

test('an operand starting with "_" is rejected', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tXIC _go;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /reserved for generated state/.test(e.message),
  );
});

test('a reserved member in a dotted operand is rejected', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tXIC timer1._elapsed;\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /reserved for generated state/.test(e.message),
  );
});

test('a reserved array index is rejected', () => {
  assert.throws(
    () => lowerText('RUNG r\n\tXIC arr[_i];\n\tOTE y;\nEND_RUNG;\n'),
    (e) => e instanceof compiler.LowerError && /reserved for generated state/.test(e.message),
  );
});

test('an underscore inside a string literal is not a reserved name', () => {
  const lowered = lowerText("RUNG r\n\tNMI '_x';\n\tNMO y;\nEND_RUNG;\n");
  assert.ok(lowered.includes("y <| '_x'"), lowered);
});

// -------------------------------------------------------- expression printer
// Minimal parentheses are only safe when precedence and associativity are both
// respected. These cases are the ones a naive printer gets wrong.

const E = compiler.expr;
const a = () => E.ref('a');
const b = () => E.ref('b');
const c = () => E.ref('c');
const show = (node) => E.print(node, null, 'right');

test('printer: left-associative chain stays flat', () => {
  assert.strictEqual(show(E.binary('-', E.binary('-', a(), b()), c())), 'a - b - c');
});

test('printer: right operand at equal precedence is parenthesised', () => {
  assert.strictEqual(show(E.binary('-', a(), E.binary('+', b(), c()))), 'a - (b + c)');
});

test('printer: multiplication groups a lower-precedence sum', () => {
  assert.strictEqual(show(E.binary('*', E.binary('+', a(), b()), c())), '(a + b) * c');
});

test('printer: multiplication needs no parentheses inside a sum', () => {
  assert.strictEqual(show(E.binary('+', a(), E.binary('*', b(), c()))), 'a + b * c');
});

test('printer: exponentiation is right-associative', () => {
  assert.strictEqual(show(E.binary('**', a(), E.binary('**', b(), c()))), 'a ** b ** c');
});

test('printer: a left-nested power keeps its parentheses', () => {
  assert.strictEqual(show(E.binary('**', E.binary('**', a(), b()), c())), '(a ** b) ** c');
});

test('printer: comparisons are non-associative', () => {
  assert.strictEqual(show(E.compare('=', E.compare('<', a(), b()), c())), '(a < b) = c');
});

test('printer: nested unary keeps parentheses because the grammar allows one', () => {
  assert.strictEqual(show(E.negate(E.negate(a(), false), false)), '!(!a)');
});

test('printer: explicit NOT always parenthesises', () => {
  assert.strictEqual(show(E.negate(E.binary('+', a(), b()), true)), '!(a + b)');
});

test('printer: an atom operand is not parenthesised', () => {
  assert.strictEqual(show(E.binary('*', a(), b())), 'a * b');
});

test('printer: an edge with a reference left side prints flat', () => {
  assert.strictEqual(show(E.edge('^', a(), 'r._x')), 'a^r._x');
});

test('printer: an edge parenthesises a non-reference left side', () => {
  assert.strictEqual(show(E.edge('^', E.binary('+', a(), b()), 'r._x')), '(a + b)^r._x');
});

test('printer: the empty path prints ...', () => {
  assert.strictEqual(show(E.empty()), '...');
});

console.log('\n' + passed + ' lowering checks passed');
