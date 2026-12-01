// Checks for the editor's DOM-free modules: validation, history, AST queries and AST edits.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const validation = require(path.join(ROOT, 'js/editor/validation.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const edit = require(path.join(ROOT, 'js/editor/ast-edit.js'));
const sfcCommands = require(path.join(ROOT, 'js/editor/commands/sfc.js'));
const renameCommands = require(path.join(ROOT, 'js/editor/commands/rename.js'));
const moveCommands = require(path.join(ROOT, 'js/editor/commands/move.js'));
const toolbarState = require(path.join(ROOT, 'js/editor/toolbar-state.js'));
const { createHistory } = require(path.join(ROOT, 'js/editor/history.js'));
const { SAMPLE } = require(path.join(ROOT, 'js/sample.js'));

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

// Steps and joins live in CHART blocks; `nodesOf` lists those of every chart in a program.
const nodesOf = (ast) =>
  ast.items.filter((item) => item.type === 'Chart').reduce((all, c) => all.concat(c.body), []);

const parse = (text) => IL.parse(text);
const roundTrip = (ast) => IL.print(ast);

const SFC = `CHART demo_chart
\tINITIAL STEP a
\t\tACTION NOW
\t\t\tFOR m1;
\t\tEND_ACTION;
\t\tTRANSITION TO b WHEN go;
\tEND_STEP;

\tSTEP b
\t\tTRANSITION TO c WHEN a.T >= T#2s;
\tEND_STEP;

\tSTEP c
\tEND_STEP;
END_CHART;
`;

const FBD = `VAR
\tsum1 : add_real;
\tlim1 : limit_real;
END_VAR;

DIAGRAM d
\tsum1(in1 := x, in2 := y);
\tlim1(in := sum1.out, out => out);
END_DIAGRAM;
`;

const LD = `RUNG r
\tBRANCH
\t\tXIC a;
\tEND_BRANCH;
\tBRANCH
\t\tXIC b;
\tEND_BRANCH;
\tOTE c;
END_RUNG;
`;

test('the sample program parses and prints back unchanged', () => {
  assert.strictEqual(roundTrip(parse(SAMPLE)), SAMPLE);
});

// ---------- validation ----------

test('validation: identifiers and references', () => {
  assert(validation.IDENT.test('step_1'));
  assert(!validation.IDENT.test('1step'));
  assert(!validation.IDENT.test('a.b'));
  assert(validation.REF.test('data[i]'));
  assert(validation.REF.test('pid1.signal'));
  assert(validation.REF.test('grid[row, column]'));
  assert(validation.REF.test('plant.sensors[0].value'));
  assert(validation.REF.test('plant.channels[1].readings[2]'));
  assert(validation.REF.test('grid[0, -1]'));
  assert(!validation.REF.test('bad name'));
});

test('validation: times and pin values', () => {
  assert(validation.TIME.test('T#1m30s'));
  assert(!validation.TIME.test('5s'));
  assert.strictEqual(validation.normalizeTime(' 5s '), 'T#5s');
  assert.strictEqual(validation.normalizeTime('T#5s'), 'T#5s');
  ['3.5', '-2', 'T#5s', 'speed', 'blk.out', 'arr[i]'].forEach((v) =>
    assert(validation.PIN_VALUE.test(v), v),
  );
  ["'ready'", "'Pump $'A'", '"温度"', "''", 'TRUE', 'FALSE', 'grid[row, column]'].forEach((v) =>
    assert(validation.PIN_VALUE.test(v), v),
  );
  assert(validation.PIN_VALUE.test('"Euro $20AC"'));
  assert(validation.PIN_VALUE.test('motor_state#Running'));
  assert(!validation.PIN_VALUE.test('"wrong width $41"'));
  ['3.5 ??', '', '1a'].forEach((v) => assert(!validation.PIN_VALUE.test(v), v));
  assert(!validation.PIN_VALUE.test("'unterminated"));
  assert(!validation.PIN_VALUE.test("'bad $Q escape'"));
});

test('validation: transition conditions', () => {
  assert.strictEqual(validation.conditionError('go'), null);
  assert.strictEqual(validation.conditionError('a.T >= T#2s'), null);
  assert(validation.conditionError(''));
  assert(validation.conditionError('a; b'));
});

test('SFC graphical action controls add and update FOR assignment values', () => {
  function control() {
    return {
      value: '',
      disabled: false,
      listeners: {},
      children: [],
      ownerDocument: { createElement: () => ({}) },
      addEventListener(name, fn) {
        this.listeners[name] = fn;
      },
      appendChild(node) {
        this.children.push(node);
      },
      click() {
        this.listeners.click();
      },
    };
  }
  const ids = [
    'sq', 'sto', 'nm', 'sc', 'sfcActionValue', 'sfcActionTargets', 'aact', 'uact',
    'asb', 'sinit', 'atr', 'utr', 'sfcAddFork', 'sfcForkTargets', 'sfcJoinSources',
    'sfcJoinTargets', 'sfcAddJoin', 'sfcUpdateJoin',
  ];
  const els = Object.fromEntries(ids.map((id) => [id, control()]));
  ['sfcForkTargets', 'sfcJoinSources', 'sfcJoinTargets'].forEach((id) => {
    els[id].selectedValues = [];
  });
  let source = `CHART c
INITIAL STEP idle
END_STEP;
END_CHART;
`;
  const sel = { line: nodesOf(IL.parse(source))[0].line };
  let note = '';
  const ed = {
    els,
    sel,
    note: (message) => { note = message; },
    tryParse: () => IL.parse(source),
    selection: { pick: (line) => { sel.line = line; } },
    rewrite(fn) {
      const ast = IL.parse(source);
      if (fn(ast) === false) return false;
      source = IL.print(ast);
      return true;
    },
  };
  sfcCommands.install(ed);

  els.sq.value = 'NOW';
  els.nm.value = 'speed_target';
  els.sfcActionValue.value = '300.0';
  els.sfcActionTargets.value = 'motor_speed := measured_speed\ndiagnostics[slot, channel]';
  els.aact.click();
  let action = nodesOf(IL.parse(source))[0].body.find((node) => node.type === 'Action');
  assert(action, 'Add action should create an action node');
  assert.deepStrictEqual(action.targets, [
    { target: 'speed_target', value: '300.0' },
    { target: 'motor_speed', value: 'measured_speed' },
    { target: 'diagnostics[slot, channel]', value: null },
  ]);
  assert(
    source.includes('\t\t\tFOR speed_target := 300.0;\n\t\t\tFOR motor_speed := measured_speed;\n\t\t\tFOR diagnostics[slot, channel];'),
    'graphical multi-target actions must serialize as one atomic FOR statement per line',
  );
  assert(
    !source.includes('FOR speed_target := 300.0, motor_speed'),
    'graphical editing must not generate comma-combined FOR operations',
  );

  els.nm.value = 'speed_target';
  els.sfcActionTargets.value = 'motor_speed := measured_speed';
  els.sfcActionValue.value = '450.0';
  els.uact.click();
  action = nodesOf(IL.parse(source))[0].body.find((node) => node.type === 'Action');
  assert.strictEqual(action.targets[0].value, '450.0', 'Update action should update the assigned value');
  assert.deepStrictEqual(action.targets[1], { target: 'motor_speed', value: 'measured_speed' });

  els.nm.value = 'speed_target';
  els.sfcActionTargets.value = 'motor_speed := measured_speed';
  els.sfcActionValue.value = '';
  els.uact.click();
  action = nodesOf(IL.parse(source))[0].body.find((node) => node.type === 'Action');
  assert.strictEqual(action.targets[0].value, null, 'a blank value clears the := assignment');

  const scopedSource = `CHART c
INITIAL STEP ramp_up
ACTION NOW
SCOPE pid1 setpoint
FOR speed_target;
END_SCOPE;
END_ACTION;
END_STEP;
END_CHART;`;
  source = scopedSource;
  const scopedAst = IL.parse(source);
  const scopeNode = nodesOf(scopedAst)[0].body[0].scopes[0];
  sel.line = scopeNode.line;
  els.nm.value = 'speed_target';
  els.sfcActionTargets.value = '';
  els.sfcActionValue.value = '300.0';
  els.uact.click();
  const updatedScope = nodesOf(IL.parse(source))[0].body[0].scopes[0];
  assert.strictEqual(
    updatedScope.targets[0].value,
    '300.0',
    'Update action should set the value inside a selected SCOPE action',
  );

  els.nm.value = 'speed_target';
  els.sfcActionValue.value = '300 + 2';
  els.uact.click();
  assert(note.includes('one variable or literal'), 'invalid non-operand values should be rejected');
  assert.strictEqual(
    nodesOf(IL.parse(source))[0].body[0].scopes[0].targets[0].value,
    '300.0',
    'invalid values must not change the source',
  );
});

