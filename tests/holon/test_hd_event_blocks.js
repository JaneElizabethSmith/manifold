'use strict';
const assert = require('assert');
const IL = require('../../js/il.js');
const eventBlocks = require('../../js/hd-event-blocks.js');
const validation = require('../../js/validation/holon.js');
const holon = require('../../js/render/holon.js');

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

test('the editor page and element registry expose the event-block palette controls', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const editor = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'editor', 'editor.js'), 'utf8');
  ['hdEventBlockType', 'hdEventBlockName', 'hdEventBlockAdd', 'hdEventBlockDescription',
    'hdConnectVarToAlg', 'hdConnectAlgToVar', 'hdConnectVarToPort', 'hdConnectPortToVar'].forEach((id) => {
    assert.ok(html.includes('id=\"' + id + '\"'), id + ' exists in the toolbar');
    assert.ok(editor.includes("'" + id + "'"), id + ' is collected by the editor');
  });
  assert.ok(html.includes('VAR → algorithm'), 'the VAR-to-algorithm direction is labelled');
  assert.ok(html.includes('Algorithm → VAR'), 'the algorithm-to-VAR direction is labelled');
  assert.ok(html.includes('VAR → PORTS'), 'the VAR-to-PORTS direction is labelled');
  assert.ok(html.includes('PORTS → VAR'), 'the PORTS-to-VAR direction is labelled');
  assert.ok(html.indexOf('js/hd-event-blocks.js') < html.indexOf('js/render/holon.js'));
});

test('the predefined palette contains the 18 event function blocks from the reference', () => {
  assert.strictEqual(eventBlocks.list().length, 18);
  ['E_SPLIT', 'E_MERGE', 'E_REND', 'E_PERMIT', 'E_SELECT', 'E_SWITCH', 'E_DELAY', 'E_RESTART',
    'E_CYCLE', 'E_TRAIN', 'E_TABLE', 'E_N_TABLE', 'E_SR', 'E_RS', 'E_D_FF', 'E_R_TRIG', 'E_F_TRIG', 'E_CTU']
    .forEach((name) => assert.ok(eventBlocks.get(name), name + ' is in the palette'));
});

test('toolbar instance types use lowercase identifiers while resolving case-insensitively', () => {
  assert.strictEqual(eventBlocks.instanceType('E_SPLIT'), 'e_split');
  assert.strictEqual(eventBlocks.instanceType('e_merge'), 'e_merge');
  assert.strictEqual(eventBlocks.instanceType('unknown'), null);
  assert.strictEqual(eventBlocks.resolve('e_split').name, 'E_SPLIT');

  const ast = IL.parse('COMPOSITE lowercase_demo\nEND_COMPOSITE;');
  const hdEdit = require('../../js/editor/hd-edit.js');
  const result = hdEdit.addDeclaration(ast.items[0], {
    kind: 'local',
    name: 'splitter',
    type: eventBlocks.instanceType('E_SPLIT'),
  });
  assert.deepStrictEqual(result, { ok: true, name: 'splitter' });
  assert.ok(IL.print(ast).includes('splitter : e_split;'));
  assert.deepStrictEqual(validation.validateHolon(ast.items[0], { resolve: eventBlocks.resolve }), []);
});

