'use strict';

const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const fbd = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
const fbdRenderer = require(path.join(ROOT, 'js/render/fbd.js'));
const deleteCommand = require(path.join(ROOT, 'js/editor/commands/delete.js'));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (error) {
    console.log('FAIL ' + name + '\n     ' + error.message);
    process.exitCode = 1;
  }
}

const SOURCE = `
TYPE run_state : (Stopped, Running);
END_TYPE;

TYPE limits_t : STRUCT
    low : REAL;
END_STRUCT;
END_TYPE;

FUNCTION_BLOCK DriveController
VAR_INPUT
    enable : BOOL;
    speed : REAL;
    mode : run_state;
    samples : ARRAY[0..2] of REAL;
END_VAR;
VAR_OUTPUT
    ready : BOOL;
    actual_speed : REAL;
END_VAR;
VAR_IN_OUT
    live_speed : REAL;
END_VAR;
END_FUNCTION_BLOCK;

VAR
    drive1 : DriveController;
    add1 : add_real;
    gt1 : gt_real;
    timer1 : ton;
    bool_source : BOOL;
    real_source : REAL;
    state_source : run_state;
    samples_source : ARRAY[0..2] of REAL;
    grid : ARRAY[0..2] of REAL;
    limits : limits_t;
END_VAR;

DIAGRAM main
    drive1();
    add1();
    gt1();
    timer1();
END_DIAGRAM;
`;
const ast = () => IL.parse(SOURCE);

test('typeOfReference resolves scalar variables and custom function-block pins', () => {
  const program = ast();
  assert.strictEqual(q.typeOfReference(program, 'bool_source'), 'BOOL');
  assert.strictEqual(q.typeOfReference(program, 'real_source'), 'REAL');
  assert.strictEqual(q.typeOfReference(program, 'drive1.enable'), 'BOOL');
  assert.strictEqual(q.typeOfReference(program, 'drive1.actual_speed'), 'REAL');
  assert.strictEqual(q.typeOfReference(program, 'drive1.unknown'), null);
  assert.strictEqual(q.typeOfReference(program, 'grid'), 'ARRAY[0..2] of REAL');
  assert.strictEqual(q.typeOfReference(program, 'grid[1]'), 'REAL');
  assert.strictEqual(q.typeOfReference(program, 'limits.low'), 'REAL');
});

test('custom function-block interfaces resolve automatically from another project file', () => {
  const { createIndex } = require(path.join(ROOT, 'js/type-index.js'));
  const types = createIndex(IL.parse);
  types.update('examples/helpers/pid-user.decl', `FUNCTION_BLOCK pid_user
	VAR_INPUT
		setpoint : real;
		feed_forward : real;
	END_VAR;
	VAR_OUTPUT
		signal : real;
	END_VAR;
END_FUNCTION_BLOCK;
`);
  const program = IL.parse('VAR\n\tpid1 : pid_user;\nEND_VAR;\nDIAGRAM d\n\tpid1(setpoint := x);\nEND_DIAGRAM;\n');
  const resolveType = (name) => types.resolve(name);
  assert.strictEqual(q.findType(program, 'pid_user', resolveType).name, 'pid_user');
  assert.strictEqual(q.memberOfType(program, 'pid_user', 'signal', resolveType).typeRef, 'real');
  assert.strictEqual(fbd.pinType(program, 'pid1', 'setpoint', 'i', resolveType), 'real');
  assert.strictEqual(fbd.pinType(program, 'pid1', 'signal', 'o', resolveType), 'real');
  assert.strictEqual(fbd.pinValueError(program, { b: 'pid1', p: 'setpoint' }, '1.5', resolveType), null);
  assert.strictEqual(fbd.ladderMainInput(program, 'pid1', resolveType), null);
});