test('SFC toolbar loads selected fork, join and multi-target action details', () => {
  const source = `CHART c
INITIAL STEP source
TRANSITION TO (branch_a, branch_b) WHEN start;
END_STEP;
STEP branch_a
END_STEP;
STEP branch_b
END_STEP;
STEP finished
ACTION NOW
FOR speed := 300.0;
FOR motor := measured_speed;
FOR flags[slot, channel];
END_ACTION;
END_STEP;
TRANSITION FROM (branch_a, branch_b) TO finished WHEN both_ready;
END_CHART;`;
  const ast = IL.parse(source);
  const join = nodesOf(ast).find((node) => node.type === 'JoinTransition');
  const fork = nodesOf(ast).find((node) => node.type === 'Step').body[0];
  const action = nodesOf(ast).find((node) => node.type === 'Step' && node.name === 'finished').body[0];
  const button = () => ({ disabled: false });
  const multi = (values) => ({
    disabled: false,
    options: ['source', 'branch_a', 'branch_b', 'finished'].map((value) => ({
      value,
      selected: values.includes(value),
    })),
  });
  const els = {
    src: { value: source },
    rn: { value: '' }, nm: { value: '' }, sc: { value: '' }, sq: { value: '' }, sto: { value: '' },
    ren: button(), flip: button(), pr: { value: '' }, setpr: button(), rup: button(), rdown: button(),
    sinit: button(), atr: button(), aact: button(), utr: button(), uact: button(),
    sfcActionValue: { value: '', disabled: false }, sfcActionTargets: { value: '', disabled: false },
    sfcForkTargets: multi([]), sfcJoinSources: multi([]), sfcJoinTargets: multi([]),
    sfcAddFork: button(), sfcAddJoin: button(), sfcUpdateJoin: button(), mvp: button(), mvn: button(),
  };
  const sel = { line: join.line, from: 0, to: 0, rung: 0 };
  toolbarState.sync({ els, sel });
  assert.strictEqual(els.sfcUpdateJoin.disabled, false);
  assert.strictEqual(els.sc.value, 'both_ready');
  assert.deepStrictEqual(
    els.sfcJoinSources.options.filter((option) => option.selected).map((option) => option.value),
    ['branch_a', 'branch_b'],
  );
  assert.deepStrictEqual(
    els.sfcJoinTargets.options.filter((option) => option.selected).map((option) => option.value),
    ['finished'],
  );
  assert.strictEqual(els.sfcAddJoin.disabled, false);

  sel.line = fork.line;
  toolbarState.sync({ els, sel });
  assert.strictEqual(els.utr.disabled, false);
  assert.deepStrictEqual(
    els.sfcForkTargets.options.filter((option) => option.selected).map((option) => option.value),
    ['branch_a', 'branch_b'],
  );
  assert.strictEqual(els.sfcAddFork.disabled, false);

  sel.line = action.line;
  toolbarState.sync({ els, sel });
  assert.strictEqual(els.nm.value, 'speed');
  assert.strictEqual(els.sfcActionValue.value, '300.0');
  assert.strictEqual(els.sfcActionTargets.value, 'motor := measured_speed\nflags[slot, channel]');
});

test('SFC graphical controls add and update fork transitions and synchronising joins', () => {
  function control() {
    return {
      value: '',
      disabled: false,
      selectedValues: [],
      listeners: {},
      children: [],
      ownerDocument: { createElement: () => ({}) },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      appendChild(node) { this.children.push(node); },
      click() { if (this.listeners.click) this.listeners.click(); },
      change() { if (this.listeners.change) this.listeners.change(); },
    };
  }
  const ids = [
    'sq', 'sto', 'nm', 'sc', 'sfcActionValue', 'sfcActionTargets', 'aact', 'uact',
    'asb', 'sinit', 'atr', 'utr', 'sfcAddFork', 'sfcForkTargets', 'sfcJoinSources',
    'sfcJoinTargets', 'sfcAddJoin', 'sfcUpdateJoin',
  ];
  const els = Object.fromEntries(ids.map((id) => [id, control()]));
  let source = `CHART c
INITIAL STEP S1
END_STEP;
STEP S2
END_STEP;
STEP S3
END_STEP;
STEP S4
END_STEP;
END_CHART;`;
  let selectedLine = nodesOf(IL.parse(source)).find((node) => node.type === 'Step').line;
  let note = '';
  const ed = {
    els,
    sel: { get line() { return selectedLine; }, set line(v) { selectedLine = v; } },
    note(message) { note = message; },
    tryParse() { return IL.parse(source); },
    selection: { pick(line) { selectedLine = line; } },
    toolbar: { sync() {} },
    rewrite(fn) {
      const ast = IL.parse(source);
      if (fn(ast) === false) return false;
      source = IL.print(ast);
      return true;
    },
  };
  sfcCommands.install(ed);

  els.sc.value = 'fork_ready';
  els.sfcForkTargets.selectedValues = ['S2', 'S3'];
  els.sfcForkTargets.change();
  assert.strictEqual(els.sfcAddFork.disabled, false, 'two selected targets enable Add fork');
  els.sfcAddFork.click();
  let ast = IL.parse(source);
  let fork = nodesOf(ast).find((node) => node.type === 'Step').body.find((node) => node.type === 'Transition');
  assert.deepStrictEqual(fork.to, ['S2', 'S3']);
  assert.strictEqual(fork.cond, 'fork_ready');

  els.sfcForkTargets.selectedValues = ['S3', 'S4'];
  els.sc.value = 'fork_changed';
  els.utr.click();
  ast = IL.parse(source);
  fork = nodesOf(ast).find((node) => node.type === 'Step').body.find((node) => node.type === 'Transition');
  assert.deepStrictEqual(fork.to, ['S3', 'S4']);
  assert.strictEqual(fork.cond, 'fork_changed');

  els.sfcJoinSources.selectedValues = ['S2', 'S3'];
  els.sfcJoinTargets.selectedValues = ['S4'];
  els.sfcJoinSources.change();
  assert.strictEqual(els.sfcAddJoin.disabled, false, 'two sources and a target enable Add sync join');
  els.sc.value = 'both_finished';
  els.sfcAddJoin.click();
  ast = IL.parse(source);
  let join = nodesOf(ast).find((node) => node.type === 'JoinTransition');
  assert.deepStrictEqual(join.from, ['S2', 'S3']);
  assert.deepStrictEqual(join.to, ['S4']);
  assert.strictEqual(join.cond, 'both_finished');

  els.sfcJoinSources.selectedValues = ['S3', 'S4'];
  els.sfcJoinTargets.selectedValues = ['S1', 'S2'];
  els.sc.value = 'alternate_sync';
  els.sfcUpdateJoin.click();
  ast = IL.parse(source);
  join = nodesOf(ast).find((node) => node.type === 'JoinTransition');
  assert.deepStrictEqual(join.from, ['S3', 'S4']);
  assert.deepStrictEqual(join.to, ['S1', 'S2']);
  assert.strictEqual(join.cond, 'alternate_sync');

  els.sfcJoinSources.selectedValues = ['S2'];
  els.sfcUpdateJoin.click();
  assert(note.includes('at least 2'), 'a synchronising join must retain at least two source steps');
  assert.deepStrictEqual(nodesOf(IL.parse(source)).find((node) => node.type === 'JoinTransition').from, ['S3', 'S4']);
});

// ---------- history ----------

test('history: undo, redo and dropping the redo branch', () => {
  const h = createHistory();
  ['a', 'b', 'c'].forEach((t) => h.push(t));
  h.push('c'); // same as current: ignored
  assert(h.canUndo() && !h.canRedo());
  assert.strictEqual(h.go(-1), 'b');
  assert.strictEqual(h.go(-1), 'a');
  assert.strictEqual(h.go(-1), null, 'cannot go before the first entry');
  assert.strictEqual(h.go(1), 'b');
  h.push('x');
  assert(!h.canRedo(), 'a new entry drops what could be redone');
  assert.strictEqual(h.go(-1), 'b');
});

