const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const PF = require(path.join(ROOT, 'js/program-file.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const block = require(path.join(ROOT, 'js/render/block.js'));
const { applyBlockType } = require(path.join(ROOT, 'js/editor/floating-toolbar.js'));

const load = (file) => {
  let src = fs.readFileSync(path.join(ROOT, 'examples', file), 'utf8');
  if (PF.appliesTo(file)) src = PF.unwrap(src).body;
  return IL.parse(src);
};

// Ladder instruction: the op on the line changes AND the shared PT pin is kept.
{
  const ast = load('function-blocks.ld');
  const before = q.flat(ast).find((n) => n.instance === 't_off');
  assert.strictEqual(before.op, 'TOF');
  assert.strictEqual(q.findDecl(ast, 't_off').typeRef, 'tof');
  assert.strictEqual(applyBlockType(ast, 't_off', 'TONR', q, block.pinsOf), true);
  const printed = IL.print(ast);
  assert(/TONR t_off\(/.test(printed), 'the source line is now "TONR t_off(...)"');
  assert(!/TOF t_off\(/.test(printed), 'the old "TOF t_off" is gone');
  assert(/PT := T#2s/.test(printed), 'the shared PT pin keeps its preset');
  assert.strictEqual(q.findDecl(ast, 't_off').typeRef, 'tonr', 'the declared type follows');
  const again = IL.parse(printed);
  const node = q.flat(again).find((n) => n.instance === 't_off');
  assert.strictEqual(node.op, 'TONR');
  assert.strictEqual(node.args.find((a) => a.name === 'PT').value, 'T#2s');
}

// Changing to a type with no shared pin drops the old ones.
{
  const ast = load('function-blocks.ld');
  assert.strictEqual(applyBlockType(ast, 't_off', 'CTU', q, block.pinsOf), true);
  const printed = IL.print(ast);
  assert(/CTU t_off\(/.test(printed));
  const node = q.flat(IL.parse(printed)).find((n) => n.instance === 't_off');
  assert(!node.args.some((a) => a.name === 'PT'), 'a counter has no PT pin, so the preset is dropped');
}

// FBD function block: the declared type changes and a shared pin (CLK) survives.
{
  const ast = load('function-blocks.fbd');
  const call = q.callNamed(ast, 'rt');
  call.s.args = [{ name: 'CLK', value: 'start_pb' }];
  assert.strictEqual(q.findDecl(ast, 'rt').typeRef, 'r_trig');
  assert.strictEqual(applyBlockType(ast, 'rt', 'f_trig', q, block.pinsOf), true);
  assert.strictEqual(q.findDecl(ast, 'rt').typeRef, 'f_trig');
  const printed = IL.print(ast);
  assert(/rt\(CLK := start_pb\)/.test(printed), 'the shared CLK pin survives');
  IL.parse(printed);
}

console.log('block type: ok');