test('function calls use a project FunctionDecl directly without an instance declaration', () => {
  const { createIndex } = require(path.join(ROOT, 'js/type-index.js'));
  const types = createIndex(IL.parse);
  types.update('examples/helpers/scale-value.fbd', 'VAR_INPUT\n\tx : real;\n\tgain : real;\nEND_VAR;\nRUNG body\n\tNMI x;\n\tMUL gain;\n\tNMO scale_value;\nEND_RUNG;', {
    kind: 'FUNCTION',
    name: 'scale_value',
    returnType: 'real',
  });
  const program = IL.parse('VAR_INPUT\n\ta : real;\nEND_VAR;\nDIAGRAM d\n\tscale_value(x := a, gain := 2.0, out => scaled);\nEND_DIAGRAM;\n');
  const resolveType = (name) => types.resolve(name);
  assert.strictEqual(q.findType(program, 'scale_value', resolveType).type, 'FunctionDecl');
  assert.strictEqual(q.memberOfType(program, 'scale_value', 'x', resolveType).typeRef, 'real');
  assert.strictEqual(q.memberOfType(program, 'scale_value', 'out', resolveType).typeRef, 'real');
  assert.strictEqual(fbd.pinType(program, 'scale_value', 'x', 'i', resolveType), 'real');
  assert.strictEqual(fbd.pinType(program, 'scale_value', 'out', 'o', resolveType), 'real');
  assert.strictEqual(fbd.pinType(program, 'scale_value', 'gain', 'o', resolveType), null);
  assert.strictEqual(types.resolve('scale_value').returnType, 'real');
});

test('custom function-block input/output pin types come from its declared interface', () => {
  const program = ast();
  assert.strictEqual(fbd.pinType(program, 'drive1', 'enable', 'i'), 'BOOL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'speed', 'i'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'mode', 'i'), 'run_state');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'samples', 'i'), 'ARRAY[0..2] of REAL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'ready', 'o'), 'BOOL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'actual_speed', 'o'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'live_speed', 'i'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'live_speed', 'o'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'drive1', 'ready', 'i'), null);
});

test('built-in numeric and timer pins expose their IEC data types', () => {
  const program = ast();
  assert.strictEqual(fbd.pinType(program, 'add1', 'in1', 'i'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'add1', 'out', 'o'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'gt1', 'in1', 'i'), 'REAL');
  assert.strictEqual(fbd.pinType(program, 'gt1', 'out', 'o'), 'BOOL');
  assert.strictEqual(fbd.pinType(program, 'timer1', 'IN', 'i'), 'BOOL');
  assert.strictEqual(fbd.pinType(program, 'timer1', 'PT', 'i'), 'TIME');
  assert.strictEqual(fbd.pinType(program, 'timer1', 'Q', 'o'), 'BOOL');
  const ladderSource = `VAR
 timer1 : ton;
END_VAR;
RUNG r
 timer1();
END_RUNG;`;
  assert.strictEqual(fbd.ladderMainInput(IL.parse(ladderSource), 'timer1'), 'IN');
});

test('typed pin input accepts compatible literals and variable references', () => {
  const program = ast();
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'enable' }, 'TRUE'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'enable' }, 'bool_source'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'speed' }, '250.5'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'speed' }, 'real_source'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'mode' }, 'run_state#Running'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'samples' }, 'samples_source'), null);
  assert.strictEqual(fbd.pinValueError(program, { b: 'drive1', p: 'samples' }, 'real_source') !== null, true);
  assert(fbd.pinValueError(program, { b: 'drive1', p: 'mode' }, 'run_state#Unknown'));
  assert(fbd.pinValueError(program, { b: 'drive1', p: 'enable' }, '10'));
  assert(fbd.pinValueError(program, { b: 'drive1', p: 'speed' }, 'FALSE'));
  assert(fbd.pinValueError(program, { b: 'drive1', p: 'speed' }, "'not numeric'"));
  assert.strictEqual(
    fbd.pinValueError(program, { b: 'drive1', p: 'speed' }, 'external_speed'),
    null,
    'unresolved external symbols remain editable',
  );
});

