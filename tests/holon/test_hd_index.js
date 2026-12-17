'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const { createIndex } = require('../../js/hd-index.js');
const holon = require('../../js/render/holon.js');
const V = require('../../js/validation/holon.js');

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

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

test('ECC toolbar follows SFC add/update conventions for each editable element', () => {
  [
    'eccAddStep', 'eccMakeInitial', 'eccUpdateStep',
    'eccAddTransition', 'eccUpdateTransition',
    'eccAddAction', 'eccUpdateAction',
  ].forEach((id) => assert.ok(html.includes(`id="${id}"`), `${id} is present`));
  assert.ok(html.includes('id="eccTarget" aria-label="ECC transition target"'), 'transition targets use a state selector');
  assert.ok(!html.includes('id="eccUpdate"'), 'the generic Update selected control is removed');
});
const ex = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'examples', f), 'utf8');
const fresh = () => createIndex(IL.parse);

test('Add action asks only for the algorithm; output event chips apply on click without Apply', () => {
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'floating-toolbar.js'), 'utf8');
  const hd = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'commands', 'hd.js'), 'utf8');
  assert.match(
    toolbar,
    /\{ label: 'Action', group: 'Chart', click: '#eccAddAction', inputs: \[text\('eccAlgorithm', 'algorithm'\)\], needs: 'Select a step first\.' \}/,
  );
  assert.match(toolbar, /appendHdEventOptions/, 'the double-click event menu still lists event options');
  assert.match(toolbar, /'Add output event'/, 'the action context menu has a separate Add output event option');
  assert.match(toolbar, /openHdAddEvent/, 'Add output event opens the event choices');
  assert.match(toolbar, /if \(target && target\.eventIndex === null\)/, 'right-clicking an event row does not list event options');
  assert.doesNotMatch(toolbar, /target\.eventIndex !== null/, 'event-row right-click never shows direct option chips');
  assert.match(toolbar, /if \(!active\) applyHdActionEvent\(target\.line, name\)/, 'choosing an already emitted option keeps it');
  assert.doesNotMatch(toolbar, /removeEccActionEvent/, 'event option clicks never delete an emission');
  assert.doesNotMatch(toolbar, /make\('button', 'ft-chip', 'Apply'\)/, 'event chips have no separate Apply button');
  assert.match(hd, /hdEdit\.eccAction\(block, line, els\.eccAlgorithm\.value, ''\)/, 'Add action creates no events');
});

test('context Add transition and Add action open the styled composer card', () => {
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'floating-toolbar.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  assert.match(toolbar, /function openAddCard\(/);
  assert.match(toolbar, /openAddCard\(item, x, y, addShared\.shared\)/);
  assert.match(toolbar, /ft-context', 'ft-card', 'ft-add-pop'/, 'the popup uses the composer card classes');
  assert.match(css, /\.ft-pop\.ft-context\.ft-add-pop\s*\{/, 'the add popup has its own card styling');
  const addPopCss = css.match(/\.ft-pop\.ft-context\.ft-add-pop\s*\{([^}]*)\}/);
  assert.ok(addPopCss && !/linear-gradient|color-mix|box-shadow/.test(addPopCss[1]), 'the popup keeps the plain panel shading');
  assert.match(css, /\.ft-card \.ft-field select/, 'card fields style the target-state select');
});

test('the context menu orders Add commands before Rename and Delete', () => {
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'floating-toolbar.js'), 'utf8');
  const start = toolbar.indexOf('function openContext(');
  const end = toolbar.indexOf('\n    function openOutline(', start);
  const ctx = toolbar.slice(start, end);
  const addItemsAt = ctx.indexOf('addItems()');
  const renameAt = ctx.indexOf('const field = renameIds();');
  const deleteAt = ctx.indexOf("if ($('del') && !$('del').disabled) chip('Delete'");
  assert.ok(addItemsAt > 0 && renameAt > addItemsAt && deleteAt > renameAt, 'Add transition/Action precede Rename and Delete');
});

test('ECC steps use Rename while action names use the algorithm choice menu', () => {
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'floating-toolbar.js'), 'utf8');
  const hd = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'commands', 'hd.js'), 'utf8');
  assert.doesNotMatch(toolbar, /label: 'Update action', click: '#eccUpdateAction'/, 'the action Update form is removed');
  assert.doesNotMatch(toolbar, /label: 'Update state'/, 'the state Update form is removed');
  assert.match(toolbar, /const hdActionMenu = m === 'hd' && on\(FIELDS\.eccAction\.button\);/, 'double-clicking an action opens its algorithm menu first');
  assert.match(toolbar, /if \(!hdActionMenu && on\(rename\.button\)/, 'the algorithm menu is not intercepted by rename');
  assert.match(toolbar, /function openRenamePrompt/, 'step context Rename opens the simple rename prompt directly');
  assert.match(hd, /const name = found\.kind === 'step' \? found\.node\.name : '';/, 'only ECC steps enable Rename');
  assert.doesNotMatch(hd, /renameActionAlgorithm/, 'action algorithms are renamed in the variable table');
  assert.match(hd, /hdEdit\.editEccStep\(block, line, els\.rn\.value, !!found\.node\.initial\)/, 'Rename updates ECC steps');
});

