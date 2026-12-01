'use strict';
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const D = require(path.join(ROOT, 'js/declaration-file.js'));
const V = require(path.join(ROOT, 'js/editor/commands/vars.js'));
const DeclarationEditor = require(path.join(ROOT, 'js/editor/commands/declaration.js'));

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

const SAMPLE = `TYPE motor_state_t : (stopped, starting, running) := stopped;
END_TYPE;

TYPE sensor_t : STRUCT
\tvalue : real;
\tlabel : string[40];
END_STRUCT;
END_TYPE;

TYPE percent_t : int (0..100) := 50;
END_TYPE;

VAR_GLOBAL
\tMAX_SPEED : real := 100.0;
END_VAR;
`;

test('source lines resolve to the matching declaration card, member or global variable', () => {
  const ast = IL.parse(SAMPLE);
  assert.deepStrictEqual(DeclarationEditor.locateDeclarationAtLine(ast, 1), {
    kind: 'type', itemIndex: 0,
  });
  assert.deepStrictEqual(DeclarationEditor.locateDeclarationAtLine(ast, 5), {
    kind: 'struct-member', itemIndex: 1, memberIndex: 0,
  });
  assert.deepStrictEqual(DeclarationEditor.locateDeclarationAtLine(ast, 14), {
    kind: 'global-variable', itemIndex: 3, variableIndex: 0,
  });
  assert.strictEqual(DeclarationEditor.locateDeclarationAtLine(ast, 100), null);

  const fbAst = IL.parse('FUNCTION_BLOCK FB_Test\nVAR_INPUT\n  enable : bool;\nEND_VAR;\nEND_FUNCTION_BLOCK;\n');
  assert.deepStrictEqual(DeclarationEditor.locateDeclarationAtLine(fbAst, 3), {
    kind: 'function-block-variable', itemIndex: 0, blockIndex: 0, variableIndex: 0,
  });
});

test('the bundled graphical declaration example follows the file-mode contract', () => {
  const example = require('fs').readFileSync(path.join(ROOT, 'examples/global-declarations.decl'), 'utf8');
  const ast = IL.parse(example);
  assert.strictEqual(D.validate(ast), null);
  assert.deepStrictEqual(ast.items.filter((item) => item.type === 'VarBlock').flatMap((block) => block.vars.map((v) => v.name)), [
    'MAX_SPEED', 'READINGS', 'MOTOR_STATE', 'PLANT_SENSOR',
  ]);
});

test('declaration file accepts custom data types and VAR_GLOBAL blocks', () => {
  const ast = IL.parse(SAMPLE);
  assert.strictEqual(D.validate(ast), null);
  assert.deepStrictEqual(D.counts(ast), {
    types: 3,
    globalVariables: 1,
    structs: 1,
    enumerations: 1,
    aliases: 1,
  });
});

test('declaration file rejects executable and non-global declarations', () => {
  assert.match(D.validate(IL.parse('VAR\n\tx : bool;\nEND_VAR;\n')), /use VAR_GLOBAL/);
  assert.match(D.validate(IL.parse('RUNG r\n\tXIC x;\nEND_RUNG;\n')), /may contain TYPE/);
});

test('graphically added type kinds use the existing IEC declarations and round-trip', () => {
  let text = SAMPLE;
  [
    ['struct', 'config_t'],
    ['enum', 'mode_t'],
    ['alias', 'counter_t'],
    ['array', 'samples_t'],
    ['subrange', 'ratio_t'],
  ].forEach(([kind, name]) => {
    const result = D.tryChange(text, IL, (ast) => D.addType(ast, kind, name));
    assert.ok(!result.error, result.error);
    text = result.text;
  });
  const ast = IL.parse(text);
  assert.strictEqual(ast.items.filter((item) => item.type === 'StructType' && item.name === 'config_t').length, 1);
  assert.strictEqual(ast.items.filter((item) => item.type === 'EnumType' && item.name === 'mode_t').length, 1);
  assert.strictEqual(ast.items.filter((item) => item.type === 'DerivedType' && item.name === 'samples_t' && item.kind === 'array').length, 1);
  assert.strictEqual(D.validate(ast), null);
});