test('event-blocks.hd showcases all 18 predefined event blocks without connections', () => {
  const fs = require('fs');
  const path = require('path');
  const hdLayout = require('../../js/render/hd-layout.js');
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'event-blocks.hd'), 'utf8');
  const layoutSource = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'event-blocks.json'), 'utf8');
  const block = IL.parse(source).items[0];
  const declarations = block.body.find((item) => item.type === 'VarBlock' && item.kind === 'VAR').vars;
  const expectedTypes = eventBlocks.list().map((definition) => definition.name.toLowerCase());

  assert.strictEqual(block.type, 'CompositeBlock');
  assert.strictEqual(block.name, 'event_blocks');
  assert.deepStrictEqual(declarations.map((declaration) => declaration.typeRef), expectedTypes);
  assert.strictEqual(block.body.filter((item) => item.type === 'Connect').length, 0);
  assert.deepStrictEqual(validation.validateHolon(block, { resolve: eventBlocks.resolve }), []);

  const layout = hdLayout.normalize(layoutSource).document;
  const rendered = holon.renderHolon(block, { layoutDocument: layout });
  assert.strictEqual((rendered.out.match(/class=\"hd-instance/g) || []).length, 18);
  assert.ok(!rendered.out.includes('hd-unresolved'));
  declarations.forEach((declaration) => {
    assert.ok(rendered.out.includes('data-instance=\"' + declaration.name + '\"'), declaration.name + ' is drawn');
  });
  assert.strictEqual(new Set(Object.values(rendered.positions).map((position) => position.x)).size, 3,
    'the companion layout presents the blocks in three columns');
});

test('event block interfaces resolve into event and data pins', () => {
  const split = eventBlocks.resolve('E_SPLIT');
  const ctu = eventBlocks.resolve('E_CTU');
  assert.strictEqual(split.type, 'BasicBlock');
  assert.deepStrictEqual(split.body[0].events.map((event) => event.name), ['EI']);
  assert.deepStrictEqual(split.body[1].events.map((event) => event.name), ['EO1', 'EO2']);
  assert.deepStrictEqual(ctu.body[0].events.map((event) => event.name), ['CU', 'R']);
  assert.deepStrictEqual(ctu.body[2].vars.map((pin) => [pin.name, pin.typeRef]), [['PV', 'uint']]);
  assert.deepStrictEqual(ctu.body[3].vars.map((pin) => [pin.name, pin.typeRef]), [['Q', 'bool'], ['CV', 'uint']]);

  ['E_TABLE', 'E_N_TABLE'].forEach((name) => {
    const tableBlock = eventBlocks.resolve(name);
    const dt = tableBlock.body.find((section) => section.kind === 'VAR_INPUT').vars.find((pin) => pin.name === 'DT');
    assert.strictEqual(dt.typeRef, 'array[*] of time', name + ' uses an open array of TIME values');
  });
  assert.strictEqual(eventBlocks.resolve('not_a_block'), null);
});

test('the ST parser accepts and prints open arrays of TIME', () => {
  const ast = IL.parse('VAR\n\tintervals : array [*] of time;\nEND_VAR;');
  assert.strictEqual(ast.items[0].vars[0].typeRef, 'array[*] of time');
  assert.ok(IL.print(ast).includes('intervals : array[*] of time;'));
});

test('a COMPOSITE can resolve, validate and draw a predefined event block instance', () => {
  const source = [
    'COMPOSITE event_demo',
    '\tEVENT_INPUT',
    '\t\ttrigger : manage;',
    '\tEND_EVENT;',
    '\tEVENT_OUTPUT',
    '\t\tdone : manage;',
    '\tEND_EVENT;',
    '\tVAR_INPUT',
    '\t\tpermission : bool;',
    '\tEND_VAR;',
    '\tVAR',
    '\t\tsplitter : E_SPLIT;',
    '\t\tgate : E_PERMIT;',
    '\tEND_VAR;',
    '\tCONNECT FROM self.trigger TO splitter.EI;',
    '\tCONNECT FROM splitter.EO1 TO gate.EI;',
    '\tCONNECT FROM self.permission TO gate.PERMIT;',
    '\tCONNECT FROM gate.EO TO self.done;',
    'END_COMPOSITE;',
  ].join('\n');
  const composite = IL.parse(source).items[0];
  assert.deepStrictEqual(validation.validateHolon(composite, { resolve: eventBlocks.resolve }), []);
  const rendered = holon.renderHolon(composite, {});
  assert.ok(rendered.out.includes('class="hd-instance"'), 'the predefined instance is resolved');
  assert.ok(rendered.out.includes('splitter'), 'the instance name is visible');
  assert.ok(rendered.out.includes('EO1'), 'the full predefined event interface is visible');
  assert.ok(rendered.out.includes('PERMIT'), 'the full predefined data interface is visible');
  assert.ok(!rendered.out.includes('hd-unresolved'), 'predefined instances are not marked unknown');
});

console.log(passed + ' holon event-block tests passed');
