'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const programFile = require('../../js/program-file.js');
const { createIndex } = require('../../js/st-index.js');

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

const examples = path.join(__dirname, '..', '..', 'examples');
const read = (name) => fs.readFileSync(path.join(examples, name), 'utf8');
const fresh = () => createIndex(IL.parse);
const entry = (file) => {
  const wrapped = read(file);
  const unwrapped = programFile.unwrap(wrapped);
  return { path: file, text: unwrapped.body, name: unwrapped.name };
};

test('an ST PROGRAM file is indexed by its PROGRAM name and exposes its VAR sections', () => {
  const index = fresh();
  const file = entry('set-idle-program.st');
  assert.deepStrictEqual(index.update(file.path, file.text, file.name), {
    ok: true,
    name: 'set_idle_program',
    error: null,
  });
  const program = index.resolve('set_idle_program');
  assert.strictEqual(program.type, 'STProgram');
  assert.strictEqual(program.body[0].kind, 'VAR_IN_OUT');
  assert.deepStrictEqual(program.body[0].vars.map((variable) => variable.name), [
    'struct_variable',
    'another_struct_variable',
  ]);
  assert.strictEqual(index.pathOf('set_idle_program'), 'set-idle-program.st');
});

test('a malformed edit preserves the last valid algorithm interface', () => {
  const index = fresh();
  const file = entry('set-run-program.st');
  index.update(file.path, file.text, file.name);
  const broken = index.update(file.path, 'VAR_IN_OUT\n\tvalue : bool;\n', file.name);
  assert.strictEqual(broken.ok, false);
  assert.strictEqual(broken.name, 'set_run_program');
  assert.strictEqual(index.resolve('set_run_program').body[0].vars[0].name, 'struct_variable');
});

test('replaceAll drops removed ST programs and reports duplicate algorithm names', () => {
  const index = fresh();
  const a = entry('set-idle-program.st');
  const b = entry('set-run-program.st');
  index.replaceAll([a, b]);
  assert.deepStrictEqual(index.names(), ['set_idle_program', 'set_run_program']);
  const duplicate = { ...b, path: 'other/set-run-program.st' };
  index.replaceAll([a, b, duplicate]);
  assert.deepStrictEqual(index.duplicates(), [
    { name: 'set_run_program', paths: ['other/set-run-program.st', 'set-run-program.st'] },
  ]);
  index.replaceAll([a]);
  assert.deepStrictEqual(index.names(), ['set_idle_program']);
});

test('the requested structure declaration is a parseable user-defined type', () => {
  const ast = IL.parse(read('example-type.decl'));
  assert.strictEqual(ast.items[0].type, 'StructType');
  assert.strictEqual(ast.items[0].name, 'some_struct_type');
  assert.deepStrictEqual(ast.items[0].vars.map((field) => [field.name, field.typeRef]), [['run', 'bool']]);
});

console.log(passed + ' ST index tests passed');
