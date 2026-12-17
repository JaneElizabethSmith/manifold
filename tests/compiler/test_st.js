'use strict';
const assert = require('assert');
const { readExample } = require('../helpers/example_files.js');
const path = require('path');
const IL = require('../../js/il.js');
const { renderProgram } = require('../../js/render/program.js');
const query = require('../../js/editor/ast-query.js');
const modes = require('../../js/editor/modes.js');

const source = `VAR_INPUT
\tpart_in : bool;
\tpart_out : bool;
\treset_pb : bool;
\tmanual_load : bool;
END_VAR;

LOOP set_true
\treset_pb := TRUE;
END_LOOP;

LOOP control_load
\tIF part_in AND manual_load THEN
\t\tload_active := TRUE;
\tELSE
\t\tload_active := FALSE;
\tEND_IF;
END_LOOP;
`;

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

test('ST: multiple named LOOP blocks parse and round-trip', () => {
  const ast = IL.parse(source);
  assert.strictEqual(ast.items.filter((item) => item.type === 'Loop').length, 2);
  assert.deepStrictEqual(query.loopsOf(ast).map((loop) => loop.name), ['set_true', 'control_load']);
  assert.strictEqual(ast.items[1].source, '\n\treset_pb := TRUE;\n');
  assert.strictEqual(IL.print(ast), source);
  assert.deepStrictEqual(IL.stripLines(IL.parse(IL.print(ast))), IL.stripLines(ast));
});

test('ST: the multiple-loops example parses and round-trips', () => {
  const example = readExample(path.join(__dirname, '../../examples/multiple-loops.st'));
  const ast = IL.parse(example);
  assert.strictEqual(query.loopsOf(ast).length, 3);
  assert.strictEqual(IL.print(ast), example);
});

test('ST: user-defined STRUCT, ENUM and FB declarations round-trip in their .decl file', () => {
  const declarations = readExample(path.join(__dirname, '../../examples/helpers/user-types.decl'));
  const declAst = IL.parse(declarations);
  assert.deepStrictEqual(
    declAst.items.slice(0, 3).map((item) => item.type),
    ['EnumType', 'StructType', 'StructType'],
  );
  assert.deepStrictEqual(
    declAst.items.slice(0, 3).map((item) => item.name),
    ['machine_state_t', 'plant_sensor_t', 'plant_t'],
  );
  assert.strictEqual(declAst.items[3].type, 'FunctionBlockDecl');
  assert.strictEqual(IL.print(declAst), declarations);

  const example = readExample(path.join(__dirname, '../../examples/user-types.st'));
  const ast = IL.parse(example);
  assert.strictEqual(ast.items[0].type, 'VarBlock');
  assert.strictEqual(ast.items[1].type, 'Loop');
  assert.strictEqual(ast.items[1].source.includes('plant.sensors[1].value'), true);
  assert.strictEqual(IL.print(ast), example);
});

test('ST: datatype example covers TIME, STRING, WSTRING and initialized arrays', () => {
  const example = readExample(path.join(__dirname, '../../examples/datatypes.st'));
  const ast = IL.parse(example);
  assert.strictEqual(IL.print(ast), example);
  assert.deepStrictEqual(
    ast.items
      .filter((item) => item.type === 'VarBlock')
      .flatMap((block) => block.vars)
      .map((v) => v.typeRef),
    [
      'int',
      'time',
      'string[40]',
      'wstring',
      'array[1..3] of real',
      'array[0..1] of string',
      'array[0..1, 0..1] of int',
    ],
  );
  assert.strictEqual(ast.items[2].source.includes('grid[0, select_index]'), true);
  const svg = renderProgram(ast);
  assert(!svg.includes('VAR_INPUT:'));
  assert(!svg.includes('VAR:'));
  assert(svg.includes('LOOP update_display'));
});

test('ST: LOOP bodies retain expression operators, strings and IEC block comments', () => {
  const text = `LOOP expressions\n\t(* END_LOOP inside a comment is not a terminator *)\n\tmessage := 'END_LOOP';\n\tcount := count + 1;\n\tIF count >= 10 THEN\n\t\tcount := count MOD 10;\n\tEND_IF;\nEND_LOOP;\n`;
  const ast = IL.parse(text);
  assert.strictEqual(ast.items[0].type, 'Loop');
  assert.strictEqual(ast.items[0].source, text.slice(text.indexOf('\n'), text.lastIndexOf('END_LOOP;')));
  assert.strictEqual(IL.print(ast), text);
});

test('ST: the parser reports a missing END_LOOP', () => {
  assert.throws(() => IL.parse('LOOP incomplete\n\tvalue := TRUE;\n'), (error) => {
    assert(error instanceof IL.ParseError);
    assert.match(error.message, /missing END_LOOP/);
    return true;
  });
});

test('ST: renderProgram displays separate preview cards for each LOOP', () => {
  const svg = renderProgram(IL.parse(source));
  assert.strictEqual((svg.match(/LOOP set_true/g) || []).length, 1);
  assert.strictEqual((svg.match(/LOOP control_load/g) || []).length, 1);
  assert(svg.includes('reset_pb := TRUE;'));
  assert(svg.includes('load_active := FALSE;'));
  assert(!svg.includes('No logic blocks yet.'));
});

test('ST status reports the number of LOOP blocks', () => {
  assert.strictEqual(modes.statusText('st', { loops: 2 }), 'OK. 2 loops');
  assert.strictEqual(modes.statusText('st', {}), 'OK. 0 loops');
});

console.log(`\n${passed} ST tests passed`);
