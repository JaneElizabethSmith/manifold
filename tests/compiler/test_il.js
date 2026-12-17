const assert = require('assert');
const { readExample } = require('../helpers/example_files.js');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const astQuery = require('../../js/editor/ast-query.js');
const { renderProgram } = require('../../js/render/program.js');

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

// Canonical sources: print(parse(src)) must give back exactly src.
const canonical = {};

// Steps and joins live in a CHART block. `inChart` wraps a block of steps in one and
// indents it the way the printer does.
function inChart(name, body) {
  const indented = body
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => (line ? '\t' + line : line))
    .join('\n');
  return 'CHART ' + name + '\n' + indented + '\nEND_CHART;\n';
}

canonical.sealIn = `VAR_INPUT
\tstart_pushbutton : bool;
\tstop_pushbutton : bool;
END_VAR;

VAR_OUTPUT
\tmotor_coil : bool;
END_VAR;

RUNG motor_start_with_seal_in
\tBRANCH
\t\tXIC start_pushbutton;
\tEND_BRANCH;
\tBRANCH
\t\tXIC motor_coil; // parallel branch (seal-in)
\tEND_BRANCH;
\tXIO stop_pushbutton;
\tOTE motor_coil;
END_RUNG;
`;

canonical.timersAndFriends = `VAR
\ttimer1 : ton := T#5s;
\tlevels : array[0..9] of int;
\thundred : int := 100;
\tstart_prev : bool;
END_VAR;

VAR_CONST RETAIN
\tgain : real := 2.5;
END_VAR;

RUNG timer_example
\tXIC motor_coil;
\tTON timer1(PT := T#5s);
\tOTE delayed_output;
END_RUNG;

RUNG counter_and_reset
\tXIC pulse;
\tCTU counter1();
\tOTE full;
END_RUNG;

RUNG reset_timer
\tXIC clear_pb;
\tRES timer1;
END_RUNG;

RUNG one_shot
\tXIC start_pb;
\tRISING start_prev;
\tOTL alarm;
END_RUNG;

RUNG write_register
\tXIC enable;
\tMOV 100;
\tOTE register;
END_RUNG;

RUNG math_and_compare
\tXIC input;
\tADD offset;
\tMUL gain;
\tSUB -1.5;
\tGRT limit;
\tOTE too_high;
END_RUNG;

RUNG operands
\tXIC levels[3];
\tXIC timer1.Q;
\tXIC self.speed;
\tOTE out;
END_RUNG;
`;

canonical.numericRung = `VAR_INPUT
	input_number : real;
END_VAR;

VAR
	magic_number : real;
	comparison_number : real;
END_VAR;

VAR_OUTPUT
	output_number : real;
	output_bool : bool;
END_VAR;

RUNG simple_number_operation
	NMI input_number;
	ADD magic_number;
	SUB magic_number;
	MUL magic_number;
	DIV magic_number;
	NMO output_number;
END_RUNG;

RUNG simple_number_and_logic_operation
	NMI input_number;
	ADD magic_number;
	SUB magic_number;
	MUL magic_number;
	DIV magic_number;
	GRT comparison_number;
	OTE output_bool;
END_RUNG;
`;

canonical.iecContactsCoils = `RUNG iec
\tXIC a;
\tXIO b;
\tXIP c;
\tXIN d;
\tOTE e;
\tOTD f;
\tOTL g;
\tOTU h;
\tOTP i;
\tOTN j;
END_RUNG;
`;

canonical.addresses = `VAR_INPUT
\tstart_pb AT %IX0.0 : bool;
\tlevel AT %IW2 : int;
\tpending AT %I* : bool;
END_VAR;

VAR_OUTPUT
\tmotor AT %QX0.0 : bool; // lamp relay
END_VAR;

VAR
\tmem1 AT %MX0.2 : bool;
\ttimer1 : ton := T#2ms;
END_VAR;
`;

canonical.diagram = `FUNCTION_BLOCK error_real
\tVAR_INPUT
\t\tin1 : real;
\t\tin2 : real;
\tEND_VAR;
\tVAR_OUTPUT
\t\tout : real;
\tEND_VAR;
END_FUNCTION_BLOCK;

VAR_INPUT
\tsp : real;
\tfb : real;
END_VAR;

VAR_OUTPUT
\tsignal : real;
END_VAR;

VAR
\terror1 : error_real;
\tpid1 : pid_controller_user;
END_VAR;

// Temperature control
DIAGRAM temperature_controller
\terror1(in1 := sp, in2 := fb);
\tpid1(error := error1.out, kp := 2.5, signal => control_signal); // gain
END_DIAGRAM;
`;

canonical.sfc = `INITIAL STEP idle
\tACTION RST
\t\tFOR error_flag;
\tEND_ACTION;
\tTRANSITION TO running WHEN start_pushbutton;
\tTRANSITION TO error WHEN fault_detected;
END_STEP;

// Running
STEP running
\tACTION NOW
\t\tFOR motor_coil;
\tEND_ACTION;
\tACTION LIM T#5s // pulse of 5s
\t\tFOR boost;
\tEND_ACTION;
\tTRANSITION TO stopping WHEN stop_pushbutton;
\tTRANSITION TO error WHEN overload;
END_STEP;

STEP stopping
\tACTION RST
\t\tFOR motor_coil;
\tEND_ACTION;
\tTRANSITION TO idle WHEN stopping.T >= T#2s; // time-based
END_STEP;

STEP error
\tACTION SET
\t\t// both targets
\t\tFOR error_flag;\n\t\tFOR speed := 100;
\tEND_ACTION;
\tACTION NOW
\t\tSCOPE pid1 setpoint
\t\t\tFOR speed_target;
\t\tEND_SCOPE;
\tEND_ACTION;
\tTRANSITION TO idle WHEN acknowledge_button AND NOT fault_detected;
END_STEP;
`;

