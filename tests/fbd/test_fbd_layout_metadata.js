'use strict';
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const layout = require(path.join(ROOT, 'js/render/fbd-layout.js'));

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

const SOURCE = `VAR_INPUT
  start : BOOL;
END_VAR;
VAR_OUTPUT
  result : BOOL;
END_VAR;
VAR
  and1 : and;
  not1 : not;
END_VAR;
DIAGRAM logic
  and1(in1 := start, in2 := TRUE);
  not1(in := and1.out, out => result);
END_DIAGRAM;
`;

test('normalization accepts a missing sidecar and creates the versioned FBD layout shape', () => {
  assert.deepStrictEqual(layout.normalizeDocument(null), {
    format: 'iec-fbd-layout',
    version: 2,
    diagrams: {},
  });
  const slots = layout.normalizeDiagram({
    inputSlots: ['setpoint', null, 'process_value', 'setpoint', ''],
    outputSlots: [null, 'valve_position'],
  });
  assert.deepStrictEqual(slots.inputSlots, ['setpoint', null, 'process_value', null, null]);
  assert.deepStrictEqual(slots.outputSlots, [null, 'valve_position']);
});

test('variable columns default to twenty slots and moving a variable keeps empty rows', () => {
  const variables = [{ name: 'setpoint' }, { name: 'process_value' }];
  const initial = layout.arrangeVariableSlots(variables, [], [], 20);
  assert.strictEqual(initial.length, 20);
  assert.deepStrictEqual(initial.slice(0, 3), ['setpoint', 'process_value', null]);

  const moved = layout.moveVariableSlot(initial, 0, 6);
  assert(moved);
  assert.strictEqual(moved.length, 20);
  assert.strictEqual(moved[0], 'process_value');
  assert.deepStrictEqual(moved.slice(1, 6), [null, null, null, null, null]);
  assert.strictEqual(moved[6], 'setpoint');
  assert.strictEqual(moved.filter(Boolean).length, 2);
});

test('variable columns grow beyond twenty rows when more interface variables are declared', () => {
  const variables = Array.from({ length: 23 }, (_, index) => ({ name: `input_${index + 1}` }));
  const slots = layout.arrangeVariableSlots(variables, [], [], 20);
  assert.strictEqual(slots.length, 23);
  assert.strictEqual(slots[22], 'input_23');
});

test('saved variable slots keep their holes and new declarations fill the first free slot', () => {
  const slots = Array.from({ length: 20 }, () => null);
  slots[0] = 'process_value';
  slots[6] = 'setpoint';
  const arranged = layout.arrangeVariableSlots(
    [{ name: 'setpoint' }, { name: 'process_value' }, { name: 'feed_forward' }],
    [], slots, 20,
  );
  assert.strictEqual(arranged[0], 'process_value');
  assert.strictEqual(arranged[6], 'setpoint');
  assert.strictEqual(arranged[1], 'feed_forward');
  assert.strictEqual(arranged.length, 20);
});

test('JSON parsing reports invalid content and serialization is stable', () => {
  assert.throws(() => layout.parse('{broken'), /Invalid FBD layout JSON/);
  const document = layout.parse(JSON.stringify({
    diagrams: { logic: { layout: 'free', blocks: { and1: { x: 100, y: 30 } } } },
  }));
  const serialized = layout.serialize(document);
  assert.strictEqual(layout.serialize(layout.parse(serialized)), serialized);
  assert(serialized.includes('"version": 2'));
});

test('missing or malformed coordinates are ignored without blocking the diagram', () => {
  const document = layout.normalizeDocument({
    diagrams: {
      logic: {
        layout: 'free',
        blocks: {
          and1: { x: 42, y: 17 },
          broken: { x: 'left', y: 3 },
          nullish: null,
        },
        wires: {
          good: { bends: [{ x: 10, y: 20 }, { x: 30, y: 40 }] },
          bad: { bends: [{ x: NaN, y: 40 }] },
        },
      },
    },
  });
  assert.deepStrictEqual(document.diagrams.logic.blocks, { and1: { x: 42, y: 17 } });
  assert.deepStrictEqual(document.diagrams.logic.wires.good.bends, [
    { x: 10, y: 20 },
    { x: 30, y: 40 },
  ]);
  assert(!document.diagrams.logic.wires.bad);
});