test('pin wiring rejects known incompatible types and permits compatible numeric pins', () => {
  const program = ast();
  assert(fbd.pinConnectionError(
    program,
    { b: 'drive1', p: 'ready' },
    { b: 'drive1', p: 'speed' },
  ));
  assert.strictEqual(fbd.pinConnectionError(
    program,
    { b: 'drive1', p: 'actual_speed' },
    { b: 'drive1', p: 'speed' },
  ), null);
  assert.strictEqual(fbd.pinConnectionError(
    program,
    { b: 'drive1', p: 'ready' },
    { b: 'drive1', p: 'enable' },
  ), null);
});

function control() {
  return {
    value: '',
    disabled: false,
    placeholder: '',
    title: '',
    listeners: {},
    addEventListener(event, callback) { this.listeners[event] = callback; },
    click() { if (this.listeners.click) this.listeners.click(); },
  };
}

function select() {
  let html = '';
  let value = '';
  const item = control();
  Object.defineProperty(item, 'innerHTML', {
    get: () => html,
    set: (next) => {
      html = next;
      const values = [...html.matchAll(/<option value="([^"]*)"/g)].map((match) => match[1]);
      item.options = values.map((optionValue) => ({ value: optionValue }));
      if (!values.includes(value)) value = values[0] || '';
    },
  });
  Object.defineProperty(item, 'value', {
    get: () => value,
    set: (next) => { value = String(next); },
  });
  item.options = [];
  return item;
}

test('FBD Add block lists custom FB types and creates a declared instance', () => {
  const els = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pasg: control(), fbadd: control(), del: control(),
    view: { querySelectorAll: () => [], querySelector: () => null },
  };
  let source = SOURCE;
  const sel = { line: 0, from: 0, to: 0, pin: null, clear() { this.line = this.from = this.to = 0; } };
  const notes = [];
  const ed = {
    els,
    sel,
    info() {},
    note(message) { notes.push(message); },
    tryParse() { return IL.parse(source); },
    toolbar: { sync() {} },
    selection: { pick() {} },
    rewrite(fn) {
      const program = IL.parse(source);
      if (fn(program) === false) return false;
      source = IL.print(program);
      sel.pin = null;
      return true;
    },
  };
  const commands = fbd.install(ed);
  commands.syncTypes(IL.parse(source));
  assert(els.bt.options.some((option) => option.value === 'user:DriveController'));
  els.bt.value = 'user:DriveController';
  els.bt.listeners.change();
  assert.strictEqual(els.bty.disabled, true, 'custom block type does not use a built-in numeric suffix');
  els.nm.value = '';
  els.fbadd.click();
  const program = IL.parse(source);
  const added = q.diagramsOf(program)[0].body.find((statement) => statement.type === 'FbCall' && statement.name === 'drivecontroller1');
  assert(added, 'default instance should be inserted in the current diagram');
  assert.strictEqual(q.typeOfReference(program, 'drivecontroller1.enable'), 'BOOL');
  assert.strictEqual(q.findDecl(program, 'drivecontroller1').typeRef, 'DriveController');

  sel.pin = { b: 'drivecontroller1', p: 'enable', d: 'i' };
  commands.markPin();
  assert.strictEqual(els.pinType.textContent, 'drivecontroller1.enable · BOOL · input');
  els.pv.value = 'TRUE';
  els.pset.click();
  let call = q.callNamed(IL.parse(source), 'drivecontroller1').s;
  assert.strictEqual(call.args.find((arg) => arg.name === 'enable').value, 'TRUE');

  sel.pin = { b: 'drivecontroller1', p: 'enable', d: 'i' };
  els.pv.value = '12.5';
  els.pset.click();
  assert(notes.some((message) => message.includes('expects BOOL')));
  call = q.callNamed(IL.parse(source), 'drivecontroller1').s;
  assert.strictEqual(call.args.find((arg) => arg.name === 'enable').value, 'TRUE');
});


