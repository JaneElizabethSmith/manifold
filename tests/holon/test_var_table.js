// The variable table: which variables it lists, and the edits it makes to the text.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const V = require(path.join(ROOT, 'js/editor/commands/vars.js'));
const { readExample } = require('../helpers/example_files.js');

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

test('project mode does not CSS-hide the variable table; CONFIGURATION/SYSTEM visibility is AST-driven', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.doesNotMatch(css, /body\.proj-mode\s+#vartable\s*\{\s*display\s*:\s*none/s);
  const projectCommand = fs.readFileSync(path.join(ROOT, 'js/editor/commands/project.js'), 'utf8');
  assert.match(projectCommand, /ed\.vars\.render\(ast\)/);
});

const PROGRAM = `VAR
\tstart : BOOL; // start button
\tcount : INT := 3;
END_VAR;

VAR_OUTPUT RETAIN
\tlamp AT %QX0.0 : BOOL;
END_VAR;

RUNG r
\tXIC start;
\tOTE lamp;
END_RUNG;
`;

const HD = `BASIC b
\tEVENT_INPUT
\t\tinit : manage;
\tEND_EVENT;
\tVAR_INPUT
\t\tposition : uint;
\tEND_VAR;
\tVAR
\t\tstruct_variable : some_struct_type;
\tEND_VAR;
END_BASIC;

COMPOSITE c
\tVAR
\t\tinner : b;
\tEND_VAR;
END_COMPOSITE;
`;

const change = (text, opts, fn) => V.tryChange(text, opts, fn);

test('IEC 61131 CONFIGURATION globals are exposed through the shared variable table', () => {
  const PF = require(path.join(ROOT, 'js/project-file.js'));
  const project = PF.parse(`CONFIGURATION plant
// globals for the plant
VAR_GLOBAL RETAIN
  start_button : BOOL := TRUE; // operator input
  cycle_count : INT := 3;
END_VAR;
RESOURCE r ON plc
END_RESOURCE;
END_CONFIGURATION;`);
  const ast = V.projectVariableAst(project);
  const table = V.tableOf(ast, { decl: true });
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].label, 'VAR_GLOBAL');
  assert.deepStrictEqual(table[0].kinds, ['VAR_GLOBAL']);
  assert.deepStrictEqual(table[0].rows.map((row) => row.name), ['start_button', 'cycle_count']);
  assert.strictEqual(table[0].rows[0].kind, 'VAR_GLOBAL');
  assert.strictEqual(table[0].rows[0].retain, true);
  assert.strictEqual(table[0].rows[0].init, 'TRUE');
  assert.strictEqual(table[0].rows[0].comment, ' operator input');
  assert.strictEqual(table[0].rows[0].line, 4, 'table row source lines point into the .iec file');
});

test('configuration global table edits write back to the original .iec document', () => {
  const PF = require(path.join(ROOT, 'js/project-file.js'));
  const source = `CONFIGURATION plant
VAR_GLOBAL
  start_button : BOOL;
END_VAR;
RESOURCE r ON plc
  TASK fast (interval := T#10ms, priority := 1);
END_RESOURCE;
END_CONFIGURATION;`;
  const added = V.tryProjectChange(source, {}, (ast, scopes) => V.addVar(ast, scopes, 0, 'VAR_GLOBAL'));
  assert.ok(!added.error, added.error);
  assert.match(added.text, /GLOBAL_VAR_1 : bool;/);
  assert.match(added.text, /RESOURCE r ON plc/);
  let parsed = PF.parse(added.text);
  assert.deepStrictEqual(V.tableOf(V.projectVariableAst(parsed), { decl: true })[0].rows.map((r) => r.name), ['start_button', 'GLOBAL_VAR_1']);

  const renamed = V.tryProjectChange(added.text, {}, (ast, scopes) =>
    V.setField(ast, scopes, { si: 0, bi: 0, vi: 0 }, 'name', 'run_button'),
  );
  assert.ok(!renamed.error, renamed.error);
  assert.match(renamed.text, /run_button : BOOL;/);

  const initialized = V.tryProjectChange(renamed.text, {}, (ast, scopes) =>
    V.setField(ast, scopes, { si: 0, bi: 0, vi: 0 }, 'init', 'TRUE'),
  );
  assert.ok(!initialized.error, initialized.error);
  assert.match(initialized.text, /run_button : BOOL := TRUE;/);
  assert.match(initialized.text, /RESOURCE r ON plc[\s\S]*TASK fast/);

  parsed = PF.parse(initialized.text);
  const rows = V.tableOf(V.projectVariableAst(parsed), { decl: true })[0].rows;
  assert.deepStrictEqual(rows.map((r) => r.name), ['run_button', 'GLOBAL_VAR_1']);
});

test('configuration globals can be removed and re-ordered through the table model', () => {
  const source = `CONFIGURATION plant
VAR_GLOBAL
  first : BOOL;
  second : INT;
END_VAR;
END_CONFIGURATION;`;
  const moved = V.tryProjectChange(source, {}, (ast, scopes) =>
    V.reorderVar(ast, scopes, { si: 0, bi: 0, vi: 1 }, { si: 0, bi: 0, vi: 0 }, false),
  );
  assert.ok(!moved.error, moved.error);
  assert.ok(moved.text.indexOf('second : INT;') < moved.text.indexOf('first : BOOL;'));
  const removed = V.tryProjectChange(moved.text, {}, (ast, scopes) =>
    V.removeVar(ast, scopes, { si: 0, bi: 0, vi: 0 }),
  );
  assert.ok(!removed.error, removed.error);
  assert.doesNotMatch(removed.text, /second : int;/);
  assert.match(removed.text, /first : BOOL;/);
});

test('an IEC 61131 configuration without globals still has an addable global scope', () => {
  const source = 'CONFIGURATION plant\nEND_CONFIGURATION;';
  const ast = V.projectVariableAst(require(path.join(ROOT, 'js/project-file.js')).parse(source));
  const table = V.tableOf(ast, { decl: true });
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].label, 'VAR_GLOBAL');
  assert.strictEqual(table[0].rows.length, 0);
  const result = V.tryProjectChange(source, {}, (next, scopes) => V.addVar(next, scopes, 0, 'VAR_GLOBAL'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /VAR_GLOBAL[\s\S]*GLOBAL_VAR_1 : bool;[\s\S]*END_VAR;/);
});

test('changing a configuration global to RETAIN preserves its declaration comment', () => {
  const source = `CONFIGURATION plant
// persistent operator setting
VAR_GLOBAL
  enabled : BOOL;
END_VAR;
END_CONFIGURATION;`;
  const result = V.tryProjectChange(source, {}, (ast, scopes) =>
    V.setField(ast, scopes, { si: 0, bi: 0, vi: 0 }, 'retain', true),
  );
  assert.ok(!result.error, result.error);
  assert.match(result.text, /persistent operator setting[\s\S]*VAR_GLOBAL RETAIN[\s\S]*enabled : BOOL;/);
});

