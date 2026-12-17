'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const holon = require('../../js/render/holon.js');
const hdLayout = require('../../js/render/hd-layout.js');
const { renderProgram } = require('../../js/render/program.js');
const programFile = require('../../js/program-file.js');
const { createIndex: createStIndex } = require('../../js/st-index.js');
const { createIndex: createTypeIndex } = require('../../js/type-index.js');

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
const example = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'examples', f), 'utf8');
const node = (f) => IL.parse(example(f)).items[0];
const count = (text, re) => (text.match(re) || []).length;

const basic = node('holon-basic.hd');
const composite = node('holon-composite.hd');
const service = node('holon-service.hd');

test('a BASIC block has one selectable row per event and variable', () => {
  const r = holon.renderHolon(basic, {});
  // 3 + 3 events and 2 + 1 variables, plus the 2 association lines of the CONNECTs (each is the
  // drawing of its CONNECT line). The ECC under the symbol has its own selectable parts.
  assert.strictEqual(count(r.out.split('>CHART<')[0], /data-line=/g), 11);
  assert.ok(r.w > 0 && r.h > 0);
});

test('names are shown with their type in a smaller font', () => {
  const r = holon.renderHolon(basic, {});
  assert.ok(/class="hd-small"[^>]*>: manage</.test(r.out));
  assert.ok(/class="hd-small"[^>]*>: uint</.test(r.out));
  assert.ok(r.out.includes('>initialization_event<'));
});

test('event pins and variable pins are drawn in different wire classes', () => {
  const r = holon.renderHolon(basic, {});
  assert.strictEqual(count(r.out, /class="hd-pin hd-event-wire"/g), 6);
  assert.strictEqual(count(r.out.split('>CHART<')[0], /class="hd-pin hd-data-wire"/g), 3);
});

test('holon pin circles are larger and algorithm pins have a generous hit target', () => {
  const r = holon.renderHolon(basic, {});
  assert.ok(/class="hd-pin hd-event-wire"[^>]*r="4\.2"/.test(r.out), 'block event pins are larger');
  assert.ok(/class="hd-pin hd-data-wire"[^>]*r="4\.2"/.test(r.out), 'block data pins are larger');
  const visible = count(r.out, /class="hd-pin hd-data-wire"[^>]*r="5\.2"/g);
  const hits = count(r.out, /class="hd-pin-hit"[^>]*r="10"/g);
  assert.ok(visible > 0 && hits === visible, 'each algorithm/VAR/port pin has a 10px hit circle');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  assert.match(css, /svg \.hd-pin-hit\s*\{[^}]*fill:\s*transparent[^}]*pointer-events:\s*all/s);
});

