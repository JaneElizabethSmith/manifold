// CHART ... END_CHART: several sequential function charts in one file.
'use strict';

const assert = require('node:assert/strict');
const { readExample } = require('../helpers/example_files.js');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const edit = require(path.join(ROOT, 'js/editor/ast-edit.js'));
const sfcCommands = require(path.join(ROOT, 'js/editor/commands/sfc.js'));
const renameCommands = require(path.join(ROOT, 'js/editor/commands/rename.js'));
const modes = require(path.join(ROOT, 'js/editor/modes.js'));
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

function parseError(source) {
  try {
    IL.parse(source);
  } catch (e) {
    assert.ok(e instanceof IL.ParseError, 'expected a ParseError, got ' + e);
    return e;
  }
  assert.fail('expected a ParseError');
}

const roundTrips = (source) => {
  const ast = IL.parse(source);
  const printed = IL.print(ast);
  assert.deepStrictEqual(IL.stripLines(IL.parse(printed)), IL.stripLines(ast));
  assert.strictEqual(IL.print(IL.parse(printed)), printed);
  return { ast, printed };
};

// The example from the language design: one chart that holds a parallel branch.
const SOME_CHART = `CHART some_chart_example

\t// Parallel branch: both paths run, and the join waits for both.
\tINITIAL STEP S1
\t\tTRANSITION TO (S2, S3) WHEN t1;
\tEND_STEP;

\tSTEP S2
\t\tTRANSITION TO S2_done WHEN t2;
\tEND_STEP;

\tSTEP S3
\t\tTRANSITION TO S3_done WHEN t3;
\tEND_STEP;

\tSTEP S2_done
\tEND_STEP;

\tSTEP S3_done
\tEND_STEP;

\tTRANSITION FROM (S2_done, S3_done) TO S4 WHEN t4;

\tSTEP S4
\tEND_STEP;

END_CHART;
`;

// Two independent charts that reuse the same step names.
const TWO_CHARTS = `CHART first
\tINITIAL STEP idle
\t\tACTION SET
\t\t\tFOR motor;
\t\tEND_ACTION;
\t\tTRANSITION TO busy WHEN go;
\tEND_STEP;

\tSTEP busy
\t\tTRANSITION TO idle WHEN done;
\tEND_STEP;
END_CHART;

CHART second
\tINITIAL STEP idle
\t\tTRANSITION TO (left, right) WHEN start;
\tEND_STEP;

\tSTEP left
\tEND_STEP;

\tSTEP right
\tEND_STEP;

\tTRANSITION FROM (left, right) TO idle WHEN both;
END_CHART;
`;

const line = (source, re) => source.split('\n').findIndex((l) => re.test(l)) + 1;

// ---------------------------------------------------------------- parsing

test('the designed example parses into one Chart that owns every step and join', () => {
  const ast = IL.parse(SOME_CHART);
  assert.equal(ast.items.length, 1);
  const chart = ast.items[0];
  assert.equal(chart.type, 'Chart');
  assert.equal(chart.name, 'some_chart_example');
  assert.deepEqual(
    chart.body.map((n) => (n.type === 'Step' ? 'Step ' + n.name : n.type)),
    ['Step S1', 'Step S2', 'Step S3', 'Step S2_done', 'Step S3_done', 'JoinTransition', 'Step S4'],
  );
  assert.equal(chart.body[0].initial, true);
  assert.deepEqual(chart.body[0].body[0].to, ['S2', 'S3']);
  assert.deepEqual(chart.body[5].from, ['S2_done', 'S3_done']);
  assert.equal(chart.line, 1);
  assert.equal(chart.endLine, line(SOME_CHART, /END_CHART/));
});

test('the designed example prints back canonically (CHART block indented, steps separated)', () => {
  const { printed } = roundTrips(SOME_CHART);
  assert(printed.startsWith('CHART some_chart_example\n\t// Parallel branch'));
  assert(printed.includes('\n\tTRANSITION FROM (S2_done, S3_done) TO S4 WHEN t4;\n'));
  assert(printed.endsWith('\tEND_STEP;\nEND_CHART;\n'));
});

