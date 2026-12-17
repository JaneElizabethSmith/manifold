// The RUNG / DIAGRAM / LOOP / CHART <name> labels are the graphical handles of their blocks:
// click one to select the block, then rename, delete or move it.
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const toolbarState = require(path.join(ROOT, 'js/editor/toolbar-state.js'));
const renameCommands = require(path.join(ROOT, 'js/editor/commands/rename.js'));
const deleteCommands = require(path.join(ROOT, 'js/editor/commands/delete.js'));
const moveCommands = require(path.join(ROOT, 'js/editor/commands/move.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));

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

const SOURCE = `VAR_INPUT
\ta : real;
\tb : real;
END_VAR;

VAR_OUTPUT
\tq1 : bool;
\tq2 : bool;
END_VAR;

VAR
\tsum1 : add_real;
\tsum2 : add_real;
END_VAR;

RUNG first_rung
\tXIC a;
\tOTE q1;
END_RUNG;

DIAGRAM d_one
\tsum1(in1 := a, in2 := b);
END_DIAGRAM;

LOOP l_one
\tq2 := a > b;
END_LOOP;

CHART c_one
\tINITIAL STEP s
\tEND_STEP;
END_CHART;

DIAGRAM d_two
\tsum2(in1 := a, in2 := b);
END_DIAGRAM;

LOOP l_two
\tq1 := a < b;
END_LOOP;

CHART c_two
\tINITIAL STEP s
\tEND_STEP;
END_CHART;

RUNG last_rung
\tXIC b;
\tOTE q2;
END_RUNG;
`;

const find = (ast, type, name) => ast.items.find((it) => it.type === type && it.name === name);
const names = (ast, type) => ast.items.filter((it) => it.type === type).map((it) => it.name);

// ---------------------------------------------------------------- rendering

test('every block kind is drawn with its KIND name label', () => {
  const svg = renderProgram(IL.parse(SOURCE));
  ['RUNG first_rung', 'RUNG last_rung', 'DIAGRAM d_one', 'DIAGRAM d_two', 'LOOP l_one', 'LOOP l_two', 'CHART c_one', 'CHART c_two'].forEach(
    (label) => assert(svg.includes(`>${label}</text>`), label + ' is drawn'),
  );
});

test('the DIAGRAM, LOOP and CHART labels select the block on their source line', () => {
  const ast = IL.parse(SOURCE);
  const svg = renderProgram(ast);
  [
    ['Diagram', 'd_one', 'DIAGRAM'],
    ['Loop', 'l_two', 'LOOP'],
    ['Chart', 'c_two', 'CHART'],
  ].forEach(([type, name, kind]) => {
    const node = find(ast, type, name);
    const group = new RegExp(`<g data-line="${node.line}">((?:(?!</g>)[^])*)</g>`).exec(svg);
    assert(group, `${kind} ${name} has a group for line ${node.line}`);
    assert(group[1].includes('class="hit"'), `${kind} ${name}: the group has a click target`);
    assert(group[1].includes(`${kind} ${name}`), `${kind} ${name}: the label is in the group`);
  });
});

test('a RUNG label is part of the clickable rung handle', () => {
  const ast = IL.parse(SOURCE);
  const rung = find(ast, 'Rung', 'last_rung');
  const svg = renderProgram(ast);
  const group = new RegExp(`<g class="rt" data-rung="${rung.line}">((?:(?!</g>)[^])*)</g>`).exec(svg);
  assert(group, 'rung group');
  assert(group[1].includes('>RUNG last_rung</text>'));
  assert(group[1].includes('class="rhit"'));
});

test('blocks do not overlap: each label is above its own drawing and below the one before', () => {
  const svg = renderProgram(IL.parse(SOURCE));
  const ys = ['CHART c_one', 'CHART c_two', 'RUNG last_rung'].map((label) => {
    const m = new RegExp(`<text[^>]* y="([\\d.]+)"[^>]*>${label}</text>`).exec(svg);
    assert(m, label);
    return +m[1];
  });
  assert(ys[0] < ys[1] && ys[1] < ys[2]);
});

// ---------------------------------------------------------------- queries

test('blockAt finds a CHART, DIAGRAM or LOOP by its line, and nothing else', () => {
  const ast = IL.parse(SOURCE);
  ['Diagram', 'Loop', 'Chart'].forEach((type) =>
    ast.items
      .filter((it) => it.type === type)
      .forEach((node) => assert.equal(q.blockAt(ast, node.line), node)),
  );
  assert.equal(q.blockAt(ast, find(ast, 'Rung', 'first_rung').line), null, 'a rung is selected as a rung');
  assert.equal(q.blockAt(ast, 0), null);
});

// ---------------------------------------------------------------- toolbar

// Every toolbar control the sync touches exists, whatever it is: an enabled, empty control.
function buttons() {
  return new Proxy(
    {},
    {
      get(target, key) {
        if (!(key in target)) target[key] = { disabled: false, value: '', options: [] };
        return target[key];
      },
    },
  );
}

test('selecting a block label enables rename and move and shows its name', () => {
  const ast = IL.parse(SOURCE);
  ['Diagram:d_two', 'Loop:l_one', 'Chart:c_two'].forEach((id) => {
    const [type, name] = id.split(':');
    const els = buttons();
    els.src = { value: SOURCE };
    toolbarState.sync({ els, sel: { line: find(ast, type, name).line, from: 0, to: 0, rung: 0 } });
    assert.equal(els.ren.disabled, false, id + ': rename');
    assert.equal(els.rn.disabled, false);
    assert.equal(els.rn.value, name);
    assert.equal(els.mvp.disabled, false, id + ': move');
    assert.equal(els.mvn.disabled, false);
    assert.equal(els.flip.disabled, true);
  });
});

test('with nothing selected rename and move stay disabled', () => {
  const els = buttons();
  els.src = { value: SOURCE };
  toolbarState.sync({ els, sel: { line: 0, from: 0, to: 0, rung: 0 } });
  assert.equal(els.ren.disabled, true);
  assert.equal(els.mvp.disabled, true);
});

// ---------------------------------------------------------------- commands

function makeEditor(source, line, layout) {
  const handlers = {};
  const control = (name) => ({
    value: '',
    disabled: false,
    addEventListener: (event, fn) => {
      handlers[name] = fn;
    },
  });
  const els = {
    src: { value: source },
    ren: control('ren'),
    rn: { value: '' },
    del: control('del'),
    mvp: control('mvp'),
    mvn: control('mvn'),
    rup: control('rup'),
    rdown: control('rdown'),
  };
  const sel = { line: line || 0, from: 0, to: 0, rung: 0, pin: null };
  const state = { note: '' };
  const ed = {
    els,
    sel,
    parseOrNote: () => IL.parse(els.src.value),
    tryParse: () => {
      try {
        return IL.parse(els.src.value);
      } catch (e) {
        return null;
      }
    },
    write: (tree) => {
      els.src.value = IL.print(tree);
    },
    commit: (tree) => {
      els.src.value = IL.print(tree);
    },
    update: () => {},
    note: (message) => {
      state.note = message;
    },
    fbd: { getLayoutDocument: () => layout },
    selection: {
      pick(n) {
        sel.line = n;
        sel.from = sel.to = sel.rung = 0;
      },
      markRung(n) {
        sel.rung = n;
      },
    },
  };
  renameCommands.install(ed);
  deleteCommands.install(ed);
  moveCommands.install(ed);
  return {
    els,
    sel,
    state,
    rename(name) {
      els.rn.value = name;
      handlers.ren();
    },
    remove: () => handlers.del(),
    earlier: () => handlers.mvp(),
    later: () => handlers.mvn(),
    ast: () => IL.parse(els.src.value),
  };
}

const lineOf = (type, name) => find(IL.parse(SOURCE), type, name).line;

test('rename: a DIAGRAM, LOOP or CHART gets its new name and stays selected', () => {
  [
    ['Diagram', 'd_two', 'pump_logic'],
    ['Loop', 'l_one', 'scaling'],
    ['Chart', 'c_one', 'startup'],
  ].forEach(([type, old, name]) => {
    const t = makeEditor(SOURCE, lineOf(type, old));
    t.rename(name);
    const ast = t.ast();
    assert(find(ast, type, name), `${type} ${old} is now ${name}`);
    assert(!find(ast, type, old));
    assert.equal(t.sel.line, find(ast, type, name).line, 'the renamed block stays selected');
    assert.equal(ast.items.length, IL.parse(SOURCE).items.length, 'nothing else changed');
  });
});

test('rename: a name that another block of the same kind has is refused', () => {
  [
    ['Diagram', 'd_two', 'd_one', /diagram with that name exists/],
    ['Loop', 'l_two', 'l_one', /loop with that name exists/],
    ['Chart', 'c_two', 'c_one', /chart with that name exists/],
  ].forEach(([type, old, taken, message]) => {
    const t = makeEditor(SOURCE, lineOf(type, old));
    t.rename(taken);
    assert.equal(t.els.src.value, SOURCE, `${type}: nothing changed`);
    assert(message.test(t.state.note), t.state.note);
  });
});

test('rename: kinds have separate names, so a loop may be named like a chart', () => {
  const t = makeEditor(SOURCE, lineOf('Loop', 'l_one'));
  t.rename('c_one');
  assert(find(t.ast(), 'Loop', 'c_one'));
  assert(find(t.ast(), 'Chart', 'c_one'));
});

test('rename: an invalid name is refused', () => {
  const t = makeEditor(SOURCE, lineOf('Diagram', 'd_one'));
  t.rename('1bad');
  assert.equal(t.els.src.value, SOURCE);
  assert(t.state.note);
});

test('rename: a renamed DIAGRAM keeps its FBD layout', () => {
  const layout = { diagrams: { d_one: { layout: 'free', blocks: { AND1: { x: 10, y: 20 } } }, d_two: {} } };
  const t = makeEditor(SOURCE, lineOf('Diagram', 'd_one'), layout);
  t.rename('renamed');
  assert.deepEqual(Object.keys(layout.diagrams).sort(), ['d_two', 'renamed']);
  assert.deepEqual(layout.diagrams.renamed.blocks.AND1, { x: 10, y: 20 });
});

test('delete: removes the whole DIAGRAM, LOOP or CHART and nothing else', () => {
  [
    ['Diagram', 'd_one'],
    ['Loop', 'l_two'],
    ['Chart', 'c_one'],
  ].forEach(([type, name]) => {
    const t = makeEditor(SOURCE, lineOf(type, name));
    t.remove();
    const ast = t.ast();
    assert(!find(ast, type, name), `${type} ${name} is gone`);
    assert.equal(ast.items.length, IL.parse(SOURCE).items.length - 1);
    assert.equal(t.sel.line, 0);
    assert(!t.els.src.value.includes(type === 'Loop' ? 'a < b' : name));
  });
});

test('delete: a rung is still deleted by its own selection', () => {
  const t = makeEditor(SOURCE, 0);
  t.sel.rung = lineOf('Rung', 'first_rung');
  t.remove();
  assert.deepEqual(names(t.ast(), 'Rung'), ['last_rung']);
});

test('move: a DIAGRAM, LOOP or CHART swaps with the neighbour of its own kind', () => {
  [
    ['Diagram', 'd_one', ['d_two', 'd_one']],
    ['Loop', 'l_one', ['l_two', 'l_one']],
    ['Chart', 'c_one', ['c_two', 'c_one']],
  ].forEach(([type, name, order]) => {
    const t = makeEditor(SOURCE, lineOf(type, name));
    t.later();
    const ast = t.ast();
    assert.deepEqual(names(ast, type), order, `${type} moved later`);
    assert.equal(t.sel.line, find(ast, type, name).line, 'the moved block stays selected');
    assert.equal(ast.items.length, IL.parse(SOURCE).items.length);
    t.earlier();
    assert.deepEqual(names(t.ast(), type), [order[1], order[0]], `${type} moved earlier again`);
  });
});

test('move: the first block cannot move earlier and the last cannot move later', () => {
  [
    ['Diagram', 'd_one', 'earlier'],
    ['Diagram', 'd_two', 'later'],
    ['Chart', 'c_one', 'earlier'],
    ['Loop', 'l_two', 'later'],
  ].forEach(([type, name, direction]) => {
    const t = makeEditor(SOURCE, lineOf(type, name));
    t[direction]();
    assert.equal(t.els.src.value, SOURCE, `${type} ${name} stays put`);
  });
});

test('move: other kinds keep their place when a block moves', () => {
  const t = makeEditor(SOURCE, lineOf('Diagram', 'd_one'));
  t.later();
  const types = (ast) => ast.items.map((it) => it.type);
  const before = types(IL.parse(SOURCE));
  const after = types(t.ast());
  // d_one and d_two traded places; the type pattern of the file changes only there.
  assert.deepEqual(before, after);
});

console.log(`\n${passed} block handle tests passed`);
