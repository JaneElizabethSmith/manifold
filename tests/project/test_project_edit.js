'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));
const R = require(path.join(ROOT, 'js/render/project.js'));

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

const CONFIG = `CONFIGURATION c
	RESOURCE r1 ON cpu
		TASK fast (interval := T#10ms, priority := 1);
		TASK slow (interval := T#1s, priority := 5);

		PROGRAM a WITH fast : pa;
		PROGRAM b WITH slow : pb;
		PROGRAM c WITH fast : pc;
		PROGRAM d : pd;
	END_RESOURCE;
END_CONFIGURATION;
`;
const SYSTEM = `SYSTEM s
	DEVICE d1 ON t
		RESOURCE r1;
		RESOURCE r2;
	END_DEVICE;

	DEVICE d2 ON edge_cpu
		RESOURCE r1;
	END_DEVICE;

	APPLICATION app1
		MAP f1 TO d1.r1;
		MAP f2 TO d2.r1;
	END_APPLICATION;

	APPLICATION app2
		MAP g1 TO d1.r2;
	END_APPLICATION;
END_SYSTEM;
`;
const cfg = () => PF.parse(CONFIG);
const sys = () => PF.parse(SYSTEM);
/** Runs an edit, asserts success, and returns the printed text. */
function done(ast, result) {
  assert.ok(!result.error, result.error);
  const text = PF.print(ast);
  assert.deepStrictEqual(PF.validate(PF.parse(text)).filter((d) => d.severity === 'error'), [], 'the result is still a valid file');
  return text;
}
const programsOf = (text) => PF.parse(text).resources[0].programs.map((p) => `${p.name}:${p.task}`).join(' ');

test('resolve and pathAtLine find elements', () => {
  const a = cfg();
  assert.strictEqual(E.resolve(a, ['config']), a, 'the CONFIGURATION title resolves to the project root');
  assert.deepStrictEqual(E.pathAtLine(a, 1), ['config'], 'the CONFIGURATION title line selects the root');
  assert.strictEqual(E.resolve(a, ['task', 'r1', 'fast']).name, 'fast');
  assert.strictEqual(E.resolve(a, ['prog', 'r1', 'zz']), null);
  assert.deepStrictEqual(E.pathAtLine(a, 3), ['task', 'r1', 'fast']);
  assert.deepStrictEqual(E.pathAtLine(a, 6), ['prog', 'r1', 'a']);
  assert.deepStrictEqual(E.pathAtLine(a, 10), ['res', 'r1']);
  const s = sys();
  assert.strictEqual(E.resolve(s, ['sys']), s, 'the SYSTEM title resolves to the project root');
  assert.deepStrictEqual(E.pathAtLine(s, 1), ['sys'], 'the SYSTEM title line selects the root');
  assert.strictEqual(E.resolve(s, ['map', 'app1', 'f2']).device, 'd2');
  assert.strictEqual(E.resolve(s, ['map', 'app1', 'zz']), null);
  assert.deepStrictEqual(E.pathAtLine(s, 3), ['dres', 'd1', 'r1']);
  assert.deepStrictEqual(E.pathAtLine(s, 2), ['dev', 'd1']);
  assert.deepStrictEqual(E.pathAtLine(s, 11), ['app', 'app1']);
  assert.deepStrictEqual(E.pathAtLine(s, 12), ['map', 'app1', 'f1']);
  assert.deepStrictEqual(E.pathAtLine(s, 13), ['map', 'app1', 'f2']);
});

test('parseParams', () => {
  assert.deepStrictEqual(E.parseParams('interval := T#1s, priority:=2').params.map((p) => [p.name, p.value]), [['interval', 'T#1s'], ['priority', '2']]);
  assert.ok(E.parseParams('').error);
  assert.ok(E.parseParams('interval T#1s').error);
});

test('add resource, task and program instance', () => {
  let a = cfg();
  assert.deepStrictEqual(E.addResource(a, 'r2', 'io'), { path: ['res', 'r2'] });
  assert.ok(E.addResource(a, 'r2', 'io').error, 'duplicate resource');
  assert.ok(E.addResource(a, 'TASK', 'io').error, 'keyword');
  assert.ok(E.addResource(a, '1x', 'io').error, 'not a name');
  assert.deepStrictEqual(E.addTask(a, 'r2', 't', 'interval := T#1s, priority := 3').path, ['task', 'r2', 't']);
  assert.ok(E.addTask(a, 'r2', 't').error, 'duplicate task');
  assert.ok(E.addTask(a, 'r2', 'a').error === undefined, 'same name in another resource is fine');
  assert.ok(E.addTask(a, 'nope', 'x').error, 'unknown resource');
  assert.deepStrictEqual(E.addProgram(a, 'r2', 'inst', 'prog', 't').path, ['prog', 'r2', 'inst']);
  assert.ok(E.addProgram(a, 'r2', 'inst2', 'prog', 'ghost').error, 'unknown task');
  assert.ok(E.addProgram(a, 'r2', 't', 'prog').error, 'name used by a task');
  const text = done(a, { path: [] });
  assert.ok(text.includes('RESOURCE r2 ON io') && text.includes('PROGRAM inst WITH t : prog;'));
  assert.ok(E.addTask(sys(), 'r', 't').error, 'a system has no tasks');
});