test('several charts in one file keep their own steps, even with equal step names', () => {
  const { ast, printed } = roundTrips(TWO_CHARTS);
  assert.equal(printed, TWO_CHARTS);
  assert.deepEqual(
    ast.items.map((c) => c.name),
    ['first', 'second'],
  );
  assert.equal(ast.items[0].body[0].name, 'idle');
  assert.equal(ast.items[1].body[0].name, 'idle');
});

test('declarations, charts and other languages can share a file', () => {
  const source =
    'VAR_INPUT\n\tgo : bool;\nEND_VAR;\n\n' +
    TWO_CHARTS +
    '\nRUNG r\n\tXIC go;\n\tOTE out;\nEND_RUNG;\n';
  const { ast } = roundTrips(source);
  assert.deepEqual(
    ast.items.map((i) => i.type),
    ['VarBlock', 'Chart', 'Chart', 'Rung'],
  );
});

test('an empty chart is allowed', () => {
  const { ast, printed } = roundTrips('CHART nothing_yet\nEND_CHART;\n');
  assert.deepEqual(ast.items[0].body, []);
  assert.equal(printed, 'CHART nothing_yet\nEND_CHART;\n');
});

test('chart comments are kept: leading, trailing, inside and after END_CHART', () => {
  const source = `// about the chart
CHART c // chart header
\t// about the first step
\tINITIAL STEP a
\tEND_STEP;
\t// last words
END_CHART; // end of c
`;
  const { ast, printed } = roundTrips(source);
  const chart = ast.items[0];
  assert.deepEqual(chart.leading, [' about the chart']);
  assert.equal(chart.trailing, ' chart header');
  assert.deepEqual(chart.body[0].leading, [' about the first step']);
  assert.deepEqual(chart.dangling, [' last words']);
  assert.equal(chart.endTrailing, ' end of c');
  assert.equal(printed, source);
});

test('block comments in a chart header and before END_CHART are kept', () => {
  const source = '(* all about c *)\nCHART c\n\tINITIAL STEP a\n\tEND_STEP;\n\t(* closing *)\nEND_CHART;\n';
  const { ast, printed } = roundTrips(source);
  assert.equal(ast.items[0].leading[0].text, '(* all about c *)');
  assert.equal(ast.items[0].dangling[0].text, '(* closing *)');
  assert(printed.includes('\t(* closing *)\nEND_CHART;'));
});

// ---------------------------------------------------------------- errors

test('a STEP outside of a CHART is rejected and the message names the fix', () => {
  const e = parseError('INITIAL STEP a\nEND_STEP;\n');
  assert.equal(e.line, 1);
  assert(/must be inside a CHART/.test(e.message), e.message);
  const e2 = parseError('STEP a\nEND_STEP;\n');
  assert(/must be inside a CHART/.test(e2.message), e2.message);
});

test('a synchronising TRANSITION outside of a CHART is rejected', () => {
  const e = parseError('CHART c\nINITIAL STEP a\nEND_STEP;\nEND_CHART;\nTRANSITION FROM (a, b) TO c WHEN x;\n');
  assert.equal(e.line, 5);
  assert(/must be inside a CHART/.test(e.message), e.message);
});

test('a step placed after END_CHART is rejected', () => {
  const e = parseError('CHART c\nINITIAL STEP a\nEND_STEP;\nEND_CHART;\nSTEP b\nEND_STEP;\n');
  assert.equal(e.line, 5);
});

test('a chart needs a name', () => {
  const e = parseError('CHART\n\tINITIAL STEP a\n\tEND_STEP;\nEND_CHART;\n');
  assert(/chart name/.test(e.message), e.message);
});

test('a missing END_CHART is reported at the end of the file', () => {
  const e = parseError('CHART c\n\tINITIAL STEP a\n\tEND_STEP;\n');
  assert(/missing END_CHART/.test(e.message), e.message);
  assert.equal(e.line, 4);
});

test('END_CHART without a semicolon is reported', () => {
  const e = parseError('CHART c\n\tINITIAL STEP a\n\tEND_STEP;\nEND_CHART\n');
  assert(/expected ';'/.test(e.message), e.message);
});

test('a CHART cannot be nested', () => {
  const e = parseError('CHART outer\nCHART inner\nEND_CHART;\nEND_CHART;\n');
  assert.equal(e.line, 2);
  assert(/nested/.test(e.message), e.message);
});

