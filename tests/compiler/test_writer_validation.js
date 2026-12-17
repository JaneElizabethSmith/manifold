const assert = require('assert');
const path = require('path');
const IL = require('../../js/il.js');
const { analyzeWriters, collectWriters } = require('../../js/validation/writers.js');

function writer(id, operation, ownerId, extra) {
  return Object.assign(
    {
      id,
      operationId: id,
      target: 'motor',
      language: 'SFC',
      operation,
      ownerId,
      ownerKind: 'step',
      ownerName: ownerId,
      unitId: 'machine',
      containerId: 'machine:chart',
      line: 1,
    },
    extra || {},
  );
}

function hasMultipleWriterWarning(writers, options) {
  return analyzeWriters(writers, options).some((diagnostic) => diagnostic.code === 'MULTIPLE_WRITERS');
}

// A pair is exempt only when it consists of one SET and one RST, the owners
// are different, and upstream control-flow analysis explicitly proves that
// they cannot be active at the same time.
const sfcSet = writer('sfc-set', 'SET', 'step-start');
const sfcReset = writer('sfc-reset', 'RST', 'step-stop');
assert.deepStrictEqual(
  analyzeWriters([sfcSet, sfcReset], { mutuallyExclusivePairs: [['sfc-set', 'sfc-reset']] }),
  [],
  'a proven mutually exclusive SFC SET/RST pair is accepted',
);
assert(
  hasMultipleWriterWarning([sfcSet, sfcReset]),
  'an unproven SFC SET/RST pair warns conservatively',
);
assert(
  hasMultipleWriterWarning(
    [sfcSet, Object.assign({}, sfcReset, { ownerId: sfcSet.ownerId })],
    { mutuallyExclusivePairs: [['sfc-set', 'sfc-reset']] },
  ),
  'SET and RST in the same step are not exempt',
);

// The exemption is intentionally narrow: it is exactly two writers.
assert(
  hasMultipleWriterWarning(
    [sfcSet, sfcReset, writer('sfc-third', 'WRITE', 'step-manual')],
    { mutuallyExclusivePairs: [['sfc-set', 'sfc-reset']] },
  ),
  'a third writer restores the multiple-writer warning',
);
assert(
  hasMultipleWriterWarning(
    [sfcSet, writer('sfc-set-2', 'SET', 'step-other')],
    { mutuallyExclusivePairs: [['sfc-set', 'sfc-set-2']] },
  ),
  'two SET operations are not exempt',
);

// LD uses the equivalent OTL/OTU latch pair. It follows the same proof rule.
const ldSet = writer('ld-set', 'OTL', 'rung-start', {
  language: 'LD', ownerKind: 'rung', containerId: 'machine:ladder',
});
const ldReset = writer('ld-reset', 'OTU', 'rung-stop', {
  language: 'LD', ownerKind: 'rung', containerId: 'machine:ladder',
});
assert.deepStrictEqual(
  analyzeWriters([ldSet, ldReset], { mutuallyExclusivePairs: [['ld-set', 'ld-reset']] }),
  [],
  'a proven mutually exclusive LD OTL/OTU pair is accepted',
);
assert(
  hasMultipleWriterWarning([ldSet, ldReset]),
  'an LD OTL/OTU pair without exclusivity proof warns',
);

assert(
  hasMultipleWriterWarning(
    [sfcSet, Object.assign({}, ldReset, { id: 'ld-reset-cross-language' })],
    { mutuallyExclusivePairs: [['sfc-set', 'ld-reset-cross-language']] },
  ),
  'the exception does not combine operations from different languages',
);

assert(
  hasMultipleWriterWarning(
    [sfcSet, Object.assign({}, sfcReset, { id: 'sfc-reset-other-unit', unitId: 'other' })],
    { mutuallyExclusivePairs: [['sfc-set', 'sfc-reset-other-unit']] },
  ),
  'the exception does not pair writers from different program units',
);

// A chain is represented by multiple low-level records sharing one
// operationId. It counts as one logical writer.
const sameChainA = writer('chain-part-a', 'WRITE', 'rung-main', {
  language: 'LD', ownerKind: 'rung', operationId: 'rung-main-write-motor',
});
const sameChainB = writer('chain-part-b', 'WRITE', 'rung-main', {
  language: 'LD', ownerKind: 'rung', operationId: 'rung-main-write-motor',
});
assert.deepStrictEqual(
  analyzeWriters([sameChainA, sameChainB]),
  [],
  'multiple lowered references from one chain count as one writer',
);
const mixedSameChain = [
  Object.assign({}, sameChainA, { id: 'mixed-chain-set', operation: 'OTL' }),
  Object.assign({}, sameChainB, { id: 'mixed-chain-reset', operation: 'OTU' }),
];
assert.deepStrictEqual(
  analyzeWriters(mixedSameChain),
  [],
  'different effects inside one logical chain still count as one writer',
);

// Names are case-sensitive, and ordinary extra writers continue to warn.
assert.deepStrictEqual(
  analyzeWriters([
    writer('case-one', 'WRITE', 'a', { target: 'Motor' }),
    writer('case-two', 'WRITE', 'b', { target: 'motor' }),
  ]),
  [],
  'different case-sensitive variable names are different targets',
);
const warning = analyzeWriters([sfcSet, sfcReset])[0];
assert.strictEqual(warning.severity, 'warning');
assert.strictEqual(warning.code, 'MULTIPLE_WRITERS');
assert.strictEqual(warning.target, 'motor');
assert.strictEqual(warning.locations.length, 2);

