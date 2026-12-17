'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const V = require('../../js/validation/holon.js');
const B = require('../../js/hd-bundles.js');
const L = require('../../js/render/hd-layout.js');
const H = require('../../js/render/holon.js');
const F = require('../../js/render/fbd-layout.js');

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
const dir = path.join(__dirname, '..', '..', 'examples');
const ex = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const blocks = {};
['holon-basic.hd', 'adapter-bundle.hd'].forEach((f) => {
  const b = IL.parse(ex(f)).items[0];
  blocks[b.name] = b;
});
const resolve = (n) => blocks[n] || null;
const A = 'holon_basic_1';
const C = 'holon_basic_2';
const composite = () => IL.parse(ex('adapter-bundle.hd')).items[0];
const count = (s, re) => (s.match(re) || []).length;

test('the example is plain source: no new syntax, valid, canonical', () => {
  assert.strictEqual(IL.print(IL.parse(ex('adapter-bundle.hd')), { sortConnects: true }), ex('adapter-bundle.hd'));
  assert.deepStrictEqual(V.validateHolon(blocks.adapter_bundle, { resolve }), []);
});

test('create bundles every wire between two blocks, in both directions', () => {
  const r = B.create(L.empty(), composite(), A, C);
  assert.strictEqual(r.count, 4);
  assert.deepStrictEqual(r.layout.bundles[0].a, A);
  assert.strictEqual(r.layout.bundles[0].expanded, false);
  assert.match(B.create(r.layout, composite(), A, C).error, /already bundled/);
  assert.match(B.create(L.empty(), composite(), A, A).error, /two different/);
  assert.match(B.create(L.empty(), composite(), A, 'nope').error, /two block instances/);
  const none = IL.parse(
    'COMPOSITE c\n\tVAR\n\t\tx : holon_basic;\n\t\ty : holon_basic;\n\tEND_VAR;\nEND_COMPOSITE;\n',
  ).items[0];
  assert.match(B.create(L.empty(), none, 'x', 'y').error, /no connection/);
});

test('wires added later join the bundle of the same two blocks', () => {
  const block = composite();
  const first = B.create(L.empty(), block, A, C).layout;
  block.body.push({ type: 'Connect', from: `${A}.client_confirmed_event`, to: [`${C}.client_request_event`] });
  const again = B.create(first, block, C, A);
  assert.strictEqual(again.count, 1);
  assert.strictEqual(again.layout.bundles.length, 1);
  assert.strictEqual(again.layout.bundles[0].a, A, 'the plug stays on the first block');
});

test('live() drops wires that no longer exist, and bundles without wires', () => {
  const block = composite();
  const layout = B.create(L.empty(), block, A, C).layout;
  block.body = block.body.filter((i) => !(i.type === 'Connect' && i.from === `${A}.configured_event`));
  assert.strictEqual(B.live(layout, block)[0].wires.length, 3);
  block.body = block.body.filter((i) => i.type !== 'Connect');
  assert.deepStrictEqual(B.live(layout, block), []);
});

test('remove and setExpanded', () => {
  const layout = B.create(L.empty(), composite(), A, C).layout;
  assert.strictEqual(B.setExpanded(layout, 0, true).layout.bundles[0].expanded, true);
  assert.deepStrictEqual(B.remove(layout, 0).layout.bundles, []);
  assert.ok(B.remove(layout, 3).error);
  assert.strictEqual(B.bundleOfWire(layout, `${A}.configured_event->${C}.initialization_event`), 0);
  assert.strictEqual(B.bundleOfWire(layout, 'x->y'), -1);
});

test('bundles live in the layout sidecar, are written only when set, and follow renames', () => {
  assert.ok(!L.serialize(L.empty()).includes('bundles'));
  const layout = B.create(L.empty(), composite(), A, C).layout;
  layout.wires[`${A}.adapter->${C}.adapter`] = { bends: [{ x: 5, y: 6 }] };
  const back = L.normalize(L.serialize(layout)).document;
  assert.strictEqual(back.bundles[0].wires.length, 4);
  const renamed = L.renameInstance(back, A, 'first');
  assert.deepStrictEqual(
    [renamed.bundles[0].a, renamed.bundles[0].wires[0].startsWith('first.')],
    ['first', true],
  );
  assert.ok(renamed.wires['first.adapter->' + C + '.adapter']);
  const live = back.bundles[0].wires.slice(0, 2);
  const pruned = L.prune(back, [A, C], live);
  assert.strictEqual(pruned.bundles[0].wires.length, 2);
  assert.ok(
    pruned.wires[`${A}.adapter->${C}.adapter`],
    'the route of a live bundle survives pruning',
  );
  assert.deepStrictEqual(L.prune(back, [A], live).bundles, []);
  assert.deepStrictEqual(
    L.normalize({
      format: L.FORMAT,
      version: 2,
      bundles: [{ a: 'x', b: 'x', wires: ['a->b'] }, { a: 'x', b: 'y', wires: [] }, 7],
    }).document.bundles,
    [],
  );
});