test('a block is found by its name after its file is read', () => {
  const i = fresh();
  assert.deepStrictEqual(i.update('a/basic.hd', ex('holon-basic.hd')), { ok: true, name: 'holon_basic', error: null });
  assert.strictEqual(i.resolve('holon_basic').type, 'BasicBlock');
  assert.strictEqual(i.pathOf('holon_basic'), 'a/basic.hd');
  assert.strictEqual(i.resolve('nothing'), null);
});

test('a file that stops parsing keeps its last good block', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-basic.hd'));
  const r = i.update('b.hd', 'BASIC holon_basic\n\tEVENT_INPUT\n');
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.length > 0);
  assert.strictEqual(r.name, 'holon_basic');
  assert.ok(i.resolve('holon_basic'));
});

test('a file with no block is dropped from the index', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-basic.hd'));
  i.update('b.hd', '');
  assert.strictEqual(i.resolve('holon_basic'), null);
});

test('a renamed block is found by the new name only', () => {
  const i = fresh();
  i.update('b.hd', ex('holon-basic.hd'));
  i.update('b.hd', ex('holon-basic.hd').replace(/holon_basic/g, 'renamed'));
  assert.ok(i.resolve('renamed'));
  assert.strictEqual(i.resolve('holon_basic'), null);
  assert.deepStrictEqual(i.names(), ['renamed']);
});

test('duplicate names are reported and the first path wins, whatever the read order', () => {
  const a = fresh();
  a.update('z/b.hd', ex('holon-basic.hd'));
  a.update('a/b.hd', ex('holon-basic.hd'));
  const b = fresh();
  b.update('a/b.hd', ex('holon-basic.hd'));
  b.update('z/b.hd', ex('holon-basic.hd'));
  [a, b].forEach((i) => {
    assert.deepStrictEqual(i.duplicates(), [{ name: 'holon_basic', paths: ['a/b.hd', 'z/b.hd'] }]);
    assert.strictEqual(i.pathOf('holon_basic'), 'a/b.hd');
  });
});

test('replaceAll drops files that are gone and keeps the last good block of a broken one', () => {
  const i = fresh();
  i.update('one.hd', ex('holon-basic.hd'));
  i.update('two.hd', ex('holon-service.hd'));
  const errors = i.replaceAll([{ path: 'one.hd', text: 'BASIC broken\n' }, { path: 'three.hd', text: ex('holon-composite.hd') }]);
  assert.deepStrictEqual(Object.keys(errors), ['one.hd']);
  assert.deepStrictEqual(i.names(), ['holon_basic', 'holon_composite']);
  assert.strictEqual(i.resolve('holon_service'), null);
});

test('a failed parse does not change the version, a successful one does', () => {
  const i = fresh();
  const v0 = i.version;
  i.update('a.hd', ex('holon-basic.hd'));
  const v1 = i.version;
  assert.ok(v1 > v0);
  i.update('a.hd', ex('holon-basic.hd'));
  assert.ok(i.version > v1); // a fresh parse is a fresh node
  const v2 = i.version;
  i.update('a.hd', 'BASIC broken\n');
  assert.strictEqual(i.version, v2);
});

test('the renderer shows the full pins of an instance that the index resolves', () => {
  const i = fresh();
  i.update('basic.hd', ex('holon-basic.hd'));
  const composite = IL.parse(ex('holon-composite.hd')).items[0];
  const without = holon.renderHolon(composite, {});
  const withIndex = holon.renderHolon(composite, { resolveBlock: (n) => i.resolve(n) });
  assert.ok(without.out.includes('hd-unresolved'));
  assert.ok(!withIndex.out.includes('hd-unresolved'));
  assert.ok(withIndex.out.includes('client_request_event'));
  assert.ok(withIndex.out.includes('server_indication_event'));
});

test('the validator checks the wiring of a composite against the indexed block', () => {
  const i = fresh();
  i.update('basic.hd', ex('holon-basic.hd'));
  const bad = IL.parse(ex('holon-composite.hd').replace('TO implementation.initialization_event', 'TO implementation.client_request_event')).items[0];
  const d = V.validateHolon(bad, { resolve: (n) => i.resolve(n) });
  assert.deepStrictEqual(d.map((x) => x.code), ['EVENT_TYPE_MISMATCH']);
});

console.log(passed + ' hd index tests passed');