test('configuration global table preserves inline header comments and source line positions', () => {
  const source = `CONFIGURATION plant
VAR_GLOBAL // shared plant settings
  first : BOOL;

  // count for the next cycle
  second : INT;
END_VAR;
END_CONFIGURATION;`;
  const PF = require(path.join(ROOT, 'js/project-file.js'));
  const ast = V.projectVariableAst(PF.parse(source));
  const rows = V.tableOf(ast, { decl: true })[0].rows;
  assert.deepStrictEqual(rows.map((row) => row.line), [3, 6]);
  const edited = V.tryProjectChange(source, {}, (next, scopes) =>
    V.setField(next, scopes, { si: 0, bi: 0, vi: 1 }, 'name', 'cycle_count'),
  );
  assert.ok(!edited.error, edited.error);
  assert.match(edited.text, /VAR_GLOBAL \/\/ shared plant settings/);
  assert.match(edited.text, /count for the next cycle[\s\S]*cycle_count : INT;/);
});

test('the project variable-table adapter refuses IEC 61499 SYSTEM documents', () => {
  const result = V.tryProjectChange('SYSTEM s\nEND_SYSTEM;', {}, () => ({ ref: null }));
  assert.match(result.error, /only in IEC 61131 CONFIGURATION/);
});

test('lists the variables of the program with class, retain, persistent, address, initial value and comment', () => {
  const table = V.tableOf(IL.parse(PROGRAM), {});
  assert.strictEqual(table.length, 1);
  assert.strictEqual(table[0].label, 'Program');
  const rows = table[0].rows;
  assert.deepStrictEqual(
    rows.map((r) => r.name),
    ['start', 'count', 'lamp'],
  );
  assert.strictEqual(rows[0].comment, ' start button');
  assert.strictEqual(rows[1].init, '3');
  assert.strictEqual(rows[2].kind, 'VAR_OUTPUT');
  assert.strictEqual(rows[2].retain, true);
  assert.strictEqual(rows[2].persistent, false);
  assert.strictEqual(rows[2].address, '%QX0.0');
});

test('a .hd file lists the variables of each block, and no program scope', () => {
  const table = V.tableOf(IL.parse(HD), { hd: true });
  assert.deepStrictEqual(
    table.map((s) => s.label),
    ['BASIC b', 'COMPOSITE c'],
  );
  assert.deepStrictEqual(
    table[0].rows.map((r) => r.name),
    ['position', 'struct_variable'],
  );
  assert.deepStrictEqual(table[0].kinds, V.HOLON_KINDS);
});

test('a program without any VAR block still has a program scope to add to', () => {
  const table = V.tableOf(IL.parse('RUNG r\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n'), {});
  assert.strictEqual(table[0].rows.length, 0);
  const res = change('RUNG r\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n', {}, (ast, scopes) =>
    V.addVar(ast, scopes, 0, 'VAR'),
  );
  assert.ok(res.text.startsWith('VAR\n\tvar1 : bool;\nEND_VAR;'), res.text);
});

test('edits name, type, address, initial value and comment in the text', () => {
  const ref = { si: 0, bi: 0, vi: 1 };
  let text = PROGRAM;
  [
    ['name', 'total'],
    ['type', 'DINT'],
    ['address', '%MW4'],
    ['init', '10'],
    ['comment', 'running total'],
  ].forEach(([field, value]) => {
    const res = change(text, {}, (ast, scopes) => V.setField(ast, scopes, ref, field, value));
    assert.ok(!res.error, field + ': ' + res.error);
    text = res.text;
  });
  assert.ok(text.includes('total AT %MW4 : dint := 10; // running total'), text);
});

test('the variable table always displays datatype references in lowercase', () => {
  const table = V.tableOf(IL.parse(PROGRAM), {});
  assert.deepStrictEqual(table[0].rows.map((row) => row.type), ['bool', 'int', 'bool']);
});

test('the selected datatype value is normalized for immediate table display', () => {
  assert.strictEqual(V.normalizeTypeReference(' INT '), 'int');
  assert.strictEqual(V.normalizeTypeReference('SomeStructType'), 'somestructtype');
});

test('datatype picker suggestions remain uppercase, including user-defined types', () => {
  const src = 'TYPE\n\tSomeStructType : STRUCT\n\tEND_STRUCT;\nEND_TYPE;\nVAR\n\titem : SomeStructType;\nEND_VAR;\n';
  const suggestions = V.typeSuggestionsOf(IL.parse(src));
  assert.ok(suggestions.includes('BOOL'));
  assert.ok(suggestions.includes('INT'));
  assert.ok(suggestions.includes('SOMESTRUCTTYPE'));
  assert.ok(!suggestions.includes('SomeStructType'));
});

test('new variables use lowercase datatype references in both source and table', () => {
  const res = change('RUNG r\n\tXIC start;\n\tOTE lamp;\nEND_RUNG;\n', {}, (ast, scopes) =>
    V.addVar(ast, scopes, 0, 'VAR'),
  );
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('var1 : bool;'), res.text);
  assert.strictEqual(V.tableOf(IL.parse(res.text), {})[0].rows[0].type, 'bool');
});

test('a selected uppercase type suggestion is written as lowercase IEC source', () => {
  const ref = { si: 0, bi: 0, vi: 1 };
  const res = change(PROGRAM, {}, (ast, scopes) => V.setField(ast, scopes, ref, 'type', 'INT'));
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('count : int := 3;'), res.text);
  assert.strictEqual(V.tableOf(IL.parse(res.text), {})[0].rows[1].type, 'int');
});

test('a selected user-defined type suggestion is also written as lowercase', () => {
  const src = 'VAR\n\titem : some_struct_type;\nEND_VAR;\n';
  const res = change(src, {}, (ast, scopes) =>
    V.setField(ast, scopes, { si: 0, bi: 0, vi: 0 }, 'type', 'SomeStructType'),
  );
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('item : somestructtype;'), res.text);
});

const ENUMS = `TYPE motor_state_t : (
	Stopped,
	Starting,
	Running
) := Stopped;
END_TYPE;

VAR
	state : motor_state_t;
	requested_state : motor_state_t := motor_state_t#Running;
END_VAR;
`;

test('enum variables expose the declared members and effective type default', () => {
  const rows = V.tableOf(IL.parse(ENUMS), {})[0].rows;
  assert.deepStrictEqual(rows[0].enumType, {
    name: 'motor_state_t',
    values: ['Stopped', 'Starting', 'Running'],
    defaultValue: 'Stopped',
  });
  assert.strictEqual(rows[0].init, '', 'an omitted initializer remains inherited');
  assert.strictEqual(rows[1].init, 'motor_state_t#Running');
  assert.strictEqual(
    V.enumInitializerValue(rows[1].init, rows[1].enumType),
    'motor_state_t#Running',
  );
  assert.strictEqual(
    V.enumInitializerValue('RUNNING', rows[1].enumType),
    'motor_state_t#Running',
    'an unqualified member is recognized for display too',
  );
});

test('the first enum member is the effective default when the type has no explicit default', () => {
  const src = 'TYPE motor_state_t : (Stopped, Starting, Running);\nEND_TYPE;\nVAR\n\tstate : motor_state_t;\nEND_VAR;\n';
  const row = V.tableOf(IL.parse(src), {})[0].rows[0];
  assert.strictEqual(row.enumType.defaultValue, 'Stopped');
});

