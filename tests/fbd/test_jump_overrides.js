// A diagram can set its own line jumps; the global flag is only the default.
const assert = require('assert');
const IL = require('../../js/il.js');
const fbd = require('../../js/render/fbd.js');
const program = require('../../js/render/program.js');

const ast = IL.parse(
  [
    'VAR a : bool; t1 : ton := T#1s; t2 : ton := T#1s; END_VAR;',
    'DIAGRAM one',
    '\tt1(IN := a);',
    'END_DIAGRAM;',
    'DIAGRAM two',
    '\tt2(IN := a);',
    'END_DIAGRAM;',
  ].join('\n'),
);

const seen = {};
const real = fbd.layoutFbd;
fbd.layoutFbd = function (diagram, types, opts) {
  seen[diagram.name] = opts.wireJumps;
  return real.apply(this, arguments);
};
try {
  program.renderProgram(ast, { wireJumps: true });
  assert.deepStrictEqual(seen, { one: true, two: true }, 'the global flag is the default');
  program.renderProgram(ast, { wireJumps: true, wireJumpOverrides: { two: false } });
  assert.deepStrictEqual(seen, { one: true, two: false }, 'a diagram follows its own setting');
  program.renderProgram(ast, { wireJumps: false, wireJumpOverrides: { one: true } });
  assert.deepStrictEqual(seen, { one: true, two: false }, 'an override also beats a global off');
} finally {
  fbd.layoutFbd = real;
}
console.log('jump overrides: ok');
