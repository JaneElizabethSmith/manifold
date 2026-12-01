// The PROGRAM ... END_PROGRAM; wrapper: hidden in the editor, present in the file on disk.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const IL = require('../js/il.js');
const programFile = require('../js/program-file.js');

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

// What the editor shows.
const EDITOR = `VAR
\tmotor : bool;
\tmotor_ok : bool;
END_VAR;

RUNG motor_indication
\tXIC motor;
\tOTE motor_ok;
END_RUNG;
`;

// What another editor (Notepad, say) shows for the same file.
const DISK = `PROGRAM simple_program
\tVAR
\t\tmotor : bool;
\t\tmotor_ok : bool;
\tEND_VAR;

\tRUNG motor_indication
\t\tXIC motor;
\t\tOTE motor_ok;
\tEND_RUNG;
END_PROGRAM;
`;

test('wrap writes PROGRAM name ... END_PROGRAM; around the indented editor text', () => {
  assert.equal(programFile.wrap('simple_program', EDITOR), DISK);
});

test('unwrap returns the program name and the text the editor shows', () => {
  const u = programFile.unwrap(DISK);
  assert.equal(u.wrapped, true);
  assert.equal(u.name, 'simple_program');
  assert.equal(u.body, EDITOR);
  assert.equal(IL.print(IL.parse(u.body)), u.body, 'the editor text is canonical IL');
});

test('unwrap canonicalizes a legacy PROGRAM name to lowercase_snake_case', () => {
  const u = programFile.unwrap('PROGRAM SET_IDLE_PROGRAM\nEND_PROGRAM;\n');
  assert.equal(u.name, 'set_idle_program');
  assert.equal(programFile.wrap(u.name, ''), 'PROGRAM set_idle_program\nEND_PROGRAM;\n');
});

test('wrap and unwrap are inverse, also for 4-space and 2-space indented files', () => {
  [DISK, DISK.replace(/\t/g, '    '), DISK.replace(/\t/g, '  ')].forEach((text) => {
    const u = programFile.unwrap(text);
    assert.equal(u.name, 'simple_program');
    assert.equal(u.body.startsWith('VAR\n'), true, 'the wrapper indentation is removed');
    assert.equal(IL.parse(u.body).items.length, 2);
    assert.equal(programFile.unwrap(programFile.wrap(u.name, u.body)).body, u.body);
  });
});

test('blank lines inside the program stay empty (no trailing spaces)', () => {
  const w = programFile.wrap('p', 'RUNG a\nEND_RUNG;\n\nRUNG b\nEND_RUNG;\n');
  assert(w.includes('END_RUNG;\n\n\tRUNG b'));
  assert(!/[ \t]+\n/.test(w));
});

test('an empty program wraps to PROGRAM name / END_PROGRAM; and back to empty text', () => {
  const w = programFile.wrap('empty', '');
  assert.equal(w, 'PROGRAM empty\nEND_PROGRAM;\n');
  assert.deepEqual(programFile.unwrap(w), { name: 'empty', body: '', wrapped: true });
});

test('the wrapped file keeps CHART blocks nested one more level', () => {
  const editor = 'CHART c\n\tINITIAL STEP a\n\tEND_STEP;\nEND_CHART;\n';
  const w = programFile.wrap('p', editor);
  assert.equal(
    w,
    'PROGRAM p\n\tCHART c\n\t\tINITIAL STEP a\n\t\tEND_STEP;\n\tEND_CHART;\nEND_PROGRAM;\n',
  );
  assert.equal(programFile.unwrap(w).body, editor);
});

test('a file without a wrapper is shown as it is', () => {
  const u = programFile.unwrap(EDITOR);
  assert.deepEqual(u, { name: null, body: EDITOR, wrapped: false });
});

test('comments before PROGRAM and after END_PROGRAM; are kept in the text', () => {
  const text = '// header\nPROGRAM p\n\tRUNG r\n\tEND_RUNG;\nEND_PROGRAM;\n// footer\n';
  const u = programFile.unwrap(text);
  assert.equal(u.name, 'p');
  assert(u.body.startsWith('// header\n'));
  assert(u.body.includes('RUNG r\nEND_RUNG;'));
  assert(u.body.endsWith('// footer\n'));
  assert.doesNotThrow(() => IL.parse(u.body));
});

