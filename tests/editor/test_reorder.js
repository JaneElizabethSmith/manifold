const assert = require('assert');
const { moveBefore, insertionIndex, siblingKey } = require('../../js/editor/reorder.js');

const a = ['a', 'b', 'c', 'd'];
assert.strictEqual(moveBefore(a, 0, 3), 2);
assert.deepStrictEqual(a, ['b', 'c', 'a', 'd']);
const b = ['a', 'b', 'c', 'd'];
moveBefore(b, 3, 1);
assert.deepStrictEqual(b, ['a', 'd', 'b', 'c']);
const c = ['a', 'b', 'c'];
moveBefore(c, 0, null);
assert.deepStrictEqual(c, ['b', 'c', 'a']);
assert.strictEqual(insertionIndex([10, 30, 50], 35), 2);
assert.strictEqual(insertionIndex([10, 30, 50], 5), 0);
assert.strictEqual(insertionIndex([10, 30, 50], 99), 3);
assert.strictEqual(siblingKey('task|plc1|fast'), 'task|plc1');
assert.strictEqual(siblingKey('res|plc1'), 'res');
console.log('reorder: ok');

const { nearestCenter, displacement } = require('../../js/editor/reorder.js');
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
// a single column of three 100x50 cards
const col = [rect(0, 0, 100, 50), rect(0, 60, 100, 50), rect(0, 120, 100, 50)];
assert.strictEqual(nearestCenter(col, 50, 130), 2);
assert.strictEqual(nearestCenter(col, 50, 5), 0);
// dragging card 0 down to slot 2: card 1 and 2 move up one place
const d1 = displacement(col, 0, 2);
assert.ok(d1[0].dragged);
assert.strictEqual(d1[1].dy, 0 - 60);
assert.strictEqual(d1[2].dy, 60 - 120);
assert.strictEqual(d1[1].dx, 0);
// dragging card 2 up to slot 0: card 0 and 1 move down one place
const d2 = displacement(col, 2, 0);
assert.strictEqual(d2[0].dy, 60 - 0);
assert.strictEqual(d2[1].dy, 120 - 60);
assert.ok(d2[2].dragged);
// no move: nobody shifts
const d3 = displacement(col, 1, 1);
assert.strictEqual(d3[0].dy, 0);
assert.strictEqual(d3[2].dy, 0);
console.log('reorder displacement: ok');

const { nearestCenterY } = require('../../js/editor/reorder.js');
// three stacked blocks of different heights
const blocks = [rect(0, 0, 300, 120), rect(0, 140, 300, 60), rect(0, 220, 300, 200)];
assert.strictEqual(nearestCenterY(blocks, 10), 0);
assert.strictEqual(nearestCenterY(blocks, 250), 2);
// dragging block 0 down to slot 2: blocks 1 and 2 slide up by their neighbour's offset
const b1 = displacement(blocks, 0, 2);
assert.strictEqual(b1[1].dy, 0 - 140);
assert.strictEqual(b1[2].dy, 140 - 220);
// dragging the last block to the top: the others slide down
const b2 = displacement(blocks, 2, 0);
assert.strictEqual(b2[0].dy, 140 - 0);
assert.strictEqual(b2[1].dy, 220 - 140);
console.log('reorder block displacement: ok');

const IL = require('../../js/il.js');
const { moveTo, planBlockMove } = require('../../js/editor/reorder.js');

// Dropping an element into a slot puts it AT that slot, in both directions. The old
// "insert before the target" rule did nothing for a downward drag (the reported bug).
const m1 = ['a', 'b', 'c', 'd'];
assert.strictEqual(moveTo(m1, 0, 1), 1);
assert.deepStrictEqual(m1, ['b', 'a', 'c', 'd']);
const m2 = ['a', 'b', 'c', 'd'];
assert.strictEqual(moveTo(m2, 3, 1), 1);
assert.deepStrictEqual(m2, ['a', 'd', 'b', 'c']);
const m3 = ['a', 'b', 'c', 'd'];
moveTo(m3, 1, 1);
assert.deepStrictEqual(m3, ['a', 'b', 'c', 'd']);
console.log('reorder moveTo: ok');

// The block drag commit, checked against a real program. This is the variable-highlight.ld
// case: dragging the first rung down onto the second must swap them.
const source =
  'VAR\n\tx : bool;\nEND_VAR;\n' +
  'RUNG a\n\tXIC x;\nEND_RUNG;\n' +
  'RUNG b\n\tXIC x;\nEND_RUNG;\n' +
  'RUNG c\n\tXIC x;\nEND_RUNG;\n';
const rungLines = (ast) => ast.items.filter((it) => it.type === 'Rung').map((it) => it.line);
const rungNames = (ast) => ast.items.filter((it) => it.type === 'Rung').map((it) => it.name);

// drag the first rung down onto the second
{
  const ast = IL.parse(source);
  const [a, b] = rungLines(ast);
  assert.strictEqual(planBlockMove(ast, a, b), true);
  assert.deepStrictEqual(rungNames(ast), ['b', 'a', 'c']);
}
// drag the last rung up to the first
{
  const ast = IL.parse(source);
  const lines = rungLines(ast);
  planBlockMove(ast, lines[2], lines[0]);
  assert.deepStrictEqual(rungNames(ast), ['c', 'a', 'b']);
}
// drag the first rung to the end
{
  const ast = IL.parse(source);
  const lines = rungLines(ast);
  planBlockMove(ast, lines[0], lines[2]);
  assert.deepStrictEqual(rungNames(ast), ['b', 'c', 'a']);
}
// an unknown line changes nothing
{
  const ast = IL.parse(source);
  assert.strictEqual(planBlockMove(ast, 9999, rungLines(ast)[0]), false);
  assert.deepStrictEqual(rungNames(ast), ['a', 'b', 'c']);
}
console.log('reorder block move: ok');