test('enum variable dropdown metadata can resolve a type from a workspace declaration file', () => {
  const definition = IL.parse(
    'TYPE MOTOR_STATE_T : (Stopped, Starting, Running) := Starting;\nEND_TYPE;\n',
  ).items[0];
  const src = 'VAR\n\tstate : motor_state_t;\nEND_VAR;\n';
  const rows = V.tableOf(IL.parse(src), { resolveType: () => definition })[0].rows;
  assert.deepStrictEqual(rows[0].enumType, {
    name: 'MOTOR_STATE_T',
    values: ['Stopped', 'Starting', 'Running'],
    defaultValue: 'Starting',
  });
});

test('the example global declaration file exposes its enum default in the variable table', () => {
  const source = fs.readFileSync(path.join(ROOT, 'examples', 'global-declarations.decl'), 'utf8');
  const rows = V.tableOf(IL.parse(source), { decl: true })[0].rows;
  const motorState = rows.find((row) => row.name === 'MOTOR_STATE');
  assert.deepStrictEqual(motorState.enumType, {
    name: 'motor_state_t',
    values: ['stopped', 'starting', 'running', 'faulted'],
    defaultValue: 'stopped',
  });
  assert.strictEqual(motorState.init, 'motor_state_t#stopped');
});

test('the example global declaration file exposes an expandable STRUCT variable', () => {
  const source = fs.readFileSync(path.join(ROOT, 'examples', 'global-declarations.decl'), 'utf8');
  const rows = V.tableOf(IL.parse(source), { decl: true })[0].rows;
  const sensor = rows.find((row) => row.name === 'PLANT_SENSOR');
  assert.ok(sensor, 'PLANT_SENSOR is present in the declaration variable table');
  assert.strictEqual(sensor.structType.name, 'sensor_t');
  assert.ok(sensor.unused.includes('init'), 'the STRUCT line has no initial-value editor');
  assert.deepStrictEqual(sensor.children.map((member) => member.name), ['value', 'label']);
  assert.ok(sensor.children.every((member) => member.unused.includes('retain')));
  assert.ok(sensor.children.every((member) => member.unused.includes('persistent')));
});

const STRUCT_VARIABLES = `TYPE motor_state_t : (Stopped, Starting, Running) := Stopped;
END_TYPE;
TYPE limits_t : STRUCT
	low : INT := 5;
	high : INT := 100;
END_STRUCT;
END_TYPE;
TYPE settings_t : STRUCT
	state : motor_state_t;
	enabled : BOOL := FALSE;
	limits : limits_t := (low := 1);
END_STRUCT;
END_TYPE;
VAR RETAIN
	settings : settings_t := (state := motor_state_t#Running, limits := (high := 90));
END_VAR;
`;

test('STRUCT variables expose expandable members, disable their own initial value and inherit retention', () => {
  const row = V.tableOf(IL.parse(STRUCT_VARIABLES), {})[0].rows[0];
  assert.strictEqual(row.structType.name, 'settings_t');
  assert.ok(row.unused.includes('init'), 'the STRUCT-level initial value is not editable');
  assert.deepStrictEqual(
    row.children.map((member) => member.name),
    ['state', 'enabled', 'limits'],
  );
  assert.strictEqual(row.children[0].enumType.name, 'motor_state_t');
  assert.strictEqual(row.children[0].init, 'motor_state_t#Running');
  assert.strictEqual(row.children[1].init, '');
  assert.strictEqual(row.children[1].memberDefault, 'FALSE');
  assert.strictEqual(row.children[2].structType.name, 'limits_t');
  assert.deepStrictEqual(
    row.children[2].children.map((member) => [member.name, member.init, member.memberDefault]),
    [
      ['low', '', '1'],
      ['high', '90', '100'],
    ],
  );
  const allMembers = [];
  const collectMembers = (members) =>
    members.forEach((member) => {
      allMembers.push(member);
      collectMembers(member.children || []);
    });
  collectMembers(row.children);
  allMembers.forEach((member) => {
    assert.strictEqual(member.retain, true, `${member.name} inherits RETAIN`);
    assert.strictEqual(member.persistent, false, `${member.name} does not inherit PERSISTENT`);
    assert.ok(member.unused.includes('retain'), `${member.name} cannot override RETAIN`);
    assert.ok(member.unused.includes('persistent'), `${member.name} cannot override PERSISTENT`);
    if (member.structType)
      assert.ok(member.unused.includes('init'), `${member.name} is initialized through its children`);
  });
  const persistentRow = V.tableOf(
    IL.parse(STRUCT_VARIABLES.replace('VAR RETAIN', 'VAR PERSISTENT')),
    {},
  )[0].rows[0];
  persistentRow.children.forEach((member) => {
    assert.strictEqual(member.retain, false);
    assert.strictEqual(member.persistent, true, `${member.name} inherits PERSISTENT`);
  });
});

test('editing STRUCT members writes nested named aggregate initializers and clears overrides', () => {
  const enumChanged = change(STRUCT_VARIABLES, {}, (ast, scopes) =>
    V.setStructMemberInitializer(
      ast,
      scopes,
      { si: 0, bi: 0, vi: 0 },
      ['state'],
      'motor_state_t#Starting',
    ),
  );
  assert.ok(!enumChanged.error, enumChanged.error);
  assert.ok(enumChanged.text.includes('state := motor_state_t#Starting'), enumChanged.text);

  const result = change(STRUCT_VARIABLES, {}, (ast, scopes) =>
    V.setStructMemberInitializer(
      ast,
      scopes,
      { si: 0, bi: 0, vi: 0 },
      ['enabled'],
      'TRUE',
    ),
  );
  assert.ok(!result.error, result.error);
  assert.ok(
    result.text.includes(
      'settings : settings_t := (state := motor_state_t#Running, limits := (high := 90), enabled := TRUE);',
    ),
    result.text,
  );

  const nested = change(result.text, {}, (ast, scopes) =>
    V.setStructMemberInitializer(
      ast,
      scopes,
      { si: 0, bi: 0, vi: 0 },
      ['limits', 'low'],
      '12',
    ),
  );
  assert.ok(!nested.error, nested.error);
  assert.ok(nested.text.includes('limits := (high := 90, low := 12)'), nested.text);

  const cleared = change(nested.text, {}, (ast, scopes) =>
    V.setStructMemberInitializer(
      ast,
      scopes,
      { si: 0, bi: 0, vi: 0 },
      ['limits', 'high'],
      '',
    ),
  );
  assert.ok(!cleared.error, cleared.error);
  assert.ok(cleared.text.includes('limits := (low := 12)'), cleared.text);
});

