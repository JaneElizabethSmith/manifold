'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));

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
const codes = (list) => list.map((d) => d.code);
const config = (body) => `CONFIGURATION c\n\tRESOURCE r ON t\n${body}\n\tEND_RESOURCE;\nEND_CONFIGURATION;\n`;
const system = (body) => `SYSTEM s\n${body}\nEND_SYSTEM;\n`;

// ------------------------------------------------------------------ IEC 61131

test('parses a configuration: globals, resources, tasks and program instances', () => {
  const ast = PF.parse(`CONFIGURATION plant
	VAR_GLOBAL RETAIN
		MAX_SPEED : int := 100;
	END_VAR;
	RESOURCE plc1 ON cpu
		TASK fast (interval := T#10ms, priority := 1);
		PROGRAM p1 WITH fast : control;
		PROGRAM p2 : setup;
	END_RESOURCE;
END_CONFIGURATION;`);
  assert.strictEqual(ast.model, 'configuration');
  assert.strictEqual(ast.name, 'plant');
  assert.deepStrictEqual(ast.globals[0].body, ['MAX_SPEED : int := 100;']);
  assert.strictEqual(ast.globals[0].kind, 'RETAIN');
  const r = ast.resources[0];
  assert.strictEqual(r.target, 'cpu');
  assert.deepStrictEqual(r.tasks[0].params.map((p) => [p.name, p.value]), [['interval', 'T#10ms'], ['priority', '1']]);
  assert.deepStrictEqual(r.programs.map((p) => [p.name, p.task, p.program]), [['p1', 'fast', 'control'], ['p2', null, 'setup']]);
  assert.strictEqual(r.line, 5);
  assert.strictEqual(r.endLine, 9);
});

test('print gives the canonical form and parsing it again changes nothing', () => {
  const messy = 'CONFIGURATION c RESOURCE r ON t TASK a(interval:=T#1s,priority:=2); PROGRAM p WITH a : m; END_RESOURCE; END_CONFIGURATION;';
  const once = PF.print(PF.parse(messy));
  assert.strictEqual(once, 'CONFIGURATION c\n\tRESOURCE r ON t\n\t\tTASK a (interval := T#1s, priority := 2);\n\n\t\tPROGRAM p WITH a : m;\n\tEND_RESOURCE;\nEND_CONFIGURATION;\n');
  assert.strictEqual(PF.print(PF.parse(once)), once);
});

test('comments stay with the node that follows them, and block comments survive', () => {
  const text = `// the plant
CONFIGURATION c
	// first resource
	RESOURCE r ON t
		(* the fast task *)
		TASK a (interval := T#1s, priority := 2);
		// before the end
	END_RESOURCE;
	// before the end of the configuration
END_CONFIGURATION;
// after everything
`;
  const out = PF.print(PF.parse(text));
  assert.strictEqual(out, text);
});

test('VAR_GLOBAL bodies are kept as text, even with brackets, strings and ranges', () => {
  const ast = PF.parse(config('').replace('\tRESOURCE', '\tVAR_GLOBAL\n\t\tREADINGS : array[1..3] of int := [1, 2, 3];\n\t\tname : string := \'a;b\';\n\tEND_VAR;\n\tRESOURCE'));
  assert.deepStrictEqual(ast.globals[0].body, ['READINGS : array[1..3] of int := [1, 2, 3];', "name : string := 'a;b';"]);
});

test('parse errors carry a line and column', () => {
  const bad = (text, re) => assert.throws(() => PF.parse(text), (e) => e.name === 'ParseError' && re.test(e.message));
  bad('', /empty/);
  bad('PROGRAM x', /starts with CONFIGURATION/);
  bad('CONFIGURATION c\n\tRESOURCE r\nEND_CONFIGURATION;', /line 3:1: expected ON/);
  bad('CONFIGURATION c\n\tRESOURCE r ON t\n\t\tTASK a interval;', /expected "\("/);
  bad('CONFIGURATION c\n\tRESOURCE r ON t\n\t\tTASK a (interval T#1s);', /expected ":="/);
  bad('CONFIGURATION c\n\tRESOURCE r ON t\n\t\tPROGRAM p WITH a : ;', /expected the program name/);
  bad('CONFIGURATION c\n\tRESOURCE r ON t', /not closed/);
  bad('CONFIGURATION c\n\tRESOURCE TASK ON t', /keyword/);
  bad('CONFIGURATION c\n\tRESOURCE r ON t\n\tEND_RESOURCE;\nEND_CONFIGURATION;\nx', /unexpected "x"/);
  bad('CONFIGURATION c (* open', /unterminated block comment/);
  bad('CONFIGURATION c (* a (* b *) *)', /nested/);
  bad('CONFIGURATION c\n\tVAR_GLOBAL\n\t\tx : int;', /expected END_VAR|not closed/);
  bad(config('\t\tTASK a (interval := T#1s, priority := 2)'), /expected ";"/);
});