test('struct members can be added, edited and removed graphically', () => {
  let text = 'TYPE settings_t : STRUCT\nEND_STRUCT;\nEND_TYPE;\n';
  let result = D.tryChange(text, IL, (ast) => D.addStructMember(ast, 0));
  assert.ok(!result.error, result.error);
  text = result.text;
  result = D.tryChange(text, IL, (ast) => D.updateStructMember(ast, 0, 0, 'name', 'enabled'));
  assert.ok(!result.error, result.error);
  text = result.text;
  result = D.tryChange(text, IL, (ast) => D.updateStructMember(ast, 0, 0, 'typeRef', 'BOOL'));
  assert.ok(!result.error, result.error);
  text = result.text;
  result = D.tryChange(text, IL, (ast) => D.updateStructMember(ast, 0, 0, 'init', 'TRUE'));
  assert.ok(!result.error, result.error);
  text = result.text;
  assert.match(text, /enabled : bool := TRUE;/);
  result = D.tryChange(text, IL, (ast) => D.removeStructMember(ast, 0, 0));
  assert.ok(!result.error, result.error);
  assert.deepStrictEqual(IL.parse(result.text).items[0].vars, []);
});

test('enum values and default value are editable', () => {
  const text = 'TYPE state_t : (idle, run);\nEND_TYPE;\n';
  const values = D.tryChange(text, IL, (ast) => D.updateType(ast, 0, 'values', 'stopped, starting, running'));
  assert.ok(!values.error, values.error);
  const init = D.tryChange(values.text, IL, (ast) => D.updateType(ast, 0, 'init', 'running'));
  assert.ok(!init.error, init.error);
  assert.match(init.text, /\n\tstopped,\n\tstarting,\n\trunning\n\) := running;/);
  assert.match(D.tryChange(init.text, IL, (ast) => D.updateType(ast, 0, 'init', 'missing')).error, /default/);
});

test('enumeration entries can be added, renamed and removed independently', () => {
  const ast = IL.parse('TYPE state_t : (idle, running, stopped) := idle;\nEND_TYPE;\n');
  assert.ok(!D.addEnumValue(ast, 0).error);
  assert.deepStrictEqual(ast.items[0].values, ['idle', 'running', 'stopped', 'value_1']);
  assert.ok(!D.updateEnumValue(ast, 0, 3, 'paused').error);
  assert.ok(!D.updateType(ast, 0, 'init', 'paused').error);
  assert.ok(!D.removeEnumValue(ast, 0, 1).error);
  assert.deepStrictEqual(ast.items[0].values, ['idle', 'stopped', 'paused']);
  assert.strictEqual(ast.items[0].init, 'paused');
  assert.ok(!D.removeEnumValue(ast, 0, 0).error);
  assert.ok(!D.removeEnumValue(ast, 0, 0).error);
  assert.match(D.removeEnumValue(ast, 0, 0), /at least one value/);
});

test('struct member type controls build string, array and custom type references', () => {
  const ast = IL.parse('TYPE config_t : STRUCT\n\tname : string[40];\n\tvalues : array[0..4] of real;\nEND_STRUCT;\nEND_TYPE;\n');
  assert.deepStrictEqual(D.describeTypeRef(ast.items[0].vars[0].typeRef), { kind: 'string', type: 'string', size: '40' });
  assert.deepStrictEqual(D.describeTypeRef(ast.items[0].vars[1].typeRef), { kind: 'array', lower: '0', upper: '4', elementType: 'real' });
  assert.ok(!D.updateStructMember(ast, 0, 0, 'stringSize', '').error);
  assert.strictEqual(ast.items[0].vars[0].typeRef, 'string');
  assert.ok(!D.updateStructMember(ast, 0, 1, 'arrayLower', '-2').error);
  assert.ok(!D.updateStructMember(ast, 0, 1, 'arrayElementType', 'int').error);
  assert.strictEqual(ast.items[0].vars[1].typeRef, 'array[-2..4] of int');
  assert.match(D.updateStructMember(ast, 0, 1, 'arrayUpper', '-3'), /lower array bound/);
  const roundTrip = IL.parse(IL.print(ast));
  assert.strictEqual(roundTrip.items[0].vars[0].typeRef, 'string');
  assert.strictEqual(roundTrip.items[0].vars[1].typeRef, 'array[-2..4] of int');
});

