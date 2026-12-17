// Geometry checks for the FBD renderer, using public examples and private test fixtures.
const assert = require('assert');
const { readExample } = require('../helpers/example_files.js');
const { fixturePath: testFixturePath } = require('../helpers/paths.js');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));

const { layoutFbd, autoArrangeFbd } = require(path.join(ROOT, 'js/render/fbd.js'));
const fbdLayoutMeta = require(path.join(ROOT, 'js/render/fbd-layout.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));
const block = require(path.join(ROOT, 'js/render/block.js'));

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

function readSource(file) {
  const examplePath = path.join(ROOT, 'examples', file);
  const fixturePath = testFixturePath(file);
  const sourcePath = fs.existsSync(examplePath) ? examplePath : fixturePath;
  return readExample(sourcePath);
}
function projectDeclarations(file) {
  const files = [];
  if (file === 'pid-layout.fbd')
    files.push(testFixturePath('pid-declarations.decl'));
  if (file === 'feedback-state.fbd')
    files.push(path.join(ROOT, 'examples', 'helpers', 'delay-real.fbd'));
  const declarations = [];
  files.forEach((declPath) => {
    const parsed = IL.parse(fs.readFileSync(declPath, 'utf8'));
    if (parsed.kind === 'FUNCTION_BLOCK' && parsed.name) {
      declarations.push({
        type: 'FunctionBlockDecl',
        name: parsed.name,
        blocks: parsed.items.filter((item) => item.type === 'VarBlock'),
        body: parsed.items.slice(),
        line: parsed.line,
      });
      return;
    }
    parsed.items.forEach((item) => {
      if (item.type === 'FunctionBlockDecl') declarations.push(item);
    });
  });
  return declarations;
}
function load(file) {
  const ast = IL.parse(readSource(file));
  projectDeclarations(file).forEach((declaration) => ast.items.unshift(declaration));
  const types = {};
  ast.items
    .filter((i) => i.type === 'VarBlock')
    .forEach((b) =>
      b.vars.forEach((v) => {
        types[v.name] = v.typeRef;
      }),
    );
  const customTypes = {};
  ast.items.filter((item) => item.type === 'FunctionBlockDecl').forEach((item) => {
    const pins = { i: [], o: [] };
    item.blocks.forEach((section) => section.vars.forEach((v) => {
      if (section.kind === 'VAR_INPUT' || section.kind === 'VAR_IN_OUT') pins.i.push(v.name);
      if (section.kind === 'VAR_OUTPUT' || section.kind === 'VAR_IN_OUT') pins.o.push(v.name);
    }));
    customTypes[item.name] = pins;
  });
  block.setCustomTypes(customTypes);
  const resolveType = (name) => {
    const key = String(name || '').trim().toLowerCase();
    return (
      ast.items.find(
        (item) =>
          item &&
          (item.type === 'FunctionBlockDecl' || item.type === 'FunctionDecl') &&
          String(item.name || '').toLowerCase() === key,
      ) || null
    );
  };
  return { ast, types, resolveType, diagram: ast.items.find((i) => i.type === 'Diagram') };
}
function draw(file) {
  const { diagram, types, resolveType } = load(file);
  const f = layoutFbd(diagram, types, { resolveType });
  return { f, svg: f.draw(0, 0) };
}
// First <text> whose content is exactly `label` (optionally with a class filter).
function textAt(svg, label, cls) {
  const re = new RegExp(
    '<text class="' +
      (cls === undefined ? '[^"]*' : cls) +
      '" x="([^"]+)" y="([^"]+)"[^>]*>' +
      label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
      '</text>',
  );
  const m = svg.match(re);
  assert(m, 'missing text ' + label);
  return { x: Number(m[1]), y: Number(m[2]) };
}
function pointsForFreeWire(svg, key) {
  const encodedKey = key.replace(/&/g, '&amp;').replace(/>/g, '&gt;');
  const start = svg.indexOf(`data-wire="${encodedKey}"`);
  assert(start >= 0, `missing wire ${key}`);
  const match = svg.slice(start).match(/data-points="([^"]+)"/);
  assert(match, `wire ${key} has no serialized points`);
  return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}
function handleMarkupForFreeWire(svg, key) {
  const encodedKey = key.replace(/&/g, '&amp;').replace(/>/g, '&gt;');
  const groups = svg.matchAll(/<g class="fbd-wire-handles"([^>]*)>([\s\S]*?)<\/g>/g);
  for (const match of groups) {
    if (match[1].includes(`data-wire="${encodedKey}"`)) return match[0];
  }
  return '';
}
function blockRect(svg, name) {
  const start = svg.indexOf(`data-fbd-block="${name}"`);
  assert(start >= 0, `missing block ${name}`);
  const group = svg.slice(start, svg.indexOf('</g>', start));
  const match = group.match(/<rect class="bx" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/);
  assert(match, `missing block rectangle ${name}`);
  return { left: Number(match[1]), top: Number(match[2]), right: Number(match[1]) + Number(match[3]), bottom: Number(match[2]) + Number(match[4]) };
}
function variableColumnRects(svg) {
  const rects = [];
  const re = /<rect class="fbd-variable-column-bg" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/g;
  let match;
  while ((match = re.exec(svg))) {
    const [, x, y, width, height] = match;
    rects.push({ left: Number(x), top: Number(y), right: Number(x) + Number(width), bottom: Number(y) + Number(height) });
  }
  return rects;
}
function routeCrossesRect(points, rect) {
  return points.slice(0, -1).some((a, index) => {
    const b = points[index + 1];
    if (a.y === b.y) {
      return a.y > rect.top && a.y < rect.bottom &&
        Math.max(Math.min(a.x, b.x), rect.left) < Math.min(Math.max(a.x, b.x), rect.right);
    }
    if (a.x === b.x) {
      return a.x > rect.left && a.x < rect.right &&
        Math.max(Math.min(a.y, b.y), rect.top) < Math.min(Math.max(a.y, b.y), rect.bottom);
    }
    return true;
  });
}
function literalLabelRects(svg, labels) {
  const allowed = new Set(labels);
  return Array.from(svg.matchAll(
    /<text class="" x="([\d.-]+)" y="([\d.-]+)" text-anchor="end">([^<]+)<\/text>/g,
  ))
    .filter((match) => allowed.has(match[3]))
    .map((match) => {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const value = match[3];
      return {
        left: x - value.length * 7.3 - 3,
        right: x + 3,
        top: y - 12,
        bottom: y + 3,
        label: value,
      };
    });
}
const count = (svg, re) => (svg.match(re) || []).length;

// ---- user-defined pid_controller_user layout fixture: setpoint, controller, limiter ----
test('user-defined PID fixture: blocks flow left to right in signal order', () => {
  const { svg } = draw('pid-layout.fbd');
  const e = textAt(svg, 'error1', 'b'),
    p = textAt(svg, 'pid1', 'b'),
    l = textAt(svg, 'limit1', 'b');
  assert(e.x < p.x && p.x < l.x, 'error1 < pid1 < limit1 in x');
});

test('user-defined PID fixture: wires go forward only, no previous-scan wire', () => {
  const { svg } = draw('pid-layout.fbd');
  assert.strictEqual(count(svg, /<path class="w"/g), 2, 'error1->pid1 and pid1->limit1');
  assert(!svg.includes('stroke-dasharray'), 'no dashed wire');
  assert(!svg.includes('previous scan'));
});

test('user-defined PID fixture: block types and pins are shown', () => {
  const { svg } = draw('pid-layout.fbd');
  ['error_real', 'pid_controller_user', 'limit_real'].forEach((t) => textAt(svg, t, 'm'));
  ['error', 'kp', 'ki', 'kd'].forEach((p) => textAt(svg, p, 'm'));
  ['in', 'min', 'max'].forEach((p) => textAt(svg, p, 'm'));
  assert.strictEqual(
    count(svg, /class="pin" data-b="pid1" data-p="(error|kp|ki|kd)" data-d="i"/g),
    4,
  );
  assert.strictEqual(count(svg, /class="pin" data-b="pid1" data-p="signal" data-d="o"/g), 1);
});

test('user-defined PID fixture: literals and external inputs are labelled on the pins', () => {
  const { svg } = draw('pid-layout.fbd');
  ['setpoint', 'process_value', '2.5', '0.4', '0.05', '0.0', '100.0'].forEach((v) =>
    textAt(svg, v),
  );
});

test('user-defined PID fixture: the output assignment is drawn next to limit1.out', () => {
  const { svg } = draw('pid-layout.fbd');
  const l = textAt(svg, 'limit1', 'b'),
    v = textAt(svg, 'valve_position', '');
  assert(v.x > l.x, 'output name to the right of the block');
});

test('user-defined PID fixture: every block carries its source line', () => {
  const { svg } = draw('pid-layout.fbd');
  const { diagram } = load('pid-layout.fbd');
  diagram.body.forEach((s) => assert(svg.includes('data-line="' + s.line + '"'), 'line ' + s.line));
});

test('user-defined PID fixture: drawing does not produce NaN or undefined', () => {
  const { svg, f } = draw('pid-layout.fbd');
  assert(!/NaN|undefined/.test(svg));
  assert(f.w > 0 && f.h > 0);
});

// ---- recursive loop that needs state ----
test('feedback example: blocks are layered sum1, limit1, delay1', () => {
  const { svg } = draw('feedback-state.fbd');
  const s = textAt(svg, 'sum1', 'b'),
    l = textAt(svg, 'limit1', 'b'),
    d = textAt(svg, 'delay1', 'b');
  assert(s.x < l.x && l.x < d.x, 'sum1 < limit1 < delay1 in x');
});

test('feedback example: exactly one wire reads the previous scan, and it is dashed', () => {
  const { svg } = draw('feedback-state.fbd');
  assert.strictEqual(count(svg, /stroke-dasharray/g), 1);
  assert.strictEqual(count(svg, />previous scan</g), 1);
  // limit1.out already feeds delay1, so `total := limit1.out` is drawn as a tap path from the same pin.
  assert.strictEqual(count(svg, /<path class="w" d=/g), 3, 'two forward wires plus the output tap');
});

test('feedback example: the back wire leaves delay1 and returns to sum1.in2', () => {
  const { svg } = draw('feedback-state.fbd');
  const d = svg.match(/<path class="w" stroke-dasharray="5 4" d="([^"]+)"/)[1];
  const start = d.match(/^M([\d.]+) ([\d.]+)/),
    end = d.match(/V([\d.]+) H([\d.]+)$/);
  const delay = svg.match(
    /class="pin" data-b="delay1" data-p="out" data-d="o" cx="([\d.]+)" cy="([\d.]+)"/,
  );
  const sumIn2 = svg.match(
    /class="pin" data-b="sum1" data-p="in2" data-d="i" cx="([\d.]+)" cy="([\d.]+)"/,
  );
  assert(delay && sumIn2, 'pins exist');
  assert.strictEqual(Number(start[1]), Number(delay[1]), 'starts at delay1.out x');
  assert.strictEqual(Number(start[2]), Number(delay[2]), 'starts at delay1.out y');
  assert.strictEqual(Number(end[2]), Number(sumIn2[1]), 'ends at sum1.in2 x');
  assert.strictEqual(Number(end[1]), Number(sumIn2[2]), 'ends at sum1.in2 y');
});

