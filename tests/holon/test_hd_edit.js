'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const E = require('../../js/editor/hd-edit.js');
const V = require('../../js/validation/holon.js');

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
const ex = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'examples', f), 'utf8');
const load = (f) => {
  const ast = IL.parse(ex(f));
  return { ast, block: E.blockOf(ast) };
};
const text = (ast) => IL.print(ast);
const roundTrips = (ast) => assert.strictEqual(IL.print(IL.parse(IL.print(ast))), IL.print(ast));
const lineOf = (block, name) => E.declarations(block).find((d) => d.node.name === name).node.line;

test('an event is added to the block of its direction, and a missing block is created in order', () => {
  const { ast, block } = load('holon-composite.hd');
  assert.deepStrictEqual(E.addDeclaration(block, { kind: 'eventIn', name: 'stop_event', type: 'manage' }), { ok: true, name: 'stop_event' });
  assert.ok(text(ast).includes('\t\tinitialization_event : manage;\n\t\tstop_event : manage;\n\tEND_EVENT;'));
  const s = IL.parse('SERVICE s\nEND_SERVICE;\n');
  const b = E.blockOf(s);
  E.addDeclaration(b, { kind: 'varOut', name: 'q', type: 'bool' });
  E.addDeclaration(b, { kind: 'eventOut', name: 'done', type: 'call' });
  E.addDeclaration(b, { kind: 'eventIn', name: 'go', type: 'call' });
  E.addDeclaration(b, { kind: 'varIn', name: 'p', type: 'uint' });
  assert.deepStrictEqual(b.body.map((i) => i.type + ':' + (i.direction || i.kind)), [
    'EventBlock:input', 'EventBlock:output', 'VarBlock:VAR_INPUT', 'VarBlock:VAR_OUTPUT',
  ]);
  roundTrips(s);
});

test('variables go to VAR_INPUT, VAR_OUTPUT or VAR and print back', () => {
  const { ast, block } = load('holon-basic.hd');
  assert.ok(E.addDeclaration(block, { kind: 'varIn', name: 'torque', type: 'real' }).ok);
  assert.ok(E.addDeclaration(block, { kind: 'local', name: 'extra', type: 'extra_program' }).ok);
  assert.ok(text(ast).includes('\t\tspeed : bool;\n\t\ttorque : real;\n\tEND_VAR;'));
  assert.ok(text(ast).includes('\t\tset_run : set_run_program;\n\t\textra : extra_program;\n\tEND_VAR;'));
  roundTrips(ast);
});

test('an instance can be added to a composite, but not a data type or itself', () => {
  const { ast, block } = load('holon-composite.hd');
  assert.ok(E.addDeclaration(block, { kind: 'local', name: 'second', type: 'holon_basic' }).ok);
  assert.match(E.addDeclaration(block, { kind: 'local', name: 'n', type: 'uint' }).error, /not the data type uint/);
  assert.match(E.addDeclaration(block, { kind: 'local', name: 'm', type: 'holon_composite' }).error, /itself/);
  roundTrips(ast);
});

test('bad declarations are refused with a message', () => {
  const { block } = load('holon-basic.hd');
  assert.match(E.addDeclaration(block, { kind: 'varIn', name: '1x', type: 'bool' }).error, /must start with a letter/);
  assert.match(E.addDeclaration(block, { kind: 'varIn', name: 'speed', type: 'bool' }).error, /already declared/);
  assert.match(E.addDeclaration(block, { kind: 'eventIn', name: 'e', type: 'other' }).error, /manage, call, respond/);
  assert.match(E.addDeclaration(block, { kind: 'varIn', name: 'v', type: '' }).error, /Give a type/);
  const svc = E.blockOf(IL.parse(ex('holon-service.hd')));
  assert.match(E.addDeclaration(svc, { kind: 'local', name: 'v', type: 'bool' }).error, /cannot have/);
  assert.deepStrictEqual(E.allowedKinds('ServiceBlock'), ['eventIn', 'eventOut', 'varIn', 'varOut']);
  assert.deepStrictEqual(E.allowedKinds('BasicBlock'), ['eventIn', 'eventOut', 'varIn', 'varOut', 'local']);
  assert.deepStrictEqual(E.allowedKinds('CompositeBlock'), ['eventIn', 'eventOut', 'varIn', 'varOut', 'local']);
  assert.ok(E.allowedKinds('BasicBlock').indexOf('varInOut') < 0, 'no variable in/out kind');
  assert.strictEqual(E.localLabel('BasicBlock'), 'Variable');
  assert.strictEqual(E.localLabel('CompositeBlock'), 'Block instance');
});