test('only steps and joins can sit in a chart', () => {
  const e = parseError('CHART c\n\tRUNG r\n\tEND_RUNG;\nEND_CHART;\n');
  assert.equal(e.line, 2);
  assert(/expected STEP, INITIAL STEP, TRANSITION or END_CHART/.test(e.message), e.message);
});

test('a step that is missing END_STEP is reported before END_CHART', () => {
  const e = parseError('CHART c\n\tINITIAL STEP a\n\t\tTRANSITION TO a WHEN x;\nEND_CHART;\n');
  assert(/missing END_STEP/.test(e.message), e.message);
  assert.equal(e.line, 4);
});

test('the unknown-item message lists CHART', () => {
  const e = parseError('WHATEVER x\n');
  assert(/CHART/.test(e.message), e.message);
});

// ---------------------------------------------------------------- queries

test('chartsOf, stepsOf and joinsOf work for one chart or for the whole file', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  assert.deepEqual(
    q.stepsOf(ast, first).map((s) => s.name),
    ['idle', 'busy'],
  );
  assert.deepEqual(
    q.stepsOf(ast, second).map((s) => s.name),
    ['idle', 'left', 'right'],
  );
  assert.equal(q.stepsOf(ast).length, 5, 'without a chart: the steps of every chart');
  assert.equal(q.joinsOf(ast, first).length, 0);
  assert.equal(q.joinsOf(ast, second).length, 1);
  assert.equal(q.joinsOf(ast).length, 1);
});

test('sfcAt reports the chart a node belongs to, and can select a chart', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  const secondIdle = second.body[0];
  const hit = q.sfcAt(ast, secondIdle.line);
  assert.equal(hit.k, 'step');
  assert.equal(hit.n, secondIdle);
  assert.equal(hit.chart, second);
  assert.equal(hit.list, second.body);

  const tr = q.sfcAt(ast, secondIdle.body[0].line);
  assert.equal(tr.k, 'tr');
  assert.equal(tr.chart, second);
  assert.equal(tr.st, secondIdle);

  const join = q.sfcAt(ast, second.body[3].line);
  assert.equal(join.k, 'join');
  assert.equal(join.chart, second);

  const chartHit = q.sfcAt(ast, first.line);
  assert.equal(chartHit.k, 'chart');
  assert.equal(chartHit.n, first);
  assert.equal(chartHit.list, ast.items);
});

test('activeChart: the chart of the selection, else the last chart, else null', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  assert.equal(q.activeChart(ast, first.body[1].line), first);
  assert.equal(q.activeChart(ast, second.body[1].line), second);
  assert.equal(q.activeChart(ast, 0), second);
  assert.equal(q.activeChart(IL.parse('RUNG r\nEND_RUNG;\n'), 0), null);
});

test('sfcOrder lists each chart followed by its joins, steps and their content', () => {
  const ast = IL.parse(TWO_CHARTS);
  const order = q.sfcOrder(ast);
  assert.deepEqual(
    order.filter((n) => n.type === 'Chart').map((n) => n.name),
    ['first', 'second'],
  );
  assert.equal(order[0].name, 'first');
  assert.equal(new Set(order).size, order.length, 'every node once');
  const secondAt = order.findIndex((n) => n.type === 'Chart' && n.name === 'second');
  assert.equal(order[secondAt + 1].type, 'JoinTransition', 'joins come first inside a chart');
});

// ---------------------------------------------------------------- edits

test('deleting a step only touches its own chart', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  assert.equal(edit.removeSfcNode(ast, first.body[1].line), true); // first.busy
  assert.deepEqual(
    q.stepsOf(ast, first).map((s) => s.name),
    ['idle'],
  );
  assert(!first.body[0].body.some((n) => n.type === 'Transition'), 'transitions to busy are gone');
  assert.deepEqual(
    q.stepsOf(ast, second).map((s) => s.name),
    ['idle', 'left', 'right'],
  );
  assert.equal(q.joinsOf(ast, second).length, 1, 'the other chart keeps its join');
});

test('deleting a step that a join uses removes the join of that chart only', () => {
  const ast = IL.parse(TWO_CHARTS);
  const second = q.chartsOf(ast)[1];
  edit.removeSfcNode(ast, second.body[1].line); // second.left
  assert.equal(q.joinsOf(ast, second).length, 0);
  assert.equal(q.chartsOf(ast)[0].body.length, 2);
});