test('manual routes remain orthogonal and attached to live pins after block movement', () => {
  const bends = [
    { x: 300, y: 100 },
    { x: 300, y: 124 },
    { x: 360, y: 124 },
    { x: 360, y: 210 },
  ];
  // Match the renderer behavior: the first and last route corners follow their pins.
  bends[0].y = 175;
  bends[bends.length - 1].y = 285;
  const route = layout.orthogonalizeRoute(
    { x: 145, y: 175 },
    { x: 570, y: 285 },
    bends,
  );
  assert.deepStrictEqual(route[0], { x: 145, y: 175 });
  assert.deepStrictEqual(route[route.length - 1], { x: 570, y: 285 });
  assert(layout.isOrthogonalRoute(route), 'all segments remain horizontal or vertical');

  // Repeat with endpoints moved again; a waypoint must never replace a pin endpoint.
  bends[0].y = 220;
  bends[bends.length - 1].y = 330;
  const movedAgain = layout.orthogonalizeRoute(
    { x: 190, y: 220 },
    { x: 640, y: 330 },
    bends,
  );
  assert.deepStrictEqual(movedAgain[0], { x: 190, y: 220 });
  assert.deepStrictEqual(movedAgain[movedAgain.length - 1], { x: 640, y: 330 });
  assert(layout.isOrthogonalRoute(movedAgain));
});

test('repeated double-click bends stay orthogonal, including on short end segments', () => {
  let route = [
    { x: 0, y: 0 },
    { x: 18, y: 0 },
    { x: 18, y: 70 },
    { x: 120, y: 70 },
  ];
  for (let index = 0; index < 6; index++) {
    const changed = layout.insertOrthogonalBend(route, { x: 9, y: index % 2 ? -2 : 2 }, 24);
    assert(changed, 'bend insertion succeeds on repeated edits');
    route = changed;
    assert(layout.isOrthogonalRoute(route), 'each inserted jog is orthogonal');
    assert.deepStrictEqual(route[0], { x: 0, y: 0 });
    assert.deepStrictEqual(route[route.length - 1], { x: 120, y: 70 });
  }
});

test('moving a route segment preserves orthogonality and does not move wire endpoints', () => {
  const original = [
    { x: 10, y: 20 },
    { x: 120, y: 20 },
    { x: 120, y: 90 },
    { x: 200, y: 90 },
    { x: 200, y: 140 },
    { x: 260, y: 140 },
  ];
  const movedVertical = layout.moveOrthogonalSegment(original, 1, 'x', 35);
  assert(movedVertical);
  assert.deepStrictEqual(movedVertical[0], original[0]);
  assert.deepStrictEqual(movedVertical[5], original[5]);
  assert(layout.isOrthogonalRoute(movedVertical));
  const movedHorizontal = layout.moveOrthogonalSegment(movedVertical, 2, 'y', -25);
  assert(movedHorizontal);
  assert.deepStrictEqual(movedHorizontal[0], original[0]);
  assert.deepStrictEqual(movedHorizontal[5], original[5]);
  assert(layout.isOrthogonalRoute(movedHorizontal));
});