test('a CONNECT from an event to variables is drawn as an association line with squares', () => {
  const r = holon.renderHolon(basic, {});
  // initialization_event -> position, speed (input side); configured_event -> run (output side)
  assert.strictEqual(count(r.out, /class="hd-with"/g), 2);
  assert.strictEqual(count(r.out, /class="hd-with-box"/g), 5);
  const m = holon.modelOf(basic);
  const assoc = holon.associations(m);
  const strip = (list) => list.map(({ event, vars }) => ({ event, vars }));
  assert.deepStrictEqual(
    { in: strip(assoc.in), out: strip(assoc.out) },
    {
      in: [{ event: 'initialization_event', vars: ['position', 'speed'] }],
      out: [{ event: 'configured_event', vars: ['run'] }],
    },
  );
  // every association remembers the source line(s) of its CONNECT, so it can be selected
  [...assoc.in, ...assoc.out].forEach((a) => assert.ok(a.lines.length >= 1 && a.lines.every((l) => l > 0)));
  assert.strictEqual(count(r.out, /class=\"hd-assoc\" data-line=\"\d+\" data-assoc-lines=/g), 2);
});


test('a BASIC block shows ALGORITHMS, VAR and PORTS with STRUCT-member CONNECT wires', () => {
  const index = createStIndex(IL.parse);
  ['set-idle-program.st', 'set-run-program.st'].forEach((file) => {
    const wrapped = example(file);
    const unwrapped = programFile.unwrap(wrapped);
    index.update(file, unwrapped.body, unwrapped.name);
  });
  const typeIndex = createTypeIndex(IL.parse);
  const typeText = example('example-type.decl');
  assert(typeIndex.update('example-type.decl', typeText).names.includes('some_struct_type'));
  const r = holon.renderHolon(basic, {
    resolveProgram: (name) => index.resolve(name),
    resolveType: (name) => typeIndex.resolve(name),
  });
  const algorithmsAt = r.out.indexOf('>ALGORITHMS</text>');
  const varAt = r.out.indexOf('>VAR</text>');
  const portsAt = r.out.indexOf('>PORTS</text>');
  assert.ok(
    algorithmsAt >= 0 && algorithmsAt < varAt && varAt < portsAt,
    'columns appear in ALGORITHMS, VAR, PORTS order',
  );
  assert.ok(
    r.out.includes('class=\"hd-algorithm-row-name\" x=\"22\"') &&
      r.out.includes('>struct_variable</text>'),
  );
  assert.ok(r.out.includes('>another_struct_variable</text>'));
  assert.ok(
    r.out.includes('class=\"hd-algorithm-row-type\"') &&
      r.out.includes('>some_struct_type</text>'),
  );
  assert.ok(
    r.out.includes('>↳ run</text>') &&
      r.out.includes('class=\"hd-algorithm-member-type\"') &&
      r.out.includes('>bool</text>'),
    'STRUCT members are indented and their types are secondary',
  );
  assert.ok(r.out.includes('set_idle'));
  assert.ok(r.out.includes('set_run'));
  const setIdleDeclaration = basic.body.find((item) => item.type === 'VarBlock' && item.kind === 'VAR').vars.find((v) => v.name === 'set_idle');
  assert.ok(
    r.out.includes(`<g data-line="${setIdleDeclaration.line}"><rect class="hd-algorithm-card hd-algorithm-block"`),
    'the set_idle algorithm card carries the source line used by diagram selection',
  );
  assert.ok(r.out.includes('>OUTPUT</text>'), 'the BASIC output direction is shown as a compact badge');
  assert.ok(r.out.includes('>IN_OUT</text>'), 'algorithm in-out directions are shown as compact badges');
  assert.ok(
    !r.out.includes('struct_variable : some_struct_type'),
    'the old inline name/type annotation is not repeated',
  );
  assert.ok(r.out.includes('data-pin="set_idle.struct_variable"'));
  assert.ok(r.out.includes('data-pin="set_idle.struct_variable.run"'));
  assert.ok(r.out.includes('data-pin="struct_variable.run"'));
  assert.ok(r.out.includes('data-pin="self.run"'));
  assert.ok(r.out.includes('data-from="struct_variable.run" data-to="self.run"'));
  assert.strictEqual(count(r.out, /class="hd-wire hd-data-wire hd-algorithm-wire-line"/g), 4);
  assert.ok(r.out.indexOf('>CHART</text>') < algorithmsAt);
  assert.ok(!/undefined|NaN/.test(r.out));
});

test('BASIC VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT declarations are all shown in PORTS', () => {
  const block = IL.parse(
    'BASIC ports_demo\n' +
    '\tVAR_INPUT\n\t\tinput_value : bool;\n\tEND_VAR;\n' +
    '\tVAR_OUTPUT\n\t\toutput_value : uint;\n\tEND_VAR;\n' +
    '\tVAR_IN_OUT\n\t\tshared_value : real;\n\tEND_VAR;\n' +
    '\tVAR\n\t\tlocal_value : bool;\n\tEND_VAR;\n' +
    'END_BASIC;\n',
  ).items[0];
  const model = holon.modelOf(block);
  assert.deepStrictEqual(model.ports.map((port) => [port.name, port.kind, port.direction]), [
    ['input_value', 'VAR_INPUT', 'input'],
    ['output_value', 'VAR_OUTPUT', 'output'],
    ['shared_value', 'VAR_IN_OUT', 'inout'],
  ]);
  const r = holon.renderHolon(block, {});
  assert.ok(r.out.includes('>input_value</text>') && r.out.includes('>INPUT</text>') && r.out.includes('>bool</text>'));
  assert.ok(
    r.out.includes('>output_value</text>') && r.out.includes('>OUTPUT</text>') && r.out.includes('>uint</text>'),
  );
  assert.ok(
    r.out.includes('>shared_value</text>') && r.out.includes('>IN_OUT</text>') && r.out.includes('>real</text>'),
  );
  assert.ok(r.out.includes('>ALGORITHMS</text>') && r.out.includes('>VAR</text>') && r.out.includes('>PORTS</text>'));
});

test('a SERVICE block is drawn as the same symbol, without associations', () => {
  const r = holon.renderHolon(service, {});
  assert.strictEqual(count(r.out, /class="hd-with"/g), 0);
  assert.strictEqual(count(r.out, /data-line=/g), 8);
});

test('rows grow with the number of pins and the symbol widens for long names', () => {
  const small = holon.renderHolon(IL.parse('SERVICE s\n\tEVENT_INPUT\n\t\ta : call;\n\tEND_EVENT;\nEND_SERVICE;\n').items[0], {});
  const big = holon.renderHolon(
    IL.parse('SERVICE s\n\tEVENT_INPUT\n\t\ta : call;\n\t\tb : call;\n\t\tc : call;\n\t\tthis_is_a_rather_long_event_name_indeed : call;\n\tEND_EVENT;\nEND_SERVICE;\n').items[0],
    {},
  );
  assert.ok(big.h > small.h);
  assert.ok(big.w > small.w);
});

test('a COMPOSITE draws its pins, an instance and one wire per connection', () => {
  const r = holon.renderHolon(composite, {});
  assert.strictEqual(count(r.out, /class="hd-border-pin/g), 4);
  assert.strictEqual(count(r.out, /data-instance="implementation"/g), 1);
  assert.strictEqual(count(r.out, /<polyline class="hd-wire /g), 4);
  assert.strictEqual(count(r.out, /class="hd-wire hd-event-wire(?: |")/g), 2);
  assert.strictEqual(count(r.out, /class="hd-wire hd-data-wire(?: |")/g), 2);
});

test('an unresolved instance shows the pins the wires use; a resolved one shows all pins', () => {
  const unresolved = holon.renderHolon(composite, {});
  assert.ok(unresolved.out.includes('hd-unresolved'));
  assert.ok(!unresolved.out.includes('client_request_event'));
  const resolved = holon.renderHolon(composite, { resolveBlock: (n) => (n === 'holon_basic' ? basic : null) });
  assert.ok(!resolved.out.includes('hd-unresolved'));
  assert.ok(resolved.out.includes('client_request_event'));
  assert.ok(resolved.h >= unresolved.h);
});

test('stored positions and outline size are used', () => {
  const doc = { format: hdLayout.FORMAT, version: 1, outline: { w: 900, h: 500 }, blocks: { implementation: { x: 300, y: 200 } } };
  const r = holon.renderHolon(composite, { layoutDocument: doc });
  assert.deepStrictEqual(r.positions.implementation, { x: 300, y: 200 });
  assert.strictEqual(r.outline.w, Math.max(900, Number(r.out.match(/data-min-w="(\d+)"/)[1])));
  assert.strictEqual(r.outline.h, 500);
  assert.ok(r.outline.w >= 900, 'the stored width is preserved unless content needs more room');
  assert.ok(r.out.includes(`data-outline-w="${r.outline.w}"`));
});

test('without a layout the outline grows to hold the instances', () => {
  const r = holon.renderHolon(composite, {});
  const p = r.positions.implementation;
  assert.ok(p.x > 0 && p.y > 0);
  assert.ok(p.x < r.outline.w && p.y < r.outline.h);
});

test('wired instances are placed in columns from left to right', () => {
  const src =
    'COMPOSITE c\n\tEVENT_INPUT\n\t\tgo : manage;\n\tEND_EVENT;\n\tEVENT_OUTPUT\n\t\tdone : manage;\n\tEND_EVENT;\n\tVAR\n\t\ta : blk;\n\t\tb : blk;\n\tEND_VAR;\n' +
    '\tCONNECT FROM self.go TO a.x;\n\tCONNECT FROM a.y TO b.x;\n\tCONNECT FROM b.y TO self.done;\nEND_COMPOSITE;\n';
  const r = holon.renderHolon(IL.parse(src).items[0], {});
  assert.ok(r.positions.b.x > r.positions.a.x);
});

test('a COMPOSITE persists manual orthogonal wire bends and exposes draggable route handles', () => {
  const doc = hdLayout.empty();
  const key = 'self.initialization_event->implementation.initialization_event';
  doc.wires[key] = { bends: [{ x: 80, y: 172 }, { x: 160, y: 172 }] };
  const r = holon.renderHolon(composite, { layoutDocument: doc });
  assert.ok(r.out.includes('120,200'), 'the saved bend is applied relative to the composite origin');
  assert.ok(r.out.includes('class="hd-route-handle '), 'movable segment handles are rendered');
  assert.ok(r.out.includes('class="hd-route-handle hd-event-route-handle"'), 'event-wire handles use their green variant');
  assert.ok(r.out.includes('class="hd-route-handle hd-data-route-handle"'), 'data-wire handles retain their own variant');
  assert.ok(r.out.includes('data-wire-kind="event"'), 'the event-wire handle group records its wire kind');
  assert.ok(/class="hd-wire-handles"[^>]*data-line="\d+"/.test(r.out), 'wire handles retain the source line for selection');
  assert.ok(r.out.indexOf('hd-route-handle') > r.out.indexOf('hd-jump-arch'), 'route handles are painted above crossing bridges');
});

test('a COMPOSITE draws a line-jump bridge for the default event/data crossing', () => {
  const withJumps = holon.renderHolon(composite, {});
  const withoutJumps = holon.renderHolon(composite, { wireJumps: false });
  assert.ok(
    withJumps.out.includes('d="M135 147 Q141 134.4 147 147"'),
    'the default left-side event/data crossing displays its bridge',
  );
  assert.ok(!withoutJumps.out.includes('hd-jump-arch'), 'the shared line-jumps toggle still disables bridges');
});

test('a COMPOSITE shows line-jump bridges at crossings and respects the shared toggle', () => {
  const doc = hdLayout.empty();
  doc.wires['self.initialization_event->implementation.initialization_event'] = {
    bends: [{ x: 80, y: 172 }, { x: 160, y: 172 }],
  };
  const withJumps = holon.renderHolon(composite, { layoutDocument: doc, wireJumps: true });
  const withoutJumps = holon.renderHolon(composite, { layoutDocument: doc, wireJumps: false });
  assert.ok(withJumps.out.includes('hd-jump-arch'), 'crossing routes display bridge arcs by default');
  assert.ok(!withoutJumps.out.includes('hd-jump-arch'), 'the line-jumps option disables the bridges');
});

test('selected BASIC algorithm cards have a visible highlight', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const cardRule = css.match(/svg\s+g\[data-line\]\.sel\s*>\s*\.hd-algorithm-block\s*\{([^}]*)\}/);
  assert.ok(cardRule, 'selected source-line groups highlight the algorithm card');
  assert.match(cardRule[1], /fill:\s*var\(--accent\)/, 'the card uses the editor accent');
  assert.match(cardRule[1], /fill-opacity:\s*0\.12/, 'the card keeps its contents readable');
  assert.match(cardRule[1], /stroke:\s*var\(--accent\)/, 'the card outline is visibly accented');
  const titleRule = css.match(/svg\s+g\[data-line\]\.sel\s*>\s*\.hd-algorithm-name\s*\{([^}]*)\}/);
  assert.ok(titleRule, 'the selected algorithm title is accented too');
  assert.match(titleRule[1], /fill:\s*var\(--accent\)/);
});

test('selected BASIC VAR and PORT cards have visible highlights', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const rule = css.match(/svg\s+g\[data-line\]\.sel\s*>\s*\.hd-algorithm-var,\s*svg\s+g\[data-line\]\.sel\s*>\s*\.hd-algorithm-port-card\s*\{([^}]*)\}/);
  assert.ok(rule, 'selected VAR and PORT source-line groups have a shared highlight rule');
  assert.match(rule[1], /fill:\s*var\(--accent\)/);
  assert.match(rule[1], /stroke:\s*var\(--accent\)/);
  assert.match(rule[1], /fill-opacity:\s*0\.12/);
});