test('collapsed: one orange wire, plug and socket, the bundled pins are hidden', () => {
  const layout = B.create(L.empty(), composite(), A, C).layout;
  const r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: layout });
  assert.strictEqual(
    count(r.out, /<polyline class="hd-wire hd-adapter-wire hd-editable-wire"/g),
    1,
  );
  assert.strictEqual(count(r.out, /<polyline class="hd-wire hd-(?:event|data)-wire/g), 0);
  assert.strictEqual(count(r.out, /class="hd-adapter-glyph hd-plug"/g), 1);
  assert.strictEqual(count(r.out, /class="hd-adapter-glyph hd-socket"/g), 1);
  assert.ok(r.out.includes('data-bundle-size="4"'));
  assert.ok(r.out.includes('>Plug</text>') && r.out.includes('>Socket</text>'));
  assert.ok(!r.out.includes('4 signals'));
  assert.ok(!r.out.includes('plug \u2192') && !r.out.includes('socket \u2190'));
  assert.ok(!r.out.includes('hd-adapter-sep'), 'the adapter section has no dashed separator');
  assert.ok(
    !r.out.includes(`data-pin="${A}.initialization_event"`),
    'the input event only carries bundled wires, so it is hidden',
  );
  assert.ok(r.out.includes(`data-pin="${A}.position"`), 'position is not bundled and stays');
  assert.deepStrictEqual(r.bundles, [{ index: 0, a: A, b: C, size: 4, collapsed: true }]);
  assert.ok(
    r.out.includes('hd-route-handle hd-adapter-route-handle'),
    'the bundle wire has route handles',
  );
});