test('deleting the initial step makes the next step of the same chart initial', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  edit.removeSfcNode(ast, first.body[0].line);
  assert.equal(first.body[0].name, 'busy');
  assert.equal(first.body[0].initial, true);
  assert.equal(second.body[0].initial, true, 'the other chart keeps its own initial step');
});

test('deleting a chart removes the chart and everything in it', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first] = q.chartsOf(ast);
  assert.equal(edit.removeSfcNode(ast, first.line), true);
  assert.deepEqual(
    q.chartsOf(ast).map((c) => c.name),
    ['second'],
  );
  assert.equal(IL.print(ast).includes('busy'), false);
});

test('renaming a step does not rename a step of the same name in another chart', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  edit.renameStep(ast, first.body[0], 'waiting', first);
  const text = IL.print(ast);
  assert.deepEqual(
    q.stepsOf(ast, first).map((s) => s.name),
    ['waiting', 'busy'],
  );
  assert.deepEqual(first.body[1].body[0].to, ['waiting'], 'its own transitions follow the rename');
  assert.deepEqual(
    q.stepsOf(ast, second).map((s) => s.name),
    ['idle', 'left', 'right'],
  );
  assert.deepEqual(second.body[3].to, ['idle'], 'the other chart is untouched');
  assert(text.includes('TRANSITION FROM (left, right) TO idle WHEN both;'));
});

// ---------------------------------------------------------------- rendering

test('every chart is drawn, one after another, under its own CHART label', () => {
  const ast = IL.parse(TWO_CHARTS);
  const svg = renderProgram(ast);
  assert(svg.includes('>CHART first</text>') && svg.includes('>CHART second</text>'));
  assert(svg.indexOf('CHART first') < svg.indexOf('>busy<'));
  assert(svg.indexOf('>busy<') < svg.indexOf('CHART second'));
  assert.equal((svg.match(/>idle<\/text>/g) || []).length, 2, 'idle is drawn once per chart');
  assert(svg.includes('>left</text>') && svg.includes('>busy</text>'));
  assert(svg.indexOf('>busy<') < svg.lastIndexOf('>idle<'), 'charts are drawn one after another');
});

test('a chart label is a handle that selects the CHART line', () => {
  const ast = IL.parse(TWO_CHARTS);
  const svg = renderProgram(ast);
  const chart = q.chartsOf(ast)[1];
  assert(new RegExp(`<g data-line="${chart.line}"><rect class="hit"[^>]*/><text[^>]*>CHART second`).test(svg));
});

test('an empty chart still draws its label', () => {
  const svg = renderProgram(IL.parse('CHART nothing_yet\nEND_CHART;\n'));
  assert(svg.includes('>CHART nothing_yet</text>'));
});

test('comments on a chart are drawn above it', () => {
  const svg = renderProgram(IL.parse('// the main sequence\nCHART c\n\tINITIAL STEP a\n\tEND_STEP;\nEND_CHART;\n'));
  assert(svg.includes('// the main sequence'));
});

test('the SFC status text counts charts when it is given the number', () => {
  assert.equal(modes.statusText('sfc', { charts: 2, steps: 5 }), 'OK. 2 charts, 5 steps');
  assert.equal(modes.statusText('sfc', { charts: 1, steps: 3 }), 'OK. 1 chart, 3 steps');
  assert.equal(modes.statusText('sfc', { steps: 5 }), 'OK. 5 steps');
});

// ---------------------------------------------------------------- examples

test('every .sfc example is made of charts and round-trips', () => {
  const dir = path.join(ROOT, 'examples');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sfc'));
  assert(files.length >= 4, 'expected the consolidated examples, including the multi-chart one');
  files.forEach((f) => {
    const { ast } = roundTrips(readExample(path.join(dir, f)));
    assert(q.chartsOf(ast).length >= 1, f + ' has a chart');
    assert(
      !ast.items.some((i) => i.type === 'Step' || i.type === 'JoinTransition'),
      f + ' has no step outside a chart',
    );
    q.chartsOf(ast).forEach((c) =>
      assert.equal(q.stepsOf(ast, c).filter((s) => s.initial).length, 1, f + ': one initial step'),
    );
  });
});