test('mapProgram moves an instance to another task or the background', () => {
  const a = cfg();
  assert.ok(!E.mapProgram(a, 'r1', 'a', 'slow').error);
  assert.ok(!E.mapProgram(a, 'r1', 'b', '').error);
  assert.strictEqual(programsOf(done(a, { path: [] })), 'a:slow b:null c:fast d:null');
  assert.ok(E.mapProgram(a, 'r1', 'a', 'nope').error);
  assert.ok(E.mapProgram(a, 'r1', 'zz', 'fast').error);
});

test('move: instances only trade places with instances of the same task', () => {
  const a = cfg();
  assert.deepStrictEqual(E.move(a, ['prog', 'r1', 'c'], -1), { path: ['prog', 'r1', 'c'] });
  assert.strictEqual(programsOf(done(a, { path: [] })), 'c:fast b:slow a:fast d:null');
  assert.ok(E.move(a, ['prog', 'r1', 'c'], -1).error, 'already first of its task');
  assert.ok(E.move(a, ['prog', 'r1', 'd'], 1).error, 'last');
  assert.ok(!E.move(a, ['task', 'r1', 'slow'], -1).error);
  assert.deepStrictEqual(PF.parse(done(a, { path: [] })).resources[0].tasks.map((t) => t.name), ['slow', 'fast']);
});

test('rename updates what refers to the element', () => {
  const a = cfg();
  assert.deepStrictEqual(E.rename(a, ['task', 'r1', 'fast'], 'quick').path, ['task', 'r1', 'quick']);
  assert.strictEqual(programsOf(done(a, { path: [] })), 'a:quick b:slow c:quick d:null');
  assert.ok(E.rename(a, ['task', 'r1', 'quick'], 'slow').error, 'name taken');
  assert.ok(E.rename(a, ['prog', 'r1', 'a'], 'quick').error, 'a program cannot take the name of a task');
  assert.ok(E.rename(a, ['task', 'r1', 'quick'], 'two words').error);
  assert.ok(!E.rename(a, ['res', 'r1'], 'plc').error);
  assert.strictEqual(PF.parse(done(a, { path: [] })).resources[0].name, 'plc');

  const s = sys();
  assert.deepStrictEqual(E.rename(s, ['dev', 'd1'], 'plc').path, ['dev', 'plc']);
  assert.deepStrictEqual(E.rename(s, ['dres', 'plc', 'r1'], 'main').path, ['dres', 'plc', 'main']);
  assert.deepStrictEqual(E.rename(s, ['app', 'app1'], 'filling').path, ['app', 'filling']);
  assert.deepStrictEqual(E.rename(s, ['map', 'filling', 'f1'], 'feeder').path, ['map', 'filling', 'feeder']);
  const text = done(s, { path: [] });
  assert.ok(text.includes('MAP feeder TO plc.main;') && text.includes('MAP f2 TO d2.r1;') && text.includes('MAP g1 TO plc.r2;'));
  assert.ok(E.rename(s, ['dev', 'plc'], 'd2').error);
  assert.ok(E.rename(s, ['dres', 'plc', 'main'], 'r2').error);
  assert.ok(E.rename(s, ['map', 'filling', 'feeder'], 'f2').error, 'block names are unique in their application');
});

test('setValue changes target, parameters, program, block and network', () => {
  const a = cfg();
  assert.ok(!E.setValue(a, ['task', 'r1', 'fast'], 'interval := T#5ms, priority := 0').error);
  assert.ok(!E.setValue(a, ['res', 'r1'], 'other_cpu').error);
  assert.ok(!E.setValue(a, ['prog', 'r1', 'a'], 'renamed_program').error);
  const text = done(a, { path: [] });
  assert.ok(text.includes('TASK fast (interval := T#5ms, priority := 0);') && text.includes('ON other_cpu') && text.includes(': renamed_program;'));
  assert.ok(E.setValue(a, ['res', 'r1'], '').error);
  assert.ok(E.setValue(a, ['task', 'r1', 'fast'], 'nonsense').error);
  const s = sys();
  assert.ok(E.setValue(s, ['dev', 'd1'], '').error, 'a device must keep a target');
  assert.ok(E.setValue(s, ['app', 'app2'], 'x').error, 'an application has no second field');
  assert.ok(!E.setValue(s, ['dev', 'd2'], 'gw_cpu').error);
  const t2 = done(s, { path: [] });
  assert.ok(t2.includes('DEVICE d1 ON t') && t2.includes('DEVICE d2 ON gw_cpu'));
});