test('a connection is added at the end; a second target joins the same line', () => {
  const { ast, block } = load('holon-composite.hd');
  assert.ok(E.addConnection(block, 'self.speed', 'implementation.position').ok);
  assert.ok(text(ast).includes('CONNECT FROM self.speed TO (implementation.speed, implementation.position);'));
  assert.match(E.addConnection(block, 'self.speed', 'implementation.position').error, /already connected/);
  assert.ok(E.addConnection(block, 'self.run', 'self.run').ok);
  roundTrips(ast);
});

test('deleting an event removes its connections and its ECC references', () => {
  const { ast, block } = load('holon-basic.hd');
  const r = E.removeAt(block, lineOf(block, 'configured_event'));
  assert.strictEqual(r.ok, true);
  const out = text(ast);
  assert.ok(!out.includes('configured_event'));
  assert.ok(!out.includes('CONNECT FROM self.configured_event'));
  // the idle step's action had only that event, so it kept its algorithm
  assert.ok(out.includes('ACTION set_idle\n'));
  roundTrips(ast);
});

test('deleting the last event of a direction removes the empty EVENT block', () => {
  const { ast, block } = load('holon-composite.hd');
  E.removeAt(block, lineOf(block, 'initialization_event'));
  assert.ok(!text(ast).includes('EVENT_INPUT'));
  assert.ok(!text(ast).includes('self.initialization_event'));
  roundTrips(ast);
});

test('deleting an instance removes its wires and its ECC actions', () => {
  const comp = load('holon-composite.hd');
  const r = E.removeAt(comp.block, lineOf(comp.block, 'implementation'));
  assert.strictEqual(r.what, 'instance');
  assert.ok(!text(comp.ast).includes('CONNECT'));
  const basic = load('holon-basic.hd');
  E.removeAt(basic.block, lineOf(basic.block, 'set_idle'));
  const out = text(basic.ast);
  assert.ok(!out.includes('set_idle.struct_variable'));
  assert.ok(out.includes('CONNECT FROM struct_variable TO set_run.struct_variable;'));
  // the idle action had an algorithm and one event: only the event is left
  assert.ok(/ACTION\n\t+FOR configured_event;/.test(out));
  roundTrips(basic.ast);
});

test('deleting one ECC event emission keeps the action, its algorithm and its other emissions', () => {
  const src = ex('holon-basic.hd').replace(
    'FOR configured_event;',
    'FOR configured_event;\n\t\t\t\tFOR client_confirmed_event;',
  );
  const ast = IL.parse(src);
  const block = E.blockOf(ast);
  const idle = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
  const action = idle.body.find((node) => node.type === 'EccAction');
  assert.deepStrictEqual(action.events, ['configured_event', 'client_confirmed_event']);
  const firstLine = action.eventLines[0];
  const secondLine = action.eventLines[1];
  const r = E.removeAt(block, firstLine);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.what, 'ECC event');
  assert.strictEqual(action.algorithm, 'set_idle');
  assert.deepStrictEqual(action.events, ['client_confirmed_event']);
  assert.deepStrictEqual(Array.from(action.eventLines), [secondLine]);
  const out = text(ast);
  assert.match(out, /ACTION set_idle\n\s+FOR client_confirmed_event;/);
  assert.ok(!/FOR configured_event;/.test(out), 'only that emission is removed from the action');
  assert.ok(out.includes('CONNECT FROM self.configured_event TO self.run;'), 'the event declaration and wire stay');
  roundTrips(ast);
});

test('deleting the last ECC event emission keeps an algorithm action and drops an event-only action', () => {
  const { ast, block } = load('holon-basic.hd');
  const idle = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
  const action = idle.body.find((node) => node.type === 'EccAction');
  assert.strictEqual(E.removeAt(block, action.eventLines[0]).what, 'ECC event');
  const out = text(ast);
  assert.ok(out.includes('ACTION set_idle'));
  assert.ok(!out.includes('FOR configured_event;'));
  roundTrips(ast);

  const eventOnlySource = ex('holon-basic.hd').replace('ACTION set_idle', 'ACTION');
  const eventOnlyAst = IL.parse(eventOnlySource);
  const eventOnlyBlock = E.blockOf(eventOnlyAst);
  const eventOnlyStep = E.eccSteps(E.eccChart(eventOnlyBlock)).find((step) => step.name === 'idle');
  const eventOnlyAction = eventOnlyStep.body.find((node) => node.type === 'EccAction');
  assert.strictEqual(eventOnlyAction.algorithm, null);
  const result = E.removeAt(eventOnlyBlock, eventOnlyAction.eventLines[0]);
  assert.strictEqual(result.ok, true);
  assert.ok(!eventOnlyStep.body.some((node) => node.type === 'EccAction'), 'an empty action is removed');
  assert.ok(!text(eventOnlyAst).includes('FOR configured_event;'));
  roundTrips(eventOnlyAst);
});

