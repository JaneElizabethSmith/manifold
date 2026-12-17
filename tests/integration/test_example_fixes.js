// Regression checks for example files and diagram markup that selection depends on.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const programFile = require('../../js/program-file.js');
const program = require('../../js/render/program.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', '..', 'examples', name), 'utf8');
const body = (name) => programFile.unwrap(read(name)).body;

// The main path of a fan (and the coils before it) is named after its first element. It must never
// count as a one-element path of its own, or clicking `OTE motor_ok` would select the whole path.
{
  const svg = program.renderProgram(IL.parse(body('branches-splits.ld')), {});
  const tail = svg.match(/<g class="fm"[^>]*data-from="43"[^>]*>/);
  assert(tail, 'the main path of the fan is drawn as a path');
  assert(/data-multi="1"/.test(tail[0]), 'the main path is not selected by its first element line');
  const split = svg.match(/<g class="fm"[^>]*data-from="36"[^>]*data-to="38"[^>]*>/);
  assert(split && !/data-multi/.test(split[0]), 'a SPLIT path is still selected by its SPLIT line');
}

// Enumeration values are lowercase by convention.
{
  const ast = IL.parse(read('helpers/user-types.decl'));
  const enums = ast.items.filter((item) => item.type === 'EnumType');
  assert(enums.length, 'helpers/user-types.decl declares an enumeration');
  enums.forEach((e) => e.values.forEach((v) => assert.strictEqual(v, v.toLowerCase(), `enum value ${v}`)));
  assert(!/#[A-Z]/.test(read('user-types.st')), 'enum literals are lowercase too');
  assert(!/\b(?:TYPE|FUNCTION_BLOCK)\b/.test(body('user-types.st')), 'user-types.st has no inline declarations');
}

// The declaration example is in canonical form, one enum value per line.
{
  const text = read('global-declarations.decl');
  assert.strictEqual(IL.print(IL.parse(text)).replace(/\n+$/, '\n'), text);
  assert(/^\trunning,\n\tfaulted\n/m.test(text), 'running and faulted are on separate lines');
}

// The PID interface for the parallel SFC example lives in its own declaration file.
{
  const text = read('parallel-sync-actions.sfc');
  const declaration = read('helpers/pid-user.decl');
  assert(/FUNCTION_BLOCK pid_user\b/.test(declaration));
  assert(/pid1 : pid_user;/.test(text));
  assert(!/FUNCTION_BLOCK/.test(body('parallel-sync-actions.sfc')), 'no inline POU declarations');
  IL.parse(body('parallel-sync-actions.sfc'));
  IL.parse(declaration);
}

console.log('example fix tests passed');