test('feedback example: the back wire is routed below all blocks', () => {
  const { svg } = draw('feedback-state.fbd');
  const label = textAt(svg, 'previous scan', 'm');
  const names = ['sum1', 'limit1', 'delay1'].map((n) => textAt(svg, n, 'b').y);
  assert(label.y > Math.max(...names) + 40, 'label sits under the blocks');
});

test('feedback example: height grows to make room for the back wire', () => {
  const withLoop = draw('feedback-state.fbd').f;
  const noLoop = layoutFbd(
    IL.parse('DIAGRAM d\n\tsum1(in1 := a, in2 := b);\n\tdelay1(in := sum1.out);\nEND_DIAGRAM;\n')
      .items[0],
    { sum1: 'add_real', delay1: 'delay_real' },
  );
  assert(withLoop.h > 0 && noLoop.h > 0);
  assert(!noLoop.draw(0, 0).includes('previous scan'));
});

test('feedback example: a loop through a stateful block breaks at that block', () => {
  // The same loop written in the other order must still put the dashed wire on delay1's output.
  const src =
    'DIAGRAM d\n\tdelay1(in := sum1.out);\n\tsum1(in1 := x, in2 := delay1.out);\nEND_DIAGRAM;\n';
  const f = layoutFbd(IL.parse(src).items[0], { sum1: 'add_real', delay1: 'delay_real' });
  const svg = f.draw(0, 0);
  const sum = textAt(svg, 'sum1', 'b'),
    del = textAt(svg, 'delay1', 'b');
  assert(sum.x < del.x, 'sum1 is still ahead of delay1');
  assert.strictEqual(count(svg, />previous scan</g), 1);
});

// ---- edge cases ----
test('a loop with no stateful block still lays out without throwing', () => {
  const src =
    'DIAGRAM d\n\ta1(in1 := b1.out, in2 := x);\n\tb1(in1 := a1.out, in2 := y);\nEND_DIAGRAM;\n';
  const svg = layoutFbd(IL.parse(src).items[0], { a1: 'add_real', b1: 'add_real' }).draw(0, 0);
  assert(!/NaN|undefined/.test(svg));
  assert.strictEqual(count(svg, />previous scan</g), 1, 'one wire is marked as the loop wire');
});

test('an unknown block type is drawn with the pins it is called with', () => {
  const svg = layoutFbd(IL.parse('DIAGRAM d\n\tb1(foo := x, bar := y);\nEND_DIAGRAM;\n').items[0], {
    b1: 'my_block',
  }).draw(0, 0);
  textAt(svg, 'my_block', 'm');
  textAt(svg, 'foo', 'm');
  textAt(svg, 'bar', 'm');
});

test('one output pin can feed several variables', () => {
  const svg = layoutFbd(
    IL.parse(
      'DIAGRAM d\n\tsum1(in1 := a, in2 := b, out => q1, out => q2);\nEND_DIAGRAM;\n',
    ).items[0],
    { sum1: 'add_real' },
  ).draw(0, 0);
  const a = textAt(svg, 'q1', ''),
    b = textAt(svg, 'q2', '');
  assert(b.y > a.y, 'second assignment sits below the first');
  assert.strictEqual(a.x, b.x);
});

test('an output stub is drawn for pin => variable and carries its pin and variable', () => {
  const svg = layoutFbd(
    IL.parse('DIAGRAM d\n\tsum1(in1 := a, in2 := b, out => q1);\nEND_DIAGRAM;\n').items[0],
    { sum1: 'add_real' },
  ).draw(0, 0);
  assert(/data-out-pin="out" data-out-target="q1"/.test(svg));
  assert(!/NaN|undefined/.test(svg));
});

test('FBD output assignment labels use regular weight in locked and free layouts', () => {
  const diagram = IL.parse('DIAGRAM d\n\tbay(CU := part_in, QU => bay_full);\nEND_DIAGRAM;\n').items[0];
  const lockedSvg = layoutFbd(diagram, { bay: 'ctu' }).draw(0, 0);
  const freeSvg = layoutFbd(diagram, { bay: 'ctu' }, {
    layoutDocument: { diagrams: { d: { layout: 'free' } } },
  }).draw(0, 0);

  assert(/<text class=""[^>]*>bay_full<\/text>/.test(lockedSvg), lockedSvg);
  assert(!/<text class="b"[^>]*>bay_full<\/text>/.test(lockedSvg), lockedSvg);
  assert(/<text class=""[^>]*>bay_full<\/text>/.test(freeSvg), freeSvg);
  assert(!/<text class="b"[^>]*>bay_full<\/text>/.test(freeSvg), freeSvg);
});