test('wire handle drags clamp at variable-column obstacles instead of freezing', () => {
  const route = [
    { x: 180, y: 100 },
    { x: 220, y: 100 },
    { x: 220, y: 300 },
    { x: 320, y: 300 },
    { x: 420, y: 300 },
  ];
  const obstacles = [
    { left: 0, right: 146, top: 10, bottom: 730, kind: 'input-column' },
    { left: 1000, right: 1146, top: 10, bottom: 730, kind: 'output-column' },
  ];
  const range = layout.segmentMovementRange(route, 1, 'x', obstacles, 200);
  assert(range.negative > 0, 'the handle exposes its available travel toward the column');
  assert(range.positive > 0, 'the handle also exposes travel away from the column');

  const clamped = layout.moveOrthogonalSegment(route, 1, 'x', -150, obstacles);
  assert(clamped, 'a large drag is clamped to its nearest safe position instead of being rejected');
  assert(clamped[1].x < route[1].x, 'the handle moves as far as the available corridor allows');
  assert(clamped[1].x > 146, 'the route remains outside VAR_INPUT');
  assert(clamped[1].x - clamped[0].x >= 5.9, 'the short pin lead does not collapse');
  assert(layout.isOrthogonalRoute(clamped));

  const safe = layout.moveOrthogonalSegment(route, 1, 'x', 20, obstacles);
  assert(safe, 'a move away from the column remains available');
  assert(layout.isOrthogonalRoute(safe));

  const outputSideRoute = [
    { x: 800, y: 100 },
    { x: 900, y: 100 },
    { x: 900, y: 300 },
    { x: 950, y: 300 },
    { x: 980, y: 300 },
  ];
  const outputClamped = layout.moveOrthogonalSegment(outputSideRoute, 1, 'x', 150, obstacles);
  assert(outputClamped, 'output-side handle drags also clamp instead of freezing');
  assert(outputClamped[1].x > outputSideRoute[1].x, 'the output-side riser can still move');
  assert(outputClamped[1].x < 944.1, 'the connector into the next corner stays non-zero');
  assert(layout.isOrthogonalRoute(outputClamped));
});

test('input and output column terminal handles remain movable through repeated drags', () => {
  const inputObstacles = [
    { left: 20, right: 182, routeLeft: 28, routeRight: 174, top: 138, bottom: 876, kind: 'input-column' },
    { left: 270, right: 416, top: 228, bottom: 344, kind: 'block' },
  ];
  let inputRoute = [
    { x: 174, y: 205 },
    { x: 266, y: 205 },
    { x: 266, y: 292 },
    { x: 288, y: 292 },
  ];
  const inputRange = layout.segmentMovementRange(inputRoute, 1, 'x', inputObstacles, 160, 'input-column');
  assert(inputRange.negative > 20, 'input-side riser has useful movement toward its terminal stub');
  assert(inputRange.positive > 0, 'input-side riser can also move away from its destination block');
  for (let index = 0; index < 8; index++) {
    const moved = layout.moveOrthogonalSegment(inputRoute, 1, 'x', -20, inputObstacles, 'input-column');
    if (moved) inputRoute = moved;
    assert(layout.isOrthogonalRoute(inputRoute));
    assert.deepStrictEqual(inputRoute[0], { x: 174, y: 205 });
    assert(inputRoute[1].x >= 180 - 0.02, 'input terminal stub never collapses or enters the bar');
  }
  const inputReturn = layout.moveOrthogonalSegment(inputRoute, 1, 'x', 35, inputObstacles, 'input-column');
  assert(inputReturn, 'the same handle remains responsive when dragged back the other way');
  assert(inputReturn[1].x > inputRoute[1].x);

  const outputObstacles = [
    { left: 970, right: 1116, top: 298, bottom: 434, kind: 'block' },
    { left: 1180, right: 1342, routeLeft: 1188, routeRight: 1334, top: 138, bottom: 876, kind: 'output-column' },
  ];
  let outputRoute = [
    { x: 1098, y: 362 },
    { x: 1120, y: 362 },
    { x: 1120, y: 205 },
    { x: 1188, y: 205 },
  ];
  const outputRange = layout.segmentMovementRange(outputRoute, 1, 'x', outputObstacles, 160, 'output-column');
  assert(outputRange.negative > 0, 'output-side riser has movement away from the column');
  assert(outputRange.positive > 20, 'output-side riser has useful movement toward its terminal stub');
  for (let index = 0; index < 8; index++) {
    const moved = layout.moveOrthogonalSegment(outputRoute, 1, 'x', 20, outputObstacles, 'output-column');
    if (moved) outputRoute = moved;
    assert(layout.isOrthogonalRoute(outputRoute));
    assert.deepStrictEqual(outputRoute[outputRoute.length - 1], { x: 1188, y: 205 });
    assert(outputRoute[2].x <= 1182 + 0.02, 'output terminal stub never collapses into the column');
  }
  const outputReturn = layout.moveOrthogonalSegment(outputRoute, 1, 'x', -35, outputObstacles, 'output-column');
  assert(outputReturn, 'the output handle remains responsive when dragged back');
  assert(outputReturn[1].x < outputRoute[1].x);
});

