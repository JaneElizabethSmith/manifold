// Focused geometry checks for the SFC graph renderer.
const assert = require('assert');
const { readExample } = require('../helpers/example_files.js');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));

const { layoutSfc } = require(path.join(ROOT, 'js/render/sfc.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));

// Steps and joins live in CHART blocks. `parseSfc` wraps bare steps in one, keeping the
// CHART header on the first line so that the line numbers of the steps are unchanged, and
// `nodesOf` lists the steps and joins of every chart in a parsed program.
function parseSfc(source) {
  return IL.parse('CHART c ' + source + '\nEND_CHART;\n');
}
const nodesOf = (ast) =>
  ast.items.filter((item) => item.type === 'Chart').reduce((all, c) => all.concat(c.body), []);

function layout(file, chartName) {
  const ast = IL.parse(readExample(file));
  const chart = ast.items.find((item) => item.type === 'Chart' && (!chartName || item.name === chartName));
  const nodes = chart ? chart.body : nodesOf(ast);
  const steps = nodes.filter((x) => x.type === 'Step');
  const joins = nodes.filter((x) => x.type === 'JoinTransition');
  return layoutSfc(steps, joins);
}
function textPosition(svg, label) {
  const re = new RegExp('<text class="[^"]*" x="([^"]+)" y="([^"]+)"[^>]*>' + label + '<\\/text>');
  const m = svg.match(re);
  assert(m, 'missing step label ' + label);
  return { x: Number(m[1]), y: Number(m[2]) };
}

function conditionPosition(svg, label) {
  const m = svg.match(
    new RegExp(
      '<text class="[^"]*" x="([^"]+)" y="([^"]+)"[^>]*>(?:[0-9]+\\. )?' + label + '<\\/text>',
    ),
  );
  assert(m, 'missing transition condition ' + label);
  return { x: Number(m[1]), y: Number(m[2]) };
}

const alternative = layout(path.join(ROOT, 'examples/branching.sfc'), 'alternative_branch');
const altSvg = alternative.draw(0, 0);
const a2 = textPosition(altSvg, 'S2'),
  a3 = textPosition(altSvg, 'S3'),
  a4 = textPosition(altSvg, 'S4');
assert.notStrictEqual(a2.x, a3.x, 'alternative paths must be side by side');
assert.strictEqual(a2.y, a3.y, 'alternative paths must share a level');
assert(a4.y > a2.y, 'the merge target must be below both alternatives');
assert(
  altSvg.includes('t1') && altSvg.includes('t2') && altSvg.includes('t3') && altSvg.includes('t4'),
);
const t3 = conditionPosition(altSvg, 't3'),
  t4 = conditionPosition(altSvg, 't4');
assert.notStrictEqual(
  t3.x,
  t4.x,
  'converging alternatives must keep their conditions on separate branches',
);

const parallel = layout(path.join(ROOT, 'examples/branching.sfc'), 'parallel_branch');
const parSvg = parallel.draw(0, 0);
const p2 = textPosition(parSvg, 'S2'),
  p3 = textPosition(parSvg, 'S3');
const p2d = textPosition(parSvg, 'S2_done'),
  p3d = textPosition(parSvg, 'S3_done');
const p4 = textPosition(parSvg, 'S4');
assert.notStrictEqual(p2.x, p3.x, 'parallel branches must occupy separate columns');
assert.strictEqual(p2.y, p3.y, 'parallel branches must share a level');
assert.strictEqual(p2d.y, p3d.y, 'branch completion steps must share a level');
assert(p4.y > p2d.y, 'join target must be below the branch completion steps');
assert((parSvg.match(/class="r"/g) || []).length >= 4, 'fork and join should draw double bars');
assert(
  parSvg.includes('t1') && parSvg.includes('t2') && parSvg.includes('t3') && parSvg.includes('t4'),
);

const loopAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start;
END_STEP;
STEP running
    TRANSITION TO idle WHEN stop;
END_STEP;`);
const loopLayout = layoutSfc(
  nodesOf(loopAst).filter((x) => x.type === 'Step'),
  [],
);
const loopSvg = loopLayout.draw(0, 0);
// The return lane is the chart's left edge; the label column and the spine follow it.
const laneWire = loopSvg.match(/<line [^>]*x1="8" y1="[0-9.]+" x2="8"/);
assert(laneWire, 'the return lane sits on the left edge of the chart');
const loopIdleX = textPosition(loopSvg, 'idle').x;
assert(loopIdleX > 100 && loopIdleX < 200, 'the main flow follows the lane and its label column');
assert(
  textPosition(loopSvg, 'stop').x > 8 && textPosition(loopSvg, 'stop').x < loopIdleX - 58,
  'the condition label sits between the lane and the spine',
);
assert(loopLayout.w > 240, 'backward jumps should reserve a left annotation gutter');
assert(
  loopSvg.includes('class="arrowhead"') && loopSvg.includes('>stop</text>'),
  'backward transitions should loop back with an arrowhead by default',
);
const compactLoopSvg = layoutSfc(
  nodesOf(loopAst).filter((x) => x.type === 'Step'),
  [],
  { returnTransitions: 'compact' },
).draw(0, 0);
assert(
  compactLoopSvg.includes('stop  ◄ idle'),
  'the compact return-transition option should retain the short left-arrow notation',
);
assert(
  renderProgram(loopAst).includes('class="arrowhead"') &&
    renderProgram(loopAst, { returnTransitions: 'compact' }).includes('stop  ◄ idle'),
  'renderProgram should pass the selected return-transition style to the SFC renderer',
);
const straightAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start;
END_STEP;
STEP running
END_STEP;`);
const straightLayout = layoutSfc(
  nodesOf(straightAst).filter((x) => x.type === 'Step'),
  [],
);
assert.strictEqual(
  textPosition(straightLayout.draw(0, 0), 'idle').x,
  86,
  'a chart without backward loops keeps its left-aligned main flow',
);
const modeSource = fs.readFileSync(path.join(ROOT, 'js/editor/modes.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
assert(
  modeSource.includes("doc.body.classList.toggle('sfc-mode', mode === 'sfc')") &&
    !/body\.sfc-mode #view > svg\s*\{[^}]*margin-left:\s*auto|body\.sfc-mode #view > svg\s*\{[^}]*margin-right:\s*auto/s.test(cssSource),
  'SFC mode keeps the chart canvas left-aligned in the preview',
);

const twoReturnsAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start_pb;
END_STEP;
STEP running
    TRANSITION TO stopping WHEN stop_pb;
    TRANSITION TO idle WHEN overload;
END_STEP;
STEP stopping
    TRANSITION TO idle WHEN timeout;
END_STEP;`);
const twoReturnsSvg = layoutSfc(
  nodesOf(twoReturnsAst).filter((x) => x.type === 'Step'),
  [],
).draw(0, 0);
assert(
  (twoReturnsSvg.match(/class="arrowhead"/g) || []).length === 2,
  'multiple returns to the same destination should have separate arrowheads',
);
assert(
  twoReturnsSvg.includes('>stop_pb</text>') &&
    twoReturnsSvg.includes('>overload</text>') &&
    twoReturnsSvg.includes('>timeout</text>') &&
    !/>\d+\. /.test(twoReturnsSvg),
  'alternative transitions are drawn with their conditions only, without numbers',
);
// Return paths to a shared destination should nest by route length: the
// lower/longer source takes the outer lane, and the nearer source takes the
// inner lane. Destination arrowheads use the corresponding reversed order.
function returnRouteGeometry(svg, lineNumber) {
  const start = svg.indexOf(`<g data-line="${lineNumber}">`);
  const end = svg.indexOf('</g>', start);
  assert(start >= 0 && end >= 0, 'missing return route for source line ' + lineNumber);
  const group = svg.slice(start, end);
  const vertical = [
    ...group.matchAll(
      /<line class="w" x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"\/>/g,
    ),
  ].filter((line) => Math.abs(Number(line[1]) - Number(line[3])) < 0.01);
  const lane = vertical.find((line) => Math.abs(Number(line[2]) - Number(line[4])) > 50);
  assert(lane, 'return route should contain a vertical lane');
  const arrow = group.match(/<polygon class="arrowhead" points="[\d.-]+,([\d.-]+)/);
  assert(arrow, 'return route should end with an arrowhead');
  return { laneX: Number(lane[1]), arrowY: Number(arrow[1]) };
}
const runningReturn = returnRouteGeometry(twoReturnsSvg, 6); // running -> idle
const stoppingReturn = returnRouteGeometry(twoReturnsSvg, 9); // stopping -> idle
assert(
  stoppingReturn.laneX < runningReturn.laneX,
  'the lower/longer return should take the outer lane and the nearer return the inner lane',
);
assert(
  stoppingReturn.arrowY < runningReturn.arrowY,
  'return arrowheads at a shared destination should follow the same nested route order',
);
const innerLaneX = Math.max(runningReturn.laneX, stoppingReturn.laneX);
const overloadLabel = conditionPosition(twoReturnsSvg, 'overload');
const timeoutLabel = conditionPosition(twoReturnsSvg, 'timeout');
assert(
  overloadLabel.x > innerLaneX + 8 && timeoutLabel.x > innerLaneX + 8,
  'return condition labels must stay right of every loop lane',
);
assert.strictEqual(
  overloadLabel.x,
  timeoutLabel.x,
  'return condition labels should share a common left edge beside the innermost lane',
);
assert(
  Math.abs(
    conditionPosition(twoReturnsSvg, 'overload').y - conditionPosition(twoReturnsSvg, 'start_pb').y,
  ) >= 30,
  'the return condition should be vertically offset from the entry condition',
);

// Forward transition hit targets have enough room between consecutive rows. A
// return condition on the left remains independently selectable from the entry
// condition on the right, even when both happen to share a horizontal position.
const returnEntryGroup = loopSvg.match(/<g data-line="2">([\s\S]*?)<\/g>/)[1];
const returnExitGroup = loopSvg.match(/<g data-line="5">([\s\S]*?)<\/g>/)[1];
const hitRect = (group) => {
  const m = group.match(
    /<rect class="hit" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"\/>/,
  );
  assert(m, 'each transition should have a clickable target');
  return { x: +m[1], y: +m[2], w: +m[3], h: +m[4] };
};
const startHit = hitRect(returnEntryGroup);
const returnHit = hitRect(returnExitGroup);
assert(
  startHit.x + startHit.w <= returnHit.x || returnHit.x + returnHit.w <= startHit.x,
  'entry and return transition hit targets should not overlap',
);

const spacedAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start_pb;
END_STEP;
STEP running
    TRANSITION TO stopping WHEN stop_pb;
END_STEP;
STEP stopping
    TRANSITION TO done WHEN finished;
END_STEP;
STEP done
END_STEP;`);
const spacedSvg = layoutSfc(
  nodesOf(spacedAst).filter((x) => x.type === 'Step'),
  [],
).draw(0, 0);
const startY = conditionPosition(spacedSvg, 'start_pb').y;
const stopY = conditionPosition(spacedSvg, 'stop_pb').y;
const finishedY = conditionPosition(spacedSvg, 'finished').y;
assert(
  stopY - startY >= 150 && finishedY - stopY >= 150,
  'successive transitions should be vertically spaced',
);

// Actions can be hidden: no action boxes, but a count stays next to the step.
const withActions = parseSfc(`INITIAL STEP s1
    ACTION NOW
        FOR motor;
    END_ACTION;
    ACTION SET
        FOR lamp;
    END_ACTION;
    TRANSITION TO s2 WHEN go;
END_STEP;
STEP s2
END_STEP;`);
const stepsA = nodesOf(withActions).filter((x) => x.type === 'Step');
const shown = layoutSfc(stepsA, [], { actions: true });
const hidden = layoutSfc(stepsA, [], { actions: false });
const shownSvg = shown.draw(0, 0),
  hiddenSvg = hidden.draw(0, 0);
assert(shownSvg.includes('>motor<') && shownSvg.includes('>lamp<'), 'actions are drawn by default');
assert(
  !hiddenSvg.includes('>motor<') && !hiddenSvg.includes('>lamp<'),
  'hidden actions must not be drawn',
);
assert(hiddenSvg.includes('+ 2 actions'), 'hidden actions leave a count behind');
assert(hidden.w < shown.w, 'hiding actions makes the chart narrower');
assert.strictEqual(
  layoutSfc(stepsA, []).draw(0, 0),
  shownSvg,
  'actions are shown when no option is given',
);
assert(
  hiddenSvg.includes('>go<') && hiddenSvg.includes('>s2<'),
  'steps and transitions stay when actions are hidden',
);

// Action boxes show the IEC letter code, not the IL keyword.
const qa = parseSfc(`INITIAL STEP s1
    ACTION NOW
        FOR a;
    END_ACTION;
    ACTION STO DEL T#1s
        FOR b;
    END_ACTION;
    ACTION PUL RIS
        FOR c;
    END_ACTION;
    ACTION PUL FAL
        FOR d;
    END_ACTION;
    ACTION LIM T#5s
        FOR e;
    END_ACTION;
END_STEP;`);
const qsvg = layoutSfc(
  nodesOf(qa).filter((x) => x.type === 'Step'),
  [],
).draw(0, 0);
['>N<', '>P1<', '>P0<'].forEach((l) =>
  assert(qsvg.includes(l), 'missing action label ' + l),
);
['>SD<', '>T#1s<', '>L<', '>T#5s<'].forEach((l) =>
  assert(qsvg.includes(l), 'missing qualifier or duration ' + l),
);
assert(
  /<g class="sfc-qualifier-time"[^>]*><rect class="hit"[^>]*\/><rect class="bx"[^>]*\/><text class="sfc-qualifier-time-text"/.test(
    qsvg,
  ),
  'the duration is its own rectangular box beside the qualifier letter',
);
assert(
  !qsvg.includes('sfc-qualifier-time-bg'),
  'the duration is no longer a pill inside the letter box',
);
const qualifierWidths = Array.from(
  qsvg.matchAll(
    /<g class="sfc-action-qualifier"[^>]*><rect class="hit"[^>]*\/><rect class="bx"[^>]* width="([^"]+)"/g,
  ),
  (match) => match[1],
);
assert.strictEqual(qualifierWidths.length, 5, 'each action draws a qualifier box');
assert.strictEqual(
  new Set(qualifierWidths).size,
  1,
  'every qualifier letter box keeps the same width, so L and DS stack consistently',
);
assert(
  qsvg.includes('data-sfc-action-time'),
  'the duration can be selected and edited on its own',
);
assert(
  !qsvg.includes('>NOW<') && !qsvg.includes('STO DEL'),
  'IL keywords must not appear in the graphic',
);
// The qualifier box and the FOR block are separately selectable elements carrying different
// source lines: the left one the ACTION line, each right row its FOR line.
const firstActionStep = nodesOf(qa)[0];
const firstAction = firstActionStep.body.find((node) => node.type === 'Action');
const firstActionTarget = firstAction.targets[0];
assert(
  qsvg.includes(
    `<g class="sfc-action-qualifier" data-line="${firstAction.line}" data-action-line="${firstAction.line}" data-sfc-action-line="${firstAction.line}" data-sfc-action-box="${firstActionStep.line}:0" data-sfc-action-scope="0" data-sfc-step-line="${firstActionStep.line}">`,
  ),
  'the qualifier box is its own element on the ACTION line',
);
assert(
  qsvg.includes(
    `<g class="sfc-action-body" data-line="${firstActionTarget.line}" data-action-body-line="${firstAction.line}" data-sfc-action-line="${firstAction.line}" data-sfc-action-box="${firstActionStep.line}:0" data-sfc-action-scope="0" data-sfc-step-line="${firstActionStep.line}">`,
  ),
  'the FOR block is its own element on the FOR line',
);
assert(
  qsvg.includes(
    `<g class="sfc-action-row" data-line="${firstActionTarget.line}" data-for-line="${firstActionTarget.line}">`,
  ),
  'each FOR row has its own selectable element',
);
assert.match(qsvg, /data-sfc-action-line="\d+"/, 'action boxes expose their line for dragging');