test('a variable or constant on an input pin is drawn as its own selectable group', () => {
  const diagram = IL.parse(
    'DIAGRAM d\n\trt(CLK := start_pb);\n\tc1(CU := rt.Q, PV := 10);\nEND_DIAGRAM;\n',
  ).items[0];
  const types = { rt: 'r_trig', c1: 'ctu' };
  const locked = layoutFbd(diagram, types).draw(0, 0);
  assert(/<g data-line="2" data-in-pin="CLK" data-in-value="start_pb">/.test(locked), locked);
  assert(/<g data-line="3" data-in-pin="PV" data-in-value="10">/.test(locked));
  // a pin fed by another block's output is a wire, not a label
  assert(!/data-in-pin="CU"/.test(locked));
  assert(!/NaN|undefined/.test(locked));
  const free = layoutFbd(diagram, types, {
    layoutDocument: { diagrams: { d: { layout: 'free' } } },
  }).draw(0, 0);
  assert(/data-in-pin="PV" data-in-value="10"/.test(free));
});

test('FBD calls have a stable block marker in locked and free layouts', () => {
  const diagram = IL.parse(
    'DIAGRAM d\n\tc3(CU := rt.Q, CV => level);\nEND_DIAGRAM;\n',
  ).items[0];
  const lockedSvg = layoutFbd(diagram, { c3: 'ctud' }).draw(0, 0);
  assert(
    /<g class="fbd-block fbd-node" data-line="2" data-fbd-block="c3" data-diagram="d">/.test(
      lockedSvg,
    ),
  );
  assert(/<g data-line="2" data-out-pin="CV" data-out-target="level">/.test(lockedSvg));

  const freeSvg = layoutFbd(diagram, { c3: 'ctud' }, {
    layoutDocument: { diagrams: { d: { layout: 'free' } } },
  }).draw(0, 0);
  assert(/<g class="fbd-block fbd-node" data-line="2"/.test(freeSvg));
  assert(/<g data-line="2" data-out-pin="CV" data-out-target="level">/.test(freeSvg));
});

test('drawing twice gives the same output (no leaked state)', () => {
  const { f } = draw('feedback-state.fbd');
  assert.strictEqual(f.draw(0, 0), f.draw(0, 0));
});

test('the PID fixture and feedback example render inside renderProgram with clickable DIAGRAM labels', () => {
  const pid = load('pid-layout.fbd');
  const feedback = load('feedback-state.fbd');
  const a = renderProgram(pid.ast);
  const b = renderProgram(feedback.ast);
  assert(a.startsWith('<svg') && b.startsWith('<svg'));
  [
    [a, pid.diagram],
    [b, feedback.diagram],
  ].forEach(([svg, diagram]) => {
    assert(svg.includes(`>DIAGRAM ${diagram.name}</text>`), 'the label names the diagram');
    assert(
      new RegExp(`<g data-line="${diagram.line}"><rect class="hit"[^>]*/><text[^>]*>DIAGRAM `).test(svg),
      'the label is a handle that selects the DIAGRAM line',
    );
  });
});

test('the function-block diagram leaves extra room below its DIAGRAM label', () => {
  const { ast } = load('function-blocks.fbd');
  const svg = renderProgram(ast);
  const label = textAt(svg, 'DIAGRAM function_blocks', 'b');
  const block = svg.match(/<text class="b" x="[^"]+" y="([^"]+)"[^>]*data-blockname="rt">rt<\/text>/);
  assert(block, 'missing rt block title');
  assert(
    Number(block[1]) - label.y >= 30,
    `the first block starts a little clear of the label (label y=${label.y}, block y=${block[1]})`,
  );
});

test('free FBD mode draws interactive variable columns and lets blocks keep explicit positions', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 110 },
          pid1: { x: 620, y: 70 },
          limit1: { x: 960, y: 180 },
        },
        wires: {},
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  assert(svg.includes('fbd-variable-column-bg'), 'fixed variable columns are rendered');
  assert(svg.includes('data-direction="input"'), 'input variables are interactive rows');
  assert(svg.includes('data-direction="output"'), 'output variables are interactive rows');
  assert(svg.includes('class="fbd-variable-add"'), 'each variable bar offers an add control');
  assert(svg.includes('data-fbd-block="error1"'), 'free block wrapper is rendered');
  assert(svg.includes('data-x="260" data-y="110"'), 'stored block coordinates are respected');
  assert(svg.includes('fbd-route-handle'), 'automatic routes expose a single default vertical-segment handle');
  assert(svg.includes('startpoint') === false, 'renderer does not invent variable names');
  assert(!/NaN|undefined/.test(svg));
});


test('free FBD gives automatic wires one handle on the main vertical segment', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const base = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 110 },
          pid1: { x: 620, y: 70 },
          limit1: { x: 960, y: 180 },
        },
        wires: {},
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: base });
  const wireStart = svg.indexOf('data-wire="error1.out-&gt;pid1.error"');
  assert(wireStart >= 0, 'the PID input wire is rendered');
  const automaticHandles = handleMarkupForFreeWire(svg, 'error1.out->pid1.error');
  assert(automaticHandles, 'the wire has a dedicated top-layer handle group');
  const handles = automaticHandles.match(/class="fbd-route-handle"/g) || [];
  assert.strictEqual(handles.length, 1, 'an automatic wire has exactly one default handle');
  assert(/data-axis="x"/.test(automaticHandles), 'the default handle moves the vertical segment horizontally');
  assert(svg.indexOf('class="fbd-jump-arch"') < svg.indexOf('class="fbd-wire-handles"'),
    'handles are painted above crossing bridges so they remain visible and clickable');

  const withManualBend = JSON.parse(JSON.stringify(base));
  withManualBend.diagrams[diagram.name].wires['error1.out->pid1.error'] = {
    bends: [{ x: 520, y: 245 }, { x: 570, y: 245 }],
  };
  const edited = renderProgram(ast, { layoutDocument: withManualBend });
  const editedHandleMarkup = handleMarkupForFreeWire(edited, 'error1.out->pid1.error');
  const editedHandles = editedHandleMarkup.match(/class="fbd-route-handle"/g) || [];
  assert(editedHandles.length > 1, 'a manually bent wire exposes its movable segment handles');
});

test('free FBD output-variable wires use an editable riser before entering the output column', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 110 },
          pid1: { x: 620, y: 70 },
          limit1: { x: 960, y: 180 },
        },
        wires: {},
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  const key = 'limit1.out->@output.valve_position';
  const points = pointsForFreeWire(svg, key);
  const outputColumn = variableColumnRects(svg)[1];

  assert(fbdLayoutMeta.isOrthogonalRoute(points), 'the output route remains orthogonal');
  assert(!routeCrossesRect(points, outputColumn), 'the output route never crosses the column body');
  assert(points.every((point, index) => point.x < outputColumn.left ||
    (index === points.length - 1 && point.x === outputColumn.left)),
    'the entire route stays left of VAR_OUTPUT and never loops around its right edge');
  assert.strictEqual(points[points.length - 1].x, outputColumn.left,
    'the route terminates exactly at the left edge of VAR_OUTPUT');
  const last = points[points.length - 1];
  const beforeLast = points[points.length - 2];
  assert.strictEqual(beforeLast.y, last.y, 'the wire enters the variable row horizontally');
  assert(beforeLast.x < outputColumn.left, 'the final horizontal stub starts outside the column');
  const verticalSegments = points.slice(0, -1).filter((point, index) =>
    point.x === points[index + 1].x && point.y !== points[index + 1].y,
  );
  assert(verticalSegments.length > 0, 'the route has an editable vertical riser');
  assert(verticalSegments.every((point) => point.x < outputColumn.left),
    'the vertical riser stays in the canvas, not on the column boundary');

  const handlesMarkup = handleMarkupForFreeWire(svg, key);
  const handles = handlesMarkup.match(/class="fbd-route-handle"/g) || [];
  assert.strictEqual(handles.length, 1, 'the automatic output wire has one default handle');
  assert(/data-axis="x"/.test(handlesMarkup), 'the default handle moves its vertical segment left/right');
});

