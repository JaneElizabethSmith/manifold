'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const V = require('../../js/validation/holon.js');
const modes = require('../../js/editor/modes.js');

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
const example = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'examples', f), 'utf8');
const block = (src) => IL.parse(src).items[0];
const fails = (src, re) => assert.throws(() => IL.parse(src), (e) => e instanceof IL.ParseError && re.test(e.message));
const codes = (d) => d.map((x) => x.code);

const basicSrc = example('holon-basic.hd');
const compositeSrc = example('holon-composite.hd');
const serviceSrc = example('holon-service.hd');

test('the three example files round-trip exactly', () => {
  [basicSrc, compositeSrc, serviceSrc].forEach((src) => assert.strictEqual(IL.print(IL.parse(src), { sortConnects: true }), src));
});

test('a BASIC block parses into events, variables, an ECC and connections', () => {
  const b = block(basicSrc);
  assert.strictEqual(b.type, 'BasicBlock');
  assert.strictEqual(b.name, 'holon_basic');
  const kinds = b.body.map((i) => i.type);
  assert.deepStrictEqual(kinds, ['EventBlock', 'EventBlock', 'VarBlock', 'VarBlock', 'VarBlock', 'Chart', 'Connect', 'Connect', 'Connect', 'Connect', 'Connect']);
  assert.deepStrictEqual(
    b.body[0].events.map((e) => [e.name, e.eventType]),
    [['initialization_event', 'manage'], ['client_request_event', 'call'], ['server_response_event', 'respond']],
  );
  assert.strictEqual(b.body[0].direction, 'input');
  assert.strictEqual(b.body[1].direction, 'output');
  const connects = b.body.filter((i) => i.type === 'Connect');
  assert.deepStrictEqual(connects[0].to, ['self.position', 'self.speed']);
  assert.deepStrictEqual(connects[2].to, ['set_idle.struct_variable', 'set_run.struct_variable']);
  assert.strictEqual(connects[4].from, 'struct_variable.run');
  assert.deepStrictEqual(connects[4].to, ['self.run']);
});

test('the ECC reuses STEP and TRANSITION; actions hold an algorithm and events', () => {
  const chart = block(basicSrc).body.find((i) => i.type === 'Chart');
  assert.strictEqual(chart.name, null);
  const idle = chart.body[0];
  assert.strictEqual(idle.initial, true);
  assert.deepStrictEqual(
    [idle.body[0].type, idle.body[0].algorithm, idle.body[0].events],
    ['EccAction', 'set_idle', ['configured_event']],
  );
  assert.strictEqual(idle.body[1].cond, 'client_request_event AND speed');
});

test('an ECC action may omit the algorithm or the events', () => {
  const src = (inner) => `BASIC b\n\tEVENT_OUTPUT\n\t\tdone : manage;\n\tEND_EVENT;\n\tVAR\n\t\talg : prog;\n\tEND_VAR;\n\tCHART\n\t\tINITIAL STEP s\n${inner}\t\tEND_STEP;\n\tEND_CHART;\nEND_BASIC;\n`;
  const algOnly = block(src('\t\t\tACTION alg\n\t\t\tEND_ACTION;\n')).body[2].body[0].body[0];
  assert.deepStrictEqual([algOnly.algorithm, algOnly.events], ['alg', []]);
  const alsoOk = block(src('\t\t\tACTION alg;\n\t\t\tEND_ACTION;\n')).body[2].body[0].body[0];
  assert.strictEqual(alsoOk.algorithm, 'alg');
  const evOnly = block(src('\t\t\tACTION\n\t\t\t\tFOR done;\n\t\t\tEND_ACTION;\n')).body[2].body[0].body[0];
  assert.deepStrictEqual([evOnly.algorithm, evOnly.events], [null, ['done']]);
  const printed = IL.print(IL.parse(src('\t\t\tACTION alg;\n\t\t\tEND_ACTION;\n')));
  assert.ok(printed.includes('\t\t\tACTION alg\n\t\t\tEND_ACTION;'));
  fails(src('\t\t\tACTION\n\t\t\tEND_ACTION;\n'), /algorithm, a FOR event, or both/);
});