canonical.parallel = `INITIAL STEP start
\tTRANSITION TO (left, right) WHEN go;
END_STEP;

STEP left
\tACTION NOW
\t\tFOR left_motor;
\tEND_ACTION;
\tTRANSITION TO left_done WHEN left_ok;
END_STEP;

STEP right
\tTRANSITION TO right_done WHEN right_ok;
END_STEP;

STEP left_done
END_STEP;

STEP right_done
END_STEP;

// wait for both branches
TRANSITION FROM (left_done, right_done) TO finish WHEN ready; // join

STEP finish
\tTRANSITION TO (left, right) WHEN again;
END_STEP;

TRANSITION FROM (a, b) TO (c, d) WHEN x > 1;
`;

canonical.sfc = inChart('motor_sequence', canonical.sfc);
canonical.parallel = inChart('parallel_example', canonical.parallel);

canonical.structures = `RUNG latch_example
\tFUN latch1();
\tSCOPE latch1 set
\t\tXIC open_door;
\tEND_SCOPE;
\tSCOPE latch1 reset
\t\tXIC close_door;
\tEND_SCOPE;
\tSCOPE latch1 out
\t\tOTE output_signal;
\tEND_SCOPE;
END_RUNG;

RUNG branching_and_splitting
\tBRANCH
\t\tXIC sensor_a;
\t\tXIC sensor_b;
\tEND_BRANCH;
\tBRANCH
\t\tXIC enable_switch;
\tEND_BRANCH;
\tSPLIT
\t\tOTE led2;
\tEND_SPLIT;
\tOTE led1;
END_RUNG;

RUNG two_groups_in_a_row
\tBRANCH
\t\tXIC a;
\tEND_BRANCH;
\tBRANCH
\t\tXIC b;
\tEND_BRANCH;
\tJOIN OR;
\tBRANCH
\t\tXIC c;
\tEND_BRANCH;
\tBRANCH
\t\tXIC d;
\tEND_BRANCH;
\tJOIN OR;
\tOTE out;
END_RUNG;

RUNG numeric_join
\tXIC input;
\tBRANCH
\t\tADD 5;
\tEND_BRANCH;
\tBRANCH
\t\tMUL 2;
\tEND_BRANCH;
\tJOIN ADD;
\tOTE out;
END_RUNG;

RUNG nested_and_empty
\tBRANCH
\t\tBRANCH
\t\t\tXIC a;
\t\tEND_BRANCH;
\t\tBRANCH
\t\t\tXIC b;
\t\tEND_BRANCH;
\tEND_BRANCH;
\tBRANCH
\tEND_BRANCH;
\tOTE out;
END_RUNG;

RUNG function_block_call
\tXIC start;
\tpid1(error := error1.out, kp := 2.5);
\tOTE running;
END_RUNG;
`;

canonical.comments = `// Safety rungs
VAR
\t// the motor
\tmotor : bool; // output
END_VAR; // end of the block

// Starts the motor
RUNG start_motor // first rung
\t// wait for the button
\tXIC start_pb; // the button
\t// no more instructions
END_RUNG; // done

RUNG empty_rung
END_RUNG;

// end of file
`;

test('NMI and NMO parse and print as distinct numeric rung endpoints', () => {
  const ast = IL.parse(canonical.numericRung);
  assert.strictEqual(IL.print(ast), canonical.numericRung);
  const rungs = ast.items.filter((item) => item.type === 'Rung');
  assert.strictEqual(rungs[0].body[0].type, 'NumberIn');
  assert.strictEqual(rungs[0].body[5].type, 'NumberOut');
  assert.strictEqual(rungs[1].body[5].type, 'Compare');
  assert.strictEqual(rungs[1].body[6].type, 'Coil');
});

for (const name of Object.keys(canonical)) {
  test('round trip: ' + name, () => {
    const ast = IL.parse(canonical[name]);
    assert.strictEqual(IL.print(ast), canonical[name]);
    // parsing the printed text gives the same AST again
    assert.deepStrictEqual(IL.stripLines(IL.parse(IL.print(ast))), IL.stripLines(ast));
  });
}

test('a blank line between a comment and its node is dropped (the comment stays attached)', () => {
  const once = IL.print(IL.parse('// header\n\nRUNG r\nEND_RUNG;\n'));
  assert.strictEqual(once, '// header\nRUNG r\nEND_RUNG;\n');
  assert.strictEqual(IL.print(IL.parse(once)), once);
});

test('messy input is normalised, and printing is stable', () => {
  const messy = 'RUNG   r1\r\n  XIC   a ;\r\n  OTE b  ;   //  note \r\nEND_RUNG ;\r\n';
  const once = IL.print(IL.parse(messy));
  assert.strictEqual(once, 'RUNG r1\n\tXIC a;\n\tOTE b; //  note \nEND_RUNG;\n');
  assert.strictEqual(IL.print(IL.parse(once)), once);
});

test('AST shape for the seal-in rung', () => {
  const ast = IL.stripLines(IL.parse(canonical.sealIn));
  const rung = ast.items[2];
  assert.strictEqual(rung.type, 'Rung');
  assert.strictEqual(rung.name, 'motor_start_with_seal_in');
  assert.strictEqual(rung.body[0].type, 'BranchGroup');
  assert.strictEqual(rung.body[0].branches.length, 2);
  assert.deepStrictEqual(rung.body[0].branches[0].body[0], {
    type: 'Contact',
    op: 'XIC',
    operand: 'start_pushbutton',
  });
  assert.strictEqual(rung.body[0].branches[1].body[0].trailing, ' parallel branch (seal-in)');
  assert.deepStrictEqual(rung.body[1], { type: 'Contact', op: 'XIO', operand: 'stop_pushbutton' });
});

test('every node records its first and last line', () => {
  const ast = IL.parse(canonical.sealIn);
  const rung = ast.items[2];
  assert.strictEqual(rung.line, 10);
  assert.strictEqual(rung.endLine, 19);
  const group = rung.body[0];
  assert.strictEqual(group.line, 11);
  assert.strictEqual(group.endLine, 16); // the END_BRANCH of the second branch
  assert.strictEqual(rung.body[2].line, 18);
  assert.strictEqual(rung.body[2].endLine, 18);
  const sp = IL.parse(canonical.structures).items[1].body[1];
  assert.strictEqual(sp.type, 'Split');
  assert.strictEqual(sp.endLine - sp.line, 2); // SPLIT, OTE, END_SPLIT
});