test('adapter-bundle blocks do not overlap and every collapsed/expanded wire stays inside the outer outline', () => {
  const layout = L.normalize(ex('adapter-bundle.json')).document;
  const render = (expand) => {
    const doc = JSON.parse(JSON.stringify(layout));
    doc.expandAdapters = expand;
    return H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: doc });
  };
  const check = (rendered, expectedWireCount) => {
    const composite = rendered.out.match(/<g class="hd-composite" ([^>]*)>/)[1];
    const attr = (name) => Number(composite.match(new RegExp(`data-${name}="(\\d+)"`))[1]);
    const bounds = {
      left: attr('origin-x'), top: attr('origin-y'),
      right: attr('origin-x') + attr('outline-w'),
      bottom: attr('origin-y') + attr('outline-h'),
    };
    const instances = [...rendered.out.matchAll(
      /<g class="hd-instance[^>]*data-instance="([^"]+)"[^>]*data-x="([^"]+)" data-y="([^"]+)" data-bw="([^"]+)" data-bh="([^"]+)"/g,
    )].map((m) => ({ name: m[1], x: +m[2], y: +m[3], w: +m[4], h: +m[5] }));
    assert.strictEqual(instances.length, 2);
    const [a, b] = instances;
    const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    assert.strictEqual(overlaps, false, 'the two example building blocks have separate footprints');
    const wires = [...rendered.out.matchAll(
      /<g class="hd-wire-group[^>]*data-wire="([^"]+)"[\s\S]*?<polyline class="hd-wire-hit" points="([^"]+)"/g,
    )];
    assert.strictEqual(wires.length, expectedWireCount);
    wires.forEach((wire) => {
      const points = wire[2].split(' ').map((point) => point.split(',').map(Number));
      points.forEach(([x, y]) => {
        assert.ok(x >= bounds.left && x <= bounds.right, `${wire[1]} remains inside the left/right outline`);
        assert.ok(y >= bounds.top && y <= bounds.bottom, `${wire[1]} remains inside the top/bottom outline`);
      });
    });
  };

  const collapsed = render(false);
  check(collapsed, 1);
  const expanded = render(true);
  check(expanded, 4);

  // Moving an editable lower feedback segment cannot push it through the bottom outline.
  const expandedRoot = expanded.out.match(/<g class="hd-composite" ([^>]*)>/)[1];
  const attr = (name) => Number(expandedRoot.match(new RegExp(`data-${name}="(\\d+)"`))[1]);
  const boundsBottom = attr('origin-y') + attr('outline-h');
  const dataWireKey = `${C}.run-&gt;${A}.speed`;
  const dataHandle = [...expanded.out.matchAll(/<g class="hd-wire-handles"([^>]*)>/g)].find((m) => m[1].includes(dataWireKey));
  assert.ok(dataHandle, 'the reverse data connection remains handle-editable');
  const handleAttr = (name) => dataHandle[1].match(new RegExp(`data-${name}="([^"]+)"`))[1].replace(/&quot;/g, '"');
  const dataPoints = JSON.parse(handleAttr('points'));
  const routeObstacles = JSON.parse(handleAttr('obstacles'));
  const moved = F.moveOrthogonalSegment(dataPoints, 2, 'y', 1000, routeObstacles);
  assert.ok(moved, 'the lower feedback segment can still be moved');
  assert.ok(moved[2].y <= boundsBottom - 4, 'the handle cannot move the wire outside the outline');

  // Saved bends are clamped to the interior instead of being allowed to escape the outline.
  const manual = JSON.parse(JSON.stringify(layout));
  manual.expandAdapters = true;
  manual.wires[`${C}.run->${A}.speed`] = {
    bends: [{ x: -1000, y: 100000 }, { x: 100000, y: 100000 }],
  };
  check(H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: manual }), 4);

  // A deliberately undersized saved outline must grow to enclose the automatic return route.
  const tiny = JSON.parse(JSON.stringify(layout));
  tiny.outline = { w: 300, h: 160 };
  tiny.expandAdapters = true;
  const grown = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: tiny });
  check(grown, 4);
  assert.ok(grown.outline.h > 160, 'the outline grows to contain the reverse data feedback corridor');
});

test('the expanded reverse event wire routes above both blocks and exposes movable handles', () => {
  const layout = L.normalize(ex('adapter-bundle.json')).document;
  layout.expandAdapters = true;
  const r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: layout });
  const key = `${C}.configured_event-&gt;${A}.initialization_event`;
  const handleGroup = Array.from(
    r.out.matchAll(/<g class="hd-wire-handles"([^>]*)>([\s\S]*?)<\/g>/g),
  ).find((match) => match[1].includes(`data-wire="${key}"`));
  assert.ok(handleGroup, 'the reverse event wire has an editable handle group');
  assert.ok(
    handleGroup[2].includes('hd-event-route-handle'),
    'its handles use the event-wire style',
  );
  assert.ok(
    (handleGroup[2].match(/class="hd-route-handle /g) || []).length > 0,
    'at least one movable segment handle is rendered',
  );

  const wireGroup = Array.from(
    r.out.matchAll(
      /<g class="hd-wire-group[^>]*data-wire="([^"]+)"[^>]*>[\s\S]*?<polyline class="hd-wire-hit" points="([^"]+)"/g,
    ),
  ).find((match) => match[1] === key);
  assert.ok(wireGroup, 'the reverse event wire is rendered');
  const points = wireGroup[2].split(' ').map((point) => point.split(',').map(Number));
  const allObstacles = JSON.parse(r.out.match(/data-obstacles="([^"]+)"/)[1].replace(/&quot;/g, '"'));
  const obstacles = allObstacles.filter((obstacle) => obstacle.kind === 'block');
  assert.strictEqual(
    allObstacles.filter((obstacle) => obstacle.kind === 'boundary').length,
    6,
    'wire handles are constrained by the four outline sides and the two neck shoulders',
  );
  const highestBlock = Math.min(...obstacles.map((obstacle) => obstacle.top));
  assert.ok(
    Math.min(...points.map((point) => point[1])) < highestBlock,
    'the event feedback segment runs above the highest block edge',
  );

  const dataKey = `${C}.run-&gt;${A}.speed`;
  const dataWire = Array.from(
    r.out.matchAll(
      /<g class="hd-wire-group[^>]*data-wire="([^"]+)"[^>]*>[\s\S]*?<polyline class="hd-wire-hit" points="([^"]+)"/g,
    ),
  ).find((match) => match[1] === dataKey);
  assert.ok(dataWire, 'the reverse data wire is rendered');
  const dataPoints = dataWire[2].split(' ').map((point) => point.split(',').map(Number));
  const lowestBlock = Math.max(...obstacles.map((obstacle) => obstacle.bottom));
  assert.ok(
    Math.max(...dataPoints.map((point) => point[1])) > lowestBlock,
    'the reverse data feedback segment retains its lower routing corridor',
  );

  // A double-click inserts an orthogonal bend. The edited route must remain handle-editable.
  const bent = F.insertOrthogonalBend(
    points.map(([x, y]) => ({ x, y })),
    { x: Math.round((points[2][0] + points[3][0]) / 2), y: points[2][1] },
    24,
  );
  assert.ok(bent, 'the event wire accepts a double-click bend');
  layout.wires[`${C}.configured_event->${A}.initialization_event`] = {
    bends: bent.slice(1, -1).map((point) => ({ x: point.x - 40, y: point.y - 28 })),
  };
  const edited = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: layout });
  const editedHandleGroup = Array.from(
    edited.out.matchAll(/<g class="hd-wire-handles"([^>]*)>([\s\S]*?)<\/g>/g),
  ).find((match) => match[1].includes(`data-wire="${key}"`));
  assert.ok(editedHandleGroup, 'route handles remain visible after a bend is inserted');
});

