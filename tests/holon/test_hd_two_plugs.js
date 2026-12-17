'use strict';
// A block that is bundled with two different blocks shows two plugs, and each wire uses its own.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const B = require('../../js/hd-bundles.js');
const L = require('../../js/render/hd-layout.js');
const H = require('../../js/render/holon.js');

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

const basic = IL.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'holon-basic.hd'), 'utf8')).items[0];
const resolve = (n) => (n === basic.name ? basic : null);
const SOURCE = `COMPOSITE c
\tVAR
\t\tb1 : holon_basic;
\t\tb2 : holon_basic;
\t\tb3 : holon_basic;
\tEND_VAR;

\tCONNECT FROM b1.configured_event TO b2.initialization_event;
\tCONNECT FROM b2.configured_event TO b1.initialization_event;

\tCONNECT FROM b1.client_confirmed_event TO b3.client_request_event;
\tCONNECT FROM b3.server_indication_event TO b1.server_response_event;
END_COMPOSITE;
`;
const parse = () => IL.parse(SOURCE).items[0];
const count = (s, re) => (s.match(re) || []).length;

function render() {
  const block = parse();
  let layout = B.create(L.empty(), block, 'b1', 'b2').layout;
  layout = B.create(layout, block, 'b1', 'b3').layout;
  return H.renderHolon(block, { resolveBlock: resolve, layoutDocument: layout });
}
function adapterWires(out) {
  const wires = [];
  const re = /<polyline class="hd-wire hd-adapter-wire[^"]*"[^>]*?points="([^"]+)"/g;
  let m;
  while ((m = re.exec(out))) {
    const pts = m[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
    wires.push({ start: pts[0], end: pts[pts.length - 1] });
  }
  return wires;
}

test('two bundles on one block draw two plugs, two sockets and two wires', () => {
  const out = render().out;
  assert.strictEqual(count(out, /class="hd-adapter-glyph hd-plug"/g), 2);
  assert.strictEqual(count(out, /class="hd-adapter-glyph hd-socket"/g), 2);
  assert.strictEqual(adapterWires(out).length, 2, 'one wire per bundle');
});

test('each wire starts at its own plug: the two plugs are not shared', () => {
  const wires = adapterWires(render().out);
  assert.notDeepStrictEqual(wires[0].start, wires[1].start, 'both wires leave the same plug');
  assert.notStrictEqual(wires[0].start[1], wires[1].start[1], 'the plugs sit on different rows');
  assert.notDeepStrictEqual(wires[0].end, wires[1].end, 'each wire reaches its own socket');
});

test('a single bundle still draws one plug and one socket', () => {
  const block = parse();
  const layout = B.create(L.empty(), block, 'b1', 'b2').layout;
  const out = H.renderHolon(block, { resolveBlock: resolve, layoutDocument: layout }).out;
  assert.strictEqual(count(out, /class="hd-adapter-glyph hd-plug"/g), 1);
  assert.strictEqual(adapterWires(out).length, 1);
});

console.log(passed + ' two-plug tests passed');