test('JOIN closes a group, so two groups stay apart', () => {
  const rung = IL.parse(canonical.structures).items[2];
  assert.strictEqual(rung.name, 'two_groups_in_a_row');
  assert.strictEqual(rung.body.length, 3); // group, group, coil
  assert.strictEqual(rung.body[0].join.op, 'OR');
  assert.strictEqual(
    rung.body[0].join.line,
    canonical.structures.split('\n').findIndex((line) => line.trim() === 'JOIN OR;') + 1,
    'JOIN keeps its own source line',
  );
  assert.strictEqual(rung.body[1].branches.length, 2);
});

test('adjacent BRANCH blocks without JOIN form one group', () => {
  const rung = IL.parse(canonical.structures).items[1];
  assert.strictEqual(rung.body[0].branches.length, 2);
  assert.strictEqual(rung.body[0].join, null);
});

// Errors must name the line.
// Like fails(), for a source that is only steps/joins: it is wrapped in a CHART first,
// which moves every line down by one.
function failsInChart(src, line, part) {
  fails('CHART c\n' + src + 'END_CHART;\n', line + 1, part);
}

function fails(src, line, part) {
  let err = null;
  try {
    IL.parse(src);
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof IL.ParseError, 'expected a ParseError');
  assert.strictEqual(err.line, line, 'line was ' + err.line + ' (' + err.message + ')');
  if (part) assert.ok(err.message.indexOf(part) >= 0, err.message);
}

test('error: unknown instruction', () =>
  fails('RUNG r\n\tFOO a;\nEND_RUNG;\n', 2, "unknown instruction 'FOO'"));
test('error: missing END_RUNG', () => fails('RUNG r\n\tXIC a;\n', 3, 'missing END_RUNG'));
test('error: JOIN without BRANCH', () =>
  fails('RUNG r\n\tJOIN OR;\nEND_RUNG;\n', 2, 'JOIN must follow'));
test('error: bad JOIN operator', () =>
  fails('RUNG r\n\tBRANCH\n\tEND_BRANCH;\n\tJOIN AND;\nEND_RUNG;\n', 4, 'JOIN needs'));
test('error: missing semicolon', () =>
  fails('RUNG r\n\tXIC a\n\tOTE b;\nEND_RUNG;\n', 3, "expected ';'"));
test('error: unexpected character', () =>
  fails('RUNG r\n\tXIC a?;\nEND_RUNG;\n', 2, 'unexpected character'));
test('error: stray text at top level', () =>
  fails('XIC a;\n', 1, 'expected a VAR block or a RUNG'));
test('error: AT without an address', () =>
  fails('VAR\n\ta AT : bool;\nEND_VAR;\n', 2, 'expected an address'));
test('AST: address is kept on the declaration', () => {
  const v = IL.parse(canonical.addresses).items[0].vars;
  assert.strictEqual(v[0].address, '%IX0.0');
  assert.strictEqual(v[2].address, '%I*');
  assert.strictEqual(IL.parse(canonical.addresses).items[2].vars[1].address, null);
});
test('AST: diagram with block calls and output wiring', () => {
  const d = IL.stripLines(IL.parse(canonical.diagram)).items.find((item) => item.type === 'Diagram');
  assert.strictEqual(d.type, 'Diagram');
  assert.strictEqual(d.name, 'temperature_controller');
  assert.deepStrictEqual(d.body[0], {
    type: 'FbCall',
    name: 'error1',
    args: [
      { name: 'in1', value: 'sp' },
      { name: 'in2', value: 'fb' },
    ],
    outputs: [],
  });
  assert.deepStrictEqual(d.body[1], {
    type: 'FbCall',
    name: 'pid1',
    args: [
      { name: 'error', value: 'error1.out' },
      { name: 'kp', value: '2.5' },
    ],
    outputs: [{ name: 'signal', target: 'control_signal' }],
    trailing: ' gain',
  });
  assert.strictEqual(d.body.length, 2);
  assert.strictEqual(d.leading[0], ' Temperature control');
});
test('error: missing END_DIAGRAM', () =>
  fails('DIAGRAM d\n\ta(in := x);\n', 3, 'missing END_DIAGRAM'));
test('error: a statement in a diagram that is not a block call', () =>
  fails('DIAGRAM d\n\ta b;\nEND_DIAGRAM;\n', 2, 'a diagram holds only block calls'));
test('error: a lone output assignment is no longer allowed in a diagram', () => {
  fails('DIAGRAM d\n\ta(in := x);\n\ttotal := a.out;\nEND_DIAGRAM;\n', 3, 'block(pin => variable)');
  fails('DIAGRAM d\n\ttotal := 5;\nEND_DIAGRAM;\n', 2, 'a diagram holds only block calls');
});
test('error: a pin in a diagram call needs := or =>', () =>
  fails('DIAGRAM d\n\ta(in x);\nEND_DIAGRAM;\n', 2, "expected ':=' (input) or '=>' (output)"));