test('a pin that also carries an ordinary wire stays visible', () => {
  const block = composite();
  const layout = B.create(L.empty(), block, A, C).layout;
  block.body.find((item) => item.type === 'VarBlock' && item.kind === 'VAR').vars.push({
    name: 'HOLON_BLOCK_BASIC_3',
    typeRef: 'holon_basic',
  });
  block.body.push({
    type: 'Connect',
    from: `${A}.configured_event`,
    to: ['HOLON_BLOCK_BASIC_3.initialization_event'],
  });
  const r = H.renderHolon(block, { resolveBlock: resolve, layoutDocument: layout });
  assert.ok(r.out.includes(`data-pin="${A}.configured_event"`));
  assert.strictEqual(count(r.out, /<polyline class="hd-wire hd-event-wire hd-editable-wire"/g), 1);
});

test('expanded (one bundle or all): every pin and wire is back, wires carry the bundle mark', () => {
  const layout = B.setExpanded(B.create(L.empty(), composite(), A, C).layout, 0, true).layout;
  let r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: layout });
  assert.strictEqual(count(r.out, /hd-adapter-glyph/g), 0);
  assert.strictEqual(count(r.out, /hd-editable-wire/g), 4);
  assert.strictEqual(count(r.out, /hd-in-bundle" data-line="\d+"[^>]*data-bundle="0"/g), 4);
  assert.ok(r.out.includes(`data-pin="${A}.initialization_event"`));
  const all = B.create(L.empty(), composite(), A, C).layout;
  all.expandAdapters = true;
  r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: all });
  assert.strictEqual(count(r.out, /hd-adapter-glyph/g), 0);
  assert.strictEqual(r.bundles[0].collapsed, false);
});

test('the source text is the same with or without a bundle; the shipped example loads collapsed', () => {
  const doc = L.normalize(ex('adapter-bundle.json')).document;
  const r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: doc });
  assert.strictEqual(r.bundles.length, 1);
  assert.strictEqual(r.bundles[0].collapsed, true);
  assert.strictEqual(r.out.includes(`data-pin="${C}.initialization_event"`), false);
});

test('a picked instance uses the solid editor accent outline', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
  const rule = css.match(/svg \.hd-instance\.hd-picked \.hd-body\s*\{([^}]*)\}/);
  assert.ok(rule, 'the picked-instance outline rule exists');
  assert.ok(rule[1].includes('stroke: var(--accent);'));
  assert.ok(rule[1].includes('stroke-dasharray: none;'));
  assert.ok(!rule[1].includes('var(--adapter'));
});