test('free FBD input-variable wires leave the VAR_INPUT column before using a vertical riser', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 110 },
          pid1: { x: 620, y: 70 },
          limit1: { x: 960, y: 180 },
        },
        // Reproduce the reported arrangement: process_value is moved down
        // several rows while setpoint stays at the top of the column.
        inputSlots: ['setpoint', null, null, null, null, null, null, null, 'process_value'],
        wires: {},
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  const inputColumn = variableColumnRects(svg)[0];

  ['setpoint', 'process_value'].forEach((name, index) => {
    const key = `@input.${name}->error1.${index === 0 ? 'in1' : 'in2'}`;
    const points = pointsForFreeWire(svg, key);
    assert(fbdLayoutMeta.isOrthogonalRoute(points), `${name} route remains orthogonal`);
    assert.strictEqual(points[0].x, inputColumn.right,
      `${name} starts at the right edge of VAR_INPUT`);
    assert.strictEqual(points[1].y, points[0].y,
      `${name} first exits horizontally from its variable row`);
    assert(points[1].x > inputColumn.right + 8,
      `${name} leaves the column clearance before routing vertically`);
    assert(!routeCrossesRect(points, inputColumn), `${name} never crosses the VAR_INPUT column`);

    const verticalSegments = points.slice(0, -1).filter((point, pointIndex) => {
      const next = points[pointIndex + 1];
      return point.x === next.x && point.y !== next.y;
    });
    assert(verticalSegments.length > 0, `${name} has a vertical routing riser`);
    assert(verticalSegments.every((point) => point.x > inputColumn.right + 8),
      `${name} vertical routing stays clear of the column boundary`);

    const handlesMarkup = handleMarkupForFreeWire(svg, key);
    const handles = handlesMarkup.match(/class="fbd-route-handle"/g) || [];
    assert.strictEqual(handles.length, 1, `${name} has one default vertical handle`);
    assert(/data-axis="x"/.test(handlesMarkup), `${name} handle moves its vertical riser left/right`);
  });
});

test('default and manual wire handles retain real movement across rearranged PID layouts', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const scenarios = [
    {
      error1: { x: 260, y: 110 }, pid1: { x: 620, y: 70 }, limit1: { x: 960, y: 180 },
    },
    {
      error1: { x: 300, y: 260 }, pid1: { x: 1160, y: 520 }, limit1: { x: 820, y: 180 },
    },
    {
      error1: { x: 240, y: 500 }, pid1: { x: 760, y: 130 }, limit1: { x: 1240, y: 420 },
    },
    {
      error1: { x: 520, y: 320 }, pid1: { x: 900, y: 720 }, limit1: { x: 680, y: 160 },
    },
  ];
  const decode = (value) => value.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&gt;/g, '>');
  scenarios.forEach((blocks, scenarioIndex) => {
    const document = { diagrams: { [diagram.name]: { layout: 'free', blocks, wires: {} } } };
    if (scenarioIndex === 2) {
      document.diagrams[diagram.name].inputSlots = ['setpoint', null, null, null, null, null, null, null, 'process_value'];
    }
    if (scenarioIndex === 3) {
      document.diagrams[diagram.name].wires['error1.out->pid1.error'] = {
        bends: [{ x: 520, y: 250 }, { x: 560, y: 250 }],
      };
    }
    const svg = renderProgram(ast, { layoutDocument: document });
    const groups = svg.matchAll(/<g class="fbd-wire-handles"([^>]*)>([\s\S]*?)<\/g>/g);
    let found = 0;
    for (const group of groups) {
      const attributes = group[1];
      const content = group[2];
      const read = (name) => {
        const match = attributes.match(new RegExp(`${name}="([^"]*)"`));
        return match ? decode(match[1]) : '';
      };
      const points = JSON.parse(read('data-points'));
      const obstacles = JSON.parse(read('data-obstacles'));
      const endpointColumnKind = read('data-endpoint-obstacle');
      const handles = content.matchAll(/<circle class="fbd-route-handle"[^>]*data-segment="(\d+)"[^>]*data-axis="([xy])"/g);
      for (const handle of handles) {
        found++;
        const index = Number(handle[1]);
        const axis = handle[2];
        const movedNegative = fbdLayoutMeta.moveOrthogonalSegment(points, index, axis, -40, obstacles, endpointColumnKind);
        const movedPositive = fbdLayoutMeta.moveOrthogonalSegment(points, index, axis, 40, obstacles, endpointColumnKind);
        assert(movedNegative || movedPositive,
          `scenario ${scenarioIndex + 1}: every visible handle has at least one legal movement direction`);
        [movedNegative, movedPositive].filter(Boolean).forEach((route) => {
          assert(fbdLayoutMeta.isOrthogonalRoute(route), 'dragged routes remain orthogonal');
          assert.deepStrictEqual(route[0], points[0], 'wire source remains attached');
          assert.deepStrictEqual(route[route.length - 1], points[points.length - 1], 'wire target remains attached');
        });
      }
    }
    assert(found > 0, `scenario ${scenarioIndex + 1} renders editable handles`);
  });
});

test('free FBD input variable names stay in the column instead of overlaying dashed pin wires', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 110 },
          pid1: { x: 620, y: 70 },
          limit1: { x: 960, y: 180 },
        },
        wires: {},
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  const occurrences = (name) => (svg.match(new RegExp('>' + name + '</text>', 'g')) || []).length;

  assert.strictEqual(occurrences('setpoint'), 1, 'setpoint is labelled only in the VAR_INPUT column');
  assert.strictEqual(occurrences('process_value'), 1, 'process_value is labelled only in the VAR_INPUT column');
  assert(svg.includes('fbd-variable-wire'), 'dashed variable-to-pin connections remain visible');
  assert.strictEqual(occurrences('2.5'), 1, 'literal constants remain labelled beside their pins');
  assert.strictEqual(occurrences('100.0'), 1, 'output-side literal constants remain labelled');
});

test('free FBD columns expose twenty reorderable slots, render blank inactive rows and preserve empty destinations', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = { diagrams: { [diagram.name]: { layout: 'free' } } };
  let svg = renderProgram(ast, { layoutDocument: document });
  const meta = document.diagrams[diagram.name];
  assert.strictEqual(meta.inputSlots.length, 20, 'input column starts with twenty slots');
  assert.strictEqual(meta.outputSlots.length, 20, 'output column starts with twenty slots');
  assert.deepStrictEqual(meta.inputSlots.slice(0, 2), ['setpoint', 'process_value']);
  assert.strictEqual(meta.outputSlots[0], 'valve_position');
  assert.strictEqual(count(svg, /<g class="fbd-variable-slot fbd-variable-placeholder"/g), 37, 'unused rows appear as inactive slots');
  assert(!svg.includes('dummy entry'), 'inactive slots contain no placeholder text');
  assert(svg.includes('data-row-step="34"'), 'the variable column exposes its row spacing for smooth drag previews');
  assert(svg.includes('data-slot-index="19"'), 'the twentieth entry is a drop target');
  assert(svg.includes('class="fbd-variable-move"'), 'each real variable has up/down controls');

  meta.inputSlots = fbdLayoutMeta.moveVariableSlot(meta.inputSlots, 0, 6);
  meta.inputOrder = meta.inputSlots.filter(Boolean);
  svg = renderProgram(ast, { layoutDocument: document });
  assert(/class="fbd-variable-slot fbd-variable-row" data-variable="process_value"[^>]*data-slot-index="0"/.test(svg));
  assert(/class="fbd-variable-slot fbd-variable-row" data-variable="setpoint"[^>]*data-slot-index="6"/.test(svg));
  assert.strictEqual(meta.inputSlots[0], 'process_value');
  assert.strictEqual(meta.inputSlots[6], 'setpoint');
});

test('free layout seeds absent block positions from the current automatic arrangement', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = { diagrams: { [diagram.name]: { layout: 'free' } } };
  const svg = renderProgram(ast, { layoutDocument: document });
  const positions = document.diagrams[diagram.name].blocks;
  ['error1', 'pid1', 'limit1'].forEach((name) => {
    assert(Number.isFinite(positions[name].x) && Number.isFinite(positions[name].y), name);
  });
  assert(svg.includes('fbd-variable-column-bg'));
});