test('ladder function-block calls support := inputs and => output assignments', () => {
  const src =
    'RUNG r\n' +
    '\tTONR t4(R := clear, PT := T#2s, Q => timer_done, ET => elapsed);\n' +
    '\tSR sr1(R := clear, Q1 => motor);\n' +
    '\tfb1(in := source, q => result);\n' +
    'END_RUNG;\n';
  const ast = IL.parse(src);
  const [timer, bistable, custom] = ast.items[0].body;
  assert.deepStrictEqual(timer.outputs, [
    { name: 'Q', target: 'timer_done' },
    { name: 'ET', target: 'elapsed' },
  ]);
  assert.deepStrictEqual(bistable.outputs, [{ name: 'Q1', target: 'motor' }]);
  assert.deepStrictEqual(custom.outputs, [{ name: 'q', target: 'result' }]);
  assert.strictEqual(IL.print(ast), src);
});
test('diagram outputs: pin => variable parses, keeps order and round-trips', () => {
  const src =
    'DIAGRAM d\n\tlimit1(in := x, min := 0.0, out => total, out => copy, over => plant.flags[1]);\nEND_DIAGRAM;\n';
  const call = IL.parse(src).items[0].body[0];
  assert.deepStrictEqual(call.args.map((a) => a.name), ['in', 'min']);
  assert.deepStrictEqual(call.outputs, [
    { name: 'out', target: 'total' },
    { name: 'out', target: 'copy' },
    { name: 'over', target: 'plant.flags[1]' },
  ]);
  assert.strictEqual(IL.print(IL.parse(src)), src);
  // Inputs are printed before outputs, whatever the order they were written in.
  assert.strictEqual(
    IL.print(IL.parse('DIAGRAM d\n\tb1(out => y, in := x);\nEND_DIAGRAM;\n')),
    'DIAGRAM d\n\tb1(in := x, out => y);\nEND_DIAGRAM;\n',
  );
});
test('AST: steps, actions, scope and transitions', () => {
  const ast = IL.stripLines(IL.parse(canonical.sfc));
  assert.strictEqual(ast.items.length, 1);
  assert.strictEqual(ast.items[0].type, 'Chart');
  assert.strictEqual(ast.items[0].name, 'motor_sequence');
  const steps = ast.items[0].body;
  assert.strictEqual(steps[0].initial, true);
  assert.strictEqual(steps[1].initial, false);
  assert.deepStrictEqual(steps[1].body[1], {
    type: 'Action',
    qual: 'LIM',
    time: 'T#5s',
    targets: [{ target: 'boost', value: null }],
    trailing: ' pulse of 5s',
  });
  assert.deepStrictEqual(steps[2].body[1], {
    type: 'Transition',
    to: ['idle'],
    cond: 'stopping.T >= T#2s',
    trailing: ' time-based',
  });
  assert.strictEqual(steps[3].body[0].targets[1].value, '100');
  assert.strictEqual(steps[3].body[1].type, 'Action');
  assert.strictEqual(steps[3].body[1].scopes[0].type, 'Scope');
  assert.strictEqual(steps[3].body[1].scopes[0].pin, 'setpoint');
  assert.strictEqual(steps[3].body[1].scopes[0].targets[0].target, 'speed_target');
  assert.strictEqual(steps[3].body[2].cond, 'acknowledge_button AND NOT fault_detected');
});
test('SFC: an ACTION holds SCOPEs, each with its own FOR lines, and round-trips', () => {
  const source = `CHART c
INITIAL STEP ramp_up
    ACTION NOW
        FOR ready := TRUE;
        SCOPE pid1 setpoint
            FOR speed_target := 300.0;
        END_SCOPE;
        SCOPE pid1 signal
            FOR motor_speed;
        END_SCOPE;
    END_ACTION;
END_STEP;
END_CHART;`;
  const ast = IL.parse(source);
  const action = ast.items[0].body[0].body[0];
  assert.strictEqual(action.targets.length, 1, 'a FOR directly in the action stays in targets');
  assert.deepStrictEqual(
    action.scopes.map((sc) => sc.instance + '.' + sc.pin),
    ['pid1.setpoint', 'pid1.signal'],
  );
  const printed = IL.print(ast);
  assert(printed.includes('\t\t\t\tFOR speed_target := 300.0;\n\t\t\tEND_SCOPE;'));
  assert.strictEqual(IL.print(IL.parse(printed)), printed);
});
test('SFC: a SCOPE directly in a step is an error that names the new form', () =>
  fails(
    'CHART c\nINITIAL STEP s\n\tSCOPE pid1 setpoint\n\t\tFOR x;\n\tEND_SCOPE;\nEND_STEP;\nEND_CHART;\n',
    3,
    'inside an ACTION',
  ));
test('SFC: a SCOPE holds only FOR lines', () =>
  fails(
    'CHART c\nINITIAL STEP s\n\tACTION NOW\n\t\tSCOPE pid1 setpoint\n\t\t\tACTION NOW\n\t\t\tEND_ACTION;\n\t\tEND_SCOPE;\n\tEND_ACTION;\nEND_STEP;\nEND_CHART;\n',
    5,
    'only FOR lines',
  ));
test('SFC action targets are printed as separate atomic FOR operations', () => {
  const source = `CHART c
INITIAL STEP idle
    ACTION NOW
        FOR heartbeat := TRUE;
        FOR operation_mode := idle;
        FOR diagnostics[slot, channel];
    END_ACTION;
END_STEP;
END_CHART;`;
  const printed = IL.print(IL.parse(source));
  assert(printed.includes('\t\t\tFOR heartbeat := TRUE;\n\t\t\tFOR operation_mode := idle;\n\t\t\tFOR diagnostics[slot, channel];'));
  assert.strictEqual(IL.print(IL.parse(printed)), printed);

  const combined = `CHART c
INITIAL STEP idle
    ACTION NOW
        FOR heartbeat := TRUE, operation_mode := idle;
    END_ACTION;
END_STEP;
END_CHART;`;
  assert.throws(
    () => IL.parse(combined),
    (error) => error instanceof IL.ParseError && /one operation.*separate FOR line/.test(error.message),
    'comma-combined operations must be rejected with a useful correction',
  );
});

test('error: unknown qualifier', () =>
  failsInChart('STEP s\n\tACTION XYZ\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n', 2, 'unknown qualifier'));
test('error: LIM without a duration', () =>
  failsInChart('STEP s\n\tACTION LIM\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n', 3, 'LIM needs a duration'));