test('a collapsed bundle wire lists the source lines of the CONNECTs it stands for', () => {
  const layout = L.normalize(ex('adapter-bundle.json')).document;
  const r = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: layout });
  const lines = r.out.match(/data-bundle-lines="([^"]*)"/);
  const wanted = composite().body.filter((e) => e.type === 'Connect').map((e) => e.line);
  assert.deepStrictEqual(lines[1].split(' ').map(Number), wanted);
  // an expanded bundle draws its own wires, each with its own line, and needs no list
  const open = JSON.parse(JSON.stringify(layout));
  open.bundles[0].expanded = true;
  const e = H.renderHolon(blocks.adapter_bundle, { resolveBlock: resolve, layoutDocument: open });
  assert.ok(!e.out.includes('data-bundle-lines'));
});

test('createFromWires bundles exactly the selected wires between two blocks', () => {
  const block = composite();
  const k1 = B.wireKey(`${A}.configured_event`, `${C}.initialization_event`);
  const k2 = B.wireKey(`${C}.run`, `${A}.speed`);
  const r = B.createFromWires(L.empty(), block, [k1, k2]);
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual(r.layout.bundles[0].wires, [k1, k2]);
  assert.strictEqual(r.layout.bundles[0].a, A, 'the owner of the first wire source gets the plug');
  // one wire is not a bundle; an already bundled wire is refused
  assert.ok(/at least two/.test(B.createFromWires(L.empty(), block, [k1]).error));
  assert.ok(/already bundled/.test(B.createFromWires(r.layout, block, [k1, k2]).error));
  assert.ok(/no longer exists/.test(B.createFromWires(L.empty(), block, [k1, 'x.a->y.b']).error));
});

test('createFromWires puts the plug on the left block, so the bundle wire never runs backwards', () => {
  const block = composite();
  const k = B.wireKey(`${C}.run`, `${A}.speed`); // first selected wire points right-to-left
  const k2 = B.wireKey(`${C}.configured_event`, `${A}.initialization_event`);
  const xOf = (n) => (n === A ? 100 : 700);
  const r = B.createFromWires(L.empty(), block, [k, k2], { xOf });
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.layout.bundles[0].a, A, 'plug on the left block');
  assert.strictEqual(r.layout.bundles[0].b, C, 'socket on the right block');
});