test('history: layout-only edits share undo and redo with source history', () => {
  const h = createHistory();
  const initialLayout = '{\"diagrams\":{\"d\":{\"wires\":{}}}}';
  const bentLayout = '{\"diagrams\":{\"d\":{\"wires\":{\"a.out->b.in\":{\"bends\":[{\"x\":120,\"y\":80}]}}}}}';
  h.reset('program', initialLayout);
  h.pushState('program', bentLayout);
  assert(h.canUndo(), 'a layout-only change creates an undo step');
  assert.deepStrictEqual(h.goState(-1), { text: 'program', layout: initialLayout });
  assert(h.canRedo());
  assert.deepStrictEqual(h.goState(1), { text: 'program', layout: bentLayout });
});

test('history: source and layout are restored as one compound state', () => {
  const h = createHistory();
  h.reset('before', 'layout-before');
  h.pushState('after', 'layout-after');
  assert.deepStrictEqual(h.goState(-1), { text: 'before', layout: 'layout-before' });
  h.pushState('branch', 'layout-branch');
  assert(!h.canRedo(), 'a new combined state drops the redo branch');
  assert.deepStrictEqual(h.goState(-1), { text: 'before', layout: 'layout-before' });
});

test('history: keeps only the last `limit` entries', () => {
  const h = createHistory(3);
  ['a', 'b', 'c', 'd'].forEach((t) => h.push(t));
  assert.strictEqual(h.go(-1), 'c');
  assert.strictEqual(h.go(-1), 'b');
  assert.strictEqual(h.go(-1), null, '"a" was dropped');
});

test('history: an empty text is a valid entry', () => {
  const h = createHistory();
  h.push('a');
  h.push('');
  assert.strictEqual(h.go(-1), 'a');
  assert.strictEqual(h.go(1), '');
});

test('history: reset clears previous document entries and seeds the next file', () => {
  const h = createHistory();
  h.push('old');
  h.push('old edit');
  h.reset('new file');
  assert.strictEqual(h.canUndo(), false);
  assert.strictEqual(h.canRedo(), false);
  h.push('new edit');
  assert.strictEqual(h.go(-1), 'new file');
});

// ---------- queries ----------

test('queries: sfcAt finds steps, transitions, actions', () => {
  const ast = parse(SFC);
  const line = (re) => SFC.split('\n').findIndex((l) => re.test(l)) + 1;
  assert.strictEqual(q.sfcAt(ast, line(/INITIAL STEP a/)).k, 'step');
  assert.strictEqual(q.sfcAt(ast, line(/TRANSITION TO b/)).k, 'tr');
  assert.strictEqual(q.sfcAt(ast, line(/ACTION NOW/)).k, 'act');
  assert.strictEqual(q.sfcAt(ast, 999), null);
  assert.strictEqual(q.stepNode(ast, line(/STEP c/)).name, 'c');
});

test('queries: sfcOrder lists every node once, stably', () => {
  const ast = parse(SFC);
  const order = q.sfcOrder(ast);
  assert.strictEqual(order.length, 1 + 3 + 3); // the chart + 3 steps + action + 2 transitions
  assert.deepStrictEqual(order.map((n) => n.type).slice(0, 5), [
    'Chart',
    'Step',
    'Action',
    'Transition',
    'Step',
  ]);
});

test('queries: flat, find and findBranch on a ladder rung', () => {
  const ast = parse(LD);
  assert.deepStrictEqual(
    q.flat(ast).map((e) => e.type),
    ['BranchGroup', 'Contact', 'Contact', 'Coil'],
  );
  const hit = q.find(q.rungsOf(ast)[0].body, (e) => e.operand === 'b');
  assert.strictEqual(hit.list[hit.i].operand, 'b');
  const group = q.flat(ast)[0];
  const second = group.branches[1];
  const br = q.findBranch(ast, second.line, second.endLine);
  assert.strictEqual(br.k, 1);
  assert.strictEqual(br.group, group);
});

test('queries: declarations and diagram lookups', () => {
  const ast = parse(FBD);
  assert(q.isDeclared(ast, 'sum1'));
  assert(!q.isDeclared(ast, 'nope'));
  assert.strictEqual(q.findDecl(ast, 'lim1').typeRef, 'limit_real');
  assert.strictEqual(q.callNamed(ast, 'sum1').s.type, 'FbCall');
  assert.strictEqual(q.callNamed(ast, 'out'), null);
  assert.strictEqual(q.nameOf(q.callNamed(ast, 'lim1').s), 'lim1');
});

// ---------- edits ----------

test('edits: removeFbdStatement removes a block with its wires and declaration', () => {
  const ast = parse(FBD);
  const call = q.callNamed(ast, 'sum1').s;
  assert(edit.removeFbdStatement(ast, call.line));
  const text = roundTrip(ast);
  assert(!/sum1/.test(text), 'no trace of the block is left:\n' + text);
  assert(/lim1\(out => out\);/.test(text), 'the wire into lim1 is gone, its output stays');
  assert(!edit.removeFbdStatement(ast, 999));
});

test('edits: removeFbdOutput removes one pin => variable from its call, not the block', () => {
  const ast = parse(FBD);
  const call = q.callNamed(ast, 'lim1').s;
  assert(!edit.removeFbdOutput(ast, call.line, 'out', 'other'));
  assert(!edit.removeFbdOutput(ast, call.line, 'in', 'out'));
  assert(edit.removeFbdOutput(ast, call.line, 'out', 'out'));
  const text = roundTrip(ast);
  assert(/lim1\(in := sum1\.out\);/.test(text), text);
  assert(!/=>/.test(text), text);
});

test('edits: removeFbdInput removes one pin := value from its call, not the block', () => {
  const ast = parse(FBD);
  const call = q.callNamed(ast, 'lim1').s;
  assert(!edit.removeFbdInput(ast, call.line, 'nope'));
  assert(!edit.removeFbdInput(ast, 999, 'in'));
  assert(edit.removeFbdInput(ast, call.line, 'in'));
  const text = roundTrip(ast);
  assert(/lim1\(out => out\);/.test(text), text);
});

test('edits: removeSfcNode on a step removes the transitions that lead to it', () => {
  const ast = parse(SFC);
  const b = q.stepsOf(ast)[1];
  assert(edit.removeSfcNode(ast, b.line));
  const text = roundTrip(ast);
  assert(!/STEP b/.test(text) && !/TO b/.test(text), text);
});

test('graphical Delete removes a selected SFC synchronising join but preserves its steps', () => {
  let source = `CHART c
INITIAL STEP left_done
END_STEP;
STEP right_done
END_STEP;
STEP production
END_STEP;
TRANSITION FROM (left_done, right_done) TO production WHEN both_ready;
END_CHART;`;
  const ast = parse(source);
  const join = nodesOf(ast).find((node) => node.type === 'JoinTransition');
  const handlers = {};
  const sel = { line: join.line, from: 0, to: 0, rung: 0 };
  const els = {
    src: { value: source },
    del: { addEventListener: (event, handler) => (handlers[event] = handler) },
  };
  const ed = {
    els,
    sel,
    write(nextAst) { source = IL.print(nextAst); },
    update() {},
  };
  require(path.join(ROOT, 'js/editor/commands/delete.js')).install(ed);
  handlers.click();
  const after = IL.parse(source);
  assert.strictEqual(nodesOf(after).filter((node) => node.type === 'JoinTransition').length, 0);
  assert.deepStrictEqual(q.stepsOf(after).map((step) => step.name), [
    'left_done', 'right_done', 'production',
  ]);
});

test('edits: removing the initial step makes the next one initial', () => {
  const ast = parse(SFC);
  edit.removeSfcNode(ast, q.stepsOf(ast)[0].line);
  assert(q.stepsOf(ast)[0].initial);
});