test('all eleven action qualifiers parse and round-trip', () => {
  const cases = [
    ['NOW', null],
    ['SET', null],
    ['RST', null],
    ['PUL', null],
    ['LIM', 'T#5s'],
    ['DEL', 'T#2s'],
    ['STO DEL', 'T#1s'],
    ['DEL STO', 'T#3s'],
    ['STO LIM', 'T#4s'],
    ['PUL RIS', null],
    ['PUL FAL', null],
  ];
  cases.forEach(([q, t]) => {
    const src = inChart(
      'c',
      'STEP s\n\tACTION ' + q + (t ? ' ' + t : '') + '\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n',
    );
    const ast = IL.parse(src);
    const action = ast.items[0].body[0].body[0];
    assert.strictEqual(action.qual, q);
    assert.strictEqual(action.time, t);
    assert.strictEqual(IL.print(ast), src);
  });
});
test('qualifier letter codes match the IEC table', () => {
  const m = {};
  IL.QUALIFIERS.forEach((d) => {
    m[d.qual] = d.abbr;
  });
  assert.deepStrictEqual(m, {
    NOW: 'N',
    SET: 'S',
    RST: 'R',
    PUL: 'P',
    LIM: 'L',
    DEL: 'D',
    'STO DEL': 'SD',
    'DEL STO': 'DS',
    'STO LIM': 'SL',
    'PUL RIS': 'P1',
    'PUL FAL': 'P0',
  });
});
test('error: DEL without a duration', () =>
  failsInChart('STEP s\n\tACTION DEL\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n', 3, 'DEL needs a duration'));
test('error: STO DEL without a duration', () =>
  failsInChart(
    'STEP s\n\tACTION STO DEL\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n',
    3,
    'STO DEL needs a duration',
  ));
test('error: lone STO is not a qualifier', () =>
  failsInChart('STEP s\n\tACTION STO\n\t\tFOR a;\n\tEND_ACTION;\nEND_STEP;\n', 2, 'unknown qualifier'));
test('error: missing END_STEP', () =>
  failsInChart('STEP s\n\tTRANSITION TO t WHEN a;\n', 3, 'missing END_STEP'));
test('error: transition without a condition', () =>
  failsInChart('STEP s\n\tTRANSITION TO t WHEN ;\nEND_STEP;\n', 2, 'needs a condition'));
test('AST: a fork and a join', () => {
  const ast = IL.stripLines(IL.parse(canonical.parallel));
  const items = ast.items[0].body;
  assert.deepStrictEqual(items[0].body[0], {
    type: 'Transition',
    to: ['left', 'right'],
    cond: 'go',
  });
  assert.deepStrictEqual(items[5], {
    type: 'JoinTransition',
    from: ['left_done', 'right_done'],
    to: ['finish'],
    cond: 'ready',
    leading: [' wait for both branches'],
    trailing: ' join',
  });
  assert.deepStrictEqual(items[7].to, ['c', 'd']);
});
test('error: a fork with one step', () =>
  failsInChart('STEP s\n\tTRANSITION TO (a) WHEN x;\nEND_STEP;\n', 2, 'a fork needs at least two'));
test('error: a join with one step', () =>
  failsInChart('TRANSITION FROM (a) TO b WHEN x;\n', 1, 'a join needs at least two'));
test('error: a join without FROM', () => failsInChart('TRANSITION TO b WHEN x;\n', 1, 'expected FROM'));
test('error: missing END_VAR', () => fails('VAR\n\ta : bool;\n', 3, 'missing END_VAR'));

test('ladder: all timers, counters, triggers and bistables parse and round-trip', () => {
  const src =
    'RUNG r\n' +
    [
      'TON a',
      'TOF b',
      'TP c',
      'RTO d',
      'TONR e',
      'TOFR f',
      'RTOR g',
      'CTU h',
      'CTD i',
      'CTUD j',
      'R_TRIG k',
      'F_TRIG l',
      'SR m',
      'RS n',
    ]
      .map((x) => '\t' + x.split(' ')[0] + ' ' + x.split(' ')[1] + '();')
      .join('\n') +
    '\nEND_RUNG;\n';
  const ast = IL.parse(src);
  const types = ast.items[0].body.map((n) => n.type + ':' + n.op);
  assert.deepStrictEqual(types, [
    'Timer:TON',
    'Timer:TOF',
    'Timer:TP',
    'Timer:RTO',
    'Timer:TONR',
    'Timer:TOFR',
    'Timer:RTOR',
    'Counter:CTU',
    'Counter:CTD',
    'Counter:CTUD',
    'Trigger:R_TRIG',
    'Trigger:F_TRIG',
    'Bistable:SR',
    'Bistable:RS',
  ]);
  assert.strictEqual(IL.print(ast), src);
});
test('ladder: SEL is a keyword-based select block and round-trips', () => {
  const src = 'RUNG r\n\tSEL sel1(G := go, IN0 := a, IN1 := b);\nEND_RUNG;\n';
  const body = IL.parse(src).items[0].body;
  assert.strictEqual(body[0].type, 'Select');
  assert.strictEqual(body[0].op, 'SEL');
  assert.strictEqual(body[0].instance, 'sel1');
  assert.deepStrictEqual(body[0].args.map((argument) => argument.name), ['G', 'IN0', 'IN1']);
  assert.strictEqual(IL.print(IL.parse(src)), src);
});

test('ladder: new blocks keep their arguments', () => {
  const src = 'RUNG r\n\tCTUD c(CU := a, CD := b, R := z);\n\tSR l(S1 := x, R := y);\nEND_RUNG;\n';
  const body = IL.parse(src).items[0].body;
  assert.deepStrictEqual(IL.stripLines(body[0]).args, [
    { name: 'CU', value: 'a' },
    { name: 'CD', value: 'b' },
    { name: 'R', value: 'z' },
  ]);
  assert.strictEqual(body[1].instance, 'l');
  assert.strictEqual(IL.print(IL.parse(src)), src);
});

test('ladder: FUN calls round-trip as named user-defined blocks', () => {
  const src =
    'VAR\n\tf : custom_latch;\nEND_VAR;\n\n' +
    'RUNG user_function\n' +
    '\tXIC enable;\n' +
    '\tFUN f();\n' +
    '\tSCOPE f set\n' +
    '\t\tXIC start;\n' +
    '\tEND_SCOPE;\n' +
    '\tSCOPE f reset\n' +
    '\t\tXIC stop;\n' +
    '\tEND_SCOPE;\n' +
    '\tSCOPE f out\n' +
    '\t\tOTE done;\n' +
    '\tEND_SCOPE;\n' +
    'END_RUNG;\n';
  const ast = IL.parse(src);
  const body = ast.items[1].body;
  assert.strictEqual(body[1].type, 'FunCall');
  assert.strictEqual(body[1].instance, 'f');
  assert.strictEqual(body[2].instance, 'f');
  assert.strictEqual(IL.print(ast), src);
  assert.deepStrictEqual(IL.stripLines(IL.parse(IL.print(ast))), IL.stripLines(ast));
});