test('PROGRAM and END_PROGRAM inside comments are not mistaken for the wrapper', () => {
  const text = '(* PROGRAM x *)\nPROGRAM p\n\t// END_PROGRAM;\n\tRUNG r\n\tEND_RUNG;\nEND_PROGRAM;\n';
  const u = programFile.unwrap(text);
  assert.equal(u.name, 'p');
  assert(u.body.includes('// END_PROGRAM;'));
});

test('an incomplete wrapper is reported and the text is left untouched', () => {
  const noEnd = 'PROGRAM p\n\tRUNG r\n\tEND_RUNG;\n';
  const u = programFile.unwrap(noEnd);
  assert.equal(u.wrapped, false);
  assert.equal(u.body, noEnd);
  assert(/END_PROGRAM/.test(u.error), u.error);

  assert(/needs a name/.test(programFile.unwrap('PROGRAM\nEND_PROGRAM;\n').error));
  const trailing = programFile.unwrap('PROGRAM p\nEND_PROGRAM;\nRUNG r\nEND_RUNG;\n');
  assert(/only comments may follow/.test(trailing.error), trailing.error);
});

test('appliesTo covers the IEC languages only', () => {
  ['a.il', 'a.ld', 'a.fbd', 'a.sfc', 'a.st', 'A.SFC'].forEach((f) =>
    assert.equal(programFile.appliesTo(f), true, f),
  );
  ['a.txt', 'a.json', 'a.decl', 'README', ''].forEach((f) =>
    assert.equal(programFile.appliesTo(f), false, f),
  );
});

test('defaultName converts a file name to lowercase_snake_case', () => {
  assert.equal(programFile.defaultName('motor-control.ld'), 'motor_control');
  assert.equal(programFile.defaultName('Motor-Control.LD'), 'motor_control');
  assert.equal(programFile.defaultName('2nd stage.sfc'), '_2nd_stage');
  assert.equal(programFile.defaultName('dir/sub/pump.il'), 'pump');
  assert.equal(programFile.defaultName('dir\\sub\\pump.il'), 'pump');
  assert.equal(programFile.defaultName(''), 'program');
});

test('kebabCaseFileName converts file names to lowercase-kebab-case', () => {
  assert.equal(programFile.kebabCaseFileName('Set_Idle_Program.ST'), 'set-idle-program.st');
  assert.equal(programFile.kebabCaseFileName('My Program.decl'), 'my-program.decl');
  assert.equal(programFile.kebabCaseFileName('hello-world-type.decl'), 'hello-world-type.decl');
  assert.equal(programFile.kebabCaseFileName(''), 'untitled');
});

test('wrap always writes a lowercase_snake_case PROGRAM name', () => {
  assert(programFile.wrap('my program', '').startsWith('PROGRAM my_program\n'));
  assert(programFile.wrap('My-Program', '').startsWith('PROGRAM my_program\n'));
  assert(programFile.wrap('SET_IDLE_PROGRAM', '').startsWith('PROGRAM set_idle_program\n'));
});

test('every example file is stored with a PROGRAM wrapper that the editor does not show', () => {
  const dir = path.join(__dirname, '..', 'examples');
  const files = fs.readdirSync(dir).filter((f) => programFile.appliesTo(f));
  assert(files.length > 10);
  files.forEach((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+$/.test(f), f + ': lowercase-kebab-case filename');
    assert(/^PROGRAM [a-z][a-z0-9]*(?:_[a-z0-9]+)*\n/.test(text), f + ': lowercase_snake_case PROGRAM');
    assert(text.endsWith('END_PROGRAM;\n'), f + ' ends with END_PROGRAM;');
    const u = programFile.unwrap(text);
    assert.equal(u.wrapped, true, f);
    assert.equal(u.name, programFile.defaultName(f), f + ': program name');
    assert(!/PROGRAM/.test(u.body.replace(/\/\/[^\n]*|\(\*[^]*?\*\)/g, '')), f + ': hidden in the editor');
    assert.equal(programFile.wrap(u.name, u.body), text, f + ' is stored in canonical form');
  });
});

test('the plain parser does not accept the wrapper: the editor must strip it first', () => {
  assert.throws(() => IL.parse(DISK), IL.ParseError);
});

console.log(`\n${passed} program-file tests passed`);
