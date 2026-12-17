'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const block = require(path.join(ROOT, 'js/render/block.js'));
const fbd = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
const ladder = require(path.join(ROOT, 'js/editor/commands/ladder.js'));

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

const GATES = { and: 'and', or: 'or', not: 'not', nand: 'not_and', nor: 'not_or', xor: 'exclusive_or', xnor: 'exclusive_not_or', imply: 'imply', nimply: 'not_imply' };

test('every logic gate is a block with the in1/in2 (or in) and out pins', () => {
  Object.keys(GATES).forEach((gate) => {
    const pins = block.pinsOf(gate);
    assert.ok(pins, gate + ' is not in the block library');
    assert.deepStrictEqual(pins.i, gate === 'not' ? ['in'] : ['in1', 'in2'], gate);
    assert.deepStrictEqual(pins.o, ['out'], gate);
  });
});

test('every logic gate has an icon in assets/block-icons/gates', () => {
  Object.values(GATES).forEach((file) =>
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/block-icons/gates', file + '.svg')), file + '.svg is missing'),
  );
});

test('Reset-Set is stored with the gates, not common blocks', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/block-icons/gates/reset_set.svg')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'assets/block-icons/common/reset_set.svg')));
});

test('comparison icon folder contains the not-equal comparator', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/block-icons/logic/not_equal.svg')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'assets/block-icons/arithmetic/not_equal.svg')));
});

test('FBD no longer offers Error or Delay as built-in blocks', () => {
  const offered = fbd.BLOCK_GROUPS.reduce((all, group) => all.concat(group[1]), []);
  assert.ok(!offered.includes('error'));
  assert.ok(!offered.includes('delay'));
  assert.deepStrictEqual(
    fbd.BLOCK_GROUPS.find((group) => group[0] === 'Logic')[1],
    ['gt', 'ge', 'lt', 'le', 'eq', 'ne'],
  );
  assert.deepStrictEqual(
    fbd.BLOCK_GROUPS.find((group) => group[0] === 'Gates')[1],
    ['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'imply', 'nimply'],
  );
  assert.strictEqual(fbd.blockType('sel', 'real'), 'sel_real');
  assert.strictEqual(block.pinsOf('error'), null);
  assert.strictEqual(block.pinsOf('delay'), null);
});

test('ladder offers no gates; SEL is a keyword-based ladder block', () => {
  const groups = ladder.BLOCK_GROUPS.map(([label]) => label);
  assert.ok(!groups.includes('Gates'), 'ladder offers no gate group');
  const offered = ladder.BLOCK_GROUPS.reduce((all, group) => all.concat(group[1]), []);
  ['AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR', 'XNOR', 'IMPLY', 'NIMPLY'].forEach((op) =>
    assert.ok(!offered.includes(op), op + ' is not offered in ladder'),
  );
  assert.deepStrictEqual(ladder.BLOCK_GROUPS.find((group) => group[0] === 'Select')[1], ['SEL']);
  assert.ok(offered.includes('SR') && offered.includes('RS'), 'set/reset blocks stay');
  // gates that already exist in a program are still plain function-block calls
  assert.deepStrictEqual(ladder.buildNode('INS', 'and1', 'AND'), {
    type: 'FbCall', name: 'and1', args: [],
  });
  // SEL becomes a keyword-based ladder block: SEL sel1();
  assert.deepStrictEqual(ladder.buildNode('INS', 'sel1', 'SEL'), {
    type: 'Select', op: 'SEL', instance: 'sel1', args: [],
  });
});

console.log(passed + ' passed');