test('an empty configuration parses; the validator asks for a resource', () => {
  const ast = PF.parse('CONFIGURATION c\nEND_CONFIGURATION;');
  assert.deepStrictEqual(codes(PF.validate(ast)), ['NO_RESOURCE']);
});

test('time literals', () => {
  assert.strictEqual(PF.timeMs('T#10ms'), 10);
  assert.strictEqual(PF.timeMs('T#1s500ms'), 1500);
  assert.strictEqual(PF.timeMs('t#1m30s'), 90000);
  assert.strictEqual(PF.timeMs('TIME#1h'), 3600000);
  assert.strictEqual(PF.timeMs('T#1.5s'), 1500);
  assert.strictEqual(PF.timeMs('T#0ms'), 0);
  assert.strictEqual(PF.timeMs('10ms'), null);
  assert.strictEqual(PF.timeMs('T#10x'), null);
  assert.strictEqual(PF.timeMs('T#'), null);
});

const check = (body, ctx) => codes(PF.validate(PF.parse(config(body)), ctx));
const T = '\t\tTASK a (interval := T#10ms, priority := 1);\n';

test('a valid configuration has no diagnostics', () => {
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : m;'), []);
});

test('trigger rules: exactly one of interval, single and freewheeling', () => {
  assert.deepStrictEqual(check('\t\tTASK a (priority := 1);'), ['NO_TRIGGER']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, single := go, priority := 1);'), ['MULTIPLE_TRIGGERS']);
  assert.deepStrictEqual(check('\t\tTASK a (single := go, priority := 1);'), []);
  assert.deepStrictEqual(check('\t\tTASK a (type := freewheeling, priority := 1);'), []);
  assert.deepStrictEqual(check('\t\tTASK a (type := cyclic, priority := 1);'), ['NO_TRIGGER', 'CYCLIC_WITHOUT_INTERVAL']);
  assert.deepStrictEqual(check('\t\tTASK a (type := cyclic, interval := T#1s, priority := 1);'), []);
  assert.deepStrictEqual(check('\t\tTASK a (type := freewheeling, interval := T#1s, priority := 1);'), ['MULTIPLE_TRIGGERS']);
  assert.ok(check('\t\tTASK a (type := freewheeling, single := go, priority := 1);').includes('TYPE_WITH_SINGLE'));
});

test('parameter rules: priority, times, watchdog, core, names', () => {
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s);'), ['MISSING_PRIORITY']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 32);'), ['BAD_NUMBER']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 31);'), []);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#0ms, priority := 1);'), ['BAD_TIME']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := 10, priority := 1);'), ['BAD_TIME']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, watchdog_sensitivity := 2);'), ['SENSITIVITY_WITHOUT_WATCHDOG']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, watchdog_time := T#2s, watchdog_sensitivity := 0);'), ['BAD_NUMBER']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, core := 2);'), []);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, core := x);'), ['BAD_NUMBER']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, speed := 3);'), ['UNKNOWN_PARAMETER']);
  assert.deepStrictEqual(check('\t\tTASK a (interval := T#1s, priority := 1, priority := 2);'), ['DUPLICATE_PARAMETER']);
});