test('the multi-chart example holds more than one chart and renders them all', () => {
  const source = readExample(path.join(ROOT, 'examples/multiple-charts.sfc'));
  const ast = IL.parse(source);
  assert(q.chartsOf(ast).length >= 2);
  const svg = renderProgram(ast);
  q.chartsOf(ast).forEach((c) => assert(svg.includes(`>CHART ${c.name}</text>`), c.name));
  assert(svg.includes('>running<') && svg.includes('>filling<'), 'steps of both charts are drawn');
});

// ---------------------------------------------------------------- toolbar commands

function makeEditor(initialSource, line) {
  function control() {
    return {
      value: '',
      disabled: false,
      selectedValues: [],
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
        if (this.listeners.click) this.listeners.click();
      },
    };
  }
  const ids = [
    'sq', 'sto', 'nm', 'sc', 'sfcActionValue', 'sfcActionTargets', 'aact', 'uact', 'asb',
    'sfcAddChart', 'sinit', 'atr', 'utr', 'sfcAddFork', 'sfcForkTargets', 'sfcJoinSources',
    'sfcJoinTargets', 'sfcAddJoin', 'sfcUpdateJoin',
  ];
  const els = Object.fromEntries(ids.map((id) => [id, control()]));
  const state = { source: initialSource, note: '' };
  const sel = { line: line || 0 };
  const ed = {
    els,
    sel,
    note: (message) => {
      state.note = message;
    },
    tryParse: () => IL.parse(state.source),
    selection: {
      pick: (n) => {
        sel.line = n;
      },
    },
    rewrite(fn) {
      const ast = IL.parse(state.source);
      if (fn(ast) === false) return false;
      state.source = IL.print(ast);
      return true;
    },
  };
  const api = sfcCommands.install(ed);
  return { els, sel, state, ed, api };
}

test('Add step in an empty file creates a chart for it', () => {
  const { els, state } = makeEditor('');
  els.asb.click();
  const ast = IL.parse(state.source);
  assert.equal(q.chartsOf(ast).length, 1);
  assert.equal(ast.items[0].name, 'chart1');
  assert.equal(ast.items[0].body[0].name, 'step1');
  assert.equal(ast.items[0].body[0].initial, true);
});

test('Add chart appends an empty chart with a free name, or the typed one', () => {
  const { els, state } = makeEditor(TWO_CHARTS);
  els.sfcAddChart.click();
  assert.deepEqual(
    q.chartsOf(IL.parse(state.source)).map((c) => c.name),
    ['first', 'second', 'chart3'],
  );
  els.nm.value = 'cooling';
  els.sfcAddChart.click();
  assert.equal(q.chartsOf(IL.parse(state.source)).pop().name, 'cooling');
});

test('Add chart rejects a name that is taken or not an identifier', () => {
  const { els, state } = makeEditor(TWO_CHARTS);
  els.nm.value = 'first';
  els.sfcAddChart.click();
  assert.equal(q.chartsOf(IL.parse(state.source)).length, 2);
  assert(/chart with that name exists/.test(state.note), state.note);
  els.nm.value = '1bad';
  els.sfcAddChart.click();
  assert.equal(q.chartsOf(IL.parse(state.source)).length, 2);
});

test('Add chart is selected afterwards, so the next step goes into it', () => {
  const { els, sel, state } = makeEditor(TWO_CHARTS);
  els.nm.value = 'extra';
  els.sfcAddChart.click();
  const ast = IL.parse(state.source);
  assert.equal(sel.line, q.chartsOf(ast)[2].line, 'the new chart is the selection');
  els.nm.value = 'begin';
  els.asb.click();
  const after = IL.parse(state.source);
  const [first, second, extra] = q.chartsOf(after);
  assert.equal(extra.body[0].name, 'begin');
  assert.equal(extra.body[0].initial, true);
  assert.equal(first.body.length, 2);
  assert.equal(second.body.length, 4);
});

test('Add step goes into the chart of the selected step, with the next free step name', () => {
  const ast = IL.parse(TWO_CHARTS);
  const first = q.chartsOf(ast)[0];
  const { els, state } = makeEditor(TWO_CHARTS, first.body[0].line);
  els.asb.click();
  const after = IL.parse(state.source);
  const [a, b] = q.chartsOf(after);
  assert.deepEqual(
    a.body.map((s) => s.name),
    ['idle', 'step3', 'busy'],
    'inserted after the selected step, in the selected chart',
  );
  assert.equal(b.body.length, 4, 'the other chart is unchanged');
});