test('STRUCT members can be resolved and initialized through a workspace declaration type', () => {
  const definition = IL.parse(
    'TYPE remote_settings_t : STRUCT\n enabled : BOOL := FALSE;\nEND_STRUCT;\nEND_TYPE;\n',
  ).items[0];
  const source = 'VAR\n settings : remote_settings_t;\nEND_VAR;\n';
  const opts = { resolveType: () => definition };
  const row = V.tableOf(IL.parse(source), opts)[0].rows[0];
  assert.strictEqual(row.structType.name, 'remote_settings_t');
  assert.strictEqual(row.children[0].name, 'enabled');
  const result = change(source, opts, (ast, scopes) =>
    V.setStructMemberInitializer(ast, scopes, { si: 0, bi: 0, vi: 0 }, ['enabled'], 'TRUE', opts),
  );
  assert.ok(!result.error, result.error);
  assert.ok(result.text.includes('settings : remote_settings_t := (enabled := TRUE);'), result.text);
});

test('a STRUCT variable rejects a whole-structure Initial Value edit and invalid member paths', () => {
  const source = 'TYPE settings_t : STRUCT\n enabled : BOOL;\nEND_STRUCT;\nEND_TYPE;\nVAR\n settings : settings_t;\nEND_VAR;\n';
  const direct = change(source, {}, (ast, scopes) =>
    V.setField(ast, scopes, { si: 0, bi: 0, vi: 0 }, 'init', '(enabled := TRUE)'),
  );
  assert.match(direct.error, /initialized through its members/);
  const invalid = change(source, {}, (ast, scopes) =>
    V.setStructMemberInitializer(ast, scopes, { si: 0, bi: 0, vi: 0 }, ['missing'], 'TRUE'),
  );
  assert.match(invalid.error, /does not exist/);
});

test('choosing an enum member writes a qualified literal and choosing the type default removes it', () => {
  const ref = { si: 0, bi: 0, vi: 0 };
  const selected = change(ENUMS, {}, (ast, scopes) =>
    V.setField(ast, scopes, ref, 'init', 'motor_state_t#Running'),
  );
  assert.ok(!selected.error, selected.error);
  assert.ok(
    selected.text.includes('state : motor_state_t := motor_state_t#Running;'),
    selected.text,
  );
  const inherited = change(selected.text, {}, (ast, scopes) =>
    V.setField(ast, scopes, ref, 'init', ''),
  );
  assert.ok(!inherited.error, inherited.error);
  assert.ok(inherited.text.includes('state : motor_state_t;'), inherited.text);
  assert.ok(!/\n\tstate : motor_state_t :=/.test(inherited.text), inherited.text);
});

test('an empty initial value or comment removes it', () => {
  let res = change(PROGRAM, {}, (a, s) => V.setField(a, s, { si: 0, bi: 0, vi: 1 }, 'init', ''));
  assert.ok(res.text.includes('count : INT;'), res.text);
  res = change(PROGRAM, {}, (a, s) => V.setField(a, s, { si: 0, bi: 0, vi: 0 }, 'comment', ''));
  assert.ok(res.text.includes('start : BOOL;\n'), res.text);
  assert.ok(!res.text.includes('start button'));
});

test('refuses a bad name, a duplicate name and an empty type', () => {
  const ref = { si: 0, bi: 0, vi: 1 };
  assert.ok(change(PROGRAM, {}, (a, s) => V.setField(a, s, ref, 'name', '1abc')).error);
  assert.ok(
    /already declared/.test(
      change(PROGRAM, {}, (a, s) => V.setField(a, s, ref, 'name', 'START')).error,
    ),
  );
  assert.ok(change(PROGRAM, {}, (a, s) => V.setField(a, s, ref, 'type', '  ')).error);
});

test('refuses a change that the grammar does not accept, and writes nothing', () => {
  const res = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 0, vi: 0 }, 'address', 'banana'),
  );
  assert.ok(res.error && res.text === undefined);
});

test('changing the class moves the variable to a block of that class, and drops an emptied block', () => {
  // lamp is the only variable of VAR_OUTPUT RETAIN: it becomes a VAR RETAIN and the old block is gone
  let res = change(PROGRAM, {}, (a, s) => V.setField(a, s, { si: 0, bi: 1, vi: 0 }, 'kind', 'VAR'));
  assert.ok(!res.error, res.error);
  assert.ok(!res.text.includes('VAR_OUTPUT'), res.text);
  assert.ok(res.text.includes('VAR RETAIN\n\tlamp AT %QX0.0 : BOOL;'), res.text);
  assert.deepStrictEqual(res.result.ref, { si: 0, bi: 1, vi: 0 });
  // moving into a block that exists joins it, at the end
  res = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 0, vi: 0 }, 'kind', 'VAR_OUTPUT'),
  );
  assert.ok(res.text.includes('VAR_OUTPUT\n\tstart : BOOL; // start button\nEND_VAR;'), res.text);
  assert.ok(res.text.includes('VAR\n\tcount : INT := 3;\nEND_VAR;'), res.text);
});

test('inputs and outputs can be RETAIN or PERSISTENT, but in-outs cannot', () => {
  const src = 'VAR_INPUT\n\ta : BOOL;\nEND_VAR;\n\nVAR_OUTPUT\n\tb : BOOL;\nEND_VAR;\n\nVAR_IN_OUT\n\tc : BOOL;\nEND_VAR;\n\nVAR\n\td : BOOL;\nEND_VAR;\n\nRUNG r\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n';
  ['retain', 'persistent'].forEach((field) => {
    [0, 1].forEach((bi) => {
      const res = change(src, {}, (a, s) => V.setField(a, s, { si: 0, bi, vi: 0 }, field, true));
      assert.ok(!res.error, `${field} should be allowed for block ${bi}: ${res.error}`);
      const row = V.tableOf(IL.parse(res.text), {})[0].rows[bi];
      assert.strictEqual(row[field], true, `${field} should be reflected in the table for block ${bi}`);
      assert.ok(
        res.text.includes(
          `${bi === 0 ? 'VAR_INPUT' : 'VAR_OUTPUT'} ${field === 'retain' ? 'RETAIN' : 'PERSISTENT'}`,
        ),
        res.text,
      );
    });
    const inOut = change(src, {}, (a, s) => V.setField(a, s, { si: 0, bi: 2, vi: 0 }, field, true));
    assert.ok(inOut.error && inOut.text === undefined, `${field} must remain unavailable for VAR_IN_OUT`);
  });

  // Ordinary VAR remains eligible for both qualifiers.
  ['retain', 'persistent'].forEach((field) => {
    const ok = change(src, {}, (a, s) => V.setField(a, s, { si: 0, bi: 3, vi: 0 }, field, true));
    assert.ok(!ok.error, ok.error);
  });

  // Moving a qualified variable to VAR_INPUT/VAR_OUTPUT keeps its qualifier.
  let moved = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 1, vi: 0 }, 'kind', 'VAR_INPUT'),
  );
  assert.ok(!moved.error, moved.error);
  assert.match(moved.text, /VAR_INPUT RETAIN\n\tlamp AT %QX0\.0 : BOOL;/);

  // Moving a qualified variable to VAR_IN_OUT drops the unsupported qualifier.
  moved = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 1, vi: 0 }, 'kind', 'VAR_IN_OUT'),
  );
  assert.ok(!moved.error, moved.error);
  assert.ok(!/VAR_IN_OUT (?:RETAIN|PERSISTENT)/.test(moved.text), moved.text);
  assert.ok(V.allowsRetention('VAR') && V.allowsRetention('VAR_INPUT'));
  assert.ok(V.allowsRetention('VAR_OUTPUT') && !V.allowsRetention('VAR_IN_OUT'));
  assert.strictEqual(
    V.retentionControlDisabled({ kind: 'VAR_IN_OUT', retain: false, persistent: false }, 'retain'),
    true,
    'the RETAIN checkbox is disabled for VAR_IN_OUT rows',
  );
  assert.strictEqual(
    V.retentionControlDisabled({ kind: 'VAR_IN_OUT', retain: false, persistent: false }, 'persistent'),
    true,
    'the PERSISTENT checkbox is disabled for VAR_IN_OUT rows',
  );
  assert.strictEqual(
    V.retentionControlUnavailable({ kind: 'VAR_IN_OUT', retain: false, persistent: false }),
    true,
    'VAR_IN_OUT retention fields use the same unavailable-field affordance as other inapplicable cells',
  );
  assert.strictEqual(
    V.retentionControlUnavailable({ kind: 'VAR_INPUT', retain: false, persistent: false }),
    false,
    'VAR_INPUT retention fields do not use the unavailable-field affordance',
  );
  ['VAR_INPUT', 'VAR_OUTPUT'].forEach((kind) => {
    assert.strictEqual(
      V.retentionControlDisabled({ kind, retain: false, persistent: false }, 'retain'),
      false,
      `${kind} RETAIN is enabled`,
    );
    assert.strictEqual(
      V.retentionControlDisabled({ kind, retain: false, persistent: false }, 'persistent'),
      false,
      `${kind} PERSISTENT is enabled`,
    );
  });
});