test('selected composite Holon event wires use a bright green highlight', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const rule = css.match(/svg\s+\.hd-wire-group\.selected\s+\.hd-wire\.hd-event-wire\s*\{([^}]*)\}/);
  assert.ok(rule, 'event wires have a dedicated selected-state styling rule');
  assert.match(rule[1], /stroke:\s*#8ef5b2/i, 'selected event wires use a light luminous green');
  assert.match(rule[1], /stroke-width:\s*3\.6/, 'the selected line remains thicker than an ordinary wire');
  assert.match(rule[1], /filter:\s*drop-shadow\(0 0 3px #70f3a0\)/i, 'the green glow makes selection visible at crossings');
});

test('selected composite Holon data wires retain the editor accent highlight', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const rule = css.match(/svg\s+\.hd-wire-group\.selected\s+\.hd-wire\s*\{([^}]*)\}/);
  assert.ok(rule, 'the shared selected wire styling rule remains available for data wires');
  assert.match(rule[1], /stroke:\s*var\(--accent\)/, 'data wire selection retains the existing blue accent');
  assert.match(rule[1], /stroke-width:\s*3\.6/, 'data-wire selection keeps the stronger line weight');
  assert.match(rule[1], /filter:\s*drop-shadow\(/, 'data-wire selection keeps its subtle glow');
});