test('shared pin editor configures ladder side inputs but leaves the rung-driven main input alone', () => {
  const ldSource = `FUNCTION_BLOCK DriveController
VAR_INPUT
    enable : BOOL;
    speed : REAL;
END_VAR;
VAR_OUTPUT
    ready : BOOL;
END_VAR;
END_FUNCTION_BLOCK;
VAR
    drive1 : DriveController;
    ready_signal : BOOL;
END_VAR;
RUNG control
    drive1();
END_RUNG;`;
  const els = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pasg: control(), fbadd: control(), del: control(),
    view: { querySelectorAll: () => [], querySelector: () => null },
  };
  let source = ldSource;
  const sel = { line: 0, from: 0, to: 0, pin: null, clear() { this.line = this.from = this.to = 0; } };
  const notes = [];
  const ed = {
    els,
    sel,
    info() {},
    note(message) { notes.push(message); },
    tryParse() { return IL.parse(source); },
    toolbar: { sync() {} },
    selection: { pick() {} },
    rewrite(fn) {
      const program = IL.parse(source);
      if (fn(program) === false) return false;
      source = IL.print(program);
      sel.pin = null;
      return true;
    },
  };
  const commands = fbd.install(ed);

  commands.clickPin('drive1', 'enable', 'i', true);
  assert.strictEqual(els.pset.disabled, true, 'the first input is driven by the ladder wire');
  assert.strictEqual(els.pclr.disabled, true);
  assert(els.pinType.textContent.includes('driven by rung'));

  commands.clickPin('drive1', 'speed', 'i', true);
  assert.strictEqual(els.pset.disabled, false, 'a side input can receive a value');
  els.pv.value = '42.5';
  els.pset.click();
  let call = q.instanceCall(IL.parse(source), 'drive1').s;
  assert.strictEqual(call.args.find((arg) => arg.name === 'speed').value, '42.5');

  commands.clickPin('drive1', 'speed', 'i', true);
  els.pv.value = 'TRUE';
  els.pset.click();
  assert(notes.some((message) => message.includes('expects REAL')));
  call = q.instanceCall(IL.parse(source), 'drive1').s;
  assert.strictEqual(call.args.find((arg) => arg.name === 'speed').value, '42.5');

  // The exact same Set value control assigns an output on a user-declared FB in ladder.
  commands.clickPin('drive1', 'ready', 'o', true);
  assert.strictEqual(els.pset.disabled, false, 'a custom FB output can be assigned');
  els.pv.value = 'ready_signal';
  els.pset.click();
  call = q.instanceCall(IL.parse(source), 'drive1').s;
  assert.deepStrictEqual(call.outputs, [{ name: 'ready', target: 'ready_signal' }]);

  commands.clickPin('drive1', 'ready', 'o', true);
  assert.strictEqual(els.pclr.disabled, false, 'Clear value is enabled for the custom output');
  els.pclr.click();
  call = q.instanceCall(IL.parse(source), 'drive1').s;
  assert.deepStrictEqual(call.outputs, [], 'Clear value removes the custom FB output assignment');
  assert.strictEqual(notes.length, 1, 'the earlier incompatible input remains the only warning');
});