test('retain goes to a RETAIN block of the same class and back', () => {
  let res = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 0, vi: 1 }, 'retain', true),
  );
  assert.ok(res.text.includes('VAR RETAIN\n\tcount : INT := 3;\nEND_VAR;'), res.text);
  let row = V.tableOf(IL.parse(res.text), {})[0].rows.find((r) => r.name === 'count');
  assert.strictEqual(row.retain, true);
  assert.strictEqual(row.persistent, false);
  res = change(res.text, {}, (a, s) => V.setField(a, s, res.result.ref, 'retain', false));
  assert.ok(!res.text.includes('RETAIN\n\tcount'), res.text);
});

test('persistent goes to a PERSISTENT block of the same class and back', () => {
  let res = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 0, vi: 1 }, 'persistent', true),
  );
  assert.ok(res.text.includes('VAR PERSISTENT\n\tcount : INT := 3;\nEND_VAR;'), res.text);
  let row = V.tableOf(IL.parse(res.text), {})[0].rows.find((r) => r.name === 'count');
  assert.strictEqual(row.retain, false);
  assert.strictEqual(row.persistent, true);
  res = change(res.text, {}, (a, s) => V.setField(a, s, res.result.ref, 'persistent', false));
  assert.ok(!res.text.includes('PERSISTENT\n\tcount'), res.text);
});

test('Retain and Persistent are mutually exclusive, switching moves the variable between blocks', () => {
  let res = change(PROGRAM, {}, (a, s) =>
    V.setField(a, s, { si: 0, bi: 0, vi: 1 }, 'persistent', true),
  );
  assert.ok(!res.error, res.error);
  res = change(res.text, {}, (a, s) => V.setField(a, s, res.result.ref, 'retain', true));
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('VAR RETAIN\n\tcount : INT := 3;\nEND_VAR;'), res.text);
  assert.ok(!res.text.includes('VAR PERSISTENT\n\tcount'), res.text);
  const row = V.tableOf(IL.parse(res.text), {})[0].rows.find((r) => r.name === 'count');
  assert.deepStrictEqual([row.retain, row.persistent], [true, false]);
});

test('a block can only have the classes it knows', () => {
  const res = change(HD, { hd: true }, (a, s) =>
    V.setField(a, s, { si: 0, bi: 1, vi: 0 }, 'kind', 'VAR_GLOBAL'),
  );
  assert.ok(/cannot have VAR_GLOBAL/.test(res.error), res.error);
});

const COMPOSITE = `COMPOSITE c
\tVAR_INPUT
\t\tspeed : bool;
\tEND_VAR;
\tVAR
\t\tinner : b; // the block
\tEND_VAR;
END_COMPOSITE;
`;

test('the VAR entries of a COMPOSITE are block instances: address and initial value do not apply', () => {
  const rows = V.tableOf(IL.parse(COMPOSITE), { hd: true })[0].rows;
  assert.deepStrictEqual(rows.map((r) => [r.name, r.kind, r.unused]), [
    ['speed', 'VAR_INPUT', []],
    ['inner', 'VAR', ['address', 'init']],
  ]);
  // BASIC and SERVICE blocks, and every other class, keep both fields
  const basic = V.tableOf(IL.parse(HD), { hd: true })[0].rows;
  assert.ok(basic.every((r) => r.unused.length === 0));
});

test('the table data layer refuses an address or initial value on a block instance', () => {
  const ref = { si: 0, bi: 1, vi: 0 };
  ['address', 'init'].forEach((field) => {
    const res = change(COMPOSITE, { hd: true }, (a, s) => V.setField(a, s, ref, field, field === 'init' ? '5' : '%IX0.0'));
    assert.match(res.error, /block instance in a COMPOSITE has no /);
  });
  // the other fields still change
  const typed = change(COMPOSITE, { hd: true }, (a, s) => V.setField(a, s, ref, 'type', 'other_block'));
  assert.ok(!typed.error && typed.text.includes('inner : other_block;'), typed.text);
  // and an input of the same COMPOSITE can have an initial value
  const input = change(COMPOSITE, { hd: true }, (a, s) => V.setField(a, s, { si: 0, bi: 0, vi: 0 }, 'init', 'TRUE'));
  assert.ok(!input.error, input.error);
});

test('adds a variable with a fresh name at the end of the matching VAR block', () => {
  let res = change(PROGRAM, {}, (a, s) => V.addVar(a, s, 0, 'VAR'));
  assert.ok(res.text.includes('\tcount : INT := 3;\n\tvar1 : bool;\nEND_VAR;'), res.text);
  res = change(res.text, {}, (a, s) => V.addVar(a, s, 0, 'VAR'));
  assert.ok(res.text.includes('var2 : bool;'), res.text);
});

test('adds to a holon block after its declarations, and a COMPOSITE gets a block type', () => {
  let res = change(HD, { hd: true }, (a, s) => V.addVar(a, s, 0, 'VAR'));
  assert.ok(res.text.includes('struct_variable : some_struct_type;\n\t\tvar1 : bool;'), res.text);
  res = change(HD, { hd: true }, (a, s) => V.addVar(a, s, 1, 'VAR'));
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('var1 : block_type;'), res.text);
});