test('deleting a connection removes the line, or only one wire of a list', () => {
  const { ast, block } = load('holon-basic.hd');
  const multi = block.body.find((i) => i.type === 'Connect' && i.from === 'struct_variable' && i.to.length === 2);
  E.removeAt(block, multi.line, 'set_run.struct_variable');
  assert.ok(text(ast).includes('CONNECT FROM struct_variable TO set_idle.struct_variable;'));
  const single = block.body.find((i) => i.type === 'Connect' && i.from === 'self.configured_event');
  assert.strictEqual(E.removeAt(block, single.line).what, 'connection');
  assert.ok(!text(ast).includes('self.configured_event TO self.run'));
  assert.match(E.removeAt(block, 9999).error, /Select/);
});

test('Add action creates an algorithm-only action and output events can be added afterwards', () => {
  const algorithmOnlySrc = ex('holon-basic.hd').replace(
    /ACTION set_idle\n[\t ]*FOR configured_event;/,
    'ACTION set_idle',
  );
  const ast = IL.parse(algorithmOnlySrc);
  const block = E.blockOf(ast);
  const idle = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
  const action = idle.body.find((node) => node.type === 'EccAction');
  assert.strictEqual(action.algorithm, 'set_idle');
  assert.deepStrictEqual(action.events, []);
  const added = E.addEccActionEvent(block, action.line, 'configured_event');
  assert.strictEqual(added.ok, true);
  assert.strictEqual(added.event, 'configured_event');
  assert.deepStrictEqual(action.events, ['configured_event']);
  assert.match(text(ast), /ACTION set_idle\n\s+FOR configured_event;/);
  assert.match(E.addEccActionEvent(block, action.line, 'configured_event').error, /already an output event/);
  assert.match(E.addEccActionEvent(block, action.line, 'nope').error, /Unknown output event/);
  assert.ok(E.addEccActionEvent(block, action.line, 'client_confirmed_event').ok);
  assert.deepStrictEqual(action.events, ['configured_event', 'client_confirmed_event']);
  roundTrips(ast);

  const freshAst = IL.parse(ex('holon-basic.hd'));
  const freshBlock = E.blockOf(freshAst);
  const freshStep = E.eccSteps(E.eccChart(freshBlock)).find((step) => step.name === 'idle');
  const created = E.eccAction(freshBlock, freshStep.line, 'set_run', '');
  assert.strictEqual(created.ok, true);
  assert.deepStrictEqual([created.node.algorithm, created.node.events], ['set_run', []]);
  assert.match(text(freshAst), /ACTION set_run\n\s+END_ACTION;/);
  roundTrips(freshAst);
});

test('single ECC output event helpers add and remove one emission', () => {
  const src = ex('holon-basic.hd').replace(
    /ACTION set_idle\n[\t ]*FOR configured_event;/,
    'ACTION set_idle',
  );
  const ast = IL.parse(src);
  const block = E.blockOf(ast);
  const idle = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
  const action = idle.body.find((node) => node.type === 'EccAction');
  assert.ok(E.addEccActionEvent(block, action.line, 'configured_event').ok);
  assert.deepStrictEqual(action.events, ['configured_event']);
  assert.strictEqual(E.removeEccActionEvent(block, action.line, 'configured_event').ok, true);
  assert.deepStrictEqual(action.events, []);
  assert.strictEqual(action.algorithm, 'set_idle');
  assert.match(E.removeEccActionEvent(block, action.line, 'configured_event').error, /not an output event/);
  assert.ok(E.addEccActionEvent(block, action.line, 'configured_event').ok);
  roundTrips(ast);
});

test('renaming an event updates connections, ECC actions and transition conditions', () => {
  const { ast, block } = load('holon-basic.hd');
  assert.ok(E.renameDecl(block, lineOf(block, 'client_request_event'), 'request').ok);
  assert.ok(text(ast).includes('WHEN request AND speed;'));
  assert.ok(E.renameDecl(block, lineOf(block, 'configured_event'), 'ready').ok);
  const out = text(ast);
  assert.ok(out.includes('FOR ready;'));
  assert.ok(out.includes('CONNECT FROM self.ready TO self.run;'));
  assert.ok(!out.includes('configured_event'));
  roundTrips(ast);
});