test('remove cleans up what refers to the element', () => {
  let a = cfg();
  E.remove(a, ['task', 'r1', 'fast']);
  assert.strictEqual(programsOf(done(a, { path: [] })), 'a:null b:slow c:null d:null', 'the programs stay, in the background');
  a = cfg();
  E.remove(a, ['prog', 'r1', 'b']);
  assert.strictEqual(programsOf(PF.print(a)), 'a:fast c:fast d:null');
  const s = sys();
  E.remove(s, ['map', 'app1', 'f2']);
  assert.deepStrictEqual(s.applications[0].maps.map((m) => m.block), ['f1']);
  E.remove(s, ['dres', 'd1', 'r2']);
  assert.strictEqual(s.applications[1].maps.length, 0, 'the mapping to a removed resource goes with it');
  E.remove(s, ['dev', 'd1']);
  assert.strictEqual(s.applications[0].maps.length, 0);
  E.remove(s, ['app', 'app2']);
  assert.deepStrictEqual(s.applications.map((a) => a.name), ['app1']);
  done(s, { path: [] });
  assert.ok(E.remove(s, ['dev', 'zz']).error);
});

test('mapBlock adds a block, moves a mapped one; unmapBlock removes it', () => {
  const s = sys();
  assert.deepStrictEqual(E.mapBlock(s, 'app2', 'g2', 'd2', 'r1').path, ['map', 'app2', 'g2']);
  assert.deepStrictEqual(s.applications[1].maps.map((m) => `${m.block}@${m.device}.${m.resource}`), ['g1@d1.r2', 'g2@d2.r1']);
  assert.ok(!E.mapBlock(s, 'app2', 'g2', 'd1', 'r1').error, 'mapping a mapped block moves it');
  assert.strictEqual(s.applications[1].maps[1].device, 'd1');
  assert.ok(E.mapBlock(s, 'app2', 'g2', 'd1', 'r1').error, 'already there');
  assert.ok(E.mapBlock(s, 'app2', 'g3', 'd2', 'zz').error);
  assert.ok(E.mapBlock(s, 'zz', 'g3', 'd2', 'r1').error);
  assert.ok(E.mapBlock(s, 'app2', 'two words', 'd2', 'r1').error);
  assert.ok(!E.unmapBlock(s, 'app2', 'g2').error);
  assert.ok(E.unmapBlock(s, 'app2', 'g2').error);
  done(s, { path: [] });
});

test('move reorders blocks within their application', () => {
  const s = sys();
  assert.ok(!E.move(s, ['map', 'app1', 'f2'], -1).error);
  assert.deepStrictEqual(s.applications[0].maps.map((m) => m.block), ['f2', 'f1']);
  assert.ok(E.move(s, ['map', 'app1', 'f2'], -1).error);
  assert.ok(!E.move(s, ['app', 'app2'], -1).error);
  assert.ok(!E.move(s, ['dev', 'd2'], -1).error);
});

test('add device, device resource and application', () => {
  const s = sys();
  assert.deepStrictEqual(E.addDevice(s, 'd3', 'cpu').path, ['dev', 'd3']);
  assert.ok(E.addDevice(s, 'd3').error);
  assert.deepStrictEqual(E.addDeviceResource(s, 'd3', 'main').path, ['dres', 'd3', 'main']);
  assert.ok(E.addDeviceResource(s, 'd3', 'main').error);
  assert.ok(E.addDeviceResource(s, 'zz', 'main').error);
  assert.deepStrictEqual(E.addApplication(s, 'app3').path, ['app', 'app3']);
  assert.ok(E.addApplication(s, 'app3').error);
  assert.ok(E.addDevice(cfg(), 'x').error);
  assert.ok(E.addApplication(cfg(), 'x').error);
});

// -------------------------------------------------------------------- renderer