// SCOPE action boxes must retain the assignment as well as the pin and target.
const scopedAssignment = parseSfc(`INITIAL STEP ramp_up
    ACTION NOW
        SCOPE pid1 setpoint
            FOR speed_target := 300.0;
        END_SCOPE;
        SCOPE pid1 signal
            FOR motor_speed := measured_speed;
        END_SCOPE;
    END_ACTION;
END_STEP;`);
const scopedSvg = layoutSfc(
  nodesOf(scopedAssignment).filter((x) => x.type === 'Step'),
  [],
).draw(0, 0);
assert(
  scopedSvg.includes('pid1.setpoint: speed_target := 300.0'),
  'SCOPE action boxes must show the value assigned to their target',
);
assert(
  scopedSvg.includes('pid1.signal: motor_speed := measured_speed'),
  'SCOPE action boxes must also show variable-to-variable assignments',
);

// Two SCOPEs in one ACTION are drawn as two boxes that both carry the action's qualifier and
// line. Each box has a band over its pin label (the SCOPE) and one over its FOR operation.
const scopedStepNode = nodesOf(scopedAssignment).find((x) => x.type === 'Step');
const scopedAction = scopedStepNode.body[0];
const boxMatches = scopedSvg.match(
  new RegExp(
    `<g class="sfc-action-qualifier" data-line="${scopedAction.line}" data-action-line="${scopedAction.line}" data-sfc-action-line="${scopedAction.line}" data-sfc-action-box="[^"]+" data-sfc-action-scope="[^"]+" data-sfc-step-line="${scopedStepNode.line}">`,
    'g',
  ),
) || [];
assert.strictEqual(boxMatches.length, 2, 'one qualifier box per SCOPE of the action');
const actionBoxKeys = new Set(
  Array.from(scopedSvg.matchAll(/data-sfc-action-box="([^"]+)"/g), (match) => match[1]),
);
assert.strictEqual(actionBoxKeys.size, 2, 'each SCOPE box is individually draggable');
scopedAction.scopes.forEach((scope) => {
  assert(
    scopedSvg.includes(`class="scoperow" data-scope-line="${scope.line}"`),
    'each SCOPE box has a band over its pin label for the SCOPE line',
  );
  assert(
    scopedSvg.includes(`class="forrow" data-for-line="${scope.targets[0].line}"`),
    'each SCOPE box has a band over its FOR operation',
  );
});

