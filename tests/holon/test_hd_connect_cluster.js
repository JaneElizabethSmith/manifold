'use strict';
// A connection added in the graphical editor lands with the other wires of the same two block
// instances, so the text is already what the Format button would write.
const assert = require('assert');
const IL = require('../../js/il.js');
const hdEdit = require('../../js/editor/hd-edit.js');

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

const HEAD = 'COMPOSITE c\n\tVAR\n\t\tb1 : holon_basic;\n\t\tb2 : holon_basic;\n\t\tb3 : holon_basic;\n\tEND_VAR;\n';
const make = (connects) => IL.parse(HEAD + (connects ? '\n' + connects : '') + 'END_COMPOSITE;\n');
const text = (ast) => IL.print(ast);
const formatted = (ast) => IL.print(ast, { sortConnects: true });
function add(ast, from, to) {
  const r = hdEdit.addConnection(ast.items[0], from, to);
  assert(!r.error, r.error);
  return ast;
}
// Re-parse between steps, as the editor does after every rewrite.
function step(source, from, to) {
  const ast = IL.parse(source);
  add(ast, from, to);
  return text(ast);
}

const E12 = '\tCONNECT FROM b1.configured_event TO b2.initialization_event;\n\tCONNECT FROM b2.configured_event TO b1.initialization_event;\n';

test('a first wire between two instances starts the CONNECT section', () => {
  const out = step(HEAD + 'END_COMPOSITE;\n', 'b1.configured_event', 'b2.initialization_event');
  assert.strictEqual(out, formatted(IL.parse(out)));
  assert(/END_VAR;\n\n\tCONNECT FROM b1\.configured_event/.test(out), out);
});

test('an event wire joins the event cluster of its pair', () => {
  const src = HEAD + '\n' + E12 + 'END_COMPOSITE;\n';
  const out = step(src, 'b1.client_confirmed_event', 'b2.client_request_event');
  assert.strictEqual(out, formatted(IL.parse(out)), out);
  assert(!/\n\n.*b1\.client_confirmed_event/.test(out), 'no blank line inside the cluster');
});

test('a data wire opens a data cluster after the pair\'s events', () => {
  const src = HEAD + '\n' + E12 + 'END_COMPOSITE;\n';
  const out = step(src, 'b1.run', 'b2.speed');
  assert.strictEqual(out, formatted(IL.parse(out)), out);
  assert(/initialization_event;\n\n\tCONNECT FROM b1\.run TO b2\.speed;/.test(out), out);
});

test('a wire to a third instance starts its own cluster, not appended to the first', () => {
  let src = HEAD + '\n' + E12 + 'END_COMPOSITE;\n';
  src = step(src, 'b1.client_confirmed_event', 'b3.client_request_event');
  assert.strictEqual(src, formatted(IL.parse(src)), src);
  src = step(src, 'b3.server_indication_event', 'b1.server_response_event');
  assert.strictEqual(src, formatted(IL.parse(src)), src);
  assert(/initialization_event;\n\n\tCONNECT FROM b1\.client_confirmed_event TO b3\.client_request_event;\n\tCONNECT FROM b3\.server_indication_event/.test(src), src);
});

test('a later wire for an earlier pair goes back to that pair, not to the end', () => {
  let src = HEAD + '\n' + E12 + '\n\tCONNECT FROM b1.client_confirmed_event TO b3.client_request_event;\nEND_COMPOSITE;\n';
  src = step(src, 'b2.client_confirmed_event', 'b1.client_request_event');
  assert.strictEqual(src, formatted(IL.parse(src)), src);
  const lines = src.split('\n');
  assert(lines.findIndex((l) => /b2\.client_confirmed_event/.test(l)) < lines.findIndex((l) => /b3\.client_request_event/.test(l)));
});

test('events added to a pair that has only data wires go in front of them', () => {
  let src = HEAD + '\n\tCONNECT FROM b1.run TO b2.speed;\nEND_COMPOSITE;\n';
  src = step(src, 'b1.configured_event', 'b2.initialization_event');
  assert.strictEqual(src, formatted(IL.parse(src)), src);
  assert(src.indexOf('configured_event') < src.indexOf('b1.run'));
});

test('the whole diagram built wire by wire equals the formatted text', () => {
  const wires = [
    ['b1.configured_event', 'b2.initialization_event'],
    ['b1.client_confirmed_event', 'b3.client_request_event'],
    ['b1.run', 'b2.speed'],
    ['b2.configured_event', 'b1.initialization_event'],
    ['b3.server_indication_event', 'b1.server_response_event'],
    ['b2.run', 'b1.speed'],
    ['b1.run', 'b3.speed'],
  ];
  let src = HEAD + 'END_COMPOSITE;\n';
  wires.forEach(([f, t]) => {
    src = step(src, f, t);
    assert.strictEqual(src, formatted(IL.parse(src)), src);
  });
});

test('a duplicate is still refused and a second target of one source still joins its line', () => {
  const ast = make('\tCONNECT FROM b1.run TO b2.speed;\n');
  assert(hdEdit.addConnection(ast.items[0], 'b1.run', 'b2.speed').error);
  hdEdit.addConnection(ast.items[0], 'b1.run', 'b2.other');
  assert.strictEqual(ast.items[0].body.filter((i) => i.type === 'Connect').length, 1);
  hdEdit.addConnection(ast.items[0], 'b1.run', 'b3.speed');
  assert.strictEqual(ast.items[0].body.filter((i) => i.type === 'Connect').length, 2, 'a target in another pair is its own line');
});

console.log(passed + ' connection cluster tests passed');