test('an ECC action with no algorithm is legal but warns', () => {
  const eventOnly = block(`BASIC b
	EVENT_OUTPUT
		done : manage;
	END_EVENT;
	VAR
		alg : prog;
	END_VAR;
	CHART
		INITIAL STEP s
			ACTION
				FOR done;
			END_ACTION;
		END_STEP;
	END_CHART;
END_BASIC;
`);
  const diags = V.validateHolon(eventOnly);
  assert.deepStrictEqual(codes(diags), ['ECC_ACTION_NO_ALGORITHM']);
  assert.strictEqual(diags[0].severity, 'warning');
  assert.match(diags[0].message, /no algorithm/i);
  const withAlgorithm = block(`BASIC b
	EVENT_OUTPUT
		done : manage;
	END_EVENT;
	VAR
		alg : prog;
	END_VAR;
	CHART
		INITIAL STEP s
			ACTION alg
				FOR done;
			END_ACTION;
		END_STEP;
	END_CHART;
END_BASIC;
`);
  assert.deepStrictEqual(V.validateHolon(withAlgorithm), []);
});

test('several FOR lines keep their order', () => {
  const b = block(basicSrc.replace('FOR configured_event;', 'FOR configured_event;\n\t\t\t\tFOR client_confirmed_event;'));
  const action = b.body.find((i) => i.type === 'Chart').body[0].body[0];
  assert.deepStrictEqual(action.events, ['configured_event', 'client_confirmed_event']);
});

test('the ECC rejects parallel transitions, joins and SCOPE', () => {
  const ecc = (body) => `BASIC b\n\tCHART\n\t\tINITIAL STEP s1\n${body}\t\tEND_STEP;\n\t\tSTEP s2\n\t\tEND_STEP;\n\tEND_CHART;\nEND_BASIC;\n`;
  fails(ecc('\t\t\tTRANSITION TO (s1, s2) WHEN t1;\n'), /only one target/);
  fails(ecc('\t\t\tSCOPE x y\n\t\t\tEND_SCOPE;\n'), /SCOPE is not allowed/);
  fails(
    'BASIC b\n\tCHART\n\t\tINITIAL STEP s1\n\t\tEND_STEP;\n\t\tTRANSITION FROM (s1, s2) TO s3 WHEN t4;\n\tEND_CHART;\nEND_BASIC;\n',
    /join\) is not allowed/,
  );
});

test('an ECC has no name', () => {
  fails('BASIC b\n\tCHART ecc\n\t\tINITIAL STEP s\n\t\tEND_STEP;\n\tEND_CHART;\nEND_BASIC;\n', /ECC has no name/);
  assert.strictEqual(block(basicSrc).body.find((i) => i.type === 'Chart').name, null);
});

test('event types are limited to manage, call and respond', () => {
  fails('BASIC b\n\tEVENT_INPUT\n\t\te : other;\n\tEND_EVENT;\nEND_BASIC;\n', /unknown event type other/);
});

test('COMPOSITE and SERVICE blocks have no CHART; SERVICE has no VAR or CONNECT', () => {
  fails('COMPOSITE c\n\tCHART\n\tEND_CHART;\nEND_COMPOSITE;\n', /have no CHART/);
  fails('SERVICE s\n\tVAR\n\t\tx : bool;\n\tEND_VAR;\nEND_SERVICE;\n', /no internal VAR/);
  fails('SERVICE s\n\tCONNECT FROM a TO b;\nEND_SERVICE;\n', /no CONNECT/);
});