// A single fork transition can activate multiple destinations, while a
// synchronising transition can wait for several sources and continue to
// more than one destination. Both transition nodes must be independently selectable.
const multiForkAst = parseSfc(`INITIAL STEP source
    TRANSITION TO (left, right) WHEN split_ready;
END_STEP;
STEP left
END_STEP;
STEP right
END_STEP;`);
const multiForkSteps = nodesOf(multiForkAst).filter((item) => item.type === 'Step');
const multiForkTransition = multiForkSteps[0].body[0];
const multiForkSvg = layoutSfc(multiForkSteps, []).draw(0, 0);
assert(multiForkSvg.includes(`data-line="${multiForkTransition.line}"`));
assert(multiForkSvg.includes('>split_ready</text>'));
assert(multiForkSvg.includes('>left</text>') && multiForkSvg.includes('>right</text>'));

const multiJoinAst = parseSfc(`INITIAL STEP source
    TRANSITION TO (left, right) WHEN split_ready;
END_STEP;
STEP left
END_STEP;
STEP right
END_STEP;
STEP done_a
END_STEP;
STEP done_b
END_STEP;
TRANSITION FROM (left, right) TO (done_a, done_b) WHEN both_done;`);
const multiJoinSteps = nodesOf(multiJoinAst).filter((item) => item.type === 'Step');
const multiJoinNode = nodesOf(multiJoinAst).find((item) => item.type === 'JoinTransition');
const multiJoinSvg = layoutSfc(multiJoinSteps, [multiJoinNode]).draw(0, 0);
assert(multiJoinSvg.includes(`data-line="${multiJoinNode.line}"`));
assert(multiJoinSvg.includes('>both_done</text>'));
assert(multiJoinSvg.includes('>done_a</text>') && multiJoinSvg.includes('>done_b</text>'));