test('a step name may repeat in another chart but not within the same chart', () => {
  const first = q.chartsOf(IL.parse(TWO_CHARTS))[0];
  const ok = makeEditor(TWO_CHARTS, first.body[0].line);
  ok.els.nm.value = 'left'; // exists in `second`, not in `first`
  ok.els.asb.click();
  const added = IL.parse(ok.state.source);
  assert(q.stepsOf(added, q.chartsOf(added)[0]).some((s) => s.name === 'left'));
  assert.equal(q.stepsOf(added, q.chartsOf(added)[1]).filter((s) => s.name === 'left').length, 1);

  const dup = makeEditor(TWO_CHARTS, first.body[0].line);
  dup.els.nm.value = 'busy'; // already a step of `first`
  dup.els.asb.click();
  assert.equal(dup.state.source, TWO_CHARTS, 'a duplicate inside the same chart is rejected');
  assert(/step with that name exists/.test(dup.state.note), dup.state.note);
});

test('a transition can only target steps of its own chart', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first] = q.chartsOf(ast);
  const { els, state } = makeEditor(TWO_CHARTS, first.body[1].line); // first.busy
  els.sto.value = 'left'; // a step of `second`
  els.sc.value = 'go_on';
  els.atr.click();
  assert.equal(state.source, TWO_CHARTS, 'nothing is added');
  assert(/Unknown step/.test(state.note), state.note);

  els.sto.value = 'idle';
  els.atr.click();
  const after = IL.parse(state.source);
  const busy = q.chartsOf(after)[0].body[1];
  assert.equal(busy.body.length, 2);
  assert.deepEqual(busy.body[1].to, ['idle']);
  assert.equal(busy.body[1].cond, 'go_on');
});

test('Add sync join puts the join into the chart of the selection', () => {
  const ast = IL.parse(TWO_CHARTS);
  const second = q.chartsOf(ast)[1];
  const { els, state, api } = makeEditor(TWO_CHARTS, second.body[1].line);
  api.fillSteps(ast);
  api.setSelectedValues(els.sfcJoinSources, ['left', 'right']);
  api.setSelectedValues(els.sfcJoinTargets, ['idle']);
  els.sc.value = 'again';
  els.sfcAddJoin.click();
  const after = IL.parse(state.source);
  const [a, b] = q.chartsOf(after);
  assert.equal(q.joinsOf(after, a).length, 0);
  assert.equal(q.joinsOf(after, b).length, 2);
  assert.equal(b.body[b.body.length - 1].cond, 'again');
});

test('Make initial only changes the chart of the selected step', () => {
  const ast = IL.parse(TWO_CHARTS);
  const first = q.chartsOf(ast)[0];
  const { els, state } = makeEditor(TWO_CHARTS, first.body[1].line); // first.busy
  els.sinit.click();
  const [a, b] = q.chartsOf(IL.parse(state.source));
  assert.deepEqual(
    a.body.map((s) => s.initial),
    [false, true],
  );
  assert.equal(b.body[0].initial, true, 'the other chart keeps its initial step');
});

test('Add action does nothing while only a chart is selected', () => {
  const ast = IL.parse(TWO_CHARTS);
  const { els, state } = makeEditor(TWO_CHARTS, q.chartsOf(ast)[0].line);
  els.nm.value = 'lamp';
  els.aact.click();
  assert.equal(state.source, TWO_CHARTS);
});

test('the step pickers show the steps of the selected chart only', () => {
  const ast = IL.parse(TWO_CHARTS);
  const [first, second] = q.chartsOf(ast);
  const { els, sel, api } = makeEditor(TWO_CHARTS, first.body[0].line);
  api.fillSteps(ast);
  assert(els.sto.innerHTML.includes('busy') && !els.sto.innerHTML.includes('left'));
  sel.line = second.body[1].line;
  api.fillSteps(ast);
  assert(els.sto.innerHTML.includes('left') && !els.sto.innerHTML.includes('busy'));
});

// ---------------------------------------------------------------- rename command