test('a COMPOSITE VAR block cannot hold standard data types', () => {
  ['bool', 'uint', 'real', 'time', 'string[10]', 'array[0..3] of int'].forEach((t) =>
    fails(`COMPOSITE c\n\tVAR\n\t\tx : ${t};\n\tEND_VAR;\nEND_COMPOSITE;\n`, /holds block instances only/),
  );
  assert.doesNotThrow(() => IL.parse('COMPOSITE c\n\tVAR\n\t\tx : some_block;\n\tEND_VAR;\nEND_COMPOSITE;\n'));
});

test('CONNECT with one target and with a list prints back canonically', () => {
  const src = 'COMPOSITE c\n\tCONNECT FROM a.x TO (b.y, c.z);\n\tCONNECT FROM a.x TO b.y;\nEND_COMPOSITE;\n';
  assert.strictEqual(IL.print(IL.parse(src)), src);
  fails('COMPOSITE c\n\tCONNECT FROM a TO (b);\nEND_COMPOSITE;\n', /at least two/);
});

test('comments survive in holon blocks', () => {
  const src = 'BASIC b // the block\n\tEVENT_INPUT\n\t\t// start it\n\t\tgo : call; // request\n\tEND_EVENT;\n\n\t(* wiring *)\n\tCONNECT FROM self.go TO self.x; // with\nEND_BASIC; // done\n';
  assert.strictEqual(IL.print(IL.parse(src)), src);
});

test('missing end keywords and stray words are reported', () => {
  fails('BASIC b\n', /missing END_BASIC/);
  fails('BASIC b\n\tLOOP x\n\tEND_LOOP;\nEND_BASIC;\n', /expected EVENT_INPUT/);
  fails('COMPOSITE c\n\tEVENT_INPUT\n\t\te : call;\n', /missing END_EVENT/);
});

test('the example BASIC block and its composite validate cleanly', () => {
  const basic = block(basicSrc);
  assert.deepStrictEqual(V.validateHolon(basic), []);
  const resolve = (n) => (n === 'holon_basic' ? basic : null);
  assert.deepStrictEqual(V.validateHolon(block(compositeSrc), { resolve }), []);
});

test('a service block shows its interface only', () => {
  assert.deepStrictEqual(V.validateHolon(block(serviceSrc)), []);
  const iface = V.interfaceOf(block(serviceSrc));
  assert.strictEqual(iface.events.server_response_event.direction, 'input');
  assert.strictEqual(iface.events.server_indication_event.direction, 'output');
});

const inner = block(
  'BASIC inner\n\tEVENT_INPUT\n\t\tinit : manage;\n\t\treq : call;\n\tEND_EVENT;\n\tEVENT_OUTPUT\n\t\tinito : manage;\n\t\tcnf : call;\n\tEND_EVENT;\n\tVAR_INPUT\n\t\tspeed : bool;\n\tEND_VAR;\n\tVAR_OUTPUT\n\t\trun : bool;\n\tEND_VAR;\nEND_BASIC;\n',
);
const resolve = (n) => (n === 'inner' ? inner : null);
const composite = (connects) =>
  block(
    'COMPOSITE c\n\tEVENT_INPUT\n\t\tgo : manage;\n\t\tcall_in : call;\n\tEND_EVENT;\n\tEVENT_OUTPUT\n\t\tready : manage;\n\tEND_EVENT;\n\tVAR_INPUT\n\t\ts : bool;\n\t\tn : uint;\n\tEND_VAR;\n\tVAR_OUTPUT\n\t\tr : bool;\n\tEND_VAR;\n\tVAR\n\t\ti : inner;\n\tEND_VAR;\n' +
      connects.map((c) => '\t' + c + '\n').join('') +
      'END_COMPOSITE;\n',
  );
const check = (...connects) => V.validateHolon(composite(connects), { resolve });

test('events connect only to events of the same type', () => {
  assert.deepStrictEqual(check('CONNECT FROM self.go TO i.init;'), []);
  assert.deepStrictEqual(codes(check('CONNECT FROM self.go TO i.req;')), ['EVENT_TYPE_MISMATCH']);
  assert.deepStrictEqual(codes(check('CONNECT FROM self.call_in TO i.init;')), ['EVENT_TYPE_MISMATCH']);
});