test('ladder non-main pins set values and outputs and Delete selected removes either assignment', () => {
  let source = `VAR
    timer1 : tonr;
    reset_signal : BOOL;
    timer_done : BOOL;
END_VAR;
RUNG control
    XIC start;
    TONR timer1();
END_RUNG;`;
  const controlElements = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pnet: control(), pasg: control(), fbadd: control(),
    del: control(),
    view: { querySelectorAll: () => [], querySelector: () => null },
  };
  const sel = {
    line: 0, from: 0, to: 0, pin: null, output: null, input: null,
    clear() {
      this.line = this.from = this.to = 0;
      this.pin = this.output = this.input = null;
    },
  };
  const notes = [];
  const ed = {
    els: controlElements,
    sel,
    info() {},
    note(message) { notes.push(message); },
    tryParse() { return IL.parse(source); },
    source: { select() {} },
    selection: { mark(line) { sel.line = line; } },
    toolbar: { sync() {} },
    rewrite(fn) {
      const program = IL.parse(source);
      if (fn(program) === false) return false;
      source = IL.print(program);
      sel.pin = null;
      return true;
    },
    write(program) { source = IL.print(program); },
    update() {},
  };
  const commands = fbd.install(ed);
  ed.fbd = commands;
  deleteCommand.install(ed);

  commands.clickPin('timer1', 'R', 'i', true);
  assert.strictEqual(controlElements.pset.disabled, false, 'a non-main input pin is editable');
  controlElements.pv.value = 'reset_signal';
  controlElements.pset.click();
  assert.strictEqual(
    q.instanceCall(IL.parse(source), 'timer1').s.args.find((arg) => arg.name === 'R').value,
    'reset_signal',
  );
  commands.clickPin('timer1', 'R', 'i', true);
  assert.strictEqual(sel.pin.net, true, 'the selected input pin carries its direct value');
  assert.strictEqual(controlElements.del.disabled, false, 'Delete selected is enabled for the pin');
  controlElements.del.click();
  assert(!q.instanceCall(IL.parse(source), 'timer1').s.args.some((arg) => arg.name === 'R'));

  commands.clickPin('timer1', 'Q', 'o', true);
  assert.strictEqual(controlElements.pset.disabled, false, 'output pins use the same Set value control');
  controlElements.pv.value = 'timer_done';
  controlElements.pset.click();
  assert.deepStrictEqual(q.instanceCall(IL.parse(source), 'timer1').s.outputs, [
    { name: 'Q', target: 'timer_done' },
  ]);
  commands.clickPin('timer1', 'Q', 'o', true);
  assert.strictEqual(sel.pin.net, true, 'the selected output pin carries its direct assignment');
  assert.strictEqual(controlElements.del.disabled, false, 'Delete selected is enabled for the output');
  controlElements.del.click();
  assert.deepStrictEqual(q.instanceCall(IL.parse(source), 'timer1').s.outputs, []);
  assert.deepStrictEqual(notes, []);
});

test('selecting a non-main ladder pin or its continuation square selects its SCOPE text', () => {
  const ldSource = `VAR
    first_block : ctud;
END_VAR;
RUNG pin_boundary
    CTUD first_block(PV := 1);
    SCOPE first_block QD
        OTE first_down_done;
    END_SCOPE;
END_RUNG;`;
  let selected = null;
  const els = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pnet: control(), pasg: control(), fbadd: control(),
    del: control(),
    src: { focusCalls: 0, focus() { this.focusCalls++; } },
    view: {
      querySelector(selector) {
        return selector === '.nethit[data-b="first_block"][data-p="QD"][data-d="o"]'
          ? { classList: { add() {} } }
          : null;
      },
      querySelectorAll() { return []; },
    },
  };
  const sel = {
    line: 0, from: 0, to: 0, pin: null,
    clear() { this.line = this.from = this.to = 0; },
  };
  let markedLine = null;
  const ed = {
    els, sel,
    info() {},
    note(message) { throw new Error(message); },
    tryParse() { return IL.parse(ldSource); },
    source: {
      select(from, to) { selected = { from, to }; },
    },
    selection: {
      // The real selection.mark() clears the previous pin while resolving the clicked
      // source line; the ladder command must restore the exact pin selection afterwards.
      mark(line) { markedLine = line; sel.pin = null; },
    },
    toolbar: { sync() {} },
  };
  const commands = fbd.install(ed);
  const scopeText = `    SCOPE first_block QD
        OTE first_down_done;
    END_SCOPE;`;
  const scope = IL.parse(ldSource).items.find((item) => item.type === 'Rung').body[1];
  commands.showScope(scope);
  assert.strictEqual(els.del.disabled, false, 'a SCOPE selected from text can be deleted');

  commands.clickPin('first_block', 'QD', 'o', true);
  assert(selected, 'clicking the side pin selects its source SCOPE');
  assert.strictEqual(markedLine, selected.from, 'clicking the side pin marks its graphical SCOPE');
  assert.strictEqual(
    ldSource.split('\n').slice(selected.from - 1, selected.to).join('\n'),
    scopeText,
    'the pin circle selects the complete SCOPE block, including its header and END_SCOPE',
  );
  assert.strictEqual(els.src.focusCalls, 0, 'selecting a ladder pin does not move focus or a caret into the text');
  assert(sel.pin && sel.pin.b === 'first_block' && sel.pin.p === 'QD', 'the pin remains selected after source highlighting');
  assert.strictEqual(els.del.disabled, false, 'Delete selected remains enabled for the pin network');

  selected = null;
  commands.selectNetwork('first_block', 'QD', 'o');
  assert(selected, 'clicking the continuation square selects its source SCOPE');
  assert.strictEqual(
    ldSource.split('\n').slice(selected.from - 1, selected.to).join('\n'),
    scopeText,
    'the continuation square selects the same complete SCOPE block',
  );
  assert.strictEqual(els.src.focusCalls, 0, 'the continuation square also leaves the text caret alone');

  selected = null;
  commands.clickPin('first_block', 'CU', 'i', true);
  assert.strictEqual(selected, null, 'the main rung-driven pin does not select a side-pin SCOPE');
});