test('renaming a selected chart changes its name; a taken name is refused', () => {
  const ast = IL.parse(TWO_CHARTS);
  const first = q.chartsOf(ast)[0];
  const state = { source: TWO_CHARTS, note: '' };
  const sel = { line: first.line, rung: 0, from: 0, to: 0 };
  const els = { ren: { listeners: {}, addEventListener(n, f) { this.listeners[n] = f; } }, rn: { value: '' } };
  const ed = {
    els: Object.assign(els, { src: state }),
    sel,
    tryParse: () => IL.parse(state.source),
    parseOrNote: () => IL.parse(state.source),
    note: (m) => {
      state.note = m;
    },
    write: (a) => {
      state.source = IL.print(a);
    },
    update: () => {},
    commit: (a) => {
      state.source = IL.print(a);
    },
    selection: { pick: (n) => (sel.line = n), markRung: () => {} },
    edit: () => {},
  };
  Object.defineProperty(ed.els.src, 'value', { get: () => state.source });
  renameCommands.install(ed);
  els.ren.value = '';
  els.rn.value = 'second';
  els.ren.listeners.click();
  assert.equal(state.source, TWO_CHARTS, 'a taken name is refused');
  assert(/chart with that name exists/.test(state.note), state.note);

  els.rn.value = 'primary';
  els.ren.listeners.click();
  assert.deepEqual(
    q.chartsOf(IL.parse(state.source)).map((c) => c.name),
    ['primary', 'second'],
  );
  assert.equal(sel.line, q.chartsOf(IL.parse(state.source))[0].line, 'the renamed chart stays selected');
});