test('renaming an instance updates its wires, its actions and the algorithm binding', () => {
  const comp = load('holon-composite.hd');
  E.renameDecl(comp.block, lineOf(comp.block, 'implementation'), 'core');
  assert.ok(text(comp.ast).includes('CONNECT FROM self.initialization_event TO core.initialization_event;'));
  assert.ok(text(comp.ast).includes('core : holon_basic;'));
  const basic = load('holon-basic.hd');
  E.renameDecl(basic.block, lineOf(basic.block, 'set_idle'), 'make_idle');
  const out = text(basic.ast);
  assert.ok(out.includes('ACTION make_idle'));
  assert.ok(out.includes('make_idle.struct_variable'));
  roundTrips(basic.ast);
});

test('rename refuses a clash, a bad name and the same name', () => {
  const { block } = load('holon-basic.hd');
  const l = lineOf(block, 'speed');
  assert.match(E.renameDecl(block, l, 'position').error, /already declared/);
  assert.match(E.renameDecl(block, l, 'a b').error, /must start/);
  assert.match(E.renameDecl(block, l, 'speed').error, /same/);
  assert.match(E.renameDecl(block, 9999, 'x').error, /Select/);
});

test('after edits the block still validates', () => {
  const { block } = load('holon-basic.hd');
  E.addDeclaration(block, { kind: 'eventOut', name: 'extra_done', type: 'call' });
  E.renameDecl(block, lineOf(block, 'speed'), 'velocity');
  E.removeAt(block, lineOf(block, 'client_confirmed_event'));
  assert.deepStrictEqual(V.validateHolon(block).filter((d) => d.severity === 'error'), []);
});

console.log(passed + ' hd edit tests passed');

// Format: CONNECT lines are grouped event-datapin (in/out), algo-var, var-port.
{
  const IL = require('../../js/il.js');
  const src = [
    'BASIC b', '\tEVENT_INPUT', '\t\tinit : manage;', '\tEND_EVENT;', '\tEVENT_OUTPUT', '\t\tdone : manage;', '\tEND_EVENT;',
    '\tVAR_OUTPUT', '\t\trun : bool;', '\tEND_VAR;', '\tVAR', '\t\tv : payload;', '\t\tw : payload;', '\t\ta : a_program;', '\tEND_VAR;',
    '\tCHART', '\t\tINITIAL STEP idle', '\t\t\tACTION a', '\t\t\t\tFOR done;', '\t\t\tEND_ACTION;', '\t\tEND_STEP;', '\tEND_CHART;',
    '\tCONNECT FROM v.run TO self.run;',
    '\tCONNECT FROM self.done TO self.run;',
    '\tCONNECT FROM w TO a.w;',
    '\tCONNECT FROM v TO a.v;',
    '\tCONNECT FROM self.init TO self.run;',
    'END_BASIC;', '',
  ].join('\n');
  const out = IL.print(IL.parse(src), { sortConnects: true }).split('\n').filter((l, i, a) => /CONNECT/.test(l) || (l === '' && /CONNECT/.test(a[i + 1] || '')));
  const expected = [
    '\tCONNECT FROM self.init TO self.run;', '',
    '\tCONNECT FROM self.done TO self.run;', '',
    '\tCONNECT FROM w TO a.w;',
    '\tCONNECT FROM v TO a.v;', '',
    '\tCONNECT FROM v.run TO self.run;',
  ];
  const got = out.filter((l, i) => !(l === '' && i === 0));
  assert.deepStrictEqual(got, expected);
  console.log('ok   format orders CONNECT groups: event in, event out, algo-var, var-port');
}

// An event wire between referenced blocks is still grouped ahead of data-port wires.
{
  const IL = require('../../js/il.js');
  const src = [
    'COMPOSITE c', '\tVAR', '\t\ta : basic;', '\t\tb : basic;', '\tEND_VAR;',
    '\tCONNECT FROM a.run TO b.speed;',
    '\tCONNECT FROM a.configured_event TO b.initialization_event;',
    'END_COMPOSITE;', '',
  ].join('\n');
  const out = IL.print(IL.parse(src), { sortConnects: true });
  assert.ok(out.indexOf('a.configured_event TO b.initialization_event') < out.indexOf('a.run TO b.speed'));
  assert.match(out, /a\.configured_event TO b\.initialization_event;\n\n\tCONNECT FROM a\.run TO b\.speed;/);
}

// All Holon examples are kept in the same canonical format exposed by the toolbar.
{
  const IL = require('../../js/il.js');
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', '..', 'examples');
  fs.readdirSync(dir).filter((name) => name.endsWith('.hd')).forEach((name) => {
    const source = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.strictEqual(IL.print(IL.parse(source), { sortConnects: true }), source, name + ' is formatted');
  });
  console.log('ok   Holon example files follow the formatter convention');
}
