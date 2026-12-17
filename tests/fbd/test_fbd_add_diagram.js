'use strict';

const assert = require('assert');
const IL = require('../../js/il.js');
const fbd = require('../../js/editor/commands/fbd.js');

const ast = IL.parse('DIAGRAM main\nEND_DIAGRAM;');

let result = fbd.addDiagram(ast, '');
assert.ifError(result.error);
assert.strictEqual(result.diagram.name, 'diagram1');
assert.deepStrictEqual(result.diagram.body, []);

result = fbd.addDiagram(ast, 'overview');
assert.ifError(result.error);
assert.strictEqual(result.diagram.name, 'overview');

result = fbd.addDiagram(ast, '');
assert.ifError(result.error);
assert.strictEqual(result.diagram.name, 'diagram2');

assert.match(fbd.addDiagram(ast, 'overview').error, /already exists/);
assert.match(fbd.addDiagram(ast, 'not a name').error, /valid diagram name/);

const printed = IL.print(ast);
const reparsed = IL.parse(printed);
assert.deepStrictEqual(
  IL.stripLines(reparsed.items.filter((item) => item.type === 'Diagram').map((item) => item.name)),
  ['main', 'diagram1', 'overview', 'diagram2'],
);

console.log('FBD diagram creation passed');
