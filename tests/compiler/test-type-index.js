'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const { createIndex } = require('../../js/type-index.js');

const index = createIndex(IL.parse);
const file = path.join(__dirname, '..', '..', 'examples', 'example-type.decl');
const text = fs.readFileSync(file, 'utf8');
const result = index.update('examples/example-type.decl', text);
assert.deepStrictEqual(result, { ok: true, names: ['some_struct_type', 'e_state', 'sr_percent', 'a_temps', 'my_counter'] });
const struct = index.resolve('some_struct_type');
assert.strictEqual(struct.type, 'StructType');
assert.deepStrictEqual(struct.vars.map((member) => [member.name, member.typeRef]), [['run', 'bool']]);
assert.deepStrictEqual(index.names(), ['a_temps', 'e_state', 'my_counter', 'some_struct_type', 'sr_percent']);
assert.strictEqual(index.resolve('E_STATE').type, 'EnumType', 'IEC type lookup is case-insensitive');
index.remove('examples/example-type.decl');
assert.strictEqual(index.resolve('some_struct_type'), null);
assert.deepStrictEqual(index.names(), []);

// Project-level POU files are indexed by their wrapper kind/name, with their interface blocks.
const project = createIndex(IL.parse);
const fbBody = `VAR_INPUT
	in : real;
END_VAR;
VAR_OUTPUT
	out : real;
END_VAR;
`;
assert.deepStrictEqual(project.update('examples/helpers/delay-real.fbd', fbBody, { kind: 'FUNCTION_BLOCK', name: 'delay_real' }), {
  ok: true,
  names: ['delay_real'],
});
const delay = project.resolve('DELAY_REAL');
assert.strictEqual(delay.type, 'FunctionBlockDecl');
assert.strictEqual(Array.isArray(delay.body), true, 'inspectable function-block body is kept for lowering');
assert.deepStrictEqual(delay.blocks.map((block) => [block.kind, block.vars.map((v) => v.name)]), [
  ['VAR_INPUT', ['in']],
  ['VAR_OUTPUT', ['out']],
]);
project.update('examples/helpers/scale-value.fbd', 'VAR_INPUT\n\tx : real;\nEND_VAR;\nRUNG r\n\tNMI x;\n\tNMO scale_value;\nEND_RUNG;', {
  kind: 'FUNCTION',
  name: 'scale_value',
  returnType: 'real',
});
const scale = project.resolve('scale_value');
assert.strictEqual(scale.type, 'FunctionDecl');
assert.strictEqual(scale.returnType, 'real');
assert.strictEqual(scale.body.some((item) => item.type === 'Rung'), true);
assert.deepStrictEqual(project.names(), ['delay_real', 'scale_value']);
assert.deepStrictEqual(project.nodes().map((node) => node.name).sort(), ['delay_real', 'scale_value']);

// Duplicate project declarations are reported deterministically.
project.update('other/helpers/delay-real.fbd', fbBody, { kind: 'FUNCTION_BLOCK', name: 'delay_real' });
assert.deepStrictEqual(project.duplicates(), [
  { name: 'delay_real', paths: ['examples/helpers/delay-real.fbd', 'other/helpers/delay-real.fbd'] },
]);
project.remove('other/helpers/delay-real.fbd');
assert.deepStrictEqual(project.duplicates(), []);

console.log('ok   .decl type index resolves STRUCT members and case-insensitive type names');
console.log('ok   project type index resolves FUNCTION_BLOCK/FUNCTION POU files by their wrappers');