test('FBD Auto-arrange updates only free-layout metadata and is one layout update', () => {
  const source = `VAR
    sourceA : add_real;
    sourceB : add_real;
    targetA : add_real;
    targetB : add_real;
END_VAR;
DIAGRAM d
    sourceA(in1 := 1.0, in2 := 2.0);
    sourceB(in1 := 3.0, in2 := 4.0);
    targetB(in1 := sourceB.out, in2 := 1.0);
    targetA(in1 := sourceA.out, in2 := 1.0);
END_DIAGRAM;`;
  const originalSource = source;
  const els = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pnet: control(), pasg: control(), fbadd: control(),
    fbdLayoutMode: control(), fbdAutoArrange: control(), fbdRouteReset: control(),
    view: { querySelectorAll: () => [], querySelector: () => null },
  };
  const sel = { line: 0, from: 0, to: 0, pin: null, clear() { this.line = this.from = this.to = 0; } };
  const messages = [];
  let sourceSyncs = 0;
  let updates = 0;
  const ed = {
    els, sel,
    info(message) { messages.push(message); },
    note(message) { messages.push(message); },
    tryParse() { return IL.parse(source); },
    toolbar: { sync() {} },
    selection: { pick() {} },
    onLayoutUpdate() { sourceSyncs++; },
    update() { updates++; },
  };
  const commands = fbd.install(ed);
  commands.setLayoutDocument({ diagrams: { d: {
    layout: 'free',
    blocks: { sourceA: { x: 900, y: 300 }, sourceB: { x: 500, y: 600 },
      targetA: { x: 300, y: 500 }, targetB: { x: 700, y: 100 } },
    wires: { 'sourceA.out->targetA.in1': { bends: [{ x: 550, y: 440 }] } },
  } } });
  assert.strictEqual(els.fbdAutoArrange.disabled, false, 'button is available for a free diagram');
  els.fbdAutoArrange.click();

  const meta = commands.getLayoutDocument().diagrams.d;
  const expected = fbdRenderer.autoArrangeFbd(IL.parse(source).items.find((item) => item.type === 'Diagram'), {
    sourceA: 'add_real', sourceB: 'add_real', targetA: 'add_real', targetB: 'add_real',
  });
  assert.deepStrictEqual(meta.blocks, expected.positions, 'the optimized block positions are applied');
  assert.deepStrictEqual(meta.wires, {}, 'manual bends are reset so all wires can be optimized again');
  assert.strictEqual(source, originalSource, 'the FBD source remains untouched');
  assert.strictEqual(sourceSyncs, 1, 'the sidecar is synchronized once');
  assert.strictEqual(updates, 1, 'the action creates one combined undoable layout update');
  assert(messages.some((message) => message.includes('Undo restores the previous layout')));
});