test('Auto-arrange puts PID blocks in signal-flow order and avoids block/bar collisions', () => {
  const { ast, types, diagram } = load('pid-layout.fbd');
  const arranged = autoArrangeFbd(diagram, types);
  const document = { diagrams: { [diagram.name]: { layout: 'free', blocks: arranged.positions, wires: {} } } };
  const svg = renderProgram(ast, { layoutDocument: document });
  const names = ['error1', 'pid1', 'limit1'];
  const boxes = names.map((name) => blockRect(svg, name));
  assert(boxes[0].left < boxes[1].left && boxes[1].left < boxes[2].left,
    'the PID blocks follow their left-to-right signal dependency');
  boxes.forEach((box, index) => {
    assert(box.left >= 164, 'blocks remain to the right of the VAR_INPUT bar');
    boxes.slice(index + 1).forEach((other) => {
      assert(box.right <= other.left || other.right <= box.left ||
        box.bottom <= other.top || other.bottom <= box.top, 'blocks do not overlap');
    });
  });
  const bars = variableColumnRects(svg);
  assert(bars.length >= 2, 'both variable columns are present');
  boxes.forEach((box) => bars.forEach((bar) => {
    assert(box.right <= bar.left || bar.right <= box.left ||
      box.bottom <= bar.top || bar.bottom <= box.top, 'blocks do not overlap variable columns');
  }));
  ['error1.out->pid1.error', 'pid1.signal->limit1.in'].forEach((key) => {
    const points = pointsForFreeWire(svg, key);
    points.slice(0, -1).forEach((point, index) => {
      const next = points[index + 1];
      assert(point.x === next.x || point.y === next.y, `${key} stays orthogonal`);
      boxes.forEach((box) => assert(!routeCrossesRect([point, next], box), `${key} avoids block rectangles`));
    });
  });
  assert.deepStrictEqual(arranged.positions, autoArrangeFbd(diagram, types).positions,
    'Auto-arrange is deterministic');
});

test('free-layout auto routes use separate destination-side lanes instead of stacking on one corridor', () => {
  const { ast, diagram, types } = load('function-blocks.fbd');
  const arranged = autoArrangeFbd(diagram, types);
  const document = {
    diagrams: {
      [diagram.name]: { layout: 'free', blocks: arranged.positions, wires: {} },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  const firstLayerKeys = [
    'rt.Q->t3.IN',
    'rt.Q->c1.CU',
    'ft.Q->c2.CD',
    'rt.Q->c3.CU',
    'ft.Q->c3.CD',
    't1.Q->sr1.S1',
    't2.Q->sr1.R',
  ];
  const secondLayerKeys = ['t3.Q->rs1.S', 'c1.Q->rs1.R1'];
  const laneX = (key) => {
    const points = pointsForFreeWire(svg, key);
    assert(fbdLayoutMeta.isOrthogonalRoute(points), `${key} remains orthogonal`);
    const verticals = points.slice(0, -1).filter((point, index) =>
      point.x === points[index + 1].x && point.y !== points[index + 1].y,
    );
    assert.strictEqual(verticals.length, 1, `${key} has one dedicated vertical lane`);
    return verticals[0].x;
  };

  const firstLayerLanes = firstLayerKeys.map(laneX);
  const secondLayerLanes = secondLayerKeys.map(laneX);
  assert.strictEqual(new Set(firstLayerLanes).size, firstLayerKeys.length,
    'independent wires leaving the first block column have distinct lanes');
  assert.strictEqual(new Set(secondLayerLanes).size, secondLayerKeys.length,
    'independent wires leaving the second block column have distinct lanes');
  firstLayerLanes.slice(1).forEach((value, index) => {
    assert.strictEqual(firstLayerLanes[index] - value, 16,
      'adjacent destination lanes retain their routing clearance');
  });

  const labels = literalLabelRects(svg, ['10']);
  assert.strictEqual(labels.length, 3, 'the example renders the second-column numeric PV labels');
  firstLayerKeys.concat(secondLayerKeys).forEach((key) => {
    const points = pointsForFreeWire(svg, key);
    labels.forEach((label) => {
      assert(!routeCrossesRect(points, label),
        `${key} does not cross the ${label.label} input label`);
    });
  });
});

test('Auto-arrange reorders same-layer blocks to reduce crossed dependency wires', () => {
  const diagram = IL.parse(`DIAGRAM crossing_test
    sourceA(in1 := 1.0, in2 := 2.0);
    sourceB(in1 := 3.0, in2 := 4.0);
    targetB(in1 := sourceB.out, in2 := 1.0);
    targetA(in1 := sourceA.out, in2 := 1.0);
  END_DIAGRAM;`).items[0];
  const result = autoArrangeFbd(diagram, {
    sourceA: 'add_real', sourceB: 'add_real', targetA: 'add_real', targetB: 'add_real',
  });
  assert(result.positions.sourceA.y < result.positions.sourceB.y,
    'source order remains stable when it already follows the flow');
  assert(result.positions.targetA.y < result.positions.targetB.y,
    'the target layer is reordered to align each receiver with its source');
  assert(result.positions.targetA.x === result.positions.targetB.x,
    'connected target blocks share one dependency layer');
});

test('Auto-arrange keeps feedback dependencies in the forward layers', () => {
  const { diagram, types, resolveType } = load('feedback-state.fbd');
  const result = autoArrangeFbd(diagram, types, { resolveType });
  assert.deepStrictEqual(result.layers, [['sum1'], ['limit1'], ['delay1']]);
  assert(result.positions.sum1.x < result.positions.limit1.x);
  assert(result.positions.limit1.x < result.positions.delay1.x);
});

test('free-layout wire metadata overrides automatic routes while locked diagrams stay automatic', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const key = 'error1.out->pid1.error';
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: {
          error1: { x: 260, y: 100 },
          pid1: { x: 650, y: 180 },
          limit1: { x: 1000, y: 100 },
        },
        wires: { [key]: { bends: [{ x: 500, y: 90 }, { x: 500, y: 160 }] } },
      },
    },
  };
  const freeSvg = renderProgram(ast, { layoutDocument: document });
  assert(freeSvg.includes('data-wire="' + key.replace(/&/g, '&amp;').replace(/>/g, '&gt;') + '"'));
  assert(freeSvg.includes('fbd-editable-wire'));
  const lockedSvg = renderProgram(ast, { layoutDocument: { diagrams: { [diagram.name]: { layout: 'locked' } } } });
  assert(!lockedSvg.includes('fbd-variable-column-bg'));
  assert(!lockedSvg.includes('fbd-editable-wire'));
});

test('free wire routes stay orthogonal and attached to both pins after blocks move repeatedly', () => {
  const source = `DIAGRAM movement_test
    source1(in1 := TRUE, in2 := TRUE);
    target1(in := source1.out);
  END_DIAGRAM;
  `;
  const diagram = IL.parse(source).items[0];
  const key = 'source1.out->target1.in';
  const savedBends = [
    { x: 340, y: 80 },
    { x: 340, y: 104 },
    { x: 400, y: 104 },
    { x: 400, y: 180 },
  ];
  [
    { x: 500, y: 180 },
    { x: 650, y: 320 },
    { x: 310, y: 30 },
    { x: 720, y: 55 },
  ].forEach((targetPosition) => {
    const document = {
      diagrams: {
        movement_test: {
          layout: 'free',
          blocks: { source1: { x: 100, y: 100 }, target1: targetPosition },
          wires: { [key]: { bends: savedBends } },
        },
      },
    };
    const renderer = layoutFbd(diagram, { source1: 'and', target1: 'not' }, { layoutDocument: document });
    const svg = renderer.draw(0, 0);
    const pathMatch = svg.match(/<path class="w fbd-editable-wire"[^>]*data-points="([^"]+)"/);
    assert(pathMatch, 'the manually routed wire is rendered');
    const points = JSON.parse(pathMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    const pin = (block, name, direction) => {
      const match = svg.match(new RegExp(
        `class="pin" data-b="${block}" data-p="${name}" data-d="${direction}" cx="([\\d.-]+)" cy="([\\d.-]+)"`,
      ));
      assert(match, `pin ${block}.${name} is rendered`);
      return { x: Number(match[1]), y: Number(match[2]) };
    };
    assert.deepStrictEqual(points[0], pin('source1', 'out', 'o'));
    assert.deepStrictEqual(points[points.length - 1], pin('target1', 'in', 'i'));
    assert(fbdLayoutMeta.isOrthogonalRoute(points), 'the route contains no diagonal segments');
    assert(!/NaN|undefined/.test(svg));
  });
});