test('deletes a variable, and the VAR block with its last variable', () => {
  let res = change(PROGRAM, {}, (a, s) => V.removeVar(a, s, { si: 0, bi: 0, vi: 0 }));
  assert.ok(!res.text.includes('start :'), res.text);
  res = change(PROGRAM, {}, (a, s) => V.removeVar(a, s, { si: 0, bi: 1, vi: 0 }));
  assert.ok(!res.text.includes('lamp AT'), res.text);
  assert.ok(!res.text.includes('VAR_OUTPUT'), res.text);
});

test('deletes multiple selected variables safely across rows and VAR blocks', () => {
  const result = change(PROGRAM, {}, (ast, scopes) =>
    V.removeVars(ast, scopes, [
      { si: 0, bi: 0, vi: 0 },
      { si: 0, bi: 0, vi: 1 },
      { si: 0, bi: 1, vi: 0 },
    ]),
  );
  assert.ok(!result.error, result.error);
  assert.deepStrictEqual(result.result, { removed: 3 });
  assert.deepStrictEqual(V.tableOf(IL.parse(result.text), {}).map((scope) => scope.rows), [[]]);
  assert.doesNotThrow(() => IL.parse(result.text));
});

test('caret on a variable declaration selects its row, but references do not', () => {
  const text = readExample(path.join(ROOT, 'examples', 'block-pin-boundaries.ld'));
  const ast = IL.parse(text);
  const declaration = text.indexOf('first_block');
  const invocation = text.indexOf('first_block', declaration + 1);
  const scopeUse = text.indexOf('first_block', invocation + 1);
  const expected = { name: 'first_block', si: 0, bi: 0, vi: 0 };
  assert.deepStrictEqual(V.variableAtCaret(text, ast, {}, declaration + 1, declaration + 1), expected);
  assert.strictEqual(V.variableAtCaret(text, ast, {}, invocation + 1, invocation + 1), null);
  assert.strictEqual(V.variableAtCaret(text, ast, {}, scopeUse + 1, scopeUse + 1), null);
  const comment = text + '// first_block is only a comment\n';
  const commentAt = comment.lastIndexOf('first_block');
  assert.strictEqual(V.variableAtCaret(comment, ast, {}, commentAt + 1, commentAt + 1), null);
});

test('caret on spare in variable-highlight.ld resolves to the spare VAR row', () => {
  const text = readExample(path.join(ROOT, 'examples', 'variable-highlight.ld'));
  const ast = IL.parse(text);
  const start = text.indexOf('spare : bool;');
  assert.ok(start >= 0, 'the example contains the spare declaration');
  const nameStart = start + 'spare'.length;
  assert.deepStrictEqual(V.variableAtCaret(text, ast, {}, nameStart, nameStart), {
    name: 'spare',
    si: 0,
    bi: 2,
    vi: 3,
  });
  assert.deepStrictEqual(V.variableAtCaret(text, ast, {}, start, nameStart), {
    name: 'spare',
    si: 0,
    bi: 2,
    vi: 3,
  });
});

test('caret-to-variable-row selection uses the orange use highlight and opens the table', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /function syncCaretRow\(ast\)/);
  assert.match(source, /variableAtCaret\(src\.value, ast, opts\(\), src\.selectionStart, src\.selectionEnd\)/);
  assert.match(source, /row\.classList\.add\('vt-row-caret-selected'\)/);
  assert.match(source, /if \(!opened\) setOpen\(true\)/);
  assert.match(source, /function revealCaretRow\(row\)/);
  assert.match(source, /const stickyHeaderCell = table\.querySelector\('thead th'\)/);
  assert.doesNotMatch(source, /const header = table\.querySelector\('thead'\)/);
  assert.match(source, /const visibleTop = Math\.max\([\s\S]*?headerRect \? headerRect\.bottom/);
  assert.match(source, /rowRect\.height > availableHeight \|\| rowRect\.top < visibleTop/);
  assert.match(source, /panel\.scrollTo\(\{ top, left: panel\.scrollLeft, behavior: 'smooth' \}\)/);
  assert.match(source, /win\.requestAnimationFrame\(reveal\)/);
  assert.match(source, /lastCaretScrollRow !== row/);
  assert.match(source, /caretSelectionSuppressed \|\| tableSelectionActive/);
  assert.match(source, /function onCaret\(ev\)[\s\S]*?tableSelectionActive = false;[\s\S]*?selectedRows\.clear\(\)/);
  assert.doesNotMatch(source, /row\.scrollIntoView/);
  assert.match(css, /\.vt-row\.vt-row-caret-selected td[\s\S]*?var\(--use\)/);
});

test('variable table rows support Ctrl multi-selection and bulk deletion controls', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /if \(ev\.ctrlKey\)/);
  assert.match(source, /vt-row-multiselected/);
  assert.match(source, /Delete selected \(\$\{selectedRows\.size\}\)/);
  assert.match(source, /removeVars\(ast, scopes, refs\)/);
  assert.match(source, /tableSelectionActive/);
  assert.match(source, /const usages = Array\.isArray\(usage\)/);
  assert.match(source, /usages\.forEach\(\(selected\)/);
  assert.match(source, /setUsage\(usageFromTable\(\)\)/);
  assert.match(css, /\.vt-row\.vt-row-multiselected td/);
  assert.match(css, /\.vt-row\.vt-row-multiselected td\s*\{[^}]*background: color-mix\(in srgb, var\(--use\) 14%, var\(--panel\)\)/s);
});

