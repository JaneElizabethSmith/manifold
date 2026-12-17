// Deleting a selected SFC rail (the bar of alternative transitions) removes every transition
// it joins, and a single selected transition is removed on its own.
'use strict';
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const deleteCommands = require(path.join(ROOT, 'js/editor/commands/delete.js'));
const selection = require(path.join(ROOT, 'js/editor/selection.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));

const SOURCE = `CHART alt
\tINITIAL STEP S1
\t\tTRANSITION TO S2 WHEN t1;
\t\tTRANSITION TO S3 WHEN t2;
\tEND_STEP;

\tSTEP S2
\t\tTRANSITION TO S4 WHEN t3;
\tEND_STEP;

\tSTEP S3
\t\tTRANSITION TO S4 WHEN t4;
\tEND_STEP;

\tSTEP S4
\tEND_STEP;
END_CHART;
`;

function makeEditor(sel) {
  let click = null;
  const els = {
    src: { value: SOURCE },
    del: { disabled: false, addEventListener: (ev, fn) => (click = fn) },
  };
  const ed = {
    els,
    sel,
    write: (tree) => (els.src.value = IL.print(tree)),
    update: () => {},
  };
  deleteCommands.install(ed);
  return { els, click: () => click() };
}

const transitions = (text) =>
  q
    .stepsOf(IL.parse(text), q.chartsOf(IL.parse(text))[0])
    .flatMap((s) => s.body.filter((b) => b.type === 'Transition').map((b) => b.cond));

{
  const ast = IL.parse(SOURCE);
  const svg = renderProgram(ast, {});
  const found = [...svg.matchAll(/<g data-rail="([^"]*)">/g)].map((m) => m[1].split(' ').map(Number));
  assert.strictEqual(found.length, 2, 'diverge rail and converge rail');
  const s1 = q.stepsOf(ast, q.chartsOf(ast)[0])[0];
  const firstLine = s1.body.find((n) => n.type === 'Transition').line;
  // rails[0] is the diverge rail (it holds S1's transitions), rails[1] the converge rail.
  const rails = found.slice().sort((x) => (x.includes(firstLine) ? -1 : 1));

  // The diverge rail takes t1 and t2 with it.
  const diverge = selection.createSelection();
  diverge.rail = rails[0];
  const a = makeEditor(diverge);
  a.click();
  assert.deepStrictEqual(transitions(a.els.src.value).sort(), ['t3', 't4']);
  assert.strictEqual(diverge.rail, null, 'the selection is cleared afterwards');

  // The converge rail takes t3 and t4 with it.
  const converge = selection.createSelection();
  converge.rail = rails[1];
  const b = makeEditor(converge);
  b.click();
  assert.deepStrictEqual(transitions(b.els.src.value).sort(), ['t1', 't2']);

  // One transition selected by itself still goes alone.
  const one = selection.createSelection();
  one.line = firstLine;
  const c = makeEditor(one);
  c.click();
  assert.deepStrictEqual(transitions(c.els.src.value).sort(), ['t2', 't3', 't4']);
}
console.log('sfc rail delete: ok');