// Each atomic FOR operation is shown on its own row in the graphical action box.
const multiActionAst = parseSfc(`INITIAL STEP multi_action
    ACTION NOW
        FOR speed := 300.0;
        FOR motor := measured_speed;
        FOR flags[slot, channel];
    END_ACTION;
END_STEP;`);
const multiActionSvg = layoutSfc(
  nodesOf(multiActionAst).filter((item) => item.type === 'Step'),
  [],
).draw(0, 0);
assert(multiActionSvg.includes('>speed := 300.0</text>'));
assert(multiActionSvg.includes('>motor := measured_speed</text>'));
assert(multiActionSvg.includes('>flags[slot, channel]</text>'));
assert(!multiActionSvg.includes('speed := 300.0, motor := measured_speed'));

const stage2ExampleSource = readExample(path.join(ROOT, 'examples/parallel-sync-actions.sfc'));
const stage2ExampleAst = IL.parse(stage2ExampleSource);
const stage2Canonical = IL.print(stage2ExampleAst);
assert.strictEqual(IL.print(IL.parse(stage2Canonical)), stage2Canonical);
const stage2Svg = renderProgram(stage2ExampleAst);
assert(stage2Svg.includes('ramp_complete'), 'example fork should render its condition');
assert(stage2Svg.includes('both_ready'), 'example synchronising join should render its condition');
assert(stage2Svg.includes('>pid1.setpoint: speed_target := 300.0</text>'));
assert(stage2Svg.includes('>pid1.feed_forward: feed_forward_value := 5.0</text>'));
assert(!stage2Svg.includes('>pid1.setpoint: feed_forward_value := 5.0</text>'));