test('the SFC step delete menu offers local and global choices above the step', () => {
  const toolbar = fs.readFileSync(path.join(ROOT, 'js/editor/floating-toolbar.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(toolbar, /function chooseStepDelete\(line, done\)/);
  assert.match(
    toolbar,
    /if \(dismissStepHover\) dismissStepHover\(\);\s*showPop\('sfc-step-delete'\)/,
    'the step hover menu is dismissed before the delete menu opens',
  );
  assert.match(toolbar, /if \(!pop\.hidden\) return hideHover\(\);/, 'hover chips stay hidden while a popover is open');
  assert.match(toolbar, /placeAbove\(stepEl\)/);
  assert.match(
    toolbar,
    /near\('\.sfc-action-qualifier'\)[\s\S]*?openChoice\('qualifier'/,
    'double-clicking the qualifier box opens the action-qualifier menu',
  );
  assert.match(
    toolbar,
    /ed\.sfc\.setActionQualifier\(value, context\)/,
    'the qualifier menu changes only the action type, not its FOR targets',
  );
  assert.match(toolbar, /ed\.sfc\.qualifierTimed\(value\)/, 'timed qualifiers ask for a duration');
  assert.match(toolbar, /openPromptAt\(x, y, '', 'time, e\.g\. T#5s'/, 'the duration prompt opens by the letter');
  assert.match(toolbar, /near\('\.sfc-qualifier-time'\)/, 'the duration itself is double-click editable');
  assert(
    toolbar.indexOf("near('.sfc-qualifier-time')") <
      toolbar.indexOf("near('.sfc-action-qualifier')"),
    'the duration handler runs before the enclosing qualifier menu',
  );
  assert.match(toolbar, /ed\.sfc\.setActionTime\(box, value\)/, 'editing the duration leaves the qualifier alone');
  assert.match(css, /\.sfc-qualifier-time:hover > \.bx/, 'the duration box reacts on hover');
  assert.match(css, /\.sfc-qualifier-time-text/);
  assert.match(toolbar, /key === 'l' \|\| key === 'g'/);
  assert.match(css, /\.ft-stepchoice\s*\{/);
  assert.match(css, /\.ft-stepkey\s*\{/);
});

test('SFC connection nodes open a nearby step-and-transition form', () => {
  const commands = fs.readFileSync(path.join(ROOT, 'js/editor/commands/sfc.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(commands, /closest\('\.sfc-node'\)/);
  assert.match(commands, /dialogUi\s*\.open\(doc, \{[\s\S]*?anchor: nodeEl/);
  assert.match(commands, /id: 'name',[\s\S]*?id: 'condition'/);
  assert.match(commands, /edit\.insertSfcStepAtNode\(\s*next,/);
  assert.match(css, /\.sfc-node-dot\s*\{/);
});

test('SFC step hover chips stay away while the pointer is pressed or dragging', () => {
  const toolbar = fs.readFileSync(path.join(ROOT, 'js/editor/floating-toolbar.js'), 'utf8');
  assert.match(
    toolbar,
    /els\.view\.addEventListener\('pointerdown', \(\) => dismissStepHover\(\), true\)/,
    'a press cancels the pending chips',
  );
  assert.match(
    toolbar,
    /addEventListener\('mouseover', \(ev\) => \{\s*if \(mode\(\) !== 'sfc'\) return;\s*if \(ev\.buttons\) return hideHover\(\);/,
    'hovering with a button held shows no chips',
  );
});

test('SFC parallel branches can be dragged and swapped with a smooth shift', () => {
  const commands = fs.readFileSync(path.join(ROOT, 'js/editor/commands/sfc.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(commands, /data-sfc-branch/);
  assert.match(commands, /swapSfcBranches\(\s*ast,\s*drag\.sourceLine,\s*drag\.sourceKind/);
  assert.match(commands, /sfc-branch-shifting/);
  assert.match(commands, /ev\.preventDefault\(\);/, 'the branch drag stops native text selection');
  assert.match(commands, /branchDrag\.minDx/, 'the branch travel is clamped to the graph');
  assert.match(commands, /branchDrag\.maxDx/);
  assert.match(commands, /els\.view\.getBoundingClientRect/, 'the visible canvas edge is respected');
  assert.match(
    commands,
    /entry\.sourceKind !== branchDrag\.sourceKind[\s\S]*?entry\.sourceLine !== branchDrag\.sourceLine/,
    'only siblings from the same fork/join can be swap targets',
  );
  assert.match(css, /\.sfc-branch-shifting\s*\{[^}]*transition:\s*transform/s);
  assert.match(css, /\.sfc-branch-settling\s*\{[^}]*transition:\s*transform\s+90ms/s);
  assert.match(css, /#view \[data-sfc-branch\]\s*\{[^}]*user-select:\s*none/s);
});

test('SFC steps can be Shift-dragged in any direction to exchange contents', () => {
  const commands = fs.readFileSync(path.join(ROOT, 'js/editor/commands/sfc.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(
    commands,
    /swapSfcStepContents\(\s*ast,\s*drag\.line,\s*drag\.targetLine,\s*!!ed\.crossDragEnabled,?\s*\)/,
  );
  assert.match(commands, /!ev\.shiftKey/);
  assert.match(commands, /Math\.hypot\(dx, dy\)/, 'step drags work diagonally, not only vertically');
  assert.match(commands, /translate\(\$\{dx\}px, \$\{dy\}px\)/);
  assert.match(css, /\.sfc-step-settling\s*\{[^}]*transition:\s*transform\s+90ms/s);
});

test('SFC transition conditions can be Shift-dragged to exchange WHEN expressions', () => {
  const commands = fs.readFileSync(path.join(ROOT, 'js/editor/commands/sfc.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(commands, /data-sfc-condition-line/);
  assert.match(
    commands,
    /swapSfcConditions\(\s*ast,\s*drag\.line,\s*drag\.targetLine,\s*!!ed\.crossDragEnabled,?\s*\)/,
  );
  assert.match(css, /\.sfc-condition-settling\s*\{[^}]*transition:\s*transform\s+90ms/s);
});

test('SFC action boxes can be Shift-dragged onto another step', () => {
  const commands = fs.readFileSync(path.join(ROOT, 'js/editor/commands/sfc.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(commands, /data-sfc-action-box/);
  assert.match(commands, /!el\.classList\.contains\('sfc-step'\)/, 'only the actual step group can start a step swap');
  assert.match(
    commands,
    /moveSfcActionBoxToStep\(\s*ast,\s*drag\.actionLine,\s*drag\.scopeLine,\s*drag\.targetLine,\s*!!ed\.crossDragEnabled,?\s*\)/,
    'the dragged action box moves individually',
  );
  assert.match(css, /\.sfc-action-settling\s*\{[^}]*transition:\s*transform\s+90ms/s);
  assert.match(css, /\.sfc-action-drop-target/);
});

console.log(`\n${passed} SFC chart tests passed`);