test('array and subrange settings are edited as separate typed fields', () => {
  const ast = IL.parse('TYPE samples_t : array[1..10] of real;\nEND_TYPE;\nTYPE percent_t : int (0..100) := 50;\nEND_TYPE;\n');
  assert.ok(!D.updateType(ast, 0, 'arrayElementType', 'dint').error);
  assert.ok(!D.updateType(ast, 0, 'arrayLower', '0').error);
  assert.ok(!D.updateType(ast, 0, 'arrayUpper', '8').error);
  assert.strictEqual(ast.items[0].typeRef, 'array[0..8] of dint');
  assert.ok(!D.updateType(ast, 1, 'subrangeType', 'uint').error);
  assert.ok(!D.updateType(ast, 1, 'subrangeLower', '10').error);
  assert.ok(!D.updateType(ast, 1, 'subrangeUpper', '250').error);
  assert.strictEqual(ast.items[1].typeRef, 'uint (10..250)');
  assert.match(D.updateType(ast, 1, 'subrangeType', 'bool'), /numeric subrange/);
  assert.match(D.updateType(ast, 1, 'subrangeLower', '10.5'), /whole numbers/);
  assert.match(D.updateType(ast, 0, 'arrayLower', '9'), /lower array bound/);
  const roundTrip = IL.parse(IL.print(ast));
  assert.strictEqual(roundTrip.items[0].typeRef, 'array[0..8] of dint');
  assert.strictEqual(roundTrip.items[1].typeRef, 'uint (10..250)');
});

test('renaming a type updates references in global variables and structure members', () => {
  const text = 'TYPE old_t : STRUCT\n\tvalue : int;\nEND_STRUCT;\nEND_TYPE;\nVAR_GLOBAL\n\tITEM : old_t;\nEND_VAR;\n';
  const result = D.tryChange(text, IL, (ast) => D.renameType(ast, 0, 'new_t'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /ITEM : new_t;/);
});

test('type deletion removes only the selected custom type', () => {
  const text = 'TYPE a_t : int;\nEND_TYPE;\nTYPE b_t : bool;\nEND_TYPE;\n';
  const result = D.tryChange(text, IL, (ast) => D.removeType(ast, 0));
  assert.ok(!result.error, result.error);
  assert.deepStrictEqual(IL.parse(result.text).items.map((item) => item.name), ['b_t']);
});

test('shared variable table exposes global scope in declaration mode', () => {
  const ast = IL.parse(SAMPLE);
  const table = V.tableOf(ast, { decl: true });
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].label, 'Global variables');
  assert.deepStrictEqual(table[0].kinds, ['VAR_GLOBAL']);
  assert.deepStrictEqual(table[0].rows.map((row) => row.name), ['MAX_SPEED']);
});

test('function-block interface variables stay out of the declaration-file global table', () => {
  const ast = IL.parse(`FUNCTION_BLOCK valve_fb
VAR_INPUT
	OPEN : bool;
END_VAR;
END_FUNCTION_BLOCK;
VAR_GLOBAL
	PLANT_READY : bool;
END_VAR;
`);
  const table = V.tableOf(ast, { decl: true });
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].label, 'Global variables');
  assert.deepStrictEqual(table[0].rows.map((row) => row.name), ['PLANT_READY']);
});

test('new declaration-file variables default to uppercase VAR_GLOBAL identifiers', () => {
  const result = V.tryChange(SAMPLE, { decl: true }, (ast, scopes) => V.addVar(ast, scopes, 0, 'VAR_GLOBAL'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /GLOBAL_VAR_1 : bool;/);
  const block = IL.parse(result.text).items.find((item) => item.type === 'VarBlock');
  assert.strictEqual(block.kind, 'VAR_GLOBAL');
});

console.log(`\n${passed} declaration-file tests passed`);

const declarationCss = require('fs').readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
assert.match(declarationCss, /\.decl-card\.decl-source-selected\s*\{[^}]*border-color:\s*var\(--accent\)/s);
assert.match(declarationCss, /\.decl-member-row\.decl-line-selected\s+td[^}]*background:/s);
assert.match(declarationCss, /\.decl-enum-value-row\.decl-line-selected[^}]*background:/s);
assert.match(declarationCss, /\.decl-enum-default\.decl-line-selected[^}]*background:/s);
assert.match(declarationCss, /\.vt-row\.decl-source-selected\s+td[^}]*background:/s);
console.log('Declaration source-line highlights have visible card, member and global-row styles.');