test('renderer: 61131 draws the configuration, resources, tasks, programs and task lines', () => {
  const { svg } = R.renderProject(cfg());
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('CONFIGURATION c'), 'the configuration title is drawn in its selectable root group');
  assert.ok(svg.includes('class="pj pj-root" data-pid="config"'), 'the outer frame is a non-interactive root group');
  assert.ok(svg.includes('class="pj pj-root-title" data-pid="config"'), 'the title has its own selectable hit target');
  assert.ok(svg.includes('class="pj-title-hit"'), 'the title hit target is limited to the label area');
  ['config', 'res|r1', 'task|r1|fast', 'task|r1|slow', 'prog|r1|a', 'prog|r1|d'].forEach((id) => assert.ok(svg.includes(`data-pid="${id}"`), id));
  assert.strictEqual((svg.match(/class="pj-line"/g) || []).length, 3, 'one line per program that runs in a task');
  assert.ok(svg.includes('background'));
  assert.ok(svg.includes('#1') && svg.includes('#2'), 'execution order within a task');
  assert.ok(!/access path/i.test(svg), 'no access path section');
});

test('renderer: a resource is selectable only from its name handle, not its frame', () => {
  const { svg } = R.renderProject(cfg());
  assert.ok(
    svg.includes('class=\"pj-resource-wrap\"'),
    'the resource frame is a non-selectable wrapper',
  );
  assert.ok(
    !/class=\"[^\"]*pj-resource-wrap[^\"]*\" data-pid=\"res\|r1\"/.test(svg),
    'the resource wrapper must not own a selection path',
  );
  assert.ok(
    svg.includes('class=\"pj pj-resource-title\" data-pid=\"res|r1\"'),
    'the resource name is the dedicated selectable handle',
  );
  assert.ok(
    svg.includes('pj-resource-title-hit') && svg.includes('pj-resource-name pj-resource-title-text'),
    'the handle has a bounded hit area around the visible resource name',
  );
  assert.ok(svg.includes('data-pid=\"task|r1|fast\"'), 'task cards remain independently selectable');
  assert.ok(svg.includes('data-pid=\"prog|r1|a\"'), 'program cards remain independently selectable');

  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(css, /\.pj-resource-wrap\s*\{\s*pointer-events:\s*none;/);
  assert.match(css, /\.pj-resource-wrap > \.pj\s*\{\s*pointer-events:\s*auto;/);
  assert.match(css, /\.pj-resource-wrap\.resource-selected > \.pj-resource-frame/);
});

test('renderer: 61131 task cards prioritize cycle time, event trigger and labelled attributes', () => {
  const withWatchdog = PF.parse(CONFIG.replace('interval := T#10ms, priority := 1', 'interval := T#10ms, priority := 1, watchdog_time := T#20ms'));
  const { svg } = R.renderProject(withWatchdog);
  assert.ok(svg.includes('PERIODIC'), 'periodic tasks have an execution-mode badge');
  assert.ok(svg.includes('CYCLE TIME'), 'the interval is identified as a cycle time');
  assert.ok(svg.includes('10 ms'), 'the IEC time prefix is removed for quick scanning');
  assert.ok(svg.includes('PRIORITY 1'), 'priority is a labelled secondary attribute');
  assert.ok(svg.includes('WATCHDOG 20 ms'), 'watchdog timing is visible as a separate attribute');
  assert.ok(svg.includes('PROGRAM INSTANCE') && svg.includes('TYPE: pa'), 'program cards distinguish instance names from program types');
  assert.ok(svg.includes('pj-resource-frame') && svg.includes('pj-target-badge'), 'resource frames have a quieter frame and a separate target label');
  assert.ok(svg.includes('BACKGROUND'), 'background programs have a distinct lane label');
});

test('renderer: 61131 event and freewheeling tasks use trigger-specific summaries', () => {
  const ast = PF.parse(`CONFIGURATION c
\tRESOURCE r ON cpu
\t\tTASK alarm (single := alarm_trigger, priority := 0);
\t\tTASK idle (type := freewheeling, priority := 5);
\t\tPROGRAM p1 WITH alarm : alarm_program;
\t\tPROGRAM p2 WITH idle : idle_program;
\tEND_RESOURCE;
END_CONFIGURATION;`);
  const { svg } = R.renderProject(ast);
  assert.ok(svg.includes('EVENT') && svg.includes('EVENT TRIGGER'));
  assert.ok(svg.includes('alarm_trigger'));
  assert.ok(svg.includes('FREEWHEELING') && svg.includes('Continuous'));
});

test('renderer: 61499 nests applications in resources in devices and derives device wires', () => {
  const { svg } = R.renderProject(sys());
  assert.ok(svg.includes('SYSTEM s'), 'the system title is drawn in its selectable root group');
  assert.ok(svg.includes('class="pj pj-root" data-pid="sys"'), 'the outer frame is a non-interactive root group');
  assert.ok(svg.includes('class="pj pj-root-title" data-pid="sys"'), 'the title has its own selectable hit target');
  ['sys', 'dev|d1', 'dres|d1|r1', 'app|app1', 'map|app1|f1', 'map|app1|f2', 'map|app2|g1'].forEach((id) => assert.ok(svg.includes(`data-pid="${id}"`), id));
  assert.strictEqual((svg.match(/class="pj-span /g) || []).length, 1, 'a dashed line joins the two groups of app1');
  assert.strictEqual((svg.match(/class="pj-derived"/g) || []).length, 1, 'd1 and d2 share app1: one wire');
  assert.ok(!/data-pid="link/.test(svg), 'there is no link element');
  assert.ok(!/communication network|controlled process/i.test(svg), 'no captions');
  const pos = (id) => new RegExp(`data-pid="${id.replace(/\|/g, '\\|')}"`).exec(svg).index;
  assert.ok(pos('dev|d1') < pos('dres|d1|r1') && pos('dres|d1|r1') < pos('app|app1') && pos('app|app1') < pos('map|app1|f1'), 'device > resource > application > block');
});

test('renderer: devices that share no application get no wire', () => {
  const ast = PF.parse(SYSTEM.replace('MAP f2 TO d2.r1;', 'MAP f2 TO d1.r1;'));
  assert.strictEqual((R.renderProject(ast).svg.match(/class="pj-derived"/g) || []).length, 0);
});

test('renderer: an application that maps nothing stands below the devices; diagnostics colour elements', () => {
  const ast = PF.parse(SYSTEM.replace('\t\tMAP g1 TO d1.r2;\n', ''));
  const d = PF.validate(ast);
  const { svg } = R.renderProject(ast, { diagnostics: d });
  assert.ok(svg.includes('pj-loose'), 'app2 maps nothing');
  assert.ok(svg.includes('pj-warn'), 'its warning marks the element');
  const bad = PF.parse(CONFIG.replace('WITH slow', 'WITH ghost'));
  const out = R.renderProject(bad, { diagnostics: PF.validate(bad) }).svg;
  assert.ok(out.includes('pj-bad'));
});

test('renderer: empty and degenerate files still draw', () => {
  ['CONFIGURATION c\nEND_CONFIGURATION;', 'SYSTEM s\nEND_SYSTEM;', 'SYSTEM s\n\tAPPLICATION a\n\t\tMAP f TO nope.r;\n\tEND_APPLICATION;\nEND_SYSTEM;'].forEach((t) => {
    const { svg, w, h } = R.renderProject(PF.parse(t));
    assert.ok(svg.includes('</svg>') && w > 0 && h > 0);
  });
});

test('renderer: names are escaped', () => {
  const ast = PF.parse(CONFIG);
  ast.name = 'a<b>&';
  assert.ok(R.renderProject(ast).svg.includes('a&lt;b&gt;&amp;'));
});

console.log('\n' + passed + ' project edit and render tests passed');

// The connector between a task and its program instance is selectable; deleting it unmaps the
// program, which then runs in the background (the program itself stays).
{
  const PFl = require('../../js/project-file.js');
  const Rl = require('../../js/render/project.js');
  const El = require('../../js/editor/project-edit.js');
  const a = PFl.parse(`CONFIGURATION c\n\tRESOURCE r1 ON cpu\n\t\tTASK fast (interval := T#10ms, priority := 1);\n\t\tPROGRAM p1 WITH fast : prog_a;\n\t\tPROGRAM p2 : prog_b;\n\tEND_RESOURCE;\nEND_CONFIGURATION;`);
  const svg = Rl.renderProject(a).svg;
  assert.ok(svg.includes('data-pid="link|r1|p1"'), 'a mapped program has a selectable connector');
  assert.ok(!svg.includes('data-pid="link|r1|p2"'), 'a background program has no connector');
  assert.ok(El.resolve(a, ['link', 'r1', 'p1']), 'the link resolves to its program');
  assert.strictEqual(El.resolve(a, ['link', 'r1', 'p2']), null, 'a background program has no link');
  const res = El.remove(a, ['link', 'r1', 'p1']);
  assert.deepStrictEqual(res.path, ['prog', 'r1', 'p1'], 'the program is selected afterwards');
  const r1 = a.resources[0];
  assert.strictEqual(r1.programs.find((p) => p.name === 'p1').task, null, 'the program lost its task');
  assert.strictEqual(r1.tasks.length, 1, 'the task stays');
  assert.ok(!Rl.renderProject(a).svg.includes('data-pid="link|r1|p1"'), 'the connector is gone');
}