test('ladder: a SCOPE must follow the matching function or block call', () => {
  fails('RUNG r\n\tSCOPE f set\n\t\tXIC a;\n\tEND_SCOPE;\nEND_RUNG;\n', 2, 'must follow');
  fails(
    'RUNG r\n\tFUN f();\n\tSCOPE other set\n\t\tXIC a;\n\tEND_SCOPE;\nEND_RUNG;\n',
    3,
    'must follow FUN or block call f',
  );
});

test('IEC contacts and coils parse to Contact and Coil nodes', () => {
  const body = IL.parse(canonical.iecContactsCoils).items[0].body;
  assert.deepStrictEqual(
    body.map((n) => [n.type, n.op]),
    [
      ['Contact', 'XIC'],
      ['Contact', 'XIO'],
      ['Contact', 'XIP'],
      ['Contact', 'XIN'],
      ['Coil', 'OTE'],
      ['Coil', 'OTD'],
      ['Coil', 'OTL'],
      ['Coil', 'OTU'],
      ['Coil', 'OTP'],
      ['Coil', 'OTN'],
    ],
  );
});

test('an unknown coil name is still a parse error', () => {
  fails('RUNG r\n\tXIC a;\n\tOTX b;\nEND_RUNG;\n', 3, 'unknown instruction');
});

test('JOIN examples cover every supported operator and numeric accumulator usage', () => {
  const files = ['join-numeric.ld', 'join-or.ld'];
  const seen = new Set();
  const programs = new Map();
  files.forEach((file) => {
    const source = readExample(path.join(__dirname, '..', '..', 'examples', file));
    const ast = IL.parse(source);
    assert.strictEqual(IL.print(ast), source, file + ' round-trips canonically');
    ast.items
      .filter((item) => item.type === 'Rung')
      .forEach((rung) => {
        rung.body
          .filter((node) => node.type === 'BranchGroup' && node.join)
          .forEach((group) => seen.add(group.join.op));
      });
    programs.set(file, ast);
  });
  assert.deepStrictEqual(Array.from(seen).sort(), ['ADD', 'DIV', 'MUL', 'OR', 'SUB']);

  const numericRungs = new Map(
    programs
      .get('join-numeric.ld')
      .items.filter((item) => item.type === 'Rung')
      .map((rung) => [rung.name, rung]),
  );
  ['join_add_numeric', 'join_sub_numeric', 'join_mul_numeric', 'join_div_numeric'].forEach(
    (name) => {
      const rung = numericRungs.get(name);
      assert(rung, name + ' is included in join-numeric.ld');
      assert.strictEqual(rung.body[0].type, 'NumberIn', name + ' starts with NMI');
      assert.strictEqual(
        rung.body[rung.body.length - 1].type,
        'NumberOut',
        name + ' ends with NMO',
      );
    },
  );
  const comparison = numericRungs.get('join_numeric_then_compare');
  assert(comparison, 'comparison example is included in join-numeric.ld');
  assert.strictEqual(comparison.body[0].type, 'NumberIn');
  assert.strictEqual(comparison.body[comparison.body.length - 1].type, 'Coil');
  assert.strictEqual(comparison.body[comparison.body.length - 1].operand, 'over_threshold');
});

test('NOT parses and prints as an instruction without an operand', () => {
  const src = 'RUNG r\n\tXIC a;\n\tNOT; // invert\n\tOTE b;\nEND_RUNG;\n';
  const ast = IL.parse(src);
  const not = ast.items[0].body[1];
  assert.strictEqual(not.type, 'Not');
  assert.strictEqual(not.op, 'NOT');
  assert.strictEqual(not.operand, undefined);
  assert.strictEqual(not.trailing, ' invert');
  assert.strictEqual(IL.print(ast), src);
  assert.throws(() => IL.parse('RUNG r\n\tNOT a;\nEND_RUNG;\n'), /;/, 'NOT takes no operand');
});

test('NOT inside a SPLIT next to a coil before the SPLIT round-trips (examples/not-element.ld)', () => {
  const src = readExample(path.join(__dirname, '..', '..', 'examples', 'not-element.ld'));
  assert.strictEqual(IL.print(IL.parse(src)), src);
});

test('VAR_EXTERNAL block parses and round-trips in an ST program (project.iec example)', () => {
  const src = `VAR_EXTERNAL
\tMAX_SPEED : int;
\tREADINGS : array[1..3] of int;
END_VAR;

VAR
\tcurrentSpeed : int;
\tfirstReading : int;
END_VAR;

LOOP main_loop
\tcurrentSpeed := MAX_SPEED;
\tfirstReading := READINGS[1];
END_LOOP;
`;
  const ast = IL.parse(src);
  assert.strictEqual(ast.items[0].type, 'VarBlock');
  assert.strictEqual(ast.items[0].kind, 'VAR_EXTERNAL');
  assert.deepStrictEqual(ast.items[0].vars.map((variable) => variable.name), ['MAX_SPEED', 'READINGS']);
  assert.strictEqual(ast.items[0].vars[1].typeRef, 'array[1..3] of int');
  assert.strictEqual(IL.print(ast), src);
});

test('TIME, STRING and WSTRING declarations and literals round-trip', () => {
  const src = `VAR
	cycle_time : time := T#1m30s;
	label : string[40] := 'Pump $'A ready';
	empty_label : string := '';
	wide_label : wstring[80] := "温度 $N 正常";
	quote_text : wstring := "He said $"go$"";
	wide_code : wstring := "$20AC";
END_VAR;

DIAGRAM labels
	show(in := 'Running', wide := "温度", text => last_message);
END_DIAGRAM;
`;
  const ast = IL.parse(src);
  const vars = ast.items[0].vars;
  assert.deepStrictEqual(
    vars.map((v) => [v.name, v.typeRef, v.init]),
    [
      ['cycle_time', 'time', 'T#1m30s'],
      ['label', 'string[40]', "'Pump $'A ready'"],
      ['empty_label', 'string', "''"],
      ['wide_label', 'wstring[80]', '"温度 $N 正常"'],
      ['quote_text', 'wstring', '"He said $"go$""'],
      ['wide_code', 'wstring', '"$20AC"'],
    ],
  );
  assert.strictEqual(ast.items[1].body[0].args[0].value, "'Running'");
  assert.strictEqual(IL.print(IL.parse(IL.print(ast))), IL.print(ast));
});