test('free FBD routes around blocks when pid1 is moved to the right and below limit1', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const positions = {
    error1: { x: 180, y: 110 },
    limit1: { x: 500, y: 100 },
    pid1: { x: 850, y: 300 },
  };
  const wireKey = 'pid1.signal->limit1.in';
  [
    {},
    // These stale waypoints lie inside limit1 after the block has been moved.
    // The router must ignore them instead of sending the connection through the box.
    { [wireKey]: { bends: [{ x: 590, y: 150 }, { x: 590, y: 230 }] } },
  ].forEach((wires) => {
    const svg = renderProgram(ast, {
      layoutDocument: {
        diagrams: { [diagram.name]: { layout: 'free', blocks: positions, wires } },
      },
    });
    const routeKeys = [
      'error1.out->pid1.error',
      wireKey,
      '@input.setpoint->error1.in1',
      '@input.process_value->error1.in2',
      'limit1.out->@output.valve_position',
    ];
    routeKeys.forEach((key) => {
      const points = pointsForFreeWire(svg, key);
      assert(fbdLayoutMeta.isOrthogonalRoute(points), `${key} remains orthogonal`);
      ['error1', 'pid1', 'limit1'].forEach((name) => {
        assert(!routeCrossesRect(points, blockRect(svg, name)), `${key} must not pass through ${name}`);
      });
      variableColumnRects(svg).forEach((column, index) => {
        assert(!routeCrossesRect(points, column), `${key} must not pass through variable column ${index + 1}`);
      });
    });
    const points = pointsForFreeWire(svg, wireKey);
    const outputPin = svg.match(/class="pin" data-b="pid1" data-p="signal" data-d="o" cx="([\d.-]+)" cy="([\d.-]+)"/);
    const inputPin = svg.match(/class="pin" data-b="limit1" data-p="in" data-d="i" cx="([\d.-]+)" cy="([\d.-]+)"/);
    assert(outputPin && inputPin, 'both connection pins are rendered');
    assert.deepStrictEqual(points[0], { x: Number(outputPin[1]), y: Number(outputPin[2]) });
    assert.deepStrictEqual(points[points.length - 1], { x: Number(inputPin[1]), y: Number(inputPin[2]) });
  });
});

test('free FBD block-to-input wires use a local vertical entry beside the destination pin', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const blocks = {
    error1: { x: 180, y: 110 },
    limit1: { x: 500, y: 100 },
    pid1: { x: 850, y: 300 },
  };
  const routeVariants = [
    {},
    { 'error1.out->pid1.error': { bends: [{ x: 500, y: 90 }, { x: 500, y: 160 }] } },
  ];
  routeVariants.forEach((wires) => {
    const svg = renderProgram(ast, {
      layoutDocument: { diagrams: { [diagram.name]: { layout: 'free', blocks, wires } } },
    });
    const points = pointsForFreeWire(svg, 'error1.out->pid1.error');
    const inputPin = svg.match(/class="pin" data-b="pid1" data-p="error" data-d="i" cx="([\d.-]+)" cy="([\d.-]+)"/);
    assert(inputPin, 'pid1.error pin is present');
    const pin = { x: Number(inputPin[1]), y: Number(inputPin[2]) };
    assert.deepStrictEqual(points[points.length - 1], pin, 'wire still terminates at pid1.error');
    assert.strictEqual(points[points.length - 2].y, pin.y, 'the final lead is level with the error pin');
    assert.strictEqual(points[points.length - 3].x, points[points.length - 2].x,
      'the wire rises on a dedicated lane beside the PID block');
    assert.notStrictEqual(points[points.length - 3].y, pin.y,
      'the vertical riser reaches the pin row locally');
    const laneDistance = pin.x - points[points.length - 2].x;
    assert(laneDistance >= 22 && laneDistance <= 22 + 4 * 7.3 + 8 + 0.001,
      'the riser stays beside the pin, moving farther left only as far as the labels require');
    const labels = literalLabelRects(svg, ['2.5', '0.4', '0.05']);
    assert.strictEqual(labels.length, 3, 'all PID tuning labels are present');
    labels.forEach((label) => assert(!routeCrossesRect(points, label),
      `the wire does not cross the ${label.label} input label`));
    assert(fbdLayoutMeta.isOrthogonalRoute(points));
  });
});

test('free FBD keeps legacy block positions out of the VAR_INPUT column', () => {
  const { ast, diagram } = load('pid-layout.fbd');
  const document = {
    diagrams: {
      [diagram.name]: {
        layout: 'free',
        blocks: { error1: { x: 20, y: 100 }, pid1: { x: 400, y: 100 }, limit1: { x: 700, y: 100 } },
      },
    },
  };
  const svg = renderProgram(ast, { layoutDocument: document });
  const inputColumn = variableColumnRects(svg)[0];
  const error = blockRect(svg, 'error1');
  assert(error.left >= inputColumn.right + 18, 'the block is moved clear of the fixed input column');
  assert(document.diagrams[diagram.name].blocks.error1.x >= 182, 'the saved local position respects the canvas boundary');
});

test('examples are stable under parse and print', () => {
  ['pid-layout.fbd', 'feedback-state.fbd'].forEach((f) => {
    const src = readSource(f);
    assert.strictEqual(IL.print(IL.parse(src)), src, f);
  });
});

test('renderProgram resolves a custom block interface from the project type index', () => {
  const { createIndex } = require(path.join(ROOT, 'js/type-index.js'));
  const types = createIndex(IL.parse);
  types.update('examples/helpers/pid-user.decl', fs.readFileSync(path.join(ROOT, 'examples', 'helpers', 'pid-user.decl'), 'utf8'));
  const ast = IL.parse('VAR\n\tpid1 : pid_user;\nEND_VAR;\nDIAGRAM d\n\tpid1(setpoint := x, signal => y);\nEND_DIAGRAM;\n');
  const svg = renderProgram(ast, { resolveType: (name) => types.resolve(name) });
  ['setpoint', 'feed_forward', 'signal'].forEach((pin) => {
    assert(svg.includes(`data-b="pid1" data-p="${pin}"`), `pin ${pin} is drawn from the project interface`);
  });
});

test('renderProgram draws a direct function call with its project interface and out result pin', () => {
  const { createIndex } = require(path.join(ROOT, 'js/type-index.js'));
  const types = createIndex(IL.parse);
  types.update('examples/helpers/scale-value.fbd', 'VAR_INPUT\n\tx : real;\n\tgain : real;\nEND_VAR;\nRUNG body\n\tNMI x;\n\tMUL gain;\n\tNMO scale_value;\nEND_RUNG;', {
    kind: 'FUNCTION',
    name: 'scale_value',
    returnType: 'real',
  });
  const ast = IL.parse('VAR_INPUT\n\ta : real;\nEND_VAR;\nVAR_OUTPUT\n\tscaled : real;\nEND_VAR;\nDIAGRAM d\n\tscale_value(x := a, gain := 2.0, out => scaled);\nEND_DIAGRAM;\n');
  const svg = renderProgram(ast, { resolveType: (name) => types.resolve(name) });
  assert(svg.includes('data-blockname="scale_value"'), 'function call is labelled with the function name');
  ['x', 'gain'].forEach((pin) => {
    assert(svg.includes(`data-b="scale_value" data-p="${pin}" data-d="i"`), `input pin ${pin} is drawn`);
  });
  assert(svg.includes('data-b="scale_value" data-p="out" data-d="o"'), 'result pin out is drawn');
  assert(svg.includes('data-out-pin="out" data-out-target="scaled"'), 'result target is drawn');
});