// Each SFC SCOPE binds exactly one function-block pin. Keep the setpoint and
// feed-forward assignments in separate scopes so the graphical view makes the
// two independent pin bindings explicit.
const rampStep = nodesOf(stage2ExampleAst).find(
  (item) => item.type === 'Step' && item.name === 'ramp_up',
);
const rampScopes = rampStep.body.filter((item) => item.type === 'Action').flatMap((a) => a.scopes || []);
assert.deepStrictEqual(
  rampScopes.map((scope) => scope.pin),
  ['setpoint', 'feed_forward'],
  'parallel-sync-actions example must use one SCOPE per PID pin',
);
assert.deepStrictEqual(
  rampScopes.map((scope) => scope.targets.length),
  [1, 1],
  'each PID pin SCOPE in the example must contain only its own atomic FOR operation',
);

// Steps that are not reachable from the initial step are kept in a dashed
// UNUSED section below the active chart, rather than cluttering its layout.
const unusedAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start;
END_STEP;
STEP running
END_STEP;
STEP spare_a
    TRANSITION TO spare_b WHEN spare_ready;
END_STEP;
STEP spare_b
END_STEP;
STEP spare_isolated
END_STEP;`);
const unusedSteps = nodesOf(unusedAst).filter((item) => item.type === 'Step');
const unusedLayout = layoutSfc(unusedSteps, []);
const unusedSvg = unusedLayout.draw(0, 0);
assert(unusedSvg.includes('class="sc"'), 'unused steps should be surrounded by a dashed box');
assert(unusedSvg.includes('>UNUSED</text>'), 'the dashed section should be labelled UNUSED');
assert(
  unusedSvg.includes('Not reachable from initial step'),
  'the unused section should explain why steps are separated',
);
['idle', 'running', 'spare_a', 'spare_b', 'spare_isolated'].forEach((name) =>
  assert(unusedSvg.includes(`>${name}</text>`), `${name} must remain visible and editable`),
);
assert(
  unusedSvg.includes('>spare_ready</text>'),
  'transitions within the unused section should remain visible',
);
const spareStep = unusedSteps.find((step) => step.name === 'spare_a');
assert(
  unusedSvg.includes(`data-line="${spareStep.line}"`),
  'steps in the unused section should remain individually selectable',
);
const stepY = (name) => {
  const match = unusedSvg.match(
    new RegExp(`<text class="b" x="[\\d.-]+" y="([\\d.-]+)"[^>]*>${name}</text>`),
  );
  assert(match, `missing graphical step ${name}`);
  return Number(match[1]);
};
assert(
  stepY('spare_a') > stepY('running') && stepY('spare_b') > stepY('running'),
  'unused steps should be laid out below the reachable chart',
);

// A fork makes every destination reachable; a sync join makes its target
// reachable once all its source steps are reachable.
const reachableJoinAst = parseSfc(`INITIAL STEP start
    TRANSITION TO (left, right) WHEN go;
END_STEP;
STEP left
END_STEP;
STEP right
END_STEP;
STEP done
END_STEP;
STEP spare
END_STEP;
TRANSITION FROM (left, right) TO done WHEN ready;`);
const reachableJoinSteps = nodesOf(reachableJoinAst).filter((item) => item.type === 'Step');
const reachableJoinNode = nodesOf(reachableJoinAst).find((item) => item.type === 'JoinTransition');
const reachableJoinLayout = layoutSfc(reachableJoinSteps, [reachableJoinNode]);
const reachableJoinSvg = reachableJoinLayout.draw(0, 0);
assert(
  reachableJoinSvg.includes('>UNUSED</text>'),
  'the truly disconnected spare step should be isolated',
);
assert(
  reachableJoinSvg.includes('>spare</text>'),
  'the disconnected spare step must not be deleted',
);
const joinStepY = (name) => {
  const match = reachableJoinSvg.match(
    new RegExp(`<text class="b" x="[\\d.-]+" y="([\\d.-]+)"[^>]*>${name}</text>`),
  );
  assert(match, `missing graphical step ${name}`);
  return Number(match[1]);
};
assert(
  joinStepY('done') < joinStepY('spare'),
  'a sync-join destination stays in the active chart while a disconnected step moves below it',
);

console.log('SFC layout tests passed');

// The complete step + action group stays inside its calculated horizontal bounds.
const wideActions = parseSfc(`INITIAL STEP wide
    ACTION NOW
        FOR a_very_long_external_variable_name_01 := 123456789.0;
    END_ACTION;
    ACTION SET
        FOR a_very_long_external_variable_name_02 := 123456789.0;
    END_ACTION;
    ACTION RST
        FOR a_very_long_external_variable_name_03 := 123456789.0;
    END_ACTION;
    ACTION PUL RIS
        FOR a_very_long_external_variable_name_04 := 123456789.0;
    END_ACTION;
    ACTION PUL FAL
        FOR a_very_long_external_variable_name_05 := 123456789.0;
    END_ACTION;