test('names are unique per resource, and WITH names a task of the same resource', () => {
  assert.deepStrictEqual(check(T + T), ['DUPLICATE_NAME']);
  assert.deepStrictEqual(check(T + '\t\tPROGRAM a : m;'), ['DUPLICATE_NAME']);
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH nope : m;'), ['UNKNOWN_TASK']);
  const twice = 'CONFIGURATION c\n\tRESOURCE r ON t\n\tEND_RESOURCE;\n\tRESOURCE r ON t\n\tEND_RESOURCE;\nEND_CONFIGURATION;';
  assert.ok(codes(PF.validate(PF.parse(twice))).includes('DUPLICATE_NAME'));
  // the same name in two resources is fine
  const other = 'CONFIGURATION c\n\tRESOURCE r1 ON t\n' + T + '\tEND_RESOURCE;\n\tRESOURCE r2 ON t\n' + T + '\tEND_RESOURCE;\nEND_CONFIGURATION;';
  assert.deepStrictEqual(codes(PF.validate(PF.parse(other))), ['MULTIPLE_RESOURCES']);
});

test('a second resource is a warning (the runtime starts one)', () => {
  const two = 'CONFIGURATION c\n\tRESOURCE a ON t\n\tEND_RESOURCE;\n\tRESOURCE b ON t\n\tEND_RESOURCE;\nEND_CONFIGURATION;';
  const d = PF.validate(PF.parse(two));
  assert.deepStrictEqual(d.map((x) => [x.severity, x.code, x.line]), [['warning', 'MULTIPLE_RESOURCES', 4]]);
});

test('program files: unknown, duplicate instance and unused are reported when the files are known', () => {
  const ctx = { programs: ['m', 'n'] };
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : m;', ctx), ['UNUSED_PROGRAMS']);
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : m;\n\t\tPROGRAM q WITH a : n;', ctx), []);
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : zzz;\n\t\tPROGRAM q WITH a : m;\n\t\tPROGRAM r : n;', ctx), ['UNKNOWN_PROGRAM']);
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : m;\n\t\tPROGRAM q WITH a : m;', ctx).filter((c) => c !== 'UNUSED_PROGRAMS'), ['DUPLICATE_PROGRAM_INSTANCE']);
  // without the file list nothing is said about files
  assert.deepStrictEqual(check(T + '\t\tPROGRAM p WITH a : zzz;'), []);
});

test('unused programs are one summary about the folder, which the drawing does not mark', () => {
  const ast = PF.parse(config(T + '\t\tPROGRAM p WITH a : m;'));
  const d = PF.validate(ast, { programs: ['m', 'x', 'y', 'z'] });
  assert.strictEqual(d.length, 1);
  assert.deepStrictEqual([d[0].code, d[0].severity, d[0].global, d[0].programs], ['UNUSED_PROGRAMS', 'warning', true, ['x', 'y', 'z']]);
  assert.strictEqual(d[0].message, '3 runnable files have no instance');
  assert.strictEqual(PF.validate(ast, { programs: ['m', 'x'] })[0].message, '1 runnable file has no instance');
  const R = require(path.join(ROOT, 'js/render/project.js'));
  assert.ok(!R.renderProject(ast, { diagnostics: d }).svg.includes('pj-warn'), 'the frame is not coloured');
});

test('a freewheeling task that starves others gives a warning', () => {
  const free = '\t\tTASK f (type := freewheeling, priority := 1);\n';
  assert.deepStrictEqual(check(free + T), []);
  assert.deepStrictEqual(check(free + '\t\tTASK s (interval := T#1s, priority := 5);'), ['FREEWHEELING_STARVES']);
  assert.deepStrictEqual(check(free + '\t\tPROGRAM bg : m;'), ['FREEWHEELING_STARVES']);
});

test('diagnostics are in source order with the severity of each rule', () => {
  const d = PF.validate(PF.parse(config('\t\tTASK a (priority := 1);\n\t\tPROGRAM p WITH x : m;')));
  assert.deepStrictEqual(d.map((x) => [x.line, x.code, x.severity]), [
    [3, 'NO_TRIGGER', 'error'],
    [4, 'UNKNOWN_TASK', 'error'],
  ]);
});

// ------------------------------------------------------------------ IEC 61499