test('events and variables cannot be mixed in a COMPOSITE', () => {
  assert.deepStrictEqual(codes(check('CONNECT FROM self.go TO i.speed;')), ['EVENT_DATA_MIX']);
});

test('connections follow the direction: block input or inner output to block output or inner input', () => {
  assert.deepStrictEqual(check('CONNECT FROM i.inito TO self.ready;'), []);
  assert.deepStrictEqual(codes(check('CONNECT FROM i.init TO self.ready;')), ['WRONG_DIRECTION']);
  assert.deepStrictEqual(codes(check('CONNECT FROM self.ready TO i.init;')), ['WRONG_DIRECTION']);
  // a block input may be passed straight through to a block output
  assert.deepStrictEqual(check('CONNECT FROM self.go TO self.ready;'), []);
  assert.deepStrictEqual(codes(check('CONNECT FROM self.ready TO self.go;')), ['WRONG_DIRECTION']);
});

test('data connections need the same type', () => {
  assert.deepStrictEqual(check('CONNECT FROM self.s TO i.speed;'), []);
  assert.deepStrictEqual(codes(check('CONNECT FROM self.n TO i.speed;')), ['TYPE_MISMATCH']);
});

test('unknown names and pins are reported with the line', () => {
  const d = check('CONNECT FROM self.nope TO i.init;', 'CONNECT FROM self.go TO j.init;', 'CONNECT FROM self.go TO i.nope;');
  assert.deepStrictEqual(codes(d), ['UNKNOWN_PIN', 'UNKNOWN_INSTANCE', 'UNKNOWN_PIN']);
  assert.ok(d.every((x) => typeof x.line === 'number'));
});

test('a block type that cannot be resolved is a warning, and its pins are not checked', () => {
  const c = block('COMPOSITE c\n\tEVENT_INPUT\n\t\tgo : manage;\n\tEND_EVENT;\n\tVAR\n\t\ti : missing;\n\tEND_VAR;\n\tCONNECT FROM self.go TO i.anything;\nEND_COMPOSITE;\n');
  assert.deepStrictEqual(codes(V.validateHolon(c, { resolve })), ['UNKNOWN_BLOCK_TYPE']);
  assert.deepStrictEqual(V.validateHolon(c), []);
});

test('in a BASIC block an event connects only to a variable on its own side', () => {
  const basic = (c) => block(
    'BASIC b\n\tEVENT_INPUT\n\t\tgo : call;\n\tEND_EVENT;\n\tEVENT_OUTPUT\n\t\tdone : call;\n\tEND_EVENT;\n\tVAR_INPUT\n\t\tp : uint;\n\tEND_VAR;\n\tVAR_OUTPUT\n\t\tq : bool;\n\tEND_VAR;\n\t' + c + '\nEND_BASIC;\n',
  );
  assert.deepStrictEqual(V.validateHolon(basic('CONNECT FROM self.go TO self.p;')).filter((d) => d.code !== 'NO_ECC'), []);
  assert.deepStrictEqual(V.validateHolon(basic('CONNECT FROM self.done TO self.q;')).filter((d) => d.code !== 'NO_ECC'), []);
  assert.deepStrictEqual(codes(V.validateHolon(basic('CONNECT FROM self.go TO self.q;'))), ['NO_ECC', 'BAD_EVENT_CONNECT']);
  assert.deepStrictEqual(codes(V.validateHolon(basic('CONNECT FROM self.go TO self.done;'))), ['NO_ECC', 'BAD_EVENT_CONNECT']);
});

