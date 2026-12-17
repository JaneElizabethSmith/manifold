// POU wrappers (PROGRAM / FUNCTION_BLOCK / FUNCTION): hidden in the editor by default,
// present in the file on disk, and optionally shown by the text-editor toggle.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const IL = require('../../js/il.js');
const programFile = require('../../js/program-file.js');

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
  assert.equal(programFile.wrap('PROGRAM', 'simple_program', EDITOR), DISK);
});

test('wrap and unwrap support PROGRAM, FUNCTION_BLOCK and FUNCTION wrappers', () => {
  ['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'].forEach((kind) => {
    const wrapped =
      kind === 'FUNCTION'
        ? programFile.wrap(kind, 'simple_unit', EDITOR, 'real')
        : programFile.wrap(kind, 'simple_unit', EDITOR);
    assert(
      wrapped.startsWith(kind === 'FUNCTION' ? 'FUNCTION simple_unit : real\n' : kind + ' simple_unit\n'),
      kind + ' header',
    );
    assert(wrapped.endsWith(programFile.endKeyword(kind) + ';\n'), kind + ' footer');
    const u = programFile.unwrap(wrapped);
    assert.equal(u.wrapped, true);
    assert.equal(u.kind, kind);
    assert.equal(u.name, 'simple_unit');
    assert.equal(u.body, EDITOR);
    if (kind === 'FUNCTION') assert.equal(u.returnType, 'real');
  });
  assert.equal(programFile.normalizeKind('function_block'), 'FUNCTION_BLOCK');
  assert.equal(programFile.normalizeKind('nonsense'), null);
  assert.equal(programFile.endKeyword('function'), 'END_FUNCTION');
  assert.throws(() => programFile.wrap('NOPE', 'x', ''), /unknown POU kind/);
});

test('unwrap returns the POU kind, name and the text the editor shows', () => {
  const u = programFile.unwrap(DISK);
  assert.equal(u.wrapped, true);
  assert.equal(u.kind, 'PROGRAM');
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
  assert.deepEqual(programFile.unwrap(w), { kind: 'PROGRAM', name: 'empty', body: '', wrapped: true });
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
  assert.deepEqual(u, { kind: null, name: null, body: EDITOR, wrapped: false });
});

test('unwrap and wrap preserve comments around any POU wrapper', () => {
  const text = '// header\nFUNCTION_BLOCK my_fb\n\tVAR_INPUT\n\t\tx : bool;\n\tEND_VAR;\n\n\tRUNG r\n\t\tXIC x;\n\t\tOTE y;\n\tEND_RUNG;\nEND_FUNCTION_BLOCK;\n';
  const u = programFile.unwrap(text);
  assert.equal(u.kind, 'FUNCTION_BLOCK');
  assert.equal(u.name, 'my_fb');
  assert(u.body.startsWith('// header\n'));
  assert.equal(u.body.includes('RUNG r'), true);
  const reparsed = IL.parse(text);
  assert.equal(reparsed.kind, 'FUNCTION_BLOCK');
  assert.equal(IL.print(reparsed), text);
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

test('every example file is stored with a POU wrapper that the editor does not show', () => {
  const dir = path.join(__dirname, '..', '..', 'examples');
  const files = [];
  const walk = (folder, prefix) => {
    fs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(path.join(folder, entry.name), relative);
      else if (programFile.appliesTo(entry.name)) files.push(relative);
    });
  };
  walk(dir, '');
  assert(files.length > 10);
  files.forEach((relative) => {
    const f = path.basename(relative);
    const text = fs.readFileSync(path.join(dir, relative), 'utf8');
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+$/.test(f), relative + ': lowercase-kebab-case filename');
    assert(
      /^(?:PROGRAM|FUNCTION_BLOCK|FUNCTION) [a-z][a-z0-9]*(?:_[a-z0-9]+)*\n/.test(text),
      relative + ': lowercase_snake_case POU name in its wrapper',
    );
    const u = programFile.unwrap(text);
    assert.equal(u.wrapped, true, relative);
    assert(programFile.POU_KINDS.includes(u.kind), relative + ': known POU kind');
    assert(text.endsWith(programFile.endKeyword(u.kind) + ';\n'), relative + ': ends with its END keyword');
    assert.equal(u.name, programFile.defaultName(f), relative + ': POU name');
    assert.equal(programFile.validateSource(IL.parse(u.body), u), null, relative + ': no inline declarations');
    assert.equal(programFile.wrap(u.kind, u.name, u.body), text, relative + ' is stored in canonical form');
  });
});

test('bundled example declaration and POU names are unique project-wide', () => {
  const dir = path.join(__dirname, '..', '..', 'examples');
  const names = new Map();
  const add = (name, file) => {
    const key = String(name).toLowerCase();
    assert(!names.has(key), `${name} is declared in ${names.get(key)} and ${file}`);
    names.set(key, file);
  };
  const walk = (folder, prefix) => {
    fs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) return walk(full, relative);
      if (/^[a-z0-9]+(?:-[a-z0-9]+)*\.decl$/.test(entry.name)) {
        IL.parse(fs.readFileSync(full, 'utf8')).items.forEach((item) => {
          if (['StructType', 'EnumType', 'DerivedType', 'FunctionBlockDecl'].includes(item.type))
            add(item.name, relative);
        });
      } else if (programFile.appliesTo(entry.name)) {
        const u = programFile.unwrap(fs.readFileSync(full, 'utf8'));
        if (u.wrapped && (u.kind === 'FUNCTION_BLOCK' || u.kind === 'FUNCTION')) add(u.name, relative);
      }
    });
  };
  walk(dir, '');
  assert(names.has('delay_real'));
  assert(names.has('machine_state_t'));
  assert(!names.has('motor_state_t') || names.get('motor_state_t') === 'global-declarations.decl');
});