test('edits: renameStep updates transitions and step.T references', () => {
  const ast = parse(SFC);
  edit.renameStep(ast, q.stepsOf(ast)[0], 'start');
  const text = roundTrip(ast);
  assert(/INITIAL STEP start/.test(text));
  assert(/WHEN start\.T >= T#2s/.test(text), text);
});

test('edits: renameAll renames operands, instances and declarations', () => {
  const ast = parse(FBD);
  edit.renameAll(ast, 'sum1', 'adder');
  const text = roundTrip(ast);
  assert(
    /adder : add_real/.test(text) && /adder\(in1/.test(text) && /in := adder\.out/.test(text),
    text,
  );
  assert(!/sum1/.test(text));
});

test('edits: removeVariable deletes its declaration, input uses and output assignments', () => {
  const ast = parse(`VAR_INPUT
  start : BOOL;
END_VAR;
VAR_OUTPUT
  result : BOOL;
END_VAR;
VAR
  and1 : and;
END_VAR;
DIAGRAM d
  and1(in1 := start, in2 := TRUE, out => result);
END_DIAGRAM;
`);
  assert(edit.removeVariable(ast, 'start'));
  assert(edit.removeVariable(ast, 'result'));
  const text = roundTrip(ast);
  assert(!/start/.test(text));
  assert(!/result/.test(text));
  assert(/and1\(in2 := TRUE\)/.test(text));
  assert(!edit.removeVariable(ast, 'missing'));
});

test('edits: setArg adds then replaces an argument', () => {
  const ast = parse(FBD);
  const call = q.callNamed(ast, 'sum1').s;
  edit.setArg(call, 'in1', '5');
  edit.setArg(call, 'extra', '1');
  assert.deepStrictEqual(
    call.args.map((a) => a.name + '=' + a.value),
    ['in1=5', 'in2=y', 'extra=1'],
  );
});

test('edits: declareVar uses the first VAR block, or creates one', () => {
  const ast = parse(FBD);
  edit.declareVar(ast, 't1', 'ton', 'T#1s');
  assert.strictEqual(q.findDecl(ast, 't1').typeRef, 'ton');
  assert.strictEqual(ast.items.filter((i) => i.type === 'VarBlock').length, 1);
  const bare = parse(LD);
  edit.declareVar(bare, 'x', 'bool', null);
  assert.strictEqual(bare.items[0].type, 'VarBlock');
  assert(/VAR\n\tx : bool;\nEND_VAR;/.test(roundTrip(bare)));
});

test('edits: removeLine and removeRange on a ladder rung', () => {
  const ast = parse(LD);
  const rung = q.rungsOf(ast)[0];
  const coil = q.flat(ast).filter((e) => e.type === 'Coil')[0];
  assert(edit.removeLine(rung.body, coil.line));
  assert(!/OTE/.test(roundTrip(ast)));
  const second = rung.body[0].branches[1];
  assert(edit.removeRange(rung.body, second.line, second.endLine));
  assert.strictEqual(rung.body[0].branches.length, 1);
  const first = rung.body[0].branches[0];
  assert(edit.removeRange(rung.body, first.line, first.endLine));
  assert.strictEqual(rung.body.length, 0, 'an emptied group is removed too');
});

test('deleting a JOIN removes only its label and preserves every branch', () => {
  const ast = parse(`RUNG r
  BRANCH
    XIC a;
  END_BRANCH;
  BRANCH
    XIC b;
  END_BRANCH;
  JOIN ADD;
END_RUNG;`);
  const rung = q.rungsOf(ast)[0];
  const group = rung.body[0];
  const joinLine = group.join.line;
  assert(edit.removeLine(rung.body, joinLine));
  assert.strictEqual(group.join, null);
  assert.strictEqual(group.branches.length, 2);
  const printed = roundTrip(ast);
  assert(!printed.includes('JOIN ADD'));
  assert.doesNotThrow(() => parse(printed));
});

test('graphical Delete removes a selected JOIN without deleting its branch group', () => {
  const source = `RUNG r
  BRANCH
    XIC a;
  END_BRANCH;
  BRANCH
    XIC b;
  END_BRANCH;
  JOIN OR;
END_RUNG;`;
  const onClick = {};
  const els = {
    src: { value: source },
    del: { addEventListener: (event, handler) => (onClick[event] = handler) },
  };
  const ast = parse(source);
  const group = q.rungsOf(ast)[0].body[0];
  const sel = { line: group.join.line, from: 0, to: 0, rung: 0 };
  const ed = {
    els,
    sel,
    write: (next) => (els.src.value = roundTrip(next)),
    update: () => {},
  };
  require(path.join(ROOT, 'js/editor/commands/delete.js')).install(ed);
  onClick.click();

  const result = q.rungsOf(parse(els.src.value))[0].body[0];
  assert.strictEqual(result.type, 'BranchGroup');
  assert.strictEqual(result.join, null);
  assert.strictEqual(result.branches.length, 2);
  assert.strictEqual(sel.line, 0);
});

test('JOIN deletion works for a nested branch group too', () => {
  const ast = parse(`RUNG r
  BRANCH
    BRANCH
      XIC a;
    END_BRANCH;
    BRANCH
      XIC b;
    END_BRANCH;
    JOIN OR;
  END_BRANCH;
  BRANCH
    XIC c;
  END_BRANCH;
END_RUNG;`);
  const outer = q.rungsOf(ast)[0].body[0];
  const inner = outer.branches[0].body[0];
  assert(edit.removeLine(q.rungsOf(ast)[0].body, inner.join.line));
  assert.strictEqual(inner.join, null);
  assert.strictEqual(outer.branches.length, 2);
  assert.doesNotThrow(() => parse(roundTrip(ast)));
});

test('branchGroupForSelection resolves a JOIN, branch frame and contained instruction', () => {
  const ast = parse(`RUNG r
  BRANCH
    XIC a;
  END_BRANCH;
  BRANCH
    XIC b;
  END_BRANCH;
  JOIN OR;
END_RUNG;`);
  const group = q.rungsOf(ast)[0].body[0];
  assert.strictEqual(q.branchGroupForSelection(ast, { line: group.line }), group);
  assert.strictEqual(q.branchGroupForSelection(ast, { line: group.join.line }), group);
  assert.strictEqual(
    q.branchGroupForSelection(ast, {
      from: group.branches[0].line,
      to: group.branches[0].endLine,
    }),
    group,
  );
  assert.strictEqual(
    q.branchGroupForSelection(ast, { line: group.branches[1].body[0].line }),
    group,
  );
  assert.strictEqual(q.branchGroupForSelection(ast, { line: 999 }), null);
});

test('deleting a ladder function block also deletes all of its attached SCOPEs', () => {
  const source = `VAR
	first_block : ctud;
	middle_block : ctud;
	last_block : ctud;
END_VAR;

RUNG block_pin_boundaries
	CTUD first_block();
	SCOPE first_block CD
		XIC first_count_down;
	END_SCOPE;
	SCOPE first_block QD
		OTE first_down_done;
	END_SCOPE;
	CTUD middle_block();
	SCOPE middle_block CD
		XIC middle_count_down;
	END_SCOPE;
	SCOPE middle_block QD
		OTE middle_down_done;
	END_SCOPE;
	CTUD last_block();
	SCOPE last_block CD
		XIC last_count_down;
	END_SCOPE;
	SCOPE last_block QD
		OTE last_down_done;
	END_SCOPE;
END_RUNG;
`;

  ['first_block', 'middle_block', 'last_block'].forEach((name) => {
    const ast = parse(source);
    const rung = q.rungsOf(ast)[0];
    const call = rung.body.find((node) => node.instance === name);
    assert(call, 'found ' + name);

    assert(edit.removeLine(rung.body, call.line), 'removed ' + name);
    assert(
      !rung.body.some((node) => node.type === 'Scope' && node.instance === name),
      'all SCOPEs for ' + name + ' are removed',
    );
    assert(!rung.body.some((node) => node.instance === name), 'the call is removed');

    ['first_block', 'middle_block', 'last_block']
      .filter((other) => other !== name)
      .forEach((other) => {
        assert(rung.body.some((node) => node.instance === other), other + ' remains');
        assert(
          rung.body.some((node) => node.type === 'Scope' && node.instance === other),
          other + ' scopes remain',
        );
      });

    assert.doesNotThrow(() => parse(roundTrip(ast)), 'the edited source stays parseable');
  });
});

test('deleting a called function block also removes its SCOPEs inside a branch', () => {
  const ast = parse(
    'VAR f : custom_fb; END_VAR;\n' +
      'RUNG nested\n' +
      '\tBRANCH\n' +
      '\t\tf();\n' +
      '\t\tSCOPE f ready\n' +
      '\t\t\tOTE ready_out;\n' +
      '\t\tEND_SCOPE;\n' +
      '\tEND_BRANCH;\n' +
      'END_RUNG;\n',
  );
  const branch = q.rungsOf(ast)[0].body[0].branches[0].body;
  const call = branch.find((node) => node.type === 'FbCall');
  assert(edit.removeLine(q.rungsOf(ast)[0].body, call.line));
  assert.deepStrictEqual(branch, [], 'the block and its attached SCOPE are both gone');
  assert.doesNotThrow(() => parse(roundTrip(ast)));
});

test('graphical Delete removes the selected block and its attached SCOPEs', () => {
  const source =
    'VAR c : ctud; END_VAR;\n' +
    'RUNG graphical_delete\n' +
    '\tCTUD c();\n' +
    '\tSCOPE c CD\n' +
    '\t\tXIC clear;\n' +
    '\tEND_SCOPE;\n' +
    '\tSCOPE c QD\n' +
    '\t\tOTE done;\n' +
    '\tEND_SCOPE;\n' +
    'END_RUNG;\n';
  const onClick = {};
  const els = {
    src: { value: source },
    del: { addEventListener: (event, handler) => (onClick[event] = handler) },
  };
  const sel = { line: parse(source).items[1].body[0].line, from: 0, to: 0, rung: 0 };
  const ed = {
    els,
    sel,
    write: (ast) => (els.src.value = roundTrip(ast)),
    update: () => {},
  };
  require(path.join(ROOT, 'js/editor/commands/delete.js')).install(ed);
  onClick.click();

  const result = parse(els.src.value);
  assert.deepStrictEqual(q.rungsOf(result)[0].body, [], 'block and scopes are deleted');
  assert.strictEqual(sel.line, 0, 'selection is cleared');
});

// ---------- ladder toolbar: IEC contacts and coils ----------

const ladderCmds = require(path.join(ROOT, 'js/editor/commands/ladder.js'));

test('toolbar buttons build the matching IEC contact or coil', () => {
  ['XIC', 'XIO', 'XIP', 'XIN'].forEach((op) =>
    assert.deepStrictEqual(ladderCmds.buildNode(op, 'a', null), {
      type: 'Contact',
      op,
      operand: 'a',
    }),
  );
  ['OTE', 'OTD', 'OTL', 'OTU', 'OTP', 'OTN'].forEach((op) =>
    assert.deepStrictEqual(ladderCmds.buildNode(op, 'x', null), {
      type: 'Coil',
      op,
      operand: 'x',
    }),
  );
  assert.deepStrictEqual(ladderCmds.buildNode('NMI', 'numeric_in', null), {
    type: 'NumberIn',
    op: 'NMI',
    operand: 'numeric_in',
  });
  assert.deepStrictEqual(ladderCmds.buildNode('NMO', 'numeric_out', null), {
    type: 'NumberOut',
    op: 'NMO',
    operand: 'numeric_out',
  });
  ['RISING', 'FALLING'].forEach((op) =>
    assert.deepStrictEqual(ladderCmds.buildNode(op, 'previous_value', null), {
      type: 'Edge',
      op,
      operand: 'previous_value',
    }),
  );
  ['ADD', 'SUB', 'MUL', 'DIV'].forEach((op) =>
    assert.deepStrictEqual(ladderCmds.buildNode(op, 'offset', null), {
      type: 'Math',
      op,
      operand: 'offset',
    }),
  );
  ['EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ'].forEach((op) =>
    assert.deepStrictEqual(ladderCmds.buildNode(op, 'limit', null), {
      type: 'Compare',
      op,
      operand: 'limit',
    }),
  );
  assert.deepStrictEqual(ladderCmds.buildNode('RES', 'timer1', null), {
    type: 'Reset',
    op: 'RES',
    operand: 'timer1',
  });
  assert.deepStrictEqual(ladderCmds.buildNode('MOV', '42', null), {
    type: 'Move',
    op: 'MOV',
    operand: '42',
  });
});

test('adding a user-defined function block declares and inserts a selectable rung instance', () => {
  const source = `FUNCTION_BLOCK speed_controller
  VAR_INPUT
    enable : BOOL;
  END_VAR;
  VAR_OUTPUT
    ready : BOOL;
  END_VAR;
END_FUNCTION_BLOCK;
RUNG r
  XIC start;
END_RUNG;`;
  const ast = parse(source);
  const contact = q.rungsOf(ast)[0].body[0];
  const result = ladderCmds.addUserFunctionBlock(ast, { line: contact.line }, 'speed_controller', 'sc1');
  assert(!result.error, result.error);
  assert.strictEqual(result.node.type, 'FbCall');
  assert.strictEqual(result.node.name, 'sc1');
  assert.strictEqual(q.findDecl(ast, 'sc1').typeRef, 'speed_controller');
  assert.strictEqual(q.rungsOf(ast)[0].body[1], result.node, 'inserted after selected instruction');
  const reparsed = parse(roundTrip(ast));
  assert.strictEqual(q.instanceCall(reparsed, 'sc1').s.type, 'FbCall');
  assert.strictEqual(ladderCmds.addUserFunctionBlock(reparsed, {}, 'missing_type', 'sc2').error !== undefined, true);
  assert(ladderCmds.addUserFunctionBlock(reparsed, {}, 'speed_controller', 'sc1').error);
});

test('ladder toolbar lists user-defined FUNCTION_BLOCK types from the current program', () => {
  const source = `FUNCTION_BLOCK speed_controller
  VAR_INPUT
    enable : BOOL;
  END_VAR;
END_FUNCTION_BLOCK;
RUNG r
END_RUNG;`;
  const button = () => ({ disabled: false });
  const els = {
    src: { value: source },
    ldFbType: { value: '', innerHTML: '', disabled: true },
    ldFbAdd: button(),
    rn: button(),
    ren: button(),
    flip: button(),
    pr: button(),
    setpr: button(),
    rup: button(),
    rdown: button(),
    ldBranch: button(),
    ldNestBranch: button(),
    ldOutput: button(),
    ldSetJoin: button(),
    ldJoinOp: { value: 'OR' },
    sinit: button(),
    atr: button(),
    aact: button(),
    utr: button(),
    uact: button(),
    sfcActionValue: { value: '', disabled: false },
    mvp: button(),
    mvn: button(),
  };
  toolbarState.sync({ els, sel: { line: 0, from: 0, to: 0, rung: 0 } });
  assert(els.ldFbType.innerHTML.includes('value="speed_controller"'));
  assert.strictEqual(els.ldFbType.value, 'speed_controller');
  assert.strictEqual(els.ldFbType.disabled, false);
  assert.strictEqual(els.ldFbAdd.disabled, false);

  els.src.value = 'RUNG r\nEND_RUNG;';
  toolbarState.sync({ els, sel: { line: 0, from: 0, to: 0, rung: 0 } });
  assert.strictEqual(els.ldFbType.disabled, true);
  assert.strictEqual(els.ldFbAdd.disabled, true);
});

test('ladder toolbar adds edge, math, comparison, reset and move instructions', () => {
  const source = 'RUNG r\n  XIC enable;\nEND_RUNG;';
  const handlers = {};
  const input = (value = '') => ({ value, focus: () => {} });
  const els = {
    lop: { innerHTML: '', value: 'TON' },
    bar: { addEventListener: (event, fn) => (handlers.bar = fn) },
    nm: input(),
    src: input(source),
    flip: { addEventListener: (event, fn) => (handlers.flip = fn) },
    setpr: { addEventListener: (event, fn) => (handlers.setpr = fn) },
    ldSetJoin: { addEventListener: (event, fn) => (handlers.join = fn) },
    ldFbAdd: { addEventListener: (event, fn) => (handlers.fb = fn) },
    ldJoinOp: { value: 'OR' },
    ldMathOp: { value: 'MUL' },
    ldCompareOp: { value: 'GRT' },
  };
  const parsed = parse(source);
  const sel = { line: q.rungsOf(parsed)[0].body[0].line, from: 0, to: 0, rung: 0, pin: null };
  let note = '';
  const ed = {
    els,
    sel,
    parseOrNote: () => parse(els.src.value),
    write: (tree) => (els.src.value = roundTrip(tree)),
    update: () => {},
    note: (message) => (note = message),
    selection: {
      pick(line) {
        sel.line = line;
        sel.from = sel.to = sel.rung = 0;
      },
    },
  };
  ladderCmds.install(ed);
  const click = (kind, operand) => {
    els.nm.value = operand;
    handlers.bar({
      target: { closest: () => ({ getAttribute: () => kind }) },
    });
    assert.strictEqual(note, '', note);
  };

  click('RISING', 'start_previous');
  click('FALLING', 'stop_previous');
  click('LD_MATH', 'gain');
  click('LD_COMPARE', 'limit');
  click('RES', 'timer1');
  click('MOV', '42.5');

  const body = q.rungsOf(parse(els.src.value))[0].body;
  assert.deepStrictEqual(
    body.map((node) => [node.type, node.op, node.operand]),
    [
      ['Contact', 'XIC', 'enable'],
      ['Edge', 'RISING', 'start_previous'],
      ['Edge', 'FALLING', 'stop_previous'],
      ['Math', 'MUL', 'gain'],
      ['Compare', 'GRT', 'limit'],
      ['Reset', 'RES', 'timer1'],
      ['Move', 'MOV', '42.5'],
    ],
  );
});

test('ladder function-block rename keeps its declaration and attached SCOPEs in sync', () => {
  const source = `FUNCTION_BLOCK user_pid
  VAR_INPUT
    setpoint : REAL;
  END_VAR;
  VAR_OUTPUT
    signal : REAL;
  END_VAR;
END_FUNCTION_BLOCK;
VAR
  pid1 : user_pid;
END_VAR;
RUNG r
  pid1();
  SCOPE pid1 signal
    NMO motor_speed;
  END_SCOPE;
END_RUNG;`;
  const ast = parse(source);
  const selected = q.rungsOf(ast)[0].body[0];
  const handlers = {};
  const els = {
    rn: { value: 'pid2' },
    ren: { addEventListener: (event, fn) => (handlers[event] = fn) },
  };
  const sel = { line: selected.line, rung: 0, from: 0, to: 0 };
  const ed = {
    els,
    sel,
    tryParse: () => parse(els.src.value),
    write: (tree) => (els.src.value = roundTrip(tree)),
    update: () => {},
    note: (message) => assert.fail(message),
    selection: { pick: () => {} },
  };
  els.src = { value: source };
  renameCommands.install(ed);
  handlers.click();
  const result = parse(els.src.value);
  assert(q.findDecl(result, 'pid2'));
  assert.strictEqual(q.rungsOf(result)[0].body[0].name, 'pid2');
  assert.strictEqual(q.rungsOf(result)[0].body[1].instance, 'pid2');
});

test('moving a called ladder function block also moves its attached SCOPEs', () => {
  const source = `FUNCTION_BLOCK user_pid
  VAR_OUTPUT
    signal : BOOL;
  END_VAR;
END_FUNCTION_BLOCK;
VAR
  pid1 : user_pid;
END_VAR;
RUNG r
  XIC before;
  pid1();
  SCOPE pid1 signal
    OTE ready;
  END_SCOPE;
  XIC after;
END_RUNG;`;
  const handlers = {};
  const els = {
    src: { value: source },
    mvp: { addEventListener: (event, fn) => (handlers.mvp = fn) },
    mvn: { addEventListener: (event, fn) => (handlers.mvn = fn) },
    rup: { addEventListener: () => {} },
    rdown: { addEventListener: () => {} },
  };
  const ast = parse(source);
  const call = q.rungsOf(ast)[0].body[1];
  const sel = { line: call.line, from: 0, to: 0, rung: 0 };
  const ed = {
    els,
    sel,
    parseOrNote: () => parse(els.src.value),
    tryParse: () => parse(els.src.value),
    commit: (tree) => (els.src.value = roundTrip(tree)),
    note: (message) => assert.fail(message),
    selection: { pick: () => {} },
  };
  moveCommands.install(ed);
  handlers.mvn();
  const result = parse(els.src.value);
  const body = q.rungsOf(result)[0].body;
  assert.deepStrictEqual(body.map((node) => node.type), ['Contact', 'Contact', 'FbCall', 'Scope']);
  assert.strictEqual(body[2].name, 'pid1');
  assert.strictEqual(body[3].instance, 'pid1');
});

test('Set JOIN adds and changes the operator on the selected branch group', () => {
  const ast = parse(`RUNG r
  BRANCH
    MOV 1;
  END_BRANCH;
  BRANCH
    MOV 2;
  END_BRANCH;
END_RUNG;`);
  const group = q.rungsOf(ast)[0].body[0];
  const selection = { from: group.branches[0].line, to: group.branches[0].endLine };
  assert.strictEqual(ladderCmds.setBranchJoin(ast, selection, 'ADD').group, group);
  assert.strictEqual(group.join.op, 'ADD');
  const parsed = parse(roundTrip(ast));
  const parsedGroup = q.rungsOf(parsed)[0].body[0];
  assert.strictEqual(parsedGroup.join.op, 'ADD');
  assert(parsedGroup.join.line > 0);
  assert.strictEqual(ladderCmds.setBranchJoin(parsed, { line: parsedGroup.join.line }, 'SUB').group, parsedGroup);
  assert.strictEqual(parsedGroup.join.op, 'SUB');
  assert(ladderCmds.setBranchJoin(parsed, { line: 999 }, 'OR').error);
  assert(ladderCmds.setBranchJoin(parsed, selection, 'AND').error);
});

test('flip type cycles through every IEC contact and every IEC coil', () => {
  const cycle = (start) => {
    const seen = [start];
    for (let op = ladderCmds.FLIP[start]; op !== start; op = ladderCmds.FLIP[op]) {
      assert(seen.length < 20, 'cycle does not close');
      seen.push(op);
    }
    return seen;
  };
  assert.deepStrictEqual(cycle('XIC'), ['XIC', 'XIO', 'XIP', 'XIN']);
  assert.deepStrictEqual(cycle('OTE'), ['OTE', 'OTD', 'OTL', 'OTU', 'OTP', 'OTN']);
});

test('every contact and coil keyword the parser knows can be flipped', () => {
  IL.CONTACTS.concat(IL.COILS).forEach((op) => assert(ladderCmds.FLIP[op], op));
});

// ---- graphical ladder parallel-path commands ----

test('Add parallel branch wraps the selected series contact in a rejoining branch group', () => {
  const ast = parse('RUNG r\n\tXIC start;\n\tXIC stop;\n\tOTE motor;\nEND_RUNG;\n');
  const start = q.rungsOf(ast)[0].body[0];
  const added = ladderCmds.buildNode('PAR', 'motor_feedback', null);
  const result = ladderCmds.addParallelBranch(ast, { line: start.line }, added);
  assert.strictEqual(result.node, added);
  const group = q.rungsOf(ast)[0].body[0];
  assert.strictEqual(group.type, 'BranchGroup');
  assert.strictEqual(group.branches.length, 2);
  assert.strictEqual(group.branches[0].body[0].operand, 'start');
  assert.strictEqual(group.branches[1].body[0].operand, 'motor_feedback');
  assert.strictEqual(q.rungsOf(parse(roundTrip(ast)))[0].body[1].operand, 'stop');
});

test('Add parallel branch on a selected branch frame adds a sibling, not a nested group', () => {
  const ast = parse(LD);
  const group = q.rungsOf(ast)[0].body[0];
  const selected = group.branches[0];
  const added = ladderCmds.buildNode('PAR', 'c', null);
  ladderCmds.addParallelBranch(ast, { from: selected.line, to: selected.endLine }, added);
  assert.strictEqual(group.branches.length, 3);
  assert.strictEqual(group.branches[1].body[0], added);
  assert.strictEqual(group.branches[1].body[0].type, 'Contact');
});

test('Add parallel branch on a contact inside a branch group adds a parallel sibling path', () => {
  const ast = parse(LD);
  const group = q.rungsOf(ast)[0].body[0];
  const selected = group.branches[0].body[0];
  const added = ladderCmds.buildNode('PAR', 'c', null);
  ladderCmds.addParallelBranch(ast, { line: selected.line }, added);
  assert.strictEqual(group.branches.length, 3);
  assert.strictEqual(group.branches[1].body[0], added);
});

test('Nest parallel branch wraps the selected instruction, including inside an existing branch', () => {
  const ast = parse(LD);
  const outer = q.rungsOf(ast)[0].body[0];
  const selected = outer.branches[0].body[0];
  const added = ladderCmds.buildNode('PARNEST', 'nested_input', null);
  ladderCmds.nestParallelBranch(ast, { line: selected.line }, added);
  const nested = outer.branches[0].body[0];
  assert.strictEqual(nested.type, 'BranchGroup');
  assert.strictEqual(nested.branches.length, 2);
  assert.strictEqual(nested.branches[0].body[0], selected);
  assert.strictEqual(nested.branches[1].body[0], added);
});

test('Add output branch inserts a SPLIT after a selected instruction', () => {
  const ast = parse('RUNG r\n\tXIC ready;\n\tOTE done;\nEND_RUNG;\n');
  const selected = q.rungsOf(ast)[0].body[0];
  const added = ladderCmds.buildNode('OUT', 'lamp', null);
  ladderCmds.addOutputBranch(ast, { line: selected.line }, added);
  assert.strictEqual(q.rungsOf(ast)[0].body[1], added);
  assert.strictEqual(added.body[0].operand, 'lamp');
});

test('Add output branch on an existing SPLIT path adds a sibling output path', () => {
  let ast = parse('RUNG r\n\tXIC ready;\n\tOTE main;\nEND_RUNG;\n');
  let selected = q.rungsOf(ast)[0].body[0];
  ladderCmds.addOutputBranch(
    ast,
    { line: selected.line },
    ladderCmds.buildNode('OUT', 'side1', null),
  );
  ast = parse(roundTrip(ast));
  let split = q.rungsOf(ast)[0].body[1];
  ladderCmds.addOutputBranch(
    ast,
    { from: split.line, to: split.endLine },
    ladderCmds.buildNode('OUT', 'side2', null),
  );
  ast = parse(roundTrip(ast));
  split = q.rungsOf(ast)[0].body[2];
  ladderCmds.addOutputBranch(
    ast,
    { from: split.line, to: split.endLine },
    ladderCmds.buildNode('OUT', 'side3', null),
  );
  const final = parse(roundTrip(ast));
  const body = q.rungsOf(final)[0].body;
  assert.deepStrictEqual(
    body.slice(1, 4).map((x) => x.type),
    ['Split', 'Split', 'Split'],
  );
  assert.deepStrictEqual(
    body.slice(1, 4).map((x) => x.body[0].operand),
    ['side1', 'side2', 'side3'],
  );
});

test('Add output branch on a selected fan tail inserts a side path before the main path', () => {
  const ast = parse(
    'RUNG r\n\tXIC ready;\n\tSPLIT\n\t\tOTE side;\n\tEND_SPLIT;\n\tOTE main;\nEND_RUNG;\n',
  );
  const body = q.rungsOf(ast)[0].body;
  const main = body[2];
  const added = ladderCmds.buildNode('OUT', 'another_side', null);
  ladderCmds.addOutputBranch(ast, { from: main.line, to: main.endLine }, added);
  assert.strictEqual(body[2], added, 'new split is inserted before the existing main path');
  assert.strictEqual(body[3].operand, 'main');
});

test('Add output branch on a selected BRANCH path creates the split inside that path', () => {
  const ast = parse(LD);
  const group = q.rungsOf(ast)[0].body[0];
  const branch = group.branches[0];
  const added = ladderCmds.buildNode('OUT', 'branch_output', null);
  ladderCmds.addOutputBranch(ast, { from: branch.line, to: branch.endLine }, added);
  assert.strictEqual(branch.body[1], added);
  assert.strictEqual(branch.body[1].type, 'Split');
});

test('removing a selected SPLIT path preserves the remaining paths and main rung', () => {
  const ast = parse(
    'RUNG r\n\tXIC ready;\n\tSPLIT\n\t\tOTE side;\n\tEND_SPLIT;\n\tOTE main;\nEND_RUNG;\n',
  );
  const body = q.rungsOf(ast)[0].body;
  const split = body[1];
  assert(edit.removeRange(body, split.line, split.endLine));
  assert.deepStrictEqual(
    body.map((x) => x.type),
    ['Contact', 'Coil'],
  );
  assert.strictEqual(body[1].operand, 'main');
});

// ---- attaching logic to a function block pin in a rung ----

const PIN_LD = `VAR
\tt : tonr := T#2s;
\tf : sr;
END_VAR;

RUNG a
\tXIC start;
\tTONR t(PT := T#2s);
\tOTE lamp;
END_RUNG;

RUNG b
\tBRANCH
\t\tf(S1 := x);
\tEND_BRANCH;
END_RUNG;
`;
const types = (ast) => q.rungsOf(ast)[0].body.map((e) => e.type);

test('instanceCall finds a block instruction or a called block inside a rung', () => {
  const ast = parse(PIN_LD);
  assert.strictEqual(q.instanceCall(ast, 't').s.op, 'TONR');
  assert.strictEqual(q.instanceCall(ast, 'f').s.type, 'FbCall', 'also inside a branch');
  assert.strictEqual(q.instanceCall(ast, 'nope'), null);
  assert.strictEqual(q.instanceCall(ast, 'start'), null, 'a contact is not a block');
});

test('a contact on a side input pin becomes a SCOPE right after the block', () => {
  const ast = parse(PIN_LD);
  const r = ladderCmds.attachToPin(ast, { b: 't', p: 'R', d: 'i' }, 'XIC', 'go');
  assert(r.node && !r.error);
  assert.deepStrictEqual(types(ast), ['Contact', 'Timer', 'Scope', 'Coil']);
  const scope = q.rungsOf(ast)[0].body[2];
  assert.deepStrictEqual([scope.instance, scope.pin, scope.body[0]], ['t', 'R', r.node]);
  assert(roundTrip(ast).includes('SCOPE t R'), 'prints as a SCOPE');
  assert.strictEqual(roundTrip(parse(roundTrip(ast))), roundTrip(ast), 'reparses unchanged');
});

test('explicit RISING and FALLING edge instructions can drive function-block input pins', () => {
  const ast = parse(PIN_LD);
  const rising = ladderCmds.attachToPin(
    ast,
    { b: 't', p: 'R', d: 'i' },
    'RISING',
    'start_previous',
  );
  assert(rising.node && !rising.error);
  assert.strictEqual(rising.node.type, 'Edge');
  assert.strictEqual(q.rungsOf(ast)[0].body[2].body[0].op, 'RISING');
  assert.doesNotThrow(() => parse(roundTrip(ast)));
});

test('a coil on a side output pin becomes a SCOPE of that pin', () => {
  const ast = parse(PIN_LD);
  const r = ladderCmds.attachToPin(ast, { b: 't', p: 'ET', d: 'o' }, 'OTE', 'elapsed');
  assert.strictEqual(r.node.op, 'OTE');
  assert.strictEqual(q.rungsOf(ast)[0].body[2].pin, 'ET');
});

test('main pins edit the rung itself: contact before the block, coil after it', () => {
  const ast = parse(PIN_LD);
  ladderCmds.attachToPin(ast, { b: 't', p: 'IN', d: 'i' }, 'XIC', 'go');
  ladderCmds.attachToPin(ast, { b: 't', p: 'Q', d: 'o' }, 'OTE', 'done');
  assert.deepStrictEqual(types(ast), ['Contact', 'Contact', 'Timer', 'Coil', 'Coil']);
  const body = q.rungsOf(ast)[0].body;
  assert.strictEqual(body[1].operand, 'go');
  assert.strictEqual(body[3].operand, 'done');
});

test('a called block takes its main pins from its declared type', () => {
  const ast = parse(PIN_LD);
  ladderCmds.attachToPin(ast, { b: 'f', p: 'S1', d: 'i' }, 'XIC', 'open');
  const branch = q.rungsOf(ast)[1].body[0].branches[0].body;
  assert.deepStrictEqual(
    branch.map((e) => e.type),
    ['Contact', 'FbCall'],
    'S1 is the main input of an SR block',
  );
  ladderCmds.attachToPin(ast, { b: 'f', p: 'R', d: 'i' }, 'XIC', 'close');
  const again = q.rungsOf(ast)[1].body[0].branches[0].body;
  assert.deepStrictEqual(
    again.map((e) => e.type),
    ['Contact', 'FbCall', 'Scope'],
  );
});

test('FUN uses its default input for rung contacts and SCOPE for declared side pins', () => {
  const ast = parse('VAR\n\tf : custom_latch;\nEND_VAR;\n\nRUNG r\n\tFUN f();\nEND_RUNG;\n');
  const main = ladderCmds.attachToPin(ast, { b: 'f', p: 'in', d: 'i' }, 'XIC', 'enable');
  assert.strictEqual(main.node.type, 'Contact');
  assert.deepStrictEqual(
    q.rungsOf(ast)[0].body.map((e) => e.type),
    ['Contact', 'FunCall'],
  );

  const side = ladderCmds.attachToPin(ast, { b: 'f', p: 'set', d: 'i' }, 'XIO', 'start');
  assert.strictEqual(side.node.type, 'Contact');
  const body = q.rungsOf(ast)[0].body;
  assert.strictEqual(body[2].type, 'Scope');
  assert.strictEqual(body[2].pin, 'set');
  assert(roundTrip(ast).includes('FUN f();'));
  assert(roundTrip(ast).includes('SCOPE f set'));
});

test('more logic on the same side pin joins its SCOPE; another pin gets its own', () => {
  const ast = parse(PIN_LD);
  const pin = { b: 't', p: 'R', d: 'i' };
  ladderCmds.attachToPin(ast, pin, 'XIC', 'a1');
  ladderCmds.attachToPin(ast, pin, 'XIO', 'a2');
  ladderCmds.attachToPin(ast, { b: 't', p: 'ET', d: 'o' }, 'OTE', 'q1');
  assert.deepStrictEqual(types(ast), ['Contact', 'Timer', 'Scope', 'Scope', 'Coil']);
  const body = q.rungsOf(ast)[0].body;
  assert.deepStrictEqual(
    body[2].body.map((e) => e.operand),
    ['a1', 'a2'],
  );
  assert.strictEqual(body[3].pin, 'ET');
});

test('pins only take the right kind of element, and the block must be in a rung', () => {
  const ast = parse(PIN_LD);
  const before = roundTrip(ast);
  const rs = [
    ladderCmds.attachToPin(ast, { b: 't', p: 'R', d: 'i' }, 'OTE', 'x'),
    ladderCmds.attachToPin(ast, { b: 't', p: 'ET', d: 'o' }, 'XIC', 'x'),
    ladderCmds.attachToPin(ast, { b: 'zz', p: 'R', d: 'i' }, 'XIC', 'x'),
  ];
  rs.forEach((r) => assert(r.error && !r.node));
  assert.strictEqual(roundTrip(ast), before, 'a refused attach changes nothing');
});

// ---- splitter between the text and the diagram ----
test('splitter: clampSize keeps both panes at least the minimum wide', () => {
  const { clampSize } = require(path.join(ROOT, 'js/editor/splitter.js'));
  assert.strictEqual(clampSize(500, 1000, 160), 500);
  assert.strictEqual(clampSize(10, 1000, 160), 160, 'text pane never narrower than the minimum');
  assert.strictEqual(
    clampSize(990, 1000, 160),
    840,
    'diagram pane never narrower than the minimum',
  );
  assert.strictEqual(clampSize(Infinity, 1000, 160), 840);
  assert.strictEqual(clampSize(0, 200, 160), 100, 'tiny windows split in half');
});

test('splitter: the page has a keyboard separator and left/right pane controls between #ed and #view', () => {
  const html = require('fs').readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ed = html.indexOf('id="ed"'),
    split = html.indexOf('id="split"'),
    view = html.indexOf('id="view"');
  assert(ed > 0 && ed < split && split < view, 'order: text, divider, diagram');
  const normalized = html.replace(/\s+/g, ' ');
  assert(/id="splitHandle"[^>]*role="separator"[^>]*tabindex="0"/.test(normalized));
  assert(/id="splitControls"[^>]*role="group"/.test(normalized));
  const controlsStart = normalized.indexOf('id="splitControls"');
  const controlsEnd = normalized.indexOf('</div>', controlsStart);
  const controls = normalized.slice(controlsStart, controlsEnd);
  assert(/data-editor-layout="diagram"[^>]*aria-label="Collapse the divider to the left; show only the graphical editor"/.test(controls));
  assert(/data-editor-layout="text"[^>]*aria-label="Collapse the divider to the right; show only the text editor"/.test(controls));
  assert(html.indexOf('js/editor/splitter.js') > 0, 'script is loaded');
});

// ---- the "Add block" menu: categories, numeric data types, no custom flipflop ----
test('block menu: functions are grouped by category and all are known to the block library', () => {
  const fbdCmds = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
  const block = require(path.join(ROOT, 'js/render/block.js'));
  const groups = fbdCmds.BLOCK_GROUPS.map((g) => g[0]);
  [
    'Math',
    'Comparison',
    'Selection',
    'Control',
    'Logic',
    'Counters',
    'Timers',
    'Triggers',
    'Bistables',
  ].forEach((g) => assert(groups.includes(g), g));
  const names = fbdCmds.BLOCK_GROUPS.reduce((all, g) => all.concat(g[1]), []);
  assert.strictEqual(new Set(names).size, names.length, 'no function is listed twice');
  names.forEach((fn) => assert(block.pinsOf(fbdCmds.blockType(fn, 'dint')), `${fn} has pins`));
  assert(names.includes('sr') && names.includes('rs'), 'the IEC bistables');
  assert(!names.includes('flipflop'), 'no custom flipflop');
  assert(!names.includes('pid'), 'PID is not a built-in block');
  assert.strictEqual(block.pinsOf('pid'), null, 'PID has no built-in pin interface');
  assert.strictEqual(block.pinsOf('flipflop'), null, 'flipflop is not a library block');
});

test('PID is user-defined, not a native block', () => {
  const block = require(path.join(ROOT, 'js/render/block.js'));
  const fbdCmds = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
  const ast = parse(`FUNCTION_BLOCK pid_controller_user
  VAR_INPUT
    error : REAL;
    gain : DINT;
  END_VAR;
  VAR_OUTPUT
    signal : REAL;
  END_VAR;
END_FUNCTION_BLOCK;
VAR
  pid1 : pid_controller_user;
END_VAR;
DIAGRAM d
  pid1(error := source, gain := 2);
END_DIAGRAM;`);
  const customTypes = {};
  const definition = ast.items.find((item) => item.type === 'FunctionBlockDecl');
  customTypes[definition.name] = { i: ['error', 'gain'], o: ['signal'] };
  block.setCustomTypes(customTypes);
  assert.strictEqual(block.pinsOf('pid'), null, 'the bare pid name has no built-in interface');
  assert.deepStrictEqual(block.pinsOf('pid_controller_user'), customTypes.pid_controller_user);
  assert.strictEqual(fbdCmds.pinType(ast, 'pid1', 'gain', 'i'), 'DINT');
  assert.strictEqual(fbdCmds.pinType(ast, 'pid1', 'signal', 'o'), 'REAL');
  assert.strictEqual(fbdCmds.pinType(ast, 'pid1', 'not_a_pin', 'i'), null);
  block.setCustomTypes({});
});

test('block menu: numeric functions get a data type, other blocks do not', () => {
  const { blockType, isTyped } = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
  assert.strictEqual(blockType('add', 'real'), 'add_real');
  assert.strictEqual(blockType('gt', 'udint'), 'gt_udint');
  assert.strictEqual(blockType('limit', 'lreal'), 'limit_lreal');
  assert.strictEqual(blockType('delay', 'sint'), 'delay_sint');
  ['and', 'not', 'ton', 'ctud', 'sr', 'r_trig'].forEach((fn) => {
    assert(!isTyped(fn), fn);
    assert.strictEqual(blockType(fn, 'int'), fn);
  });
});

test('numeric types: every IEC float and integer type works like its base function', () => {
  const block = require(path.join(ROOT, 'js/render/block.js'));
  const all = block.NUM_TYPES.reduce((a, g) => a.concat(g[1]), []);
  assert.deepStrictEqual(all.slice().sort(), [
    'dint',
    'int',
    'lint',
    'lreal',
    'real',
    'sint',
    'udint',
    'uint',
    'ulint',
    'usint',
  ]);
  assert.deepStrictEqual(
    block.NUM_TYPES.map((g) => g[0]),
    ['Float', 'Signed integer', 'Unsigned integer'],
  );
  all.forEach((t) => {
    assert.strictEqual(block.baseType('add_' + t), 'add', t);
    assert.deepStrictEqual(block.pinsOf('mul_' + t), block.LIB.mul, t);
    assert.deepStrictEqual(block.pinsOf('sel_' + t), block.LIB.sel, t);
  });
});

console.log('\n' + passed + ' editor module tests passed');