END_STEP;`);
const wideSteps = nodesOf(wideActions).filter((x) => x.type === 'Step');
const wideLayout = layoutSfc(wideSteps, []);
const wideSvg = wideLayout.draw(0, 0);
const bxRects = [
  ...wideSvg.matchAll(
    /<rect class="bx" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"(?: rx="[\d.]+")?\/>/g,
  ),
].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }));
const rightmostBox = Math.max(...bxRects.map((r) => r.x + r.w));
const bottommostBox = Math.max(...bxRects.map((r) => r.y + r.h));
assert(
  rightmostBox <= wideLayout.w - 20,
  'action boxes must fit inside the calculated SVG width with a right margin',
);
assert(
  bottommostBox <= wideLayout.h - 20,
  'the SFC height must include a tall stack of action boxes',
);
const stepRect = bxRects[0];
assert.strictEqual(
  stepRect.x,
  28,
  'the first step stays anchored at the left edge of the chart instead of centering with its actions',
);

// When actions are hidden, the count label is still included in the card width.
const hiddenWideLayout = layoutSfc(wideSteps, [], { actions: false });
const hiddenWideSvg = hiddenWideLayout.draw(0, 0);
const hiddenLabel = hiddenWideSvg.match(
  /<text class="m" x="([\d.-]+)" y="[\d.-]+" text-anchor="start">(\+ 5 actions)<\/text>/,
);
assert(hiddenLabel, 'hidden actions should be represented by a count label');
const hiddenLabelRight = Number(hiddenLabel[1]) + hiddenLabel[2].length * 7.2;
assert(
  hiddenLabelRight <= hiddenWideLayout.w - 20,
  'the hidden-action count label must fit inside the calculated SVG width',
);

// Long comments contribute to the SVG width but must not recenter the chart below them.
const longComment =
  'This intentionally long comment line tests that the chart stays left aligned beneath it and that the SVG canvas includes the full comment text without clipping at the right edge.';
const commentedAst = parseSfc(`// ${longComment}\nINITIAL STEP idle\nEND_STEP;`);
const commentedSvg = renderProgram(commentedAst);
const commentWidth = (longComment.length + 3) * 8 + 8;
const svgWidth = Number(commentedSvg.match(/<svg[^>]* width="([\d.]+)"/)[1]);
assert(
  svgWidth >= 28 + commentWidth + 24,
  'the SVG width must account for the full width of long comments',
);
const idleX = Number(commentedSvg.match(/<text class="b" x="([\d.-]+)"[^>]*>idle<\/text>/)[1]);
const plainSvg = renderProgram(parseSfc('INITIAL STEP idle\nEND_STEP;'));
const plainIdleX = Number(plainSvg.match(/<text class="b" x="([\d.-]+)"[^>]*>idle<\/text>/)[1]);
assert.strictEqual(
  idleX,
  plainIdleX,
  'a long comment may widen the frame but must not move the chart horizontally',
);

// Hiding actions must not move any of the named steps in the multi-chart example. In
// particular, CHART tank must not shift merely because its comment block is wider than
// the compact chart after its action boxes are hidden.
const multipleCharts = IL.parse(readExample(path.join(ROOT, 'examples/multiple-charts.sfc')));
const shownChartsSvg = renderProgram(multipleCharts, { actions: true });
const hiddenChartsSvg = renderProgram(multipleCharts, { actions: false });
const stepXs = (svg) =>
  [...svg.matchAll(/<text class="b" x="([\d.-]+)" y="[\d.-]+"[^>]*>(?:idle|running|filling|draining)<\/text>/g)].map(
    (match) => Number(match[1]),
  );
assert.deepStrictEqual(
  stepXs(hiddenChartsSvg),
  stepXs(shownChartsSvg),
  'CHART drive and CHART tank keep the same left-anchored step positions when actions are hidden',
);


console.log('ok   action boxes and hidden-action labels fit within the SFC canvas');
console.log('ok   long comments do not recenter charts, and hiding actions preserves the left anchor');

// Transitions, forks and joins start below a step's stack of action boxes, never through it.
{
  const action = (n) => `ACTION NOW\n FOR v${n} := ${n}.0;\nEND_ACTION;\n`;
  const stackedSource =
    'INITIAL STEP a\n' +
    [1, 2, 3, 4, 5, 6, 7].map(action).join('') +
    'TRANSITION TO (b, c) WHEN go;\nEND_STEP;\n' +
    'STEP b\n' +
    [1, 2, 3, 4, 5].map(action).join('') +
    'END_STEP;\n' +
    'STEP c\n' +
    [1, 2, 3, 4, 5].map(action).join('') +
    'END_STEP;\n' +
    'TRANSITION FROM (b, c) TO d WHEN both;\n' +
    'STEP d\nEND_STEP;\n';
  const stackedAst = parseSfc(stackedSource);
  const stackedLayout = layoutSfc(
    nodesOf(stackedAst).filter((x) => x.type === 'Step'),
    nodesOf(stackedAst).filter((x) => x.type === 'JoinTransition'),
  );
  const svg = stackedLayout.draw(0, 0);
  const rects = [
    ...svg.matchAll(
      /<rect class="bx" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"(?: rx="[\d.]+")?\/>/g,
    ),
  ].map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));
  const aTop = textPosition(svg, 'a').y - 25;
  const nextRowTop = textPosition(svg, 'b').y - 25;
  const aActions = rects.filter(
    (r) => Math.abs(r.h - 26) < 0.1 && r.y >= aTop && r.y + r.h <= nextRowTop,
  );
  assert(aActions.length >= 7, 'the example should draw a tall action stack for step a');
  const stackBottom = Math.max(...aActions.map((r) => r.y + r.h));
  // Any horizontal rail/bar or condition label belonging to the fork must sit below the stack.
  const goY = conditionPosition(svg, 'go').y;
  assert(goY > stackBottom, 'the fork condition must be drawn below the action stack');
  const hRails = [
    ...svg.matchAll(
      /<line class="r" x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"\/>/g,
    ),
  ]
    .map((m) => ({ x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] }))
    .filter((l) => l.y1 === l.y2 && Math.abs(l.x2 - l.x1) > 40);
  const crossing = hRails.filter(
    (l) => l.y1 > aTop + 40 && l.y1 <= stackBottom && Math.max(l.x1, l.x2) > aActions[0].x,
  );
  assert.strictEqual(
    crossing.length,
    0,
    'no fork rail may cross the action stack of its source step',
  );
  const bTop = textPosition(svg, 'b').y - 25;
  const bStackBottom = Math.max(
    ...rects
      .filter((r) => Math.abs(r.h - 26) < 0.1 && r.y >= bTop && r.y < bTop + 300)
      .map((r) => r.y + r.h),
  );
  assert(
    conditionPosition(svg, 'both').y > bStackBottom,
    'the join condition must be below the source stacks',
  );
  console.log('ok   transitions and joins start below tall action stacks');
}

