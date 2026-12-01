const assert = require('assert');
const IL = require('../js/il.js');
const { findElement, moveToNode, contains } = require('../js/editor/nodes.js');

const source = `RUNG r
	XIC a;
	XIO b;
	OTE c;
END_RUNG;
`;
const ast = IL.parse(source);
const [a, b, c] = ast.items.find((i) => i.type === 'Rung').body;
assert(findElement(ast, b.line));
assert(contains(a, a.line) && !contains(a, b.line));

// move the first contact behind the second one: node "after b"
assert.strictEqual(moveToNode(ast, a.line, { after: b.line, before: 0 }), null);
assert.deepStrictEqual(ast.items.find((i) => i.type === 'Rung').body.map((e) => e.operand), ['b', 'a', 'c']);

// move the coil to the start of the rung: node "before b"
assert.strictEqual(moveToNode(ast, c.line, { after: 0, before: b.line }), null);
assert.deepStrictEqual(ast.items.find((i) => i.type === 'Rung').body.map((e) => e.operand), ['c', 'b', 'a']);

assert(moveToNode(ast, 9999, { after: b.line, before: 0 }));
console.log('nodes: ok');