test('wire handles cannot collapse adjacent connectors into unstable zero-length segments', () => {
  const route = [
    { x: 10, y: 20 },
    { x: 80, y: 20 },
    { x: 80, y: 100 },
    { x: 180, y: 100 },
    { x: 180, y: 150 },
  ];
  const moved = layout.moveOrthogonalSegment(route, 1, 'x', -100, []);
  assert(moved, 'the segment moves up to the connector limit');
  assert(Math.abs(moved[1].x - moved[0].x) >= 5.9, 'the first horizontal connector stays at least 6 px long');
  assert(Math.abs(moved[3].x - moved[2].x) >= 5.9, 'the second horizontal connector stays at least 6 px long');
  assert(layout.isOrthogonalRoute(moved));
  assert.deepStrictEqual(moved[0], route[0]);
  assert.deepStrictEqual(moved[moved.length - 1], route[route.length - 1]);
});

test('wire handle movement clamps before introducing a self-crossing route', () => {
  const route = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 160 },
    { x: 200, y: 160 },
    { x: 200, y: 60 },
    { x: 150, y: 60 },
    { x: 150, y: 150 },
  ];
  const moved = layout.moveOrthogonalSegment(route, 1, 'x', 100, []);
  assert(moved, 'the drag can move up to the self-crossing boundary');
  assert(moved[1].x > route[1].x, 'the segment remains adjustable');
  assert(moved[1].x <= 150.5, 'the segment stops before crossing a non-adjacent wire section');
  assert(layout.isOrthogonalRoute(moved));
  assert.deepStrictEqual(moved[0], route[0]);
  assert.deepStrictEqual(moved[moved.length - 1], route[route.length - 1]);
});

test('segment movement ranges identify immovable routes without producing false handles', () => {
  const route = [
    { x: 100, y: 100 },
    { x: 110, y: 100 },
    { x: 110, y: 200 },
    { x: 120, y: 200 },
    { x: 120, y: 250 },
  ];
  const obstacles = [
    { left: 108, right: 112, top: 90, bottom: 210, kind: 'block' },
    { left: 118, right: 122, top: 190, bottom: 260, kind: 'block' },
  ];
  const range = layout.segmentMovementRange(route, 1, 'x', obstacles, 100);
  assert.strictEqual(range.negative, 0);
  assert.strictEqual(range.positive, 0);
});

test('wire waypoints retain negative diagram-relative coordinates', () => {
  const document = layout.normalizeDocument({
    diagrams: { logic: { wires: { 'a.out->b.in': { bends: [{ x: -12, y: -8 }] } } } },
  });
  assert.deepStrictEqual(document.diagrams.logic.wires['a.out->b.in'].bends, [{ x: -12, y: -8 }]);
});