// The divergence rail of alternative transitions and the rail where alternatives converge are
// selected as a whole: each carries the lines of every transition it joins (data-rail) and no
// data-line of its own, so a click on it selects them all while a transition's own mark still
// selects only that transition.
{
  const alt = parseSfc(`INITIAL STEP S1
    TRANSITION TO S2 WHEN t1;
    TRANSITION TO S3 WHEN t2;
END_STEP;
STEP S2
    TRANSITION TO S4 WHEN t3;
END_STEP;
STEP S3
    TRANSITION TO S4 WHEN t4;
END_STEP;
STEP S4
END_STEP;`);
  const altSteps = nodesOf(alt).filter((x) => x.type === 'Step');
  const altSvg = layoutSfc(altSteps, []).draw(0, 0);
  const lineOf = (st, k) => altSteps[st].body[k].line;
  const rails = [...altSvg.matchAll(/<g data-rail="([^"]*)">/g)].map((m) => m[1]);
  assert.deepStrictEqual(
    rails.slice().sort(),
    [`${lineOf(0, 0)} ${lineOf(0, 1)}`, `${lineOf(1, 0)} ${lineOf(2, 0)}`].sort(),
    'the diverge rail lists both outgoing transitions, the converge rail both incoming ones',
  );
  [lineOf(0, 0), lineOf(0, 1), lineOf(1, 0), lineOf(2, 0)].forEach((n) => {
    const groups = altSvg.split('<g data-line="' + n + '">').slice(1);
    assert.strictEqual(groups.length, 1, 'each transition mark is the only element of its line');
    assert(/<text/.test(groups[0].split('</g>')[0]), 'and it carries the condition text');
  });
}

// Connection nodes: one on each side of every forward transition, hidden until requested.
{
  const ast = parseSfc(`INITIAL STEP a
    TRANSITION TO b WHEN go;
END_STEP;
STEP b
END_STEP;`);
  const withNodes = renderProgram(ast, { nodes: true });
  const withoutNodes = renderProgram(ast, { nodes: false });
  const nodes = withNodes.match(/class="sfc-node"/g) || [];
  assert.strictEqual(nodes.length, 3, 'before-step, target-side and after-step nodes');
  assert.match(withNodes, /data-sfc-node="before-step"/);
  assert.match(withNodes, /data-sfc-node="transition-target"/);
  assert.match(withNodes, /data-sfc-node="after-step"/);
  assert.doesNotMatch(withNodes, /data-sfc-node="transition-source"/);
  assert.match(withNodes, /data-sfc-step-line="\d+"/, 'steps expose their line for Shift-drag swapping');
  assert.match(withNodes, /data-sfc-condition-line="\d+"/, 'conditions are draggable marks');
  assert(!/class="sfc-node"/.test(withoutNodes), 'nodes are only rendered when requested');
}

// Forks and joins each keep one node just behind their transition tick.
{
  const forkAst = parseSfc(`INITIAL STEP a
    TRANSITION TO (b, c) WHEN go;
END_STEP;
STEP b
END_STEP;
STEP c
END_STEP;`);
  const forkSvg = renderProgram(forkAst, { nodes: true });
  assert.match(forkSvg, /data-sfc-node="transition-after"/, 'a fork keeps one node behind its tick');

  const joinAst = parseSfc(`INITIAL STEP a
    TRANSITION TO (b, c) WHEN go;
END_STEP;
STEP b
END_STEP;
STEP c
END_STEP;
TRANSITION FROM (b, c) TO d WHEN done;
STEP d
END_STEP;`);
  const joinSvg = renderProgram(joinAst, { nodes: true });
  assert.doesNotMatch(
    joinSvg,
    /data-sfc-node="join-after"/,
    'a join with one target has a single node (target side), like a plain transition',
  );
  assert.match(joinSvg, /data-sfc-branch="[^"]+"/, 'parallel branch contents are tagged for dragging');
  assert.match(joinSvg, /data-sfc-branch-index="0"/);
  assert.match(joinSvg, /data-sfc-branch-index="1"/);
  const branchKeys = new Set(
    Array.from(joinSvg.matchAll(/data-sfc-branch="([^"]+)"/g), (match) => match[1]),
  );
  assert.strictEqual(branchKeys.size, 2, 'each parallel branch has its own drag key');
  const branching = renderProgram(
    IL.parse(readExample(path.join(ROOT, 'examples/branching.sfc'))),
    { nodes: true },
  );
  assert.match(branching, /data-sfc-source-kind="alternatives"/);
  assert.match(branching, /data-sfc-source-kind="transition"/);
  assert.strictEqual(
    (joinSvg.match(/data-sfc-node="join-target"/g) || []).length,
    1,
    'exactly one node sits between the join condition and its target',
  );

  const joinForkAst = parseSfc(`INITIAL STEP a
    TRANSITION TO (b, c) WHEN go;
END_STEP;
STEP b
END_STEP;
STEP c
END_STEP;
TRANSITION FROM (b, c) TO (d, e) WHEN done;
STEP d
END_STEP;
STEP e
END_STEP;`);
  assert.match(
    renderProgram(joinForkAst, { nodes: true }),
    /data-sfc-node="join-after"/,
    'a join that forks again keeps one node behind its condition',
  );
}