// The AST collector translates SFC actions and LD coils into the common
// writer format, so the same central checker can analyse either language.
const sfcAst = IL.parse(
  'CHART main\n' +
    'INITIAL STEP starting\n' +
    '  ACTION SET\n    FOR motor;\n    END_ACTION;\n' +
    '  TRANSITION TO running WHEN start;\n' +
    'END_STEP;\n' +
    'STEP stopping\n' +
    '  ACTION RST\n    FOR motor;\n    END_ACTION;\n' +
    'END_STEP;\n' +
    'END_CHART;\n',
);
const sfcWriters = collectWriters(sfcAst, { unitId: 'sfc-main' });
assert.strictEqual(sfcWriters.length, 2);
assert.deepStrictEqual(
  analyzeWriters(sfcWriters, {
    mutuallyExclusivePairs: [[sfcWriters[0].id, sfcWriters[1].id]],
  }),
  [],
  'the central checker accepts collected SFC writers with explicit proof',
);
assert.strictEqual(analyzeWriters(sfcWriters).length, 1);

// Step names are local to a chart: the same step name in two charts is two different
// owners, and since charts run side by side the SET/RST exception cannot apply to them.
const twoChartAst = IL.parse(
  'CHART a\nINITIAL STEP s\n  ACTION SET\n    FOR motor;\n  END_ACTION;\nEND_STEP;\nEND_CHART;\n' +
    'CHART b\nINITIAL STEP s\n  ACTION RST\n    FOR motor;\n  END_ACTION;\nEND_STEP;\nEND_CHART;\n',
);
const twoChartWriters = collectWriters(twoChartAst, { unitId: 'two-charts' });
assert.strictEqual(twoChartWriters.length, 2);
assert.notStrictEqual(
  twoChartWriters[0].ownerId,
  twoChartWriters[1].ownerId,
  'equally named steps of different charts are different owners',
);
assert.notStrictEqual(twoChartWriters[0].id, twoChartWriters[1].id);
assert.strictEqual(
  analyzeWriters(twoChartWriters).length,
  1,
  'two charts writing the same variable are reported',
);

const ldAst = IL.parse(
  'RUNG start_motor\n  XIC start;\n  OTL motor;\nEND_RUNG;\n' +
    'RUNG stop_motor\n  XIC stop;\n  OTU motor;\nEND_RUNG;\n',
);
const ldWriters = collectWriters(ldAst, { unitId: 'ld-main' });
assert.strictEqual(ldWriters.length, 2);
assert.deepStrictEqual(
  analyzeWriters(ldWriters, {
    mutuallyExclusivePairs: [[ldWriters[0].id, ldWriters[1].id]],
  }),
  [],
  'the central checker accepts collected LD writers with explicit proof',
);
assert.strictEqual(analyzeWriters(ldWriters).length, 1);

const sameRungPair = IL.parse(
  'RUNG same_rung\n  XIC start;\n  OTL motor;\n  OTU motor;\nEND_RUNG;\n',
);
assert.strictEqual(
  analyzeWriters(collectWriters(sameRungPair, { unitId: 'same-rung' })).length,
  0,
  'multiple writes in one LD rung are grouped as one chain operation',
);

const ldPinAst = IL.parse(
  'RUNG tune_a\n  TON delay1(PT := T#1s);\nEND_RUNG;\n' +
    'RUNG tune_b\n  TON delay1(PT := T#2s);\nEND_RUNG;\n',
);
const ldPinWriters = collectWriters(ldPinAst, { unitId: 'ld-pins' });
const presetPinWriters = ldPinWriters.filter((item) => item.target === 'delay1.PT');
assert.strictEqual(presetPinWriters.length, 2);
assert.strictEqual(analyzeWriters(presetPinWriters).length, 1);

const ldDefaultPinAst = IL.parse(
  'RUNG enable_a\n  XIC start;\n  TON timer1();\nEND_RUNG;\n' +
    'RUNG enable_b\n  XIC stop;\n  TON timer1();\nEND_RUNG;\n',
);
const ldDefaultPinWriters = collectWriters(ldDefaultPinAst, { unitId: 'ld-default-pins' });
assert.strictEqual(
  ldDefaultPinWriters.filter((item) => item.target === 'timer1.IN').length,
  2,
  'LD rung flow is recorded as a driver of a block’s implicit first input pin',
);
assert.strictEqual(analyzeWriters(ldDefaultPinWriters).length, 1);

// A ladder `=>` assignment also writes its target variable.
const ldOutputAst = IL.parse(
  'RUNG timer_output\n  TONR timer1(Q => timer_done, ET => elapsed_time);\nEND_RUNG;\n',
);
const ldOutputWriters = collectWriters(ldOutputAst, { unitId: 'ld-outputs' });
assert(ldOutputWriters.some((item) => item.target === 'timer_done' && item.language === 'LD'));
assert(ldOutputWriters.some((item) => item.target === 'elapsed_time' && item.language === 'LD'));

// FBD output wiring (pin => variable) and function-block input pins share the same
// resource namespace, so duplicate drivers are found by the same checker.
const fbdAst = IL.parse(
  'DIAGRAM controls\n  pid1(error := signal, out => result);\n  pid2(error := signal, out => result);\nEND_DIAGRAM;\n',
);
const fbdWriters = collectWriters(fbdAst, { unitId: 'fbd-main' });
assert.strictEqual(fbdWriters.length, 4);
assert.strictEqual(analyzeWriters(fbdWriters).length, 1);

const sameLineFbd = IL.parse('DIAGRAM same_line a(out => x); b(out => x); END_DIAGRAM;\n');
assert.strictEqual(
  analyzeWriters(collectWriters(sameLineFbd, { unitId: 'same-line-fbd' })).length,
  1,
  'separate FBD statements on one source line remain separate writers',
);

console.log('ok   central writer analysis, SET/RST exception and language adapters');