test('ctrl-click multi-selects wires in the holon editor and bundles them; ctrl never adds a bend', () => {
  const hd = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/commands/hd.js'), 'utf8');
  const fbd = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/commands/fbd.js'), 'utf8');
  assert.match(hd, /const additive = !!wire && !connectOn && \(ev\.ctrlKey \|\| ev\.metaKey\)/);
  assert.match(hd, /hdBundles\.createFromWires\(layoutDocument, block, wireSet\.map/);
  assert.match(hd, /function insertWireBend\(event\) \{\s*if \(!isHd\(\) \|\| connectOn\) return;\s*\/\/[^\n]*\s*if \(event\.ctrlKey \|\| event\.metaKey\) return;/);
  assert.match(fbd, /view\.addEventListener\('dblclick', \(event\) => \{\s*\/\/[^\n]*\s*if \(event\.ctrlKey \|\| event\.metaKey\) return;/);
});

test('the global adapter expand/collapse lives only in the view options, not the command menus', () => {
  const ft = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'), 'utf8');
  // The right-click context menu (contextItems) carries the commands; it no longer offers the
  // global toggle, but keeps the per-bundle action worded for the selected wire.
  assert.doesNotMatch(ft, /label: 'Expand \/ collapse adapters'/);
  assert.match(ft, /adapterToggleItem\(ed\.hd && ed\.hd\.selectedWire \? ed\.hd\.selectedWire\(\) : null\)/);
  // The bottom-left view option is purely global: it always expands or collapses every bundle.
  assert.match(ft, /optionButton\('adapters', 'adapters', 'Expand \/ collapse all adapters', \(\) => \{\s*\$\('hdAdapterExpandAll'\)\.click\(\);/);
  assert.doesNotMatch(ft, /enabled\('#hdAdapterExpandOne'\)/);
});

test('the adapter command is worded for the selected wire', () => {
  const { adapterToggleItem } = require(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'));
  // no bundle selected, or the collapsed plug/socket wire: offer to expand
  assert.deepStrictEqual(adapterToggleItem(null), {
    label: 'Expand selected adapter',
    click: '#hdAdapterExpandOne',
  });
  assert.strictEqual(adapterToggleItem({ bundle: 0, bundleWire: true }).label, 'Expand selected adapter');
  assert.strictEqual(adapterToggleItem({ key: 'x.a->y.b' }).label, 'Expand selected adapter');
  // a wire of an expanded bundle: offer to collapse the whole bundle again
  assert.strictEqual(adapterToggleItem({ bundle: 0, bundleWire: false }).label, 'Collapse selected adapter');
  assert.strictEqual(adapterToggleItem({ bundle: 2, bundleWire: false }).click, '#hdAdapterExpandOne');
});

test('a wire from a border pin is routed inside the stepped outline, not along its neck', () => {
  const block = IL.parse(
    'COMPOSITE c\n' +
      '\tEVENT_INPUT\n\t\te : call;\n\tEND_EVENT;\n' +
      '\tVAR\n\t\tb : holon_basic;\n\tEND_VAR;\n' +
      '\tCONNECT FROM self.e TO b.client_request_event;\n' +
      'END_COMPOSITE;\n',
  ).items[0];
  const r = H.renderHolon(block, { resolveBlock: resolve });
  const ox = Number(r.out.match(/data-origin-x="(\d+)"/)[1]);
  const at = r.out.indexOf('data-wire="self.e-');
  const points = JSON.parse(
    r.out.slice(at, at + 2000).match(/data-points="([^"]*)"/)[1].replace(/&quot;/g, '"'),
  );
  // It leaves the border pin, then its vertical run must be inside the block's neck (NOTCH = 34),
  // never in the shoulder beside the step.
  assert.strictEqual(points[0].x, ox + 6, 'the wire starts at the border pin');
  assert.ok(
    points[1].x >= ox + 34,
    `the vertical run (x=${points[1].x}) stays inside the neck (>= ${ox + 34})`,
  );
  assert.strictEqual(points[1].x, points[2].x, 'the run is vertical');
});

test('the Chart add items are for a BASIC block only, and the event blocks for a COMPOSITE', () => {
  const { showsEccItems, showsEventBlockItems } = require(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'));
  assert.strictEqual(showsEccItems({ type: 'BasicBlock' }), true, 'a BASIC block has an ECC');
  assert.strictEqual(showsEccItems({ type: 'CompositeBlock' }), false);
  assert.strictEqual(showsEccItems({ type: 'ServiceBlock' }), false);
  assert.strictEqual(showsEccItems(null), false);
  assert.strictEqual(showsEccItems(undefined), false);
  assert.strictEqual(showsEventBlockItems({ type: 'CompositeBlock' }), true, 'only a COMPOSITE holds instances');
  assert.strictEqual(showsEventBlockItems({ type: 'BasicBlock' }), false);
  assert.strictEqual(showsEventBlockItems({ type: 'ServiceBlock' }), false);
  assert.strictEqual(showsEventBlockItems(null), false);
  // the ECC group is labelled "Chart", not "Chart (ECC)"
  const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'), 'utf8');
  assert.match(toolbar, /group: 'Chart',/);
  assert.doesNotMatch(toolbar, /Chart \(ECC\)/);
});

test('Shift+click resets the route of an FBD wire or a holon wire', () => {
  const { routeResetTarget } = require(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'));
  const on = (...classes) => ({
    closest(selector) {
      const wanted = selector.split(',').map((s) => s.trim());
      return wanted.some((s) => classes.includes(s)) ? {} : null;
    },
  });
  assert.strictEqual(routeResetTarget('hd', on('.hd-wire-group')), '#hdRouteReset', 'a holon wire');
  assert.strictEqual(routeResetTarget('hd', on('.hd-route-handle')), '#hdRouteReset', 'a holon route handle');
  assert.strictEqual(routeResetTarget('fbd', on('.fbd-wire')), '#fbdRouteReset', 'an FBD wire');
  assert.strictEqual(routeResetTarget('hd', on('.fbd-wire')), '', 'an FBD wire is not a holon wire');
  assert.strictEqual(routeResetTarget('fbd', on('.hd-wire-group')), '', 'a holon wire is not an FBD wire');
  assert.strictEqual(routeResetTarget('hd', on('.hd-instance')), '', 'a holon block is not a wire');
  assert.strictEqual(routeResetTarget('ld', on('.hd-wire-group')), '', 'ladder has no wire routes');
  assert.strictEqual(routeResetTarget('hd', null), '', 'a click without a target is ignored');
});

test('the outline popover sits left of the floating toolbar like the Add menu', () => {
  const { popoverAbove } = require(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'));
  const pane = { left: 600, top: 100, width: 500, height: 400 };
  const size = { w: 320, h: 100 };
  // 20 px from the divider, near the bottom: it sits 8 px above the button.
  assert.deepStrictEqual(popoverAbove({ left: 620, top: 420 }, pane, size), {
    left: 20,
    top: 212,
    width: 320,
  });
  // Against the divider it keeps a 4 px margin instead of crossing into the text editor.
  assert.strictEqual(popoverAbove({ left: 600, top: 420 }, pane, size).left, 4);
  // Near the right edge it is pushed back inside the pane.
  assert.strictEqual(popoverAbove({ left: 1050, top: 420 }, pane, size).left, 176);
  // A narrow pane shrinks the popover instead of letting it overflow.
  assert.strictEqual(popoverAbove({ left: 620, top: 420 }, { ...pane, width: 200 }, size).width, 192);
  const ft = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles/main.css'), 'utf8');
  const start = ft.indexOf('function openOutline');
  const openOutline = ft.slice(start, ft.indexOf('function chooseStepDelete', start));
  assert.doesNotMatch(
    openOutline,
    /placeAbove\(/,
    'the outline popover no longer anchors over the toolbar button',
  );
  assert.match(css, /\.ft-pop\s*\{[^}]*right:\s*66px/s, 'the default popover sits left of the strip');
  assert.match(
    ft,
    /hd: \['select', 'connect', 'bundle', 'ungroup', 'outline', 'add', 'more'\]/,
    'bundle, ungroup and outline sit between Connect and Add',
  );
  assert.doesNotMatch(
    ft,
    /optionButton\('(bundle|ungroup|outline)'/,
    'the three holon tools no longer live in the bottom-left view options',
  );
  assert.match(
    ft,
    /slider\.addEventListener\('input',[\s\S]*?ed\.hd\.setOutline\(size\.w, size\.h, true\);[\s\S]*?showActual\(\);/,
    'dragging the slider resizes the outline immediately',
  );
  assert.match(
    ft,
    /slider\.addEventListener\('change',[\s\S]*?ed\.hd\.setOutline\(size\.w, size\.h\);/,
    'releasing the slider commits the final size',
  );
  assert.match(openOutline, /const capW = Math\.max\(4000, base\.w, info\.minW \+ 400\);/);
  assert.match(openOutline, /const capH = Math\.max\(3000, base\.h, info\.minH \+ 400\);/);
  assert.match(openOutline, /slider\.min = String\(minPercent\);/);
  assert.match(openOutline, /slider\.max = String\(maxPercent\);/);
  assert.doesNotMatch(
    openOutline,
    /slider\.value = '100'/,
    'the slider does not reset to 100% after each commit',
  );
  const hd = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/commands/hd.js'), 'utf8');
  assert.match(
    hd,
    /function setOutline\(w, h, preview\)[\s\S]*?ed\.update\(preview \? \{ recordHistory: false \} : undefined\);/,
    'the live preview does not add one Undo step per slider movement',
  );
  const editor = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/editor.js'), 'utf8');
  assert.match(
    editor,
    /if \(!options \|\| options\.recordHistory !== false\)\s*history\.pushState\(/,
    'update() can skip recording a history state for a preview',
  );
});

test('the bottom-right size handle resizes the outline while dragging', () => {
  const hd = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/commands/hd.js'), 'utf8');
  assert.match(
    hd,
    /drag\.result = size;\s*\/\/ Resize the drawn outline live; only the drop records one Undo step\.\s*const next = hdLayout\.normalize\(layoutDocument\)\.document;\s*next\.outline = size;\s*layoutDocument = next;\s*ed\.update\(\{ recordHistory: false \}\);/,
    'each pointer move redraws the resized outline without recording history',
  );
  assert.match(
    hd,
    /function cancel\(\)[\s\S]*?d\.kind === 'resize'[\s\S]*?delete next\.outline;[\s\S]*?ed\.update\(\);/,
    'cancelling a resize restores the outline it started from',
  );
});

console.log(passed + ' adapter bundle tests passed');