test('source validation rejects inline TYPE and FUNCTION_BLOCK declarations', () => {
  const ast = IL.parse('TYPE local_t : int; END_TYPE;\nVAR\n\tx : bool;\nEND_VAR;\n');
  assert.match(programFile.validateSource(ast, { kind: 'PROGRAM', name: 'demo' }), /Custom types belong in a \.decl file/);
  const fb = IL.parse('FUNCTION_BLOCK helper\n\tVAR_INPUT\n\t\tx : bool;\n\tEND_VAR;\nEND_FUNCTION_BLOCK;\n');
  assert.match(programFile.validateSource(fb, { kind: 'PROGRAM', name: 'demo' }), /Function-block declarations belong/);
  assert.equal(programFile.validateSource(fb, { kind: 'FUNCTION_BLOCK', name: 'helper' }), null);
  const source = IL.parse('VAR_INPUT\n\tx : bool;\nEND_VAR;\nRUNG r\n\tXIC x;\n\tOTE y;\nEND_RUNG;\n');
  assert.equal(programFile.validateSource(source, { kind: 'FUNCTION_BLOCK', name: 'helper' }), null);
});

test('function declaration validation requires a return type and stateless declarations', () => {
  const ast = IL.parse('VAR_INPUT\n\tx : real;\nEND_VAR;\nRUNG r\n\tXIC x;\n\tOTE y;\nEND_RUNG;\n');
  assert.match(
    programFile.validateSource(ast, { kind: 'FUNCTION', name: 'scale_value' }),
    /needs a return type/,
  );
  assert.equal(
    programFile.validateSource(ast, { kind: 'FUNCTION', name: 'scale_value', returnType: 'real' }),
    null,
  );
  assert.match(
    programFile.validateSource(
      IL.parse('VAR_OUTPUT\n\tout : real;\nEND_VAR;\n'),
      { kind: 'FUNCTION', name: 'scale_value', returnType: 'real' },
    ),
    /cannot declare VAR_OUTPUT/,
  );
  assert.match(
    programFile.validateSource(
      IL.parse('VAR\n\tscale_value : bool;\nEND_VAR;\n'),
      { kind: 'FUNCTION', name: 'scale_value', returnType: 'real' },
    ),
    /cannot also be declared as a variable/,
  );
});

test('the parser accepts POU wrappers natively and prints them canonically', () => {
  ['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'].forEach((kind) => {
    const body = 'VAR\n\tmotor : bool;\nEND_VAR;\n\nLOOP drive\n\tmotor := TRUE;\nEND_LOOP;\n';
    const wrapped =
      kind === 'FUNCTION'
        ? programFile.wrap(kind, 'simple_unit', body, 'real')
        : programFile.wrap(kind, 'simple_unit', body);
    const ast = IL.parse(wrapped);
    assert.equal(ast.type, 'Program');
    assert.equal(ast.kind, kind);
    assert.equal(ast.name, 'simple_unit');
    if (kind === 'FUNCTION') {
      assert.equal(ast.returnType, 'real');
      assert.equal(programFile.unwrap(IL.print(ast)).returnType, 'real');
    }
    assert.equal(IL.print(ast), wrapped, kind + ' wrapper round-trips');
    assert.equal(programFile.unwrap(IL.print(ast)).body, body);
  });
});

test('a bare FUNCTION_BLOCK declaration keeps its declaration meaning', () => {
  const declaration = 'FUNCTION_BLOCK valve_fb\n\tVAR_INPUT\n\t\topen : bool;\n\tEND_VAR;\nEND_FUNCTION_BLOCK;\n';
  const ast = IL.parse(declaration);
  assert.equal(ast.items[0].type, 'FunctionBlockDecl');
  assert.equal(ast.items[0].name, 'valve_fb');
  assert.equal(IL.print(ast), declaration);
  const emptyWrapper = programFile.wrap('FUNCTION_BLOCK', 'empty_fb', '');
  const emptyAst = IL.parse(emptyWrapper);
  assert.equal(emptyAst.kind, 'FUNCTION_BLOCK');
  assert.equal(IL.print(emptyAst), emptyWrapper);
});

test('the workspace and text-editor toolbar own the show/hide wrapper view toggle', () => {
  const workspace = fs.readFileSync(path.join(__dirname, '..', '..', 'js/workspace.js'), 'utf8');
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'), 'utf8');
  const document = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/commands/document.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles/main.css'), 'utf8');
  assert.match(workspace, /pouKind/);
  assert.match(workspace, /pouName/);
  assert.match(workspace, /iec-editor-show-pou-wrapper/);
  assert.match(workspace, /togglePouWrapper/);
  assert.match(workspace, /setPouWrapperShown/);
  assert.match(workspace, /canTogglePouWrapper/);
  assert.match(workspace, /info\.kind === 'PROGRAM'/);
  assert.match(workspace, /wrappedFiles/);
  assert.match(workspace, /typeIndex\.update\(tab\.path, tab\.content, \{\s*kind: tab\.pouKind/);
  assert.match(workspace, /ed\.projectTypes/);
  assert.match(workspace, /ed\.validateSource/);
  assert.match(toolbar, /ft-wrap/);
  assert.match(toolbar, /Show wrapper \(PROGRAM, FUNCTION_BLOCK or FUNCTION\)/);
  assert.match(toolbar, /togglePouWrapper/);
  assert.match(document, /isPouWrapperShown/);
  assert.match(css, /\.ft-wrap\s*\{[^}]*right:\s*50px/);
  assert.match(css, /\.ft-fmt\s*\{[^}]*right:\s*14px/);
});

console.log(`\n${passed} program-file tests passed`);