// A step that is only jumped back to still gets the node above it (initial steps in loops).
{
  const loopAst = parseSfc(`INITIAL STEP idle
    TRANSITION TO running WHEN start_pb;
END_STEP;
STEP running
    TRANSITION TO idle WHEN stop_pb;
END_STEP;`);
  const svg = renderProgram(loopAst, { nodes: true });
  assert.match(
    svg,
    /data-sfc-node="before-step"[^>]*data-sfc-target="idle"/,
    'the initial step keeps its top node although a return jump arrives at it',
  );
}

// Branches that meet at a join line up: the sources share one row and keep their columns,
// even when one branch has an extra step.
{
  const ast = parseSfc(`INITIAL STEP a
    TRANSITION TO (b, c) WHEN go;
END_STEP;
STEP b
    TRANSITION TO b2 WHEN t1;
END_STEP;
STEP c
    TRANSITION TO c_done WHEN t2;
END_STEP;
STEP b2
    TRANSITION TO b_done WHEN TRUE;
END_STEP;
STEP b_done
END_STEP;
STEP c_done
END_STEP;
TRANSITION FROM (b_done, c_done) TO d WHEN done;
STEP d
END_STEP;`);
  const svg = renderProgram(ast, { nodes: false });
  const at = (name) => {
    const m = svg.match(new RegExp(`<text class="b" x="([0-9.]+)" y="([0-9.]+)"[^>]*>${name}<`));
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  assert.strictEqual(at('b_done').y, at('c_done').y, 'join sources share a row');
  assert.strictEqual(at('b2').x, at('b').x, 'a lone step keeps its branch column');
  assert.strictEqual(at('c_done').x, at('c').x, 'the other branch keeps its column too');
  assert(at('b').x !== at('c').x, 'the branches stay side by side');
}

// Alternatives that converge on one step share a rail. Each converging edge has its own node on
// its own branch, above the rail, instead of two nodes stacked above the target.
{
  const ast = IL.parse(`CHART c
INITIAL STEP S1
\tTRANSITION TO S2 WHEN t1;
\tTRANSITION TO S5 WHEN t2;
END_STEP;
STEP S2
\tTRANSITION TO S4 WHEN t3;
END_STEP;
STEP S5
\tTRANSITION TO S3 WHEN t5;
END_STEP;
STEP S3
\tTRANSITION TO S4 WHEN t4;
END_STEP;
STEP S4
END_STEP;
END_CHART;
`);
  const svg = renderProgram(ast, { nodes: true });
  const toNodes = Array.from(
    svg.matchAll(
      /<g class="sfc-node" data-sfc-node="transition-target" data-sfc-line="(\d+)" data-sfc-target="S4">.*?<circle class="sfc-node-dot" cx="([^"]+)" cy="([^"]+)"/g,
    ),
  ).map((m) => ({ line: m[1], x: Number(m[2]), y: Number(m[3]) }));
  assert.strictEqual(toNodes.length, 2, 'both edges into S4 have a node');
  assert.notStrictEqual(toNodes[0].x, toNodes[1].x, 'the nodes sit on different branches');
  const s4 = textPosition(svg, 'S4');
  ['t3', 't4'].forEach((label) => {
    const mark = conditionPosition(svg, label);
    // The condition text sits right of its branch, so the branch is the node nearest to it.
    const own = toNodes.slice().sort((p, q) => Math.abs(p.x - mark.x) - Math.abs(q.x - mark.x))[0];
    assert(own.y > mark.y, `the node of ${label} is below its transition mark`);
    assert(own.y < s4.y - 30, `the node of ${label} sits above the rail, not on S4`);
  });
}

// Dragging an alternative branch moves the whole branch: its steps, and every wire and condition
// between the divergence rail and the merge rail, so each carries the branch's key.
{
  const ast = IL.parse(`CHART c
INITIAL STEP S1
\tTRANSITION TO S5 WHEN t1;
\tTRANSITION TO S3 WHEN t2;
END_STEP;
STEP S5
\tTRANSITION TO S2 WHEN mid;
END_STEP;
STEP S2
\tTRANSITION TO S4 WHEN t3;
END_STEP;
STEP S3
\tTRANSITION TO S4 WHEN t4;
END_STEP;
STEP S4
END_STEP;
END_CHART;
`);
  const svg = renderProgram(ast, {});
  const branchOf = (label) => {
    const before = svg.slice(0, svg.indexOf('>' + label + '<'));
    const all = Array.from(before.matchAll(/<g[^>]*data-sfc-branch="([^"]+)"/g));
    return all.length ? all[all.length - 1][1] : null;
  };
  const left = branchOf('t1');
  const right = branchOf('t2');
  assert(left && right && left !== right, 'the two alternative branches have different keys');
  ['mid', 't3'].forEach((label) => assert.strictEqual(branchOf(label), left, label));
  assert.strictEqual(branchOf('t4'), right);
}