test('array declarations accept scalar and nested initial values', () => {
  const src = `VAR
	levels : array[1..3] of int := [10, 20, 30];
	grid : array[0..1, 0..1] of real := [[1.0, 2.0], [3.0, 4.0]];
	messages : array[0..1] of string := ['open', 'closed'];
	times : array[0..1] of time := [T#1s, T#2s];
END_VAR;
`;
  const ast = IL.parse(src);
  assert.deepStrictEqual(
    ast.items[0].vars.map((v) => [v.typeRef, v.init]),
    [
      ['array[1..3] of int', '[10, 20, 30]'],
      ['array[0..1, 0..1] of real', '[[1.0, 2.0], [3.0, 4.0]]'],
      ['array[0..1] of string', "['open', 'closed']"],
      ['array[0..1] of time', '[T#1s, T#2s]'],
    ],
  );
  assert.strictEqual(IL.print(IL.parse(IL.print(ast))), IL.print(ast));
});

test('array element operands support multiple indices', () => {
  const ast = IL.parse(`DIAGRAM matrix
	pick1(in1 := samples[index], in2 := grid[row, column], out => cells[row, column]);
END_DIAGRAM;
`);
  assert.strictEqual(ast.items[0].body[0].args[0].value, 'samples[index]');
  assert.strictEqual(ast.items[0].body[0].args[1].value, 'grid[row, column]');
  assert.strictEqual(ast.items[0].body[0].outputs[0].target, 'cells[row, column]');
  assert.strictEqual(IL.print(IL.parse(IL.print(ast))), IL.print(ast));
});

test('STRUCT, ENUM and FUNCTION_BLOCK declarations parse and round-trip', () => {
  const src = `TYPE motor_state_t : (
	Stopped,
	Starting,
	Running,
	Faulted
);
END_TYPE;

TYPE sensor_t : STRUCT
	value : real;
	label : string[40];
END_STRUCT;
END_TYPE;

TYPE plant_t : STRUCT
	sensors : array[0..1] of sensor_t;
END_STRUCT;
END_TYPE;

FUNCTION_BLOCK drive_fb
	VAR_INPUT
		enable : bool;
	END_VAR;
	VAR_OUTPUT
		feedback : real;
	END_VAR;
END_FUNCTION_BLOCK;

VAR
	state : motor_state_t := motor_state_t#Stopped;
	plant : plant_t;
	drive : drive_fb;
END_VAR;

DIAGRAM member_access
	drive(enable := plant.sensors[0].value, mode := motor_state_t#Running, feedback => plant.sensors[1].value);
END_DIAGRAM;

RUNG member_access_in_ld
	XIC drive.feedback;
	OTE plant.sensors[0].value;
END_RUNG;
`;
  const ast = IL.parse(src);
  assert.deepStrictEqual(
    ast.items.slice(0, 4).map((item) => item.type),
    ['EnumType', 'StructType', 'StructType', 'FunctionBlockDecl'],
  );
  assert.deepStrictEqual(ast.items[0].values, ['Stopped', 'Starting', 'Running', 'Faulted']);
  assert.strictEqual(ast.items[1].vars[0].typeRef, 'real');
  assert.strictEqual(ast.items[3].blocks[0].vars[0].name, 'enable');
  assert.strictEqual(ast.items[3].blocks[1].vars[0].name, 'feedback');
  assert.strictEqual(ast.items[4].vars[0].init, 'motor_state_t#Stopped');
  assert.strictEqual(ast.items[5].body[0].args[0].value, 'plant.sensors[0].value');
  assert.strictEqual(ast.items[5].body[0].args[1].value, 'motor_state_t#Running');
  assert.strictEqual(ast.items[5].body[0].outputs[0].target, 'plant.sensors[1].value');
  assert.strictEqual(ast.items[6].body[0].operand, 'drive.feedback');
  assert.strictEqual(ast.items[6].body[1].operand, 'plant.sensors[0].value');
  assert.strictEqual(IL.print(ast), src);
  assert.deepStrictEqual(IL.stripLines(IL.parse(IL.print(ast))), IL.stripLines(ast));

  assert.strictEqual(astQuery.findType(ast, 'plant_t').type, 'StructType');
  assert.strictEqual(astQuery.memberOfType(ast, 'drive_fb', 'feedback').typeRef, 'real');
  assert.strictEqual(
    astQuery.resolveMember(ast, 'plant.sensors[1].value').typeRef,
    'real',
  );
  assert.strictEqual(astQuery.resolveMember(ast, 'drive.feedback').name, 'feedback');
  assert.strictEqual(astQuery.resolveMember(ast, 'plant.missing'), null);

  const svg = renderProgram(ast);
  // Declarations belong in the variable table, not as a duplicate text list above the drawing.
  assert(!svg.includes('VAR:'));
  assert(!svg.includes('state : motor_state_t'));
  assert(!svg.includes('plant : plant_t'));
  assert(!svg.includes('drive : drive_fb'));
  assert(!svg.includes('TYPE motor_state_t'));
  assert(!svg.includes('FUNCTION_BLOCK drive_fb'));
  assert(!svg.includes('END_STRUCT'));
  assert(svg.includes('DIAGRAM member_access'));
  assert(svg.includes('RUNG member_access_in_ld'));
  assert(svg.includes('plant.sensors[0].value'));
});