test('variable table rows can be reordered by dragging their grip or using arrow keys', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /function reorderVar\(ast, scopes, fromRef, toRef, after\)/);
  // pointer-driven sorting with a displacement effect (rows slide aside), not native drag-and-drop
  assert.match(source, /table\.addEventListener\('pointerdown'/);
  assert.match(source, /function placeSorting\(\)/);
  assert.match(source, /function rowGroups\(si\)/);
  assert(!/addEventListener\('dragstart'/.test(source), 'native drag-and-drop is not used');
  assert(!/grip\.draggable = true/.test(source));
  assert.match(source, /const grip = el\('button', 'vt-row-grip'/);
  assert.match(source, /ev\.key === 'ArrowUp' \|\| ev\.key === 'ArrowDown'/);
  assert.match(source, /Drag ⠿ to reorder/);
  assert.match(css, /#vartable \.vt-row-grip/);
  assert.match(css, /\.vt-sorting tr\.vt-row td\s*\{[^}]*transition:\s*transform/);
  assert.match(css, /\.vt-sorting tr\.vt-row\.vt-row-dragging td/);
});

test('Escape clears variable table selections and use highlights', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  const selection = fs.readFileSync(path.join(ROOT, 'js/editor/selection.js'), 'utf8');
  assert.match(source, /function clearSelection\(\)[\s\S]*?selectedRows\.clear\(\)[\s\S]*?usage = null[\s\S]*?\.usevar/);
  assert.match(source, /return \{ render, stale, open: setOpen, isOpen: \(\) => opened, clearSelection, parseSource \}/);
  assert.match(selection, /ed\.vars\.clearSelection\(\)/);
  assert.match(selection, /ed\.events\.clearSelection\(\)/);
  assert.match(selection, /mark\(0\);[\s\S]*?ev\.preventDefault\(\)/);
});

test('a FUNCTION_BLOCK is its own scope', () => {
  const src = 'FUNCTION_BLOCK fb1\n\tVAR_INPUT\n\t\tx : INT;\n\tEND_VAR;\nEND_FUNCTION_BLOCK;\n';
  const table = V.tableOf(IL.parse(src), {});
  assert.deepStrictEqual(
    table.map((s) => s.label),
    ['Program', 'FUNCTION_BLOCK fb1'],
  );
  const res = change(src, {}, (a, s) => V.addVar(a, s, 1, 'VAR'));
  assert.ok(res.text.includes('VAR\n\t\tvar1 : bool;\n\tEND_VAR;'), res.text);
});

// ---- where a variable is used

const usedIn = (text, opts, si, name) => {
  const ast = IL.parse(text);
  return V.usageLines(text, ast, V.scopesOf(ast, opts), si, name);
};

test('mentions: a pin name in a call, a member and a comment are not the variable', () => {
  assert.ok(V.mentions('\tXIC start;', 'start'));
  assert.ok(V.mentions('\tstart := TRUE;', 'START'));
  assert.ok(V.mentions('\tlimit(in := x, out => total)', 'x'));
  assert.ok(V.mentions('\tlimit(in := x, out => total)', 'total'));
  assert.ok(!V.mentions('\tlimit(in := x, out => total)', 'in'));
  assert.ok(!V.mentions('\tCONNECT FROM a TO set_idle.run;', 'run'));
  assert.ok(!V.mentions('\tXIC start; // start again', 'again'));
  assert.ok(!V.mentions('\tXIC start_pb;', 'start'));
});

test('usage lines: the declaration and every use, in order', () => {
  assert.deepStrictEqual(usedIn(PROGRAM, {}, 0, 'start'), [2, 11]);
  assert.deepStrictEqual(usedIn(PROGRAM, {}, 0, 'lamp'), [7, 12]);
});

test('usage lines: in a .hd file a variable is looked up in its own block only', () => {
  const text =
    HD +
    '\nBASIC other\n\tVAR\n\t\tstruct_variable : t;\n\tEND_VAR;\n\tCONNECT FROM struct_variable.run TO self.run;\nEND_BASIC;\n';
  const first = usedIn(text, { hd: true }, 0, 'struct_variable');
  const ast = IL.parse(text);
  const scopes = V.scopesOf(ast, { hd: true });
  const other = scopes.findIndex((sc) => sc.label === 'BASIC other');
  const rows = text.split('\n');
  const otherAt = rows.findIndex((l) => l === 'BASIC other') + 1;
  assert.deepStrictEqual(first, [9]);
  assert.deepStrictEqual(usedIn(text, { hd: true }, other, 'struct_variable'), [
    otherAt + 2,
    otherAt + 4,
  ]);
  assert.strictEqual(V.scopeAt(scopes, 9), 0);
  assert.strictEqual(V.scopeAt(scopes, otherAt + 2), other);
});

test('a member of a TYPE is not a use of a variable with the same name', () => {
  const text =
    'TYPE pt : STRUCT\n\tx : INT;\nEND_STRUCT;\nEND_TYPE;\n\nVAR\n\tx : INT;\nEND_VAR;\n\nRUNG r\n\tXIC x;\nEND_RUNG;\n';
  assert.deepStrictEqual(usedIn(text, {}, 0, 'x'), [7, 11]);
});

test('a line without an element is drawn as the node around it', () => {
  const text =
    'VAR\n\tmotor : BOOL;\nEND_VAR;\n\nCHART c\n\tINITIAL STEP s\n\t\tACTION NOW\n\t\t\tFOR motor := TRUE;\n\t\tEND_ACTION;\n\tEND_STEP;\nEND_CHART;\n';
  const ast = IL.parse(text);
  const kinds = V.enclosingNodes(ast, 8).map((n) => n.type);
  assert.ok(
    kinds.indexOf('Action') >= 0 && kinds.indexOf('Action') < kinds.indexOf('Step'),
    kinds.join(),
  );
  assert.ok(kinds.indexOf('Chart') < 0, 'the whole chart is too much to light up for one line');
});

// ---- renaming

test('renaming a variable renames its uses in the scope, and nothing else', () => {
  const text =
    PROGRAM.replace('XIC start;', 'XIC start; // start is read here') +
    '\nRUNG r2\n\tXIC start;\n\tOTE a.start;\nEND_RUNG;\n';
  const res = V.renameVar(text, {}, { si: 0, bi: 0, vi: 0 }, 'go');
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('go : BOOL;'), res.text);
  assert.ok(res.text.includes('XIC go; // start is read here'), res.text);
  assert.strictEqual((res.text.match(/XIC go;/g) || []).length, 2);
  assert.ok(res.text.includes('OTE a.start;'), 'a member of something else stays');
  assert.deepStrictEqual(res.result.ref, { si: 0, bi: 0, vi: 0 });
});

test('renaming in a .hd block renames its CONNECT lines, members included, but not a port', () => {
  const text = HD.replace(
    'END_BASIC;',
    '\tCONNECT FROM struct_variable.run TO self.position;\n\tCONNECT FROM position TO struct_variable.run;\nEND_BASIC;',
  );
  const res = V.renameVar(text, { hd: true }, { si: 0, bi: 1, vi: 0 }, 'data');
  assert.ok(!res.error, res.error);
  assert.ok(res.text.includes('CONNECT FROM data.run TO self.position;'), res.text);
  assert.ok(res.text.includes('CONNECT FROM position TO data.run;'), res.text);
  assert.ok(res.text.includes('TO self.position;'), 'a port is not the variable');
});

test('a refused rename changes nothing', () => {
  assert.ok(V.renameVar(PROGRAM, {}, { si: 0, bi: 0, vi: 0 }, 'count').error);
  assert.ok(V.renameVar(PROGRAM, {}, { si: 0, bi: 0, vi: 0 }, '9x').error);
});


// ---- declaration ordering

const ORDERED_VARIABLES = `// program declarations
VAR
	first : BOOL;
	middle : BOOL;
	last : BOOL;
END_VAR; // declaration footer
`;

test('changing RETAIN or PERSISTENT preserves the variable table declaration order', () => {
  let text = ORDERED_VARIABLES;
  const apply = (field, value) => {
    const ast = IL.parse(text);
    const scopes = V.scopesOf(ast, {});
    const row = V.tableOf(ast, {})[0].rows.find((item) => item.name === 'middle');
    const result = V.setField(ast, scopes, row.ref, field, value);
    assert.ok(typeof result !== 'string', result);
    text = IL.print(ast);
    const rows = V.tableOf(IL.parse(text), {})[0].rows;
    assert.deepStrictEqual(rows.map((row) => row.name), ['first', 'middle', 'last']);
    return rows;
  };

  let rows = apply('retain', true);
  assert.strictEqual(rows[1].retain, true);
  assert.strictEqual(rows[0].retain, false);
  rows = apply('persistent', true);
  assert.strictEqual(rows[1].persistent, true);
  rows = apply('persistent', false);
  assert.strictEqual(rows[1].persistent, false);
  assert.strictEqual(rows[1].retain, false);
  assert.ok(text.includes('// program declarations'), 'leading block comments are preserved');
  assert.ok(text.includes('// declaration footer'), 'trailing block comments are preserved');
});