const SYSTEM = `SYSTEM plant
	DEVICE plc1 ON cpu
		RESOURCE res1;
		RESOURCE safety;
	END_DEVICE;

	DEVICE edge1 ON edge_cpu
		RESOURCE res1;
	END_DEVICE;

	APPLICATION line_control
		MAP conveyor TO plc1.res1;
		MAP vision TO edge1.res1;
		MAP safety_loop TO plc1.res1;
	END_APPLICATION;
END_SYSTEM;
`;

test('parses a system: devices with resources, applications with MAP lines', () => {
  const ast = PF.parse(SYSTEM);
  assert.strictEqual(ast.model, 'system');
  assert.deepStrictEqual(ast.devices.map((d) => [d.name, d.target, d.resources.map((r) => r.name)]), [
    ['plc1', 'cpu', ['res1', 'safety']],
    ['edge1', 'edge_cpu', ['res1']],
  ]);
  assert.deepStrictEqual(ast.applications.map((a) => a.name), ['line_control']);
  assert.deepStrictEqual(ast.applications[0].maps.map((m) => [m.block, m.device, m.resource]), [
    ['conveyor', 'plc1', 'res1'],
    ['vision', 'edge1', 'res1'],
    ['safety_loop', 'plc1', 'res1'],
  ]);
  assert.strictEqual(ast.applications[0].line, 11);
  assert.strictEqual(ast.applications[0].endLine, 15);
  assert.strictEqual(PF.print(ast), SYSTEM);
});

test('the first keyword picks the model', () => {
  assert.strictEqual(PF.parse('SYSTEM s\nEND_SYSTEM;').model, 'system');
  assert.strictEqual(PF.parse('CONFIGURATION c\nEND_CONFIGURATION;').model, 'configuration');
});

test('system parse errors; there is no LINK', () => {
  const bad = (text, re) => assert.throws(() => PF.parse(text), (e) => e.name === 'ParseError' && re.test(e.message));
  bad('SYSTEM s\n\tAPPLICATION a\n\t\tMAP f TO plc1;\n\tEND_APPLICATION;\nEND_SYSTEM;', /expected device\.resource/);
  bad('SYSTEM s\n\tAPPLICATION a\n\t\tMAP f TO x.y.z;\n\tEND_APPLICATION;\nEND_SYSTEM;', /expected device\.resource/);
  bad('SYSTEM s\n\tAPPLICATION a\n\t\tMAP f d.r;\n\tEND_APPLICATION;\nEND_SYSTEM;', /expected TO/);
  bad('SYSTEM s\n\tAPPLICATION a;\nEND_SYSTEM;', /expected MAP or END_APPLICATION/);
  bad('SYSTEM s\n\tAPPLICATION a', /not closed/);
  bad('SYSTEM s\n\tDEVICE d\n\t\tRESOURCE r;\n\tEND_DEVICE;\nEND_SYSTEM;', /expected ON/);
  bad('SYSTEM s\n\tDEVICE d ON ;\n\tEND_DEVICE;\nEND_SYSTEM;', /expected the target name/);
  bad('SYSTEM s\n\tDEVICE d ON cpu\n\t\tTASK t;\n\tEND_DEVICE;\nEND_SYSTEM;', /expected RESOURCE or END_DEVICE/);
  bad('SYSTEM s\n\tDEVICE d ON cpu\nEND_SYSTEM;', /expected RESOURCE or END_DEVICE/);
  bad('SYSTEM s\n\tLINK a TO b;\nEND_SYSTEM;', /expected DEVICE, APPLICATION or END_SYSTEM/);
  bad('SYSTEM s\n\tMAP f TO d.r;\nEND_SYSTEM;', /expected DEVICE, APPLICATION or END_SYSTEM/);
});

const sys = (extra, ctx) => codes(PF.validate(PF.parse(system(extra)), ctx));
const DEVS = '\tDEVICE d1 ON cpu\n\t\tRESOURCE r1;\n\tEND_DEVICE;\n\tDEVICE d2 ON edge_cpu\n\t\tRESOURCE r2;\n\tEND_DEVICE;\n';
const app = (name, ...maps) => `\tAPPLICATION ${name}\n${maps.map((m) => `\t\tMAP ${m};\n`).join('')}\tEND_APPLICATION;\n`;

test('a valid system has no diagnostics', () => {
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r1', 'g TO d2.r2')), []);
  assert.deepStrictEqual(PF.validate(PF.parse(SYSTEM)), []);
});