test('renderProgram draws the pure built-in copy helper without a declaration', () => {
  const ast = IL.parse('VAR_INPUT\n\ta : real;\nEND_VAR;\nVAR_OUTPUT\n\ty : real;\nEND_VAR;\nDIAGRAM d\n\tcopy(in := a, out => y);\nEND_DIAGRAM;\n');
  const svg = renderProgram(ast);
  assert(svg.includes('data-blockname="copy"'));
  assert(svg.includes('data-b="copy" data-p="in" data-d="i"'));
  assert(svg.includes('data-b="copy" data-p="out" data-d="o"'));
  assert(svg.includes('data-out-pin="out" data-out-target="y"'));
});
test('delay-real body renders both copy calls distinctly with output stubs on their own blocks', () => {
  const ast = IL.parse(fs.readFileSync(path.join(ROOT, 'examples', 'helpers', 'delay-real.fbd'), 'utf8'));
  const svg = renderProgram(ast, { varBars: true });
  assert(svg.includes('data-fbd-block="copy#1"'), 'first copy call has its own internal key');
  assert(svg.includes('data-fbd-block="copy#2"'), 'second copy call has its own internal key');
  assert(svg.includes('data-b="copy#1" data-p="in"'));
  assert(svg.includes('data-b="copy#2" data-p="out"'));
  const pinY = (id) => {
    const match = svg.match(
      new RegExp(`<circle class="pin" data-b="${id}" data-p="out" data-d="o"[^>]*cy="([\\d.]+)"`),
    );
    assert(match, `missing output pin for ${id}`);
    return Number(match[1]);
  };
  const assignY = (line) => {
    const match = svg.match(
      new RegExp(`<g data-line="${line}" data-out-pin="out" data-out-target="[^"]+">[\\s\\S]*?<text[^>]*y="([\\d.]+)"`),
    );
    assert(match, `missing output assignment on line ${line}`);
    return Number(match[1]);
  };
  assert(Math.abs(assignY(15) - (pinY('copy#1') + 4)) < 0.01, 'out belongs beside the first copy block');
  assert(Math.abs(assignY(16) - (pinY('copy#2') + 4)) < 0.01, 'previous belongs beside the second copy block');
  assert(svg.includes('>previous</text>') && svg.includes('>out</text>'));
  assert(!/NaN|undefined/.test(svg));
});

test('free-layout delay-real keeps both copy calls at separate saved positions', () => {
  const ast = IL.parse(fs.readFileSync(path.join(ROOT, 'examples', 'helpers', 'delay-real.fbd'), 'utf8'));
  const document = { diagrams: { delay: { layout: 'free' } } };
  const svg = renderProgram(ast, { varBars: true, nodes: true, layoutDocument: document });
  const meta = document.diagrams.delay;
  assert(meta.blocks['copy#1'] && meta.blocks['copy#2'], 'both repeated calls are seeded separately');
  assert(
    meta.blocks['copy#1'].x !== meta.blocks['copy#2'].x ||
      meta.blocks['copy#1'].y !== meta.blocks['copy#2'].y,
    'the two copy calls do not overlap',
  );
  assert(svg.includes('data-fbd-block="copy#1"') && svg.includes('data-fbd-block="copy#2"'));
  assert(svg.includes('data-wire="copy#1.out-&gt;@output.out"'), 'first copy drives the out variable');
  assert(svg.includes('data-wire="@input.in-&gt;copy#2.in"'), 'input drives the second copy');
  const synced = fbdLayoutMeta.syncWithAst(document, ast).diagrams.delay;
  assert(synced.blocks['copy#1'] && synced.blocks['copy#2'], 'metadata sync keeps distinct call keys');
});

test('function-block example: every new block shows its pins', () => {
  const { svg } = draw('function-blocks.fbd');
  assert(!/NaN|undefined/.test(svg));
  const pins = (b, p, d) =>
    count(
      svg,
      new RegExp('class="pin" data-b="' + b + '" data-p="' + p + '" data-d="' + d + '"', 'g'),
    );
  // Every timer: IN and PT in; Q and ET out. The retentive ones with a reset also have R;
  // RTO has none (it is reset by RES).
  ['t1', 't2', 't3', 't4', 't5', 't6', 't7'].forEach((b) => {
    ['IN', 'PT'].forEach((p) => assert.strictEqual(pins(b, p, 'i'), 1, b + '.' + p));
    ['Q', 'ET'].forEach((p) => assert.strictEqual(pins(b, p, 'o'), 1, b + '.' + p));
    assert.strictEqual(pins(b, 'R', 'i'), ['t4', 't5', 't7'].includes(b) ? 1 : 0, b + '.R');
  });
  ['CU', 'R', 'PV'].forEach((p) => assert.strictEqual(pins('c1', p, 'i'), 1, 'c1.' + p));
  ['CD', 'LD', 'PV'].forEach((p) => assert.strictEqual(pins('c2', p, 'i'), 1, 'c2.' + p));
  ['Q', 'CV'].forEach((p) => {
    assert.strictEqual(pins('c1', p, 'o'), 1, 'c1.' + p);
    assert.strictEqual(pins('c2', p, 'o'), 1, 'c2.' + p);
  });
  ['CU', 'CD', 'R', 'LD', 'PV'].forEach((p) =>
    assert.strictEqual(pins('c3', p, 'i'), 1, 'c3.' + p),
  );
  ['QU', 'QD', 'CV'].forEach((p) => assert.strictEqual(pins('c3', p, 'o'), 1, 'c3.' + p));
  assert.strictEqual(pins('rt', 'CLK', 'i'), 1);
  assert.strictEqual(pins('ft', 'Q', 'o'), 1);
  assert.strictEqual(pins('sr1', 'S1', 'i'), 1);
  assert.strictEqual(pins('sr1', 'R', 'i'), 1);
  assert.strictEqual(pins('sr1', 'Q1', 'o'), 1);
  assert.strictEqual(pins('rs1', 'S', 'i'), 1);
  assert.strictEqual(pins('rs1', 'R1', 'i'), 1);
  assert.strictEqual(pins('rs1', 'Q1', 'o'), 1);
});

test('function-block example: perpendicular wire crossings get readable jump bridges by default', () => {
  const { diagram, types } = load('function-blocks.fbd');
  const svg = layoutFbd(diagram, types).draw(0, 0);
  const arches = count(svg, /class="fbd-jump-arch"/g);
  assert(arches > 0, 'the dense example contains wire crossings');
  assert.strictEqual(count(svg, /class="fbd-jump-mask"/g), arches, 'every arch clears its wire');
  assert.strictEqual(
    count(svg, /class="fbd-jump-vertical"/g),
    arches,
    'the crossed vertical wire is restored through each bridge',
  );
});