test('Clear pin network removes every SCOPE of a ladder pin (and a direct value), nothing else', () => {
  const ldSource = `VAR
    part_in : bool;
    part_out : bool;
    manual_unload : bool;
    reset_pb : bool;
    bay_full : bool;
    bay : ctud;
END_VAR;
RUNG bay_counter
    XIC part_in;
    CTUD bay(PV := 10);
    SCOPE bay CD
        XIC part_out;
    END_SCOPE;
    SCOPE bay CD
        XIC manual_unload;
    END_SCOPE;
    SCOPE bay R
        XIC reset_pb;
    END_SCOPE;
    SCOPE bay QU
        OTE bay_full;
    END_SCOPE;
END_RUNG;`;
  const els = {
    bt: select(), bty: select(), nm: control(), pv: control(), pinType: control(),
    pset: control(), pclr: control(), pnet: control(), pasg: control(), fbadd: control(),
    del: control(),
    view: { querySelectorAll: () => [], querySelector: () => null },
  };
  let source = ldSource;
  const sel = { line: 0, from: 0, to: 0, pin: null, clear() { this.line = this.from = this.to = 0; } };
  const notes = [];
  const ed = {
    els,
    sel,
    info() {},
    note(message) { notes.push(message); },
    tryParse() { return IL.parse(source); },
    toolbar: { sync() {} },
    selection: { pick() {} },
    rewrite(fn) {
      const program = IL.parse(source);
      if (fn(program) === false) return false;
      source = IL.print(program);
      sel.pin = null;
      return true;
    },
  };
  const commands = fbd.install(ed);
  const scopesOf = (pin) =>
    q.flat(IL.parse(source)).filter((e) => e.type === 'Scope' && e.pin === pin).length;

  // The pin the rung wire runs through has no network of its own.
  commands.clickPin('bay', 'CU', 'i', true);
  assert.strictEqual(els.pnet.disabled, true, 'the rung-driven main input has no pin network');

  // Clicking the square of CD selects the pin and its whole network; Delete (or the button) removes it.
  commands.selectNetwork('bay', 'CD', 'i');
  assert.strictEqual(sel.pin.net, true, 'the network is selected');
  assert.strictEqual(els.del.disabled, false, 'Delete selected is available for a selected network');
  assert.strictEqual(els.pnet.disabled, false);
  els.pnet.click();
  assert.strictEqual(scopesOf('CD'), 0, 'both SCOPEs of CD are gone');
  assert.strictEqual(scopesOf('R'), 1, 'other pins are untouched');
  assert.strictEqual(scopesOf('QU'), 1);
  assert(/CTUD bay\(PV := 10\)/.test(source), 'the block call and its other values stay');

  // A directly assigned value counts as part of the pin's network.
  commands.clickPin('bay', 'PV', 'i', true);
  assert.strictEqual(els.pnet.disabled, false, 'a direct value can be cleared with the network');
  els.pnet.click();
  assert(!/PV :=/.test(source), 'the direct PV value was removed');

  // Output pins: the coils that read them are the network.
  commands.selectNetwork('bay', 'QU', 'o');
  assert.strictEqual(els.pnet.disabled, false);
  els.pnet.click();
  assert.strictEqual(scopesOf('QU'), 0);

  // A pin with nothing attached has nothing to clear.
  commands.clickPin('bay', 'LD', 'i', true);
  assert.strictEqual(els.pnet.disabled, true);
  assert.strictEqual(scopesOf('R'), 1);
});

console.log(`\n${passed} FBD pin tests passed`);
