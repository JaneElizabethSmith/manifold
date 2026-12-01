'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../js/il.js');
const { createIndex } = require('../js/hd-index.js');
const holon = require('../js/render/holon.js');
const V = require('../js/validation/holon.js');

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

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('ECC toolbar follows SFC add/update conventions for each editable element', () => {
  [
    'eccAddStep', 'eccMakeInitial', 'eccUpdateStep',
    'eccAddTransition', 'eccUpdateTransition',
    'eccAddAction', 'eccUpdateAction',
  ].forEach((id) => assert.ok(html.includes(`id="${id}"`), `${id} is present`));
  assert.ok(html.includes('id="eccTarget" aria-label="ECC transition target"'), 'transition targets use a state selector');
  assert.ok(!html.includes('id="eccUpdate"'), 'the generic Update selected control is removed');
});
const ex = (f) => fs.readFileSync(path.join(__dirname, '..', 'examples', f), 'utf8');
const fresh = () => createIndex(IL.parse);

test('a block is found by its name after its file is read', () => {
  const i = fresh();
  assert.deepStrictEqual(i.update('a/basic.hd', ex('holon-block-basic.hd')), { ok: true, name: 'holon_block_basic', error: null });
  assert.strictEqual(i.resolve('holon_block_basic').type, 'BasicBlock');
  assert.strictEqual(i.pathOf('holon_block_basic'), 'a/basic.hd');
  assert.strictEqual(i.resolve('nothing'), null);
});

test('a file that stops parsing keeps its last good block', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-block-basic.hd'));
  const r = i.update('b.hd', 'BASIC holon_block_basic\n\tEVENT_INPUT\n');
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.length > 0);
  assert.strictEqual(r.name, 'holon_block_basic');
  assert.ok(i.resolve('holon_block_basic'));
});

test('a file with no block is dropped from the index', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-block-basic.hd'));
  i.update('b.hd', '');
  assert.strictEqual(i.resolve('holon_block_basic'), null);
});

test('a renamed block is found by the new name only', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-block-basic.hd'));
  i.update('b.hd', ex('holon-block-basic.hd').replace(/holon_block_basic/g, 'renamed'));
  assert.ok(i.resolve('renamed'));
  assert.strictEqual(i.resolve('holon_block_basic'), null);
  assert.deepStrictEqual(i.names(), ['renamed']);
});

test('duplicate names are reported and the first path wins, whatever the read order', () => {
  const a = fresh();
  a.update('z/b.hd', ex('holon-block-basic.hd'));
  a.update('a/b.hd', ex('holon-block-basic.hd'));
  const b = fresh();
  b.update('a/b.hd', ex('holon-block-basic.hd'));
  b.update('z/b.hd', ex('holon-block-basic.hd'));
  [a, b].forEach((i) => {
    assert.deepStrictEqual(i.duplicates(), [{ name: 'holon_block_basic', paths: ['a/b.hd', 'z/b.hd'] }]);
    assert.strictEqual(i.pathOf('holon_block_basic'), 'a/b.hd');
  });
});

test('replaceAll drops files that are gone and keeps the last good block of a broken one', () => {
  const i = fresh();
  i.update('one.hd', ex('holon-block-basic.hd'));
  i.update('two.hd', ex('holon-block-service.hd'));
  const errors = i.replaceAll([{ path: 'one.hd', text: 'BASIC broken\n' }, { path: 'three.hd', text: ex('holon-block-composite.hd') }]);
  assert.deepStrictEqual(Object.keys(errors), ['one.hd']);
  assert.deepStrictEqual(i.names(), ['holon_block_basic', 'holon_block_composite']);
  assert.strictEqual(i.resolve('holon_block_service'), null);
});

test('a failed parse does not change the version, a successful one does', () => {
  const i = fresh();
  const v0 = i.version;
  i.update('a.hd', ex('holon-block-basic.hd'));
  const v1 = i.version;
  assert.ok(v1 > v0);
  i.update('a.hd', ex('holon-block-basic.hd'));
  assert.ok(i.version > v1); // a fresh parse is a fresh node
  const v2 = i.version;
  i.update('a.hd', 'BASIC broken\n');
  assert.strictEqual(i.version, v2);
});

test('the renderer shows the full pins of an instance that the index resolves', () => {
  const i = fresh();
  i.update('basic.hd', ex('holon-block-basic.hd'));
  const composite = IL.parse(ex('holon-block-composite.hd')).items[0];
  const without = holon.renderHolon(composite, {});
  const withIndex = holon.renderHolon(composite, { resolveBlock: (n) => i.resolve(n) });
  assert.ok(without.out.includes('hd-unresolved'));
  assert.ok(!withIndex.out.includes('hd-unresolved'));
  assert.ok(withIndex.out.includes('client_request_event'));
  assert.ok(withIndex.out.includes('server_indication_event'));
});

test('the validator checks the wiring of a composite against the indexed block', () => {
  const i = fresh();
  i.update('basic.hd', ex('holon-block-basic.hd'));
  const bad = IL.parse(ex('holon-block-composite.hd').replace('TO implementation.initialization_event', 'TO implementation.client_request_event')).items[0];
  const d = V.validateHolon(bad, { resolve: (n) => i.resolve(n) });
  assert.deepStrictEqual(d.map((x) => x.code), ['EVENT_TYPE_MISMATCH']);
});

console.log(passed + ' hd index tests passed');