test('ECC checks: one INITIAL STEP, known targets, declared algorithm and output events', () => {
  const ecc = (body) => block(`BASIC b\n\tEVENT_INPUT\n\t\tgo : call;\n\tEND_EVENT;\n\tEVENT_OUTPUT\n\t\tdone : call;\n\tEND_EVENT;\n\tVAR\n\t\talg : prog;\n\tEND_VAR;\n\tCHART\n${body}\tEND_CHART;\nEND_BASIC;\n`);
  assert.deepStrictEqual(codes(V.validateHolon(ecc('\t\tSTEP a\n\t\tEND_STEP;\n'))), ['INITIAL_STEP']);
  assert.deepStrictEqual(
    codes(V.validateHolon(ecc('\t\tINITIAL STEP a\n\t\t\tTRANSITION TO nowhere WHEN go;\n\t\tEND_STEP;\n'))),
    ['UNKNOWN_STEP'],
  );
  assert.deepStrictEqual(
    codes(V.validateHolon(ecc('\t\tINITIAL STEP a\n\t\t\tACTION other\n\t\t\t\tFOR go;\n\t\t\tEND_ACTION;\n\t\tEND_STEP;\n'))),
    ['UNKNOWN_ALGORITHM', 'UNKNOWN_OUTPUT_EVENT'],
  );
});

test('two wired input events of one instance warn about simultaneous events', () => {
  const warn = (d) => d.filter((x) => x.code === 'SIMULTANEOUS_EVENTS');
  assert.strictEqual(warn(check('CONNECT FROM self.go TO i.init;', 'CONNECT FROM self.call_in TO i.req;')).length, 1);
  assert.strictEqual(warn(check('CONNECT FROM self.go TO i.init;')).length, 0);
  // outputs and several sources into one pin do not count
  assert.strictEqual(warn(check('CONNECT FROM i.inito TO self.ready;', 'CONNECT FROM i.cnf TO self.ready;')).length, 0);
});

test('a SERVICE block can be an instance in a COMPOSITE', () => {
  const svc = block(serviceSrc);
  const c = block('COMPOSITE c\n\tEVENT_INPUT\n\t\tgo : manage;\n\tEND_EVENT;\n\tVAR\n\t\ts : holon_service;\n\tEND_VAR;\n\tCONNECT FROM self.go TO s.initialization_event;\nEND_COMPOSITE;\n');
  assert.deepStrictEqual(V.validateHolon(c, { resolve: (n) => (n === 'holon_service' ? svc : null) }), []);
});

test('duplicate names inside a block are errors', () => {
  const b = block('BASIC b\n\tEVENT_INPUT\n\t\tx : call;\n\tEND_EVENT;\n\tVAR_INPUT\n\t\tx : bool;\n\tEND_VAR;\nEND_BASIC;\n');
  assert.ok(codes(V.validateHolon(b)).includes('DUPLICATE_NAME'));
});

test('the hd mode is registered, fixed by the extension, with a status text', () => {
  assert.strictEqual(modes.modeForFile('motor.hd'), 'hd');
  assert.ok(modes.MODES.includes('hd'));
  assert.strictEqual(modes.canToggle('hd'), false);
  assert.strictEqual(modes.statusText('hd', { blocks: 1 }), 'OK. 1 block');
  assert.strictEqual(modes.statusText('hd', { blocks: 2 }), 'OK. 2 blocks');
});

test('printing keeps the blank lines the author left between holon items', () => {
  const src = example('adapter-bundle.hd');
  assert.strictEqual(IL.print(IL.parse(src)), src);
  const tight = 'COMPOSITE c\n\tVAR\n\t\ta : t;\n\tEND_VAR;\n\tCONNECT FROM a.x TO a.y;\n\n\n\t// note\n\tCONNECT FROM a.p TO a.q;\nEND_COMPOSITE;\n';
  const expected = 'COMPOSITE c\n\tVAR\n\t\ta : t;\n\tEND_VAR;\n\tCONNECT FROM a.x TO a.y;\n\n\t// note\n\tCONNECT FROM a.p TO a.q;\nEND_COMPOSITE;\n';
  assert.strictEqual(IL.print(IL.parse(tight)), expected);
});

