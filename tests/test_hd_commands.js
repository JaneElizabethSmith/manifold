'use strict';
const assert = require('assert');
const hd = require('../js/editor/commands/hd.js');
const hdLayout = require('../js/render/hd-layout.js');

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

const area = { w: 1000, h: 400, marginL: 120, marginR: 120 };
const box = { bw: 200, bh: 100, stubIn: 26, stubOut: 26 };

test('an instance stays clear of the outline pins and labels', () => {
  const p = hd.clampPosition({ x: 0, y: 0 }, box, area);
  assert.strictEqual(p.x, area.marginL + box.stubIn);
  assert.ok(p.y >= hd.EDGE);
});

test('an instance cannot leave the outline on the right or the bottom', () => {
  const p = hd.clampPosition({ x: 5000, y: 5000 }, box, area);
  assert.strictEqual(p.x, area.w - area.marginR - box.stubOut - box.bw);
  assert.strictEqual(p.y, area.h - hd.EDGE - box.bh);
});

test('a position inside the outline is kept', () => {
  assert.deepStrictEqual(hd.clampPosition({ x: 400, y: 150 }, box, area), { x: 400, y: 150 });
});

test('an outline that is too small for the block still gives a position', () => {
  const p = hd.clampPosition({ x: 400, y: 150 }, { bw: 900, bh: 500, stubIn: 26, stubOut: 26 }, area);
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

test('the outline cannot shrink below the content or the minimum size', () => {
  assert.deepStrictEqual(hd.clampOutline({ w: 10, h: 10 }, { w: 700, h: 300 }), { w: 700, h: 300 });
  assert.deepStrictEqual(hd.clampOutline({ w: 900, h: 500 }, { w: 700, h: 300 }), { w: 900, h: 500 });
  assert.deepStrictEqual(hd.clampOutline({ w: 1, h: 1 }, { w: 1, h: 1 }), hdLayout.MIN_OUTLINE);
});


const variablePin = { ref: 'shared_value', side: 'out', owner: 'local', context: 'algorithm', type: 'some_struct_type' };
const algorithmInput = { ref: 'update_program.value', side: 'in', owner: 'inst', context: 'algorithm', type: 'some_struct_type' };
const algorithmOutput = { ref: 'read_program.result', side: 'out', owner: 'inst', context: 'algorithm', type: 'bool' };
const boolVariablePin = { ref: 'is_ready', side: 'out', owner: 'local', context: 'algorithm', type: 'bool' };

test('VAR-to-algorithm connection plans are directional but accept either click order', () => {
  assert.deepStrictEqual(hd.basicAlgorithmConnection(variablePin, algorithmInput, 'var-to-algorithm'), {
    from: 'shared_value', to: 'update_program.value',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(algorithmInput, variablePin, 'var-to-algorithm'), {
    from: 'shared_value', to: 'update_program.value',
  });
  assert.ok(hd.basicAlgorithmPinEligible(variablePin, 'var-to-algorithm'));
  assert.ok(hd.basicAlgorithmPinEligible(algorithmInput, 'var-to-algorithm'));
});

test('algorithm-to-VAR connection plans accept either click order', () => {
  assert.deepStrictEqual(hd.basicAlgorithmConnection(algorithmOutput, boolVariablePin, 'algorithm-to-var'), {
    from: 'read_program.result', to: 'is_ready',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(boolVariablePin, algorithmOutput, 'algorithm-to-var'), {
    from: 'read_program.result', to: 'is_ready',
  });
});

test('directed VAR/algorithm connections reject unrelated pins and mismatched types', () => {
  assert.ok(hd.basicAlgorithmConnection(variablePin, algorithmOutput, 'var-to-algorithm').error);
  assert.ok(hd.basicAlgorithmConnection(variablePin, algorithmInput, 'algorithm-to-var').error);
  assert.match(hd.basicAlgorithmConnection(variablePin, { ...algorithmInput, type: 'bool' }, 'var-to-algorithm').error, /Type mismatch/);
});


const structMemberPin = { ref: 'struct_variable.run', side: 'io', owner: 'local', context: 'algorithm', type: 'bool' };
const basicOutputPort = { ref: 'self.run', side: 'in', owner: 'port', context: 'algorithm', type: 'bool' };
const basicInputPort = { ref: 'self.speed', side: 'out', owner: 'port', context: 'algorithm', type: 'bool' };
const algorithmInOutPort = { ref: 'set_run.struct_variable.run', side: 'io', owner: 'inst', context: 'algorithm', type: 'bool' };
const basicInOutPort = { ref: 'self.shared', side: 'io', owner: 'port', context: 'algorithm', type: 'bool' };

test('VAR-to-PORTS connects a scalar or STRUCT member to a BASIC output port in either click order', () => {
  assert.deepStrictEqual(hd.basicAlgorithmConnection(structMemberPin, basicOutputPort, 'var-to-port'), {
    from: 'struct_variable.run', to: 'self.run',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(basicOutputPort, structMemberPin, 'var-to-port'), {
    from: 'struct_variable.run', to: 'self.run',
  });
  assert.ok(hd.basicAlgorithmPinEligible(structMemberPin, 'var-to-port'));
  assert.ok(hd.basicAlgorithmPinEligible(basicOutputPort, 'var-to-port'));
});

test('PORTS-to-VAR connects a BASIC input port to a scalar or STRUCT member in either click order', () => {
  assert.deepStrictEqual(hd.basicAlgorithmConnection(basicInputPort, structMemberPin, 'port-to-var'), {
    from: 'self.speed', to: 'struct_variable.run',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(structMemberPin, basicInputPort, 'port-to-var'), {
    from: 'self.speed', to: 'struct_variable.run',
  });
});

test('VAR_IN_OUT algorithm and BASIC ports can be used as both source and target', () => {
  assert.deepStrictEqual(hd.basicAlgorithmConnection(structMemberPin, algorithmInOutPort, 'var-to-algorithm'), {
    from: 'struct_variable.run', to: 'set_run.struct_variable.run',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(algorithmInOutPort, structMemberPin, 'algorithm-to-var'), {
    from: 'set_run.struct_variable.run', to: 'struct_variable.run',
  });
  assert.ok(hd.basicAlgorithmPinEligible(algorithmInOutPort, 'var-to-algorithm'));
  assert.ok(hd.basicAlgorithmPinEligible(algorithmInOutPort, 'algorithm-to-var'));
  assert.deepStrictEqual(hd.basicAlgorithmConnection(structMemberPin, basicInOutPort, 'var-to-port'), {
    from: 'struct_variable.run', to: 'self.shared',
  });
  assert.deepStrictEqual(hd.basicAlgorithmConnection(basicInOutPort, structMemberPin, 'port-to-var'), {
    from: 'self.shared', to: 'struct_variable.run',
  });
});

test('VAR/PORTS connection plans reject unrelated pins and mismatched member types', () => {
  assert.ok(hd.basicAlgorithmConnection(structMemberPin, { ...basicOutputPort, type: 'uint' }, 'var-to-port').error.match(/Type mismatch/));
  assert.ok(hd.basicAlgorithmConnection(algorithmOutput, basicOutputPort, 'var-to-port').error);
  assert.ok(hd.basicAlgorithmConnection(basicInputPort, algorithmInput, 'port-to-var').error);
});

console.log(passed + ' hd command tests passed');