test('reordering rows preserves each variable qualifier and produces valid IEC declaration blocks', () => {
  const source = `VAR
	first : BOOL;
	second : BOOL;
END_VAR;
VAR RETAIN
	retained : BOOL;
END_VAR;
VAR PERSISTENT
	persistent : BOOL;
END_VAR;
`;
  const ast = IL.parse(source);
  const scopes = V.scopesOf(ast, {});
  const result = V.reorderVar(
    ast,
    scopes,
    { si: 0, bi: 2, vi: 0 },
    { si: 0, bi: 0, vi: 0 },
    false,
  );
  assert.ok(result && typeof result !== 'string');
  const printed = IL.print(ast);
  const reparsedRows = V.tableOf(IL.parse(printed), {})[0].rows;
  assert.deepStrictEqual(
    reparsedRows.map((row) => [row.name, row.retain, row.persistent]),
    [
      ['persistent', false, true],
      ['first', false, false],
      ['second', false, false],
      ['retained', true, false],
    ],
  );
});

test('reordering a variable after the final row appends it to the scope', () => {
  const ast = IL.parse(`VAR
	first : BOOL;
	second : BOOL;
	last : BOOL;
END_VAR;
`);
  const scopes = V.scopesOf(ast, {});
  const result = V.reorderVar(
    ast,
    scopes,
    { si: 0, bi: 0, vi: 0 },
    { si: 0, bi: 0, vi: 2 },
    true,
  );
  assert.ok(result && typeof result !== 'string' && result.moved);
  assert.deepStrictEqual(
    V.tableOf(IL.parse(IL.print(ast)), {})[0].rows.map((row) => row.name),
    ['second', 'last', 'first'],
  );
});

test('reordering a variable within a scope works across declaration blocks and preserves comments', () => {
  const source = `VAR
	first : BOOL;
	second : BOOL; // second comment
END_VAR;
VAR RETAIN
	third : BOOL;
END_VAR;
`;
  const ast = IL.parse(source);
  const scopes = V.scopesOf(ast, {});
  const result = V.reorderVar(
    ast,
    scopes,
    { si: 0, bi: 1, vi: 0 },
    { si: 0, bi: 0, vi: 0 },
    false,
  );
  assert.ok(result && typeof result !== 'string');
  const printed = IL.print(ast);
  assert.ok(printed.includes('second : BOOL; // second comment'), printed);
  assert.deepStrictEqual(
    V.tableOf(IL.parse(printed), {})[0].rows.map((row) => row.name),
    ['third', 'first', 'second'],
  );
});

test('block-pin-boundaries table order follows the rewritten source after a reorder', () => {
  const text = readExample(path.join(ROOT, 'examples', 'block-pin-boundaries.ld'));
  const ast = IL.parse(text);
  const scopes = V.scopesOf(ast, {});
  const before = V.tableOf(ast, {})[0].rows.map((row) => row.name);
  assert.deepStrictEqual(before, ['first_block', 'middle_block', 'last_block']);

  const result = V.reorderVar(
    ast,
    scopes,
    { si: 0, bi: 0, vi: 1 },
    { si: 0, bi: 0, vi: 0 },
    false,
  );
  assert.ok(result && typeof result !== 'string' && result.moved);
  const written = IL.print(ast);
  const after = V.tableOf(IL.parse(written), {})[0].rows.map((row) => row.name);
  assert.deepStrictEqual(after, ['middle_block', 'first_block', 'last_block']);
  assert.ok(written.indexOf('middle_block : ctud;') < written.indexOf('first_block : ctud;'));
});

test('table redraw signature includes variable identity and order after a drag reorder', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  // The render fast path must notice reordered names even if all rows remain in the same
  // declaration block and share the same kind, type and retention qualifiers.
  assert.match(source, /Include each declaration's identity in source order/);
  assert.match(source, /r\.name,\s*r\.ref\.bi,/);
});

test('reordering is limited to one scope and no-ops when dropped onto itself', () => {
  const text = `${HD}\n`;
  const ast = IL.parse(text);
  const scopes = V.scopesOf(ast, { hd: true });
  assert.ok(
    typeof V.reorderVar(ast, scopes, { si: 0, bi: 0, vi: 0 }, { si: 1, bi: 0, vi: 0 }, false) === 'string',
  );
  const noOp = V.reorderVar(ast, scopes, { si: 0, bi: 0, vi: 0 }, { si: 0, bi: 0, vi: 0 }, false);
  assert.strictEqual(noOp.moved, false);
});

test('a COMPOSITE block instance can only be typed with a BASIC, COMPOSITE or SERVICE block', () => {
  const blocks = ['b', 'E_SPLIT'];
  const opts = { hd: true, blockNames: () => blocks, resolveType: (n) => (n === 'point' ? { type: 'StructType', vars: [] } : null) };
  const set = (value) => change(HD, opts, (a, s) => V.setField(a, s, { si: 1, bi: 0, vi: 0 }, 'type', value, opts));
  // a known block is accepted, and keeps its own spelling (event blocks are uppercase)
  assert.ok(set('e_split').text.includes('inner : E_SPLIT;'), 'block spelling is kept');
  assert.ok(set('b').text.includes('inner : b;'));
  // data types of every kind are refused with a message that names the allowed kinds
  ['bool', 'INT', 'time', 'string', 'array[0..3] of int', 'point'].forEach((type) => {
    const r = set(type);
    assert.ok(r.error && /BASIC, COMPOSITE or SERVICE/.test(r.error), type + ': ' + r.error);
  });
  assert.ok(/itself/.test(set('c').error), 'a composite cannot instantiate itself');
  // a block that is not indexed yet is still allowed (validation reports it as unknown)
  assert.ok(set('not_yet_indexed').text.includes('inner : not_yet_indexed;'));
  // the data-typed pins of a COMPOSITE cannot be turned into block instances either
  const withPin = HD.replace('COMPOSITE c\n', 'COMPOSITE c\n\tVAR_INPUT\n\t\tspeed : bool;\n\tEND_VAR;\n');
  const moved = change(withPin, opts, (a, s) => V.setField(a, s, { si: 1, bi: 0, vi: 0 }, 'kind', 'VAR', opts));
  assert.ok(moved.error && /BASIC, COMPOSITE or SERVICE/.test(moved.error), moved.error);
  // the same edit on a BASIC block is a plain data type edit
  const basic = change(HD, opts, (a, s) => V.setField(a, s, { si: 0, bi: 0, vi: 0 }, 'type', 'INT', opts));
  assert.ok(!basic.error, basic.error);
});

test('the Type column of a block instance lists blocks only', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/vars.js'), 'utf8');
  assert.match(source, /blockTypes\.id = 'vtBlockTypes'/);
  assert.match(source, /row\.blockInstance \? 'vtBlockTypes' : 'vtTypes'/);
});

console.log(passed + ' variable table tests passed');