test('composite Holon event-wire route handles use the same luminous green as event-wire selection', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const rule = css.match(/svg\s+\.hd-route-handle\.hd-event-route-handle\s*\{([^}]*)\}/);
  assert.ok(rule, 'event-wire route handles have a dedicated style');
  assert.match(rule[1], /stroke:\s*#8ef5b2/i, 'event handles use the luminous green outline');
  assert.doesNotMatch(rule[1], /drop-shadow/i, 'event handles have no glow');
  const hoverRule = css.match(/svg\s+\.hd-route-handle\.hd-event-route-handle:hover\s*\{([^}]*)\}/);
  assert.ok(hoverRule, 'event handles have a hover state');
  assert.match(hoverRule[1], /fill:\s*#8ef5b2/i, 'hovering an event handle fills it with luminous green');
  assert.doesNotMatch(hoverRule[1], /drop-shadow/i, 'hovering an event handle adds no glow');
});

test('a feedback wire between instances is still drawn', () => {
  const src =
    'COMPOSITE c\n\tVAR\n\t\ta : blk;\n\t\tb : blk;\n\tEND_VAR;\n\tCONNECT FROM a.y TO b.x;\n\tCONNECT FROM b.y TO a.x;\nEND_COMPOSITE;\n';
  const r = holon.renderHolon(IL.parse(src).items[0], {});
  assert.strictEqual(count(r.out, /<polyline class="hd-wire /g), 2);
});

test('the program view draws holon blocks with a label that selects the block', () => {
  [basic, composite, service].forEach((n) => {
    const svg = renderProgram({ type: 'Program', items: [n] }, {});
    const label = { BasicBlock: 'BASIC', CompositeBlock: 'COMPOSITE', ServiceBlock: 'SERVICE' }[n.type] + ' ' + n.name;
    assert.ok(svg.includes('>' + label + '<'));
    assert.ok(svg.includes(`data-line="${n.line}"`));
  });
});

test('the drawing has no stray undefined or NaN values', () => {
  [basic, composite, service].forEach((n) => {
    const svg = renderProgram({ type: 'Program', items: [n] }, {});
    assert.ok(!/undefined|NaN/.test(svg));
  });
});

// ---- the ECC

const ecc = require('../../js/render/ecc.js');
const chartOf = (n) => n.body.find((i) => i.type === 'Chart');
const eccSrc = (steps) => IL.parse('BASIC b\n\tEVENT_OUTPUT\n\t\tev : call;\n\tEND_EVENT;\n\tVAR\n\t\talg : p;\n\tEND_VAR;\n\tCHART\n' + steps + '\tEND_CHART;\nEND_BASIC;\n').items[0];

test('the ECC is drawn under the symbol with a state and a transition for each in the source', () => {
  const r = holon.renderHolon(basic, {});
  assert.ok(r.out.includes('>CHART<'));
  const e = ecc.renderEcc(chartOf(basic));
  assert.strictEqual(count(e.out, /class="hd-ecc-state"/g), 2);
  assert.strictEqual(count(e.out, /class="hd-ecc-t"/g), 2);
  assert.ok(e.out.includes('client_request_event AND speed'));
  assert.ok(e.w > 0 && e.h > 0);
});

test('the initial state has a double border and a state shows its algorithm and output events', () => {
  const e = ecc.renderEcc(chartOf(basic));
  assert.strictEqual(count(e.out, /class="hd-ecc-initial"/g), 1);
  assert.ok(e.out.includes('>set_idle<'));
  assert.ok(e.out.includes('\u2192 configured_event'));
  assert.deepStrictEqual(
    ecc.actionLines(chartOf(basic).body[0]).map((l) => l.text),
    ['set_idle', '\u2192 configured_event'],
  );
});

test('ECC states share one size so a return arrow meets the initial outline', () => {
  const n = eccSrc(
    '\t\tINITIAL STEP idle\n' +
      '\t\t\tTRANSITION TO active WHEN start;\n' +
      '\t\tEND_STEP;\n' +
      '\t\tSTEP active\n' +
      '\t\t\tACTION run_algorithm\n' +
      '\t\t\t\tFOR ev;\n' +
      '\t\t\tEND_ACTION;\n' +
      '\t\t\tTRANSITION TO idle WHEN stop;\n' +
      '\t\tEND_STEP;\n',
  );
  const chart = chartOf(n);
  const rendered = ecc.renderEcc(chart);
  const stateRects = [
    ...rendered.out.matchAll(
      /<rect class="hd-ecc-state" x="[\d.-]+" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)" rx="14"\/>/g,
    ),
  ];
  assert.strictEqual(stateRects.length, 2);
  assert.strictEqual(stateRects[0][2], stateRects[1][2], 'all states use the common width');
  assert.strictEqual(stateRects[0][3], stateRects[1][3], 'all states use the common row height');
  const initialRect = rendered.out.match(
    /<rect class="hd-ecc-initial" x="[\d.-]+" y="([\d.-]+)" width="[\d.-]+" height="([\d.-]+)" rx="11"\/>/,
  );
  assert.ok(initialRect, 'the initial state retains its inner border');
  const bottom = Number(stateRects[0][1]) + Number(stateRects[0][3]);
  assert.strictEqual(Number(initialRect[1]) + Number(initialRect[2]), bottom - 4);

  // The backward transition's up-arrow tip lands on the shared state-row baseline.
  const returnLine = chart.body
    .find((step) => step.name === 'active')
    .body.find((node) => node.type === 'Transition');
  assert.ok(returnLine);
  const group = rendered.out.match(new RegExp(`<g data-line="${returnLine.line}">([\\s\\S]*?)<\\/g>`));
  assert.ok(group, 'the return transition has its own selectable group');
  const arrow = group[1].match(/<polygon class="arrowhead" points="[\d.-]+,([\d.-]+)/);
  assert.ok(arrow, 'the backward transition has an arrowhead');
  assert.strictEqual(Number(arrow[1]), bottom, 'the return arrow meets the initial state bottom outline');
});

test('states and transitions select their source line', () => {
  const e = ecc.renderEcc(chartOf(basic));
  chartOf(basic).body.forEach((st) => {
    assert.ok(e.out.includes(`data-line="${st.line}"`));
    st.body.filter((x) => x.type === 'Transition').forEach((t) => assert.ok(e.out.includes(`data-line="${t.line}"`)));
  });
});

test('back arcs, forward skips and loops are all drawn, with distinct arrowheads', () => {
  const n = eccSrc(
    '\t\tINITIAL STEP a\n\t\t\tTRANSITION TO b WHEN t1;\n\t\t\tTRANSITION TO c WHEN t2;\n\t\t\tTRANSITION TO a WHEN t3;\n\t\tEND_STEP;\n' +
      '\t\tSTEP b\n\t\t\tTRANSITION TO a WHEN t4;\n\t\tEND_STEP;\n' +
      '\t\tSTEP c\n\t\t\tTRANSITION TO a WHEN t5;\n\t\t\tTRANSITION TO a WHEN t6;\n\t\tEND_STEP;\n',
  );
  const e = ecc.renderEcc(chartOf(n));
  assert.strictEqual(count(e.out, /class="hd-ecc-t"/g), 6);
  assert.strictEqual(count(e.out, /class="arrowhead"/g), 6);
  const heads = e.out.match(/class="arrowhead" points="([^"]*)"/g);
  assert.strictEqual(new Set(heads).size, 6);
});

test('a transition to an unknown step is skipped and an empty chart draws nothing', () => {
  const n = eccSrc('\t\tINITIAL STEP a\n\t\t\tTRANSITION TO nowhere WHEN t1;\n\t\tEND_STEP;\n');
  assert.strictEqual(count(ecc.renderEcc(chartOf(n)).out, /class="hd-ecc-t"/g), 0);
  assert.deepStrictEqual(ecc.renderEcc({ body: [] }), { out: '', w: 0, h: 0 });
});

test('a composite and a service block have no ECC section', () => {
  assert.ok(!holon.renderHolon(composite, {}).out.includes('>CHART<'));
  assert.ok(!holon.renderHolon(service, {}).out.includes('>CHART<'));
});

// ---- the layout document

test('layout: normalize is tolerant and never throws', () => {
  assert.deepStrictEqual(hdLayout.normalize(null).document, hdLayout.empty());
  assert.ok(hdLayout.normalize('{ not json').notice);
  assert.ok(hdLayout.normalize({ format: 'other' }).notice);
  assert.ok(hdLayout.normalize({ format: hdLayout.FORMAT, version: 99 }).notice);
  const d = hdLayout.normalize({
    format: hdLayout.FORMAT, version: 1, extra: 1,
    outline: { w: 10, h: 10 },
    blocks: { a: { x: 1.4, y: 2.6 }, bad: { x: 'q' }, worse: 3 },
  }).document;
  assert.deepStrictEqual(d.blocks, { a: { x: 1, y: 3 } });
  assert.deepStrictEqual(d.outline, hdLayout.MIN_OUTLINE);
  assert.strictEqual(d.version, 2, 'version 1 sidecars are upgraded in memory');
  assert.deepStrictEqual(d.wires, {});
});

test('layout: serialize sorts instances and routes and round-trips', () => {
  const doc = {
    format: hdLayout.FORMAT, version: 2, outline: { w: 500, h: 300 },
    blocks: { z: { x: 1, y: 2 }, a: { x: 3, y: 4 } },
    wires: { 'z.out->a.in': { bends: [{ x: 40, y: 50 }] }, 'a.out->z.in': { bends: [{ x: 20, y: 30 }] } },
  };
  const text = hdLayout.serialize(doc);
  assert.ok(text.indexOf('"a"') < text.indexOf('"z"'));
  assert.ok(text.indexOf('"a.out->z.in"') < text.indexOf('"z.out->a.in"'));
  assert.deepStrictEqual(hdLayout.normalize(text).document, hdLayout.normalize(doc).document);
  assert.ok(text.endsWith('\n'));
});

test('layout: prune drops removed instances, rename moves an entry, sidecar name follows the file', () => {
  const doc = {
    format: hdLayout.FORMAT, version: 2, outline: null,
    blocks: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } },
    wires: { 'a.out->b.in': { bends: [{ x: 10, y: 20 }] }, 'b.out->a.in': { bends: [{ x: 30, y: 40 }] } },
  };
  assert.deepStrictEqual(Object.keys(hdLayout.prune(doc, ['a'], ['a.out->b.in']).blocks), ['a']);
  assert.deepStrictEqual(Object.keys(hdLayout.prune(doc, ['a'], ['a.out->b.in']).wires), ['a.out->b.in']);
  const renamed = hdLayout.renameInstance(doc, 'a', 'c');
  assert.deepStrictEqual(Object.keys(renamed.blocks).sort(), ['b', 'c']);
  assert.ok(renamed.wires['c.out->b.in']);
  assert.ok(renamed.wires['b.out->c.in']);
  const routes = hdLayout.normalize({ format: hdLayout.FORMAT, version: 2, wires: { 'a.out->b.in': { bends: [{ x: 1, y: 2 }] } } }).document;
  assert.ok(hdLayout.renameInstance(routes, 'a', 'c').wires['c.out->b.in']);
  assert.strictEqual(hdLayout.sidecarName('motor.hd'), 'motor.json');
  assert.strictEqual(hdLayout.sidecarName('Motor.HD'), 'Motor.json');
});