test('system: map targets, duplicates and applications that map nothing', () => {
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO dx.r1')), ['UNKNOWN_DEVICE']);
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r2')), ['UNKNOWN_RESOURCE']);
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r1', 'f TO d1.r1')), ['DUPLICATE_MAP']);
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r1', 'f TO d2.r2')), ['BLOCK_ON_TWO_RESOURCES']);
  assert.deepStrictEqual(sys(DEVS + app('a')), ['UNMAPPED_APPLICATION']);
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r1') + app('a', 'f TO d1.r1')), ['DUPLICATE_NAME']);
  // the same block name in two applications is fine: names belong to their application
  assert.deepStrictEqual(sys(DEVS + app('a', 'f TO d1.r1') + app('b', 'f TO d2.r2')), []);
  assert.deepStrictEqual(sys(DEVS.replace('RESOURCE r2;', 'RESOURCE r2;\n\t\tRESOURCE r2;') + app('a', 'f TO d1.r1')), ['DUPLICATE_NAME']);
  assert.deepStrictEqual(sys(DEVS + '\tDEVICE d1 ON spare_cpu\n\tEND_DEVICE;\n' + app('a', 'f TO d1.r1')), ['DUPLICATE_NAME']);
  assert.deepStrictEqual(sys('\tDEVICE d1 ON cpu\n\t\tRESOURCE r;\n\tEND_DEVICE;\n\tDEVICE d2 ON edge_cpu\n\t\tRESOURCE r;\n\tEND_DEVICE;\n' + app('a', 'f TO d1.r', 'g TO d2.r')), [], 'the same resource name in two devices is fine');
  assert.deepStrictEqual(sys(app('a', 'f TO d1.r1')).includes('NO_DEVICE'), true);
});

test('summary counts for the status line', () => {
  assert.deepStrictEqual(PF.summary(PF.parse(SYSTEM)), { model: 'system', devices: 2, resources: 3, applications: 1 });
  assert.deepStrictEqual(PF.summary(PF.parse(config(T + '\t\tPROGRAM p WITH a : m;'))), { model: 'configuration', resources: 1, tasks: 1, programs: 1 });
});

test('templates parse, print unchanged and validate cleanly', () => {
  ['configuration', 'system'].forEach((model) => {
    const text = PF.template(model, '');
    const ast = PF.parse(text);
    assert.strictEqual(ast.model, model);
    assert.strictEqual(PF.print(ast), text);
    assert.deepStrictEqual(PF.validate(ast), []);
  });
  assert.strictEqual(PF.parse(PF.template('system', 'my_plant')).name, 'my_plant');
});

// ------------------------------------------------------------------- examples

test('the example project files print unchanged and have only the intended diagnostics', () => {
  const dir = path.join(ROOT, 'examples');
  const programs = fs
    .readdirSync(dir)
    .filter((f) => /\.(ld|fbd|sfc|st)$/.test(f))
    .map((f) => f.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_]+/gi, '_').toLowerCase());
  const run = (file, ctx) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const ast = PF.parse(text);
    assert.strictEqual(PF.print(ast), text, file + ' is in canonical form');
    return PF.validate(ast, ctx);
  };
  // Every program of project-61131.iec is a file of the examples folder. The other runnable files have no
  // instance, which is only a warning.
  const projectSource = fs.readFileSync(path.join(dir, 'project-61131.iec'), 'utf8');
  const projectAst = PF.parse(projectSource);
  assert.deepStrictEqual(projectAst.globals[0].body, [
    'MAX_SPEED : int := 100;',
    'READINGS : array[1..3] of int;',
  ]);
  const found = run('project-61131.iec', { programs });
  assert.deepStrictEqual(found.filter((d) => d.severity === 'error'), []);
  assert.deepStrictEqual([...new Set(found.map((d) => d.code))].sort(), ['MULTIPLE_RESOURCES', 'UNUSED_PROGRAMS']);
  assert.deepStrictEqual(run('project-61499.iec', {}).map((d) => d.code), ['UNMAPPED_APPLICATION'], 'the spare application maps nothing');
});

console.log('\n' + passed + ' project file tests passed');