test('blankBefore is set on each parsed holon body item', () => {
  const b = IL.parse(example('adapter-bundle.hd')).items[0];
  assert.deepStrictEqual(b.body.map((e) => e.blankBefore), [false, true, false, true, false]);
});

test('a comment between two items does not hide the blank line before it', () => {
  const src = 'COMPOSITE c\n\tVAR\n\t\ta : t;\n\tEND_VAR;\n\n\t// above\n\tCONNECT FROM a.x TO a.y;\nEND_COMPOSITE;\n';
  assert.strictEqual(block(src).body[1].blankBefore, true);
  assert.strictEqual(IL.print(IL.parse(src)), src);
});

test('an item created by an edit falls back to a blank line when its kind changes', () => {
  const ast = IL.parse(example('adapter-bundle.hd'));
  ast.items[0].body.push({ type: 'Connect', from: 'a.run', to: ['b.speed'] });
  const out = IL.print(ast);
  assert.ok(out.endsWith('CONNECT FROM holon_basic_2.run TO holon_basic_1.speed;\n\tCONNECT FROM a.run TO b.speed;\nEND_COMPOSITE;\n'));
});

test('adding a variable comment keeps the CONNECT groups apart', () => {
  const ast = IL.parse(example('adapter-bundle.hd'));
  ast.items[0].body[0].vars[0].trailing = 'Hi';
  const out = IL.print(ast);
  assert.ok(out.includes('holon_basic_1 : holon_basic; // Hi'));
  assert.ok(out.includes('initialization_event;\n\n\tCONNECT FROM holon_basic_1.run'));
});

test('the formatter groups the connections of each pair of instances: events, then data, pair by pair', () => {
  const src = [
    'COMPOSITE c',
    '\tEVENT_INPUT',
    '\t\tgo_event : manage;',
    '\tEND_EVENT;',
    '\tVAR',
    '\t\ta : t;',
    '\t\tb : t;',
    '\t\td : t;',
    '\tEND_VAR;',
    '\tCONNECT FROM b.run TO d.speed;',
    '\tCONNECT FROM a.run TO b.speed;',
    '\tCONNECT FROM d.done_event TO b.start_event;',
    '\tCONNECT FROM self.go_event TO a.start_event;',
    '\tCONNECT FROM b.done_event TO a.start_event;',
    '\tCONNECT FROM a.done_event TO b.start_event;',
    '\tCONNECT FROM b.level TO a.level;',
    '\tCONNECT FROM a.done_event TO d.start_event;',
    'END_COMPOSITE;',
    '',
  ].join('\n');
  const expected = [
    'COMPOSITE c',
    '\tEVENT_INPUT',
    '\t\tgo_event : manage;',
    '\tEND_EVENT;',
    '\tVAR',
    '\t\ta : t;',
    '\t\tb : t;',
    '\t\td : t;',
    '\tEND_VAR;',
    '',
    '\tCONNECT FROM self.go_event TO a.start_event;',
    '',
    // pair b-d appeared first in the text, so it comes first: its events, then its data
    '\tCONNECT FROM d.done_event TO b.start_event;',
    '',
    '\tCONNECT FROM b.run TO d.speed;',
    '',
    // pair a-b: events (both directions), then data (both directions)
    '\tCONNECT FROM b.done_event TO a.start_event;',
    '\tCONNECT FROM a.done_event TO b.start_event;',
    '',
    '\tCONNECT FROM a.run TO b.speed;',
    '\tCONNECT FROM b.level TO a.level;',
    '',
    // pair a-d has events only
    '\tCONNECT FROM a.done_event TO d.start_event;',
    'END_COMPOSITE;',
    '',
  ].join('\n');
  const once = IL.print(IL.parse(src), { sortConnects: true });
  assert.strictEqual(once, expected);
  // formatting is idempotent
  assert.strictEqual(IL.print(IL.parse(once), { sortConnects: true }), once);
});

console.log(passed + ' holon tests passed');