console.log(passed + ' holon render tests passed');

test('the FOR line of every SFC action target is remembered, without becoming AST content', () => {
  const IL2 = require('../../js/il.js');
  const ast = IL2.parse(
    'CHART c\n\tINITIAL STEP s\n\t\tACTION NOW\n\t\t\tFOR a;\n\t\t\tFOR b := 1;\n\t\tEND_ACTION;\n\tEND_STEP;\nEND_CHART;\n',
  );
  const action = ast.items[0].body[0].body[0];
  assert.deepStrictEqual(action.targets.map((t) => t.line), [4, 5]);
  assert.ok(!Object.keys(action.targets[0]).includes('line'), 'line is not enumerable');
});

test('every top-level block is wrapped by a frame that the editor can light up', () => {
  const program = require('../../js/render/program.js');
  const IL2 = require('../../js/il.js');
  const ast = IL2.parse(
    'VAR\n\tx : bool;\nEND_VAR;\nRUNG r\n\tXIC x;\nEND_RUNG;\nCHART c\n\tINITIAL STEP s\n\tEND_STEP;\nEND_CHART;\nDIAGRAM d\nEND_DIAGRAM;\nLOOP l\n\tx := TRUE;\nEND_LOOP;\n',
  );
  const out = program.renderProgram(ast, {});
  ast.items
    .filter((i) => ['Rung', 'Chart', 'Diagram', 'Loop'].includes(i.type))
    .forEach((i) =>
      assert.ok(out.includes(`class="bframe" data-block-line="${i.line}"`), `${i.type} ${i.name} has a frame`),
    );
});
