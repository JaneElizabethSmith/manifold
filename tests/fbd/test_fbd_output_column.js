// The draggable VAR_OUTPUT column: where it is stored, when it moves and when it does not.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const { layoutFbd, autoArrangeFbd } = require(path.join(ROOT, 'js/render/fbd.js'));
const layoutMeta = require(path.join(ROOT, 'js/render/fbd-layout.js'));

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

const SOURCE = 'DIAGRAM d\n\ta(CLK := x);\n\tb(CU := a.Q, PV := 3);\nEND_DIAGRAM;\n';
const TYPES = { a: 'r_trig', b: 'ctu' };
const DEFAULT_GAP = 90;

function diagram() {
  return IL.parse(SOURCE).items[0];
}
function draw(meta) {
  const doc = { diagrams: { d: meta } };
  const f = layoutFbd(diagram(), TYPES, { layoutDocument: doc });
  return { f, svg: f.draw(0, 0), meta: doc.diagrams.d };
}
function handle(svg) {
  const m = svg.match(/<g class="fbd-variable-column-handle"([^>]*)>/);
  assert(m, 'the VAR_OUTPUT header has no drag handle');
  const attr = (name) => Number((m[1].match(new RegExp(`${name}="([^"]+)"`)) || [])[1]);
  return { x: attr('data-column-x'), min: attr('data-min-x'), max: attr('data-max-x'), tag: m[1] };
}
function blockRight(meta, name, width) {
  return meta.blocks[name].x + width;
}
function blockWidths(svg) {
  const out = {};
  const re = /data-fbd-block="(\w+)"[^>]*>[\s\S]*?<rect class="bx" x="[\d.-]+" y="[\d.-]+" width="([\d.-]+)"/g;
  let m;
  while ((m = re.exec(svg))) out[m[1]] = Number(m[2]);
  return out;
}

test('the sidecar normalizer keeps outputColumnX and leaves it out when absent', () => {
  assert.strictEqual(layoutMeta.normalizeDiagram({ layout: 'free' }).outputColumnX, undefined);
  assert.strictEqual(layoutMeta.normalizeDiagram({ layout: 'free', outputColumnX: 612.4 }).outputColumnX, 612);
  assert.strictEqual(layoutMeta.normalizeDiagram({ layout: 'free', outputColumnX: 'wide' }).outputColumnX, undefined);
});

test('a free diagram without a saved column is seeded once at rightmost block + default gap', () => {
  const { meta, svg } = draw({ layout: 'free' });
  const widths = blockWidths(svg);
  const right = Math.max(...Object.keys(meta.blocks).map((n) => blockRight(meta, n, widths[n])));
  assert.strictEqual(meta.outputColumnX, Math.round(right + DEFAULT_GAP));
  assert.strictEqual(handle(svg).x, meta.outputColumnX);
});

test('the column header is a keyboard-operable horizontal slider', () => {
  const h = handle(draw({ layout: 'free' }).svg);
  assert(/tabindex="0"/.test(h.tag) && /role="slider"/.test(h.tag) && /aria-orientation="horizontal"/.test(h.tag));
  assert(h.max > h.min && h.x >= h.min && h.x <= h.max, 'value lies within the limits');
});

test('a saved outputColumnX is honoured exactly', () => {
  const first = draw({ layout: 'free' }).meta;
  const wanted = first.outputColumnX + 240;
  const { meta, svg } = draw({ layout: 'free', blocks: first.blocks, outputColumnX: wanted });
  assert.strictEqual(meta.outputColumnX, wanted);
  assert.strictEqual(handle(svg).x, wanted);
});

test('moving a block left does not pull the column back', () => {
  const first = draw({ layout: 'free' }).meta;
  const saved = first.outputColumnX;
  const blocks = JSON.parse(JSON.stringify(first.blocks));
  blocks.b.x = Math.max(blocks.a.x, blocks.b.x - 80);
  const again = draw({ layout: 'free', blocks, outputColumnX: saved }).meta;
  assert.strictEqual(again.outputColumnX, saved);
});

test('a column dropped on top of the blocks keeps the 60px gap: blocks yield first', () => {
  const first = draw({ layout: 'free' });
  const widths = blockWidths(first.svg);
  const { meta, svg } = draw({ layout: 'free', blocks: first.meta.blocks, outputColumnX: 300 });
  Object.keys(meta.blocks).forEach((n) => {
    assert(
      blockRight(meta, n, widths[n]) <= meta.outputColumnX - 60,
      `block ${n} ends at ${blockRight(meta, n, widths[n])}, column at ${meta.outputColumnX}`,
    );
  });
  const h = handle(svg);
  const right = Math.max(...Object.keys(meta.blocks).map((n) => blockRight(meta, n, widths[n])));
  assert(h.min >= right + 60, 'the slider minimum is the right-most block edge plus the gap');
});

test('a block saved beyond the column is moved back in front of it', () => {
  const first = draw({ layout: 'free' });
  const widths = blockWidths(first.svg);
  const blocks = JSON.parse(JSON.stringify(first.meta.blocks));
  blocks.b.x = first.meta.outputColumnX + 400;
  const { meta } = draw({ layout: 'free', blocks, outputColumnX: first.meta.outputColumnX });
  assert(blockRight(meta, 'b', widths.b) <= meta.outputColumnX - 60);
});

test('a new block with no saved position pushes the column out; placed blocks never do', () => {
  const first = draw({ layout: 'free' }).meta;
  const saved = first.outputColumnX;
  const placedOnly = { a: first.blocks.a };
  // b is new: nowhere else to go, so the column makes room
  const withNew = draw({ layout: 'free', blocks: placedOnly, outputColumnX: 150 }).meta;
  assert(withNew.outputColumnX > 150, 'column yielded to the new block');
  assert(withNew.outputColumnX >= withNew.blocks.b.x + 60);
  // both placed, column parked far away: untouched
  const parked = draw({ layout: 'free', blocks: first.blocks, outputColumnX: saved + 500 }).meta;
  assert.strictEqual(parked.outputColumnX, saved + 500);
});

test('Auto-arrange reports the extent so the column moves only when the blocks no longer fit', () => {
  const d = diagram();
  const result = autoArrangeFbd(d, TYPES);
  assert(Number.isFinite(result.right) && result.right > 0);
  assert.strictEqual(result.outputColumnGap, DEFAULT_GAP);
  assert(Object.keys(result.positions).length === 2);
});

test('a column parked far to the right keeps the rendered canvas wide enough for it', () => {
  const { f, svg, meta } = draw({ layout: 'free', outputColumnX: 2000 });
  assert.strictEqual(meta.outputColumnX, 2000);
  assert(f.w >= 2000 + 146, `canvas width ${f.w} must reach past the output column`);
  assert.match(svg, /class="fbd-variable-column"[^>]*data-column-width="146"/);
});

test('no NaN or undefined leaks into the drawn column', () => {
  const { svg } = draw({ layout: 'free', outputColumnX: 700 });
  assert(!/NaN|undefined/.test(svg));
});

console.log(`\n${passed} passed`);
