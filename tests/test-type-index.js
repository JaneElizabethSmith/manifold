'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../js/il.js');
const { createIndex } = require('../js/type-index.js');

const index = createIndex(IL.parse);
const file = path.join(__dirname, '..', 'examples', 'example-type.decl');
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

console.log('ok   .decl type index resolves STRUCT members and case-insensitive type names');