test('syncWithAst tolerates missing entries, prunes stale blocks, wires and diagrams', () => {
  const ast = IL.parse(SOURCE);
  const current = layout.normalizeDocument({
    diagrams: {
      logic: {
        layout: 'free',
        blocks: {
          and1: { x: 100, y: 50 },
          not1: { x: 400, y: 50 },
          removed: { x: 900, y: 50 },
        },
        inputOrder: ['start', 'stale'],
        outputOrder: ['result'],
        wires: {
          'and1.out->not1.in': { bends: [{ x: 300, y: 100 }] },
          'not1.out->@output.result': { bends: [{ x: 600, y: 80 }] },
          'removed.out->not1.in': { bends: [{ x: 2, y: 3 }] },
        },
      },
      deleted_diagram: { layout: 'free' },
    },
  });
  const synced = layout.syncWithAst(current, ast);
  assert.strictEqual(synced.diagrams.logic.layout, 'free');
  assert.deepStrictEqual(Object.keys(synced.diagrams.logic.blocks).sort(), ['and1', 'not1']);
  assert.deepStrictEqual(synced.diagrams.logic.inputOrder, ['start']);
  assert.deepStrictEqual(Object.keys(synced.diagrams.logic.wires).sort(), [
    'and1.out->not1.in',
    'not1.out->@output.result',
  ]);
  assert(!synced.diagrams.deleted_diagram);
});

test('block rename migrates its saved position and incoming/outgoing wire keys', () => {
  const current = layout.normalizeDocument({
    diagrams: {
      logic: {
        layout: 'free',
        blocks: { and1: { x: 200, y: 40 }, not1: { x: 500, y: 40 } },
        wires: {
          'and1.out->not1.in': { bends: [{ x: 350, y: 60 }] },
          'not1.out->@output.result': { bends: [{ x: 600, y: 60 }] },
        },
      },
    },
  });
  const renamed = layout.renameBlock(current, 'logic', 'and1', 'and2');
  assert.deepStrictEqual(renamed.diagrams.logic.blocks.and2, { x: 200, y: 40 });
  assert(!renamed.diagrams.logic.blocks.and1);
  assert(renamed.diagrams.logic.wires['and2.out->not1.in']);
});


test('variable rename migrates column order and input/output wire route keys', () => {
  const current = layout.normalizeDocument({
    diagrams: {
      logic: {
        layout: 'free',
        inputOrder: ['start'],
        outputOrder: ['result'],
        inputSlots: ['start', null, 'start'],
        outputSlots: [null, 'result'],
        wires: {
          '@input.start->and1.in1': { bends: [{ x: 100, y: 50 }] },
          'not1.out->@output.result': { bends: [{ x: 600, y: 60 }] },
        },
      },
    },
  });
  const renamed = layout.renameVariable(current, 'start', 'run');
  const renamedAgain = layout.renameVariable(renamed, 'result', 'done');
  assert.deepStrictEqual(renamedAgain.diagrams.logic.inputOrder, ['run']);
  assert.deepStrictEqual(renamedAgain.diagrams.logic.outputOrder, ['done']);
  assert.deepStrictEqual(renamedAgain.diagrams.logic.inputSlots, ['run', null, null]);
  assert.deepStrictEqual(renamedAgain.diagrams.logic.outputSlots, [null, 'done']);
  assert(renamedAgain.diagrams.logic.wires['@input.run->and1.in1']);
  assert(renamedAgain.diagrams.logic.wires['not1.out->@output.done']);
});

test('save-time reconciliation prunes stale variable-column order entries', () => {
  const current = layout.normalizeDocument({
    diagrams: {
      logic: {
        layout: 'free',
        inputOrder: ['start', 'removed_input'],
        outputOrder: ['result', 'removed_output'],
        inputSlots: ['start', 'removed_input', null, 'start'],
        outputSlots: ['removed_output', null, 'result'],
      },
    },
  });
  const synced = layout.syncWithAst(current, IL.parse(SOURCE));
  assert.deepStrictEqual(synced.diagrams.logic.inputOrder, ['start']);
  assert.deepStrictEqual(synced.diagrams.logic.outputOrder, ['result']);
  assert.deepStrictEqual(synced.diagrams.logic.inputSlots, ['start', null, null, null]);
  assert.deepStrictEqual(synced.diagrams.logic.outputSlots, [null, null, 'result']);
});

console.log(`\n${passed} FBD layout metadata tests passed`);