test('STRUCT variable initializers parse as nested named component aggregates and round-trip', () => {
  const source = `TYPE limits_t : STRUCT
    low : INT := 1;
    high : INT := 100;
END_STRUCT;
END_TYPE;
TYPE settings_t : STRUCT
    enabled : BOOL := FALSE;
    limits : limits_t := (low := 5);
END_STRUCT;
END_TYPE;
VAR
    settings : settings_t := (enabled := TRUE, limits := (high := 90));
END_VAR;
`;
  const ast = IL.parse(source);
  assert.strictEqual(
    ast.items[2].vars[0].init,
    '(enabled := TRUE, limits := (high := 90))',
  );
  const printed = IL.print(ast);
  assert.strictEqual(IL.print(IL.parse(printed)), printed);
});

test('TYPE: subrange, array and alias types and an enumeration default parse and round-trip', () => {
  const src = `TYPE e_state : (
	idle,
	running,
	stopped
) := idle;
END_TYPE;

TYPE sr_percent : int (0..100) := 50;
END_TYPE;

TYPE sr_signed : dint (-5..5);
END_TYPE;

TYPE a_temps : array[1..10] of real;
END_TYPE;

TYPE a_grid : array[0..1, 0..1] of int := [[1, 2], [3, 4]];
END_TYPE;

TYPE my_counter : uint;
END_TYPE;

TYPE short_text : string[20] := 'none';
END_TYPE;
`;
  const ast = IL.parse(src);
  assert.strictEqual(IL.print(ast), src);
  const [en, sr, srs, arr, grid, alias, text] = ast.items;
  assert.strictEqual(en.type, 'EnumType');
  assert.strictEqual(en.init, 'idle');
  assert.deepStrictEqual(
    [sr.type, sr.kind, sr.typeRef, sr.init],
    ['DerivedType', 'subrange', 'int (0..100)', '50'],
  );
  assert.strictEqual(srs.typeRef, 'dint (-5..5)');
  assert.deepStrictEqual([arr.kind, arr.typeRef, arr.init], ['array', 'array[1..10] of real', null]);
  assert.strictEqual(grid.init, '[[1, 2], [3, 4]]');
  assert.deepStrictEqual([alias.kind, alias.typeRef, alias.init], ['alias', 'uint', null]);
  assert.strictEqual(text.kind, 'alias');
  assert.strictEqual(astQuery.findType(ast, 'sr_percent').kind, 'subrange');
  assert.strictEqual(IL.parse('TYPE e : (a, b);\nEND_TYPE;\n').items[0].init, null);
});

test('TYPE: errors in an enumeration default and in a subrange', () => {
  fails('TYPE e : (a, b) := c;\nEND_TYPE;\n', 1, 'c is not a value of the enumeration e');
  fails('TYPE s : int (0..x);\nEND_TYPE;\n', 1, 'expected the upper bound of the subrange');
  fails('TYPE s : int (a..5);\nEND_TYPE;\n', 1, 'expected the lower bound of the subrange');
  fails('TYPE s : ;\nEND_TYPE;\n', 1, 'expected a type');
});

test('example-type.decl declares every kind of type and round-trips', () => {
  const text = require('fs').readFileSync(
    require('path').join(__dirname, '..', '..', 'examples', 'example-type.decl'),
    'utf8',
  );
  const ast = IL.parse(text);
  assert.deepStrictEqual(
    ast.items.map((item) => item.type + (item.kind ? ':' + item.kind : '')),
    ['StructType', 'EnumType', 'DerivedType:subrange', 'DerivedType:array', 'DerivedType:alias'],
  );
  assert.strictEqual(IL.print(ast), text);
});

test('user-defined FB interfaces supply pins to the LD renderer', () => {
  const src = `FUNCTION_BLOCK door_ctrl
VAR_INPUT open_cmd : bool; END_VAR;
VAR_OUTPUT is_open : bool; END_VAR;
END_FUNCTION_BLOCK;
VAR door : door_ctrl; END_VAR;
RUNG open_door
	FUN door();
	SCOPE door open_cmd
		XIC request_open;
	END_SCOPE;
	SCOPE door is_open
		OTE door_lamp;
	END_SCOPE;
END_RUNG;
`;
  const svg = renderProgram(IL.parse(src));
  assert(svg.includes('data-p="open_cmd"'));
  assert(svg.includes('data-p="is_open"'));
});

test('user-defined FB interfaces supply pins to the FBD renderer', () => {
  const src = `FUNCTION_BLOCK door_ctrl
	VAR_INPUT
		open_cmd : bool;
	END_VAR;
	VAR_OUTPUT
		is_open : bool;
	END_VAR;
END_FUNCTION_BLOCK;

VAR door : door_ctrl; END_VAR;

DIAGRAM door_logic
	door(open_cmd := request_open, is_open => result);
END_DIAGRAM;
`;
  const svg = renderProgram(IL.parse(src));
  assert(svg.includes('data-p="open_cmd"'));
  assert(svg.includes('data-p="is_open"'));
});

test('array initial values must contain at least one value', () => {
  assert.throws(() => IL.parse('VAR values : array[0..1] of int := []; END_VAR;'), /cannot be empty/);
  assert.throws(() => IL.parse('VAR values : array[0..1] of int := [1,]; END_VAR;'), /expected a literal/);
});

test('invalid IEC string escape is rejected with a source location', () => {
  assert.throws(() => IL.parse("VAR name : string := 'bad $Q escape'; END_VAR;"), /line 1:.*invalid string escape/);
  assert.throws(() => IL.parse('VAR name : wstring := "$41"; END_VAR;'), /invalid hexadecimal string escape/);
});


test('VAR PERSISTENT declarations parse and print canonically', () => {
  const src = `VAR PERSISTENT
	settings : int := 5;
END_VAR;
`;
  const ast = IL.parse(src);
  assert.strictEqual(ast.items[0].persistent, true);
  assert.strictEqual(ast.items[0].retain, false);
  assert.strictEqual(IL.print(ast), src);
  assert.throws(
    () => IL.parse('VAR RETAIN PERSISTENT\n\tsettings : int;\nEND_VAR;\n'),
    /expected|unexpected/i,
  );
});

console.log('\n' + passed + ' tests passed' + (process.exitCode ? ', some FAILED' : ''));