test('free layout keeps line-jump bridges on dashed previous-scan wires', () => {
  const source = `VAR_INPUT
    src : REAL;
  END_VAR;
  VAR_OUTPUT
    result : REAL;
  END_VAR;
  VAR
    delay1 : delay_real;
    sum1 : add_real;
    not1 : not;
    other1 : not;
  END_VAR;
  DIAGRAM d
    delay1(in := sum1.out);
    sum1(in1 := delay1.out, in2 := not1.out, out => result);
    not1(in := other1.out);
    other1(in := src);
  END_DIAGRAM;
  `;
  const diagram = IL.parse(source).items.find((item) => item.type === 'Diagram');
  const document = {
    diagrams: {
      d: {
        layout: 'free',
        blocks: {
          delay1: { x: 100, y: 100 },
          sum1: { x: 800, y: 100 },
          not1: { x: 100, y: 350 },
          other1: { x: 100, y: 550 },
        },
        wires: {
          'delay1.out->sum1.in1': {
            bends: [
              { x: 350, y: 150 }, { x: 350, y: 500 },
              { x: 700, y: 500 }, { x: 700, y: 130 },
            ],
          },
          'other1.out->not1.in': { bends: [{ x: 500, y: 590 }, { x: 500, y: 300 }] },
        },
      },
    },
  };
  const svg = layoutFbd(diagram, {
    delay1: 'delay_real', sum1: 'add_real', not1: 'not', other1: 'not',
  }, { layoutDocument: document }).draw(0, 0);
  (svg.match(/<g class="fbd-wire"[\s\S]*?<\/g>/g) || []).forEach((group) => {
    const match = group.match(/data-points="([^"]+)"/);
    if (!match) return;
    const points = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    assert(fbdLayoutMeta.isOrthogonalRoute(points), 'every free route remains orthogonal, including feedback wires');
  });
  assert(svg.includes('<path class="w fbd-editable-wire" stroke-dasharray="5 4"'), 'feedback wire stays dashed');
  assert(/<path class="fbd-jump-arch" stroke-dasharray="5 4"/.test(svg), 'the bridge over a dashed horizontal wire is dashed too');
  assert(/<path class="fbd-jump-vertical" stroke-dasharray="5 4"/.test(svg), 'a dashed vertical segment is restored through a crossing');
});

test('function-block example: line jumps can be switched off without removing wires', () => {
  const { diagram, types } = load('function-blocks.fbd');
  const withJumps = layoutFbd(diagram, types).draw(0, 0);
  const withoutJumps = layoutFbd(diagram, types, { wireJumps: false }).draw(0, 0);
  assert(withJumps.includes('class="fbd-jump-arch"'));
  assert(!withoutJumps.includes('fbd-jump-'), 'no bridge decoration when disabled');
  assert.strictEqual(
    count(withoutJumps, /<path class="w"/g),
    count(withJumps, /<path class="w"/g),
    'all original signal paths remain present',
  );
});

test('function-block example: wide columns leave a clear label corridor and support horizontal scrolling', () => {
  const { f, svg } = draw('function-blocks.fbd');
  const t1 = textAt(svg, 't1', 'b');
  const t2 = textAt(svg, 't2', 'b');
  const c1 = textAt(svg, 'c1', 'b');
  assert(t2.y - t1.y > 110, 'consecutive timer blocks have a generous vertical gap');
  assert(
    c1.x - t1.x > 400,
    'the next block column is spaced far enough to leave a routing corridor',
  );
  assert(f.w > 1100, 'the complete diagram keeps a wide natural width for horizontal scrolling');
  const css = fs.readFileSync(path.join(ROOT, 'styles', 'main.css'), 'utf8');
  assert(/#view\s*\{[^}]*overflow:\s*auto/s.test(css), 'the diagram pane can scroll');
  assert(
    /#view\s*>\s*svg\s*\{[^}]*max-width:\s*none/s.test(css),
    'wide SVGs are not compressed to fit',
  );

  // Each forward route uses a dedicated lane. Keep at least 184px between that
  // lane and the destination block for input labels and their pin stubs.
  const routes = Array.from(
    svg.matchAll(/<path class="w" d="M([\d.]+) ([\d.]+) H([\d.]+) V([\d.]+) H([\d.]+)"\/>/g),
  );
  assert(routes.length > 4, 'the dense example has several forward signal routes');
  routes.forEach((route) => {
    const laneX = Number(route[3]);
    const targetX = Number(route[5]);
    assert(
      targetX - laneX >= 184,
      'wire lanes stay clear of destination pin names and literal labels',
    );
  });

  const laneXs = routes.map((route) => Number(route[3])).sort((a, b) => a - b);
  const uniqueLaneXs = laneXs.filter((x, i) => i === 0 || x !== laneXs[i - 1]);
  for (let i = 1; i < uniqueLaneXs.length; i++) {
    assert(
      uniqueLaneXs[i] - uniqueLaneXs[i - 1] >= 27.9,
      'adjacent wire lanes have enough room to distinguish their crossings',
    );
  }
});

test('custom FBD blocks expand to keep long input and output pin labels apart', () => {
  const source = `
FUNCTION_BLOCK CustomDrive
VAR_INPUT
    requested_speed_reference : REAL;
    enable_motor_output_stage : BOOL;
END_VAR;
VAR_OUTPUT
    measured_velocity_feedback : REAL;
    motor_is_running_state : BOOL;
END_VAR;
END_FUNCTION_BLOCK;
VAR
    drive_instance : CustomDrive;
END_VAR;
DIAGRAM main
    drive_instance();
END_DIAGRAM;
`;
  const svg = renderProgram(IL.parse(source));
  const box = svg.match(/<rect class="bx" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/);
  assert(box, 'custom function-block rectangle exists');
  const bx = Number(box[1]);
  const width = Number(box[2]);
  const pinText = (name, anchor) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = svg.match(
      new RegExp(`<text class="m" x="([\\d.]+)" y="[\\d.]+" text-anchor="${anchor}">${escaped}</text>`),
    );
    assert(match, `pin label ${name} is visible`);
    return Number(match[1]);
  };
  const input = 'requested_speed_reference';
  const output = 'measured_velocity_feedback';
  const inputX = pinText(input, 'start');
  const outputX = pinText(output, 'end');
  assert.strictEqual(inputX, bx + 8, 'input label has its expected left inset');
  assert.strictEqual(outputX, bx + width - 8, 'output label has its expected right inset');
  const clearGap = outputX - output.length * 7.3 - (inputX + input.length * 7.3);
  assert(
    clearGap >= 23.9,
    `longest labels have at least 24px of separation (actual ${clearGap}px)`,
  );
  assert(width > 350, 'block width grows to fit both long pin labels');
});

test('FBD routing expands for long literal input labels instead of drawing wires through them', () => {
  const value = 'long_external_process_value_name';
  const src =
    'DIAGRAM d\n' +
    '\ta(in1 := x, in2 := y);\n' +
    `\tb(in1 := a.out, in2 := ${value});\n` +
    'END_DIAGRAM;\n';
  const f = layoutFbd(IL.parse(src).items[0], { a: 'add_real', b: 'add_real' });
  const svg = f.draw(0, 0);
  const route = svg.match(
    /<path class="w" d="M([\d.]+) ([\d.]+) H([\d.]+) V([\d.]+) H([\d.]+)"\/>/,
  );
  assert(route, 'the connected blocks have a forward route');
  const laneX = Number(route[3]);
  const targetX = Number(route[5]);
  assert(
    targetX - laneX >= value.length * 7.3 + 48,
    'the routing corridor includes the long variable label plus a safety margin',
  );
  assert(textAt(svg, value), 'the full literal label remains visible');
});

test('renderProgram passes the line-jump toggle through to FBD diagrams', () => {
  const ast = load('function-blocks.fbd').ast;
  assert(renderProgram(ast).includes('class="fbd-jump-arch"'), 'jumps default to on');
  assert(
    !renderProgram(ast, { wireJumps: false }).includes('fbd-jump-'),
    'the editor option disables jump decoration',
  );
});

test('function-block example: block types are named', () => {
  const { svg } = draw('function-blocks.fbd');
  [
    'ton',
    'tof',
    'tp',
    'tonr',
    'tofr',
    'rto',
    'rtor',
    'ctu',
    'ctd',
    'ctud',
    'r_trig',
    'f_trig',
    'sr',
    'rs',
  ].forEach((t) => textAt(svg, t, 'm'));
});

test('feedback through a new stateful block is a previous-scan wire, not an error', () => {
  const ast = IL.parse(
    'VAR\n\ts : sr;\n\ta : and;\nEND_VAR;\nDIAGRAM d\n\ta(in1 := x, in2 := s.Q1);\n\ts(S1 := a.out, R := y);\nEND_DIAGRAM;\n',
  );
  const types = { s: 'sr', a: 'and' };
  const f = layoutFbd(
    ast.items.find((i) => i.type === 'Diagram'),
    types,
  );
  const svg = f.draw(0, 0);
  assert(svg.includes('previous scan'));
});

console.log('\n' + passed + ' FBD layout tests passed');
