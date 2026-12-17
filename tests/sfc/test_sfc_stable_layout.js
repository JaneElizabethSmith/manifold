// The SFC layout is a left-anchored grid: the main flow runs down a fixed spine, further
// branches go to the right, and the layout is a pure function of the chart (nothing remembered).
'use strict';
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));

const chart = (name, body) => `CHART ${name}\n${body}\nEND_CHART;\n`;
const step = (name, to, initial) =>
  `${initial ? 'INITIAL ' : ''}STEP ${name}\n${(to || [])
    .map(([t, c]) => `  TRANSITION TO ${t} WHEN ${c};\n`)
    .join('')}END_STEP;\n`;

/** The top-middle (x, y) of every step label in the rendered chart, by name. */
function where(source) {
  const svg = renderProgram(IL.parse(source), { nodes: false });
  const at = {};
  for (const m of svg.matchAll(/<text class="b" x="([0-9.]+)" y="([0-9.]+)"[^>]*>(\w+)<\/text>/g))
    at[m[3]] = { x: Number(m[1]), y: Number(m[2]) };
  return at;
}

// A chain runs straight down the spine.
{
  const at = where(
    chart('c', step('a', [['b', 't1']], true) + step('b', [['c', 't2']]) + step('c')),
  );
  assert.strictEqual(at.a.x, at.b.x);
  assert.strictEqual(at.b.x, at.c.x);
  assert(at.a.y < at.b.y && at.b.y < at.c.y);
}

// A fork keeps its first branch on the spine; the others go to the right, in listed order.
{
  const at = where(
    chart(
      'c',
      step(
        'a',
        [
          ['b', 'x'],
          ['c', 'y'],
          ['d', 'z'],
        ],
        true,
      ) +
        step('b') +
        step('c') +
        step('d'),
    ),
  );
  assert.strictEqual(at.b.x, at.a.x, 'the first branch is on the spine');
  assert(at.c.x > at.b.x && at.d.x > at.c.x, 'further branches take columns to the right');
  assert.strictEqual(at.b.y, at.c.y);
}

// A merge target returns to the spine, below its sources.
{
  const at = where(
    chart(
      'c',
      step(
        'a',
        [
          ['b', 'x'],
          ['c', 'y'],
        ],
        true,
      ) +
        step('b', [['d', 't1']]) +
        step('c', [['d', 't2']]) +
        step('d'),
    ),
  );
  assert.strictEqual(at.d.x, at.a.x, 'the merged flow continues on the spine');
  assert(at.d.y > at.b.y);
}

// A synchronising join continues on the spine as well.
{
  const at = where(
    chart(
      'c',
      step('a', [['(b, c)', 't1']], true) +
        step('b', [['b2', 't2']]) +
        step('c', [['c2', 't3']]) +
        step('b2') +
        step('c2') +
        'TRANSITION FROM (b2, c2) TO d WHEN t4;\n' +
        step('d'),
    ),
  );
  assert.strictEqual(at.b.x, at.a.x);
  assert(at.c.x > at.b.x);
  assert.strictEqual(at.d.x, at.a.x);
}

// A column is reused once the branch that held it has ended: the second fork's right branch
// goes back to column 1 instead of walking further right.
{
  const at = where(
    chart(
      'c',
      step(
        'a',
        [
          ['b', 'x'],
          ['c', 'y'],
        ],
        true,
      ) +
        step('b', [['d', 't1']]) +
        step('c', [['d', 't2']]) +
        step('d', [
          ['e', 'p'],
          ['f', 'q'],
        ]) +
        step('e') +
        step('f'),
    ),
  );
  assert.strictEqual(at.f.x, at.c.x, 'the freed column is taken again');
}

// Charts of one file share the spine, however wide each is.
{
  const wide = chart(
    'wide',
    step(
      'a',
      [
        ['b', 'x'],
        ['c', 'y'],
        ['d', 'z'],
      ],
      true,
    ) +
      step('b') +
      step('c') +
      step('d'),
  );
  const narrow = chart('narrow', step('p', [['q', 'g']], true) + step('q'));
  const at = where(wide + narrow);
  assert.strictEqual(at.a.x, at.p.x, 'wide and narrow charts have the same spine');
}

// A return jump in one chart gives every chart of the file the same left gutter, so the spines match.
{
  const loop = chart('one', step('idle', [['run', 'go']], true) + step('run', [['idle', 'stop']]));
  const plain = chart('two', step('p', [['q', 'g']], true) + step('q'));
  const at = where(loop + plain);
  assert.strictEqual(at.idle.x, at.p.x);
  const cut = where(chart('one', step('idle', [['run', 'go']], true) + step('run')) + plain);
  assert.strictEqual(cut.idle.x, cut.p.x, 'and they stay aligned once the jump is gone');
}

// Deleting a step from the middle of a chain leaves the column of everything alone, and
// deleting the right-hand branch of a fork moves nothing.
{
  const full = where(
    chart('c', step('a', [['b', 't1']], true) + step('b', [['c', 't2']]) + step('c')),
  );
  const cut = where(chart('c', step('a', [['c', 't1']], true) + step('c')));
  assert.strictEqual(cut.a.x, full.a.x);
  assert.strictEqual(cut.c.x, full.c.x);

  const fork = where(
    chart(
      'c',
      step(
        'a',
        [
          ['b', 'x'],
          ['c', 'y'],
        ],
        true,
      ) +
        step('b') +
        step('c'),
    ),
  );
  const right = where(chart('c', step('a', [['b', 'x']], true) + step('b')));
  assert.strictEqual(right.a.x, fork.a.x);
  assert.strictEqual(right.b.x, fork.b.x);
}

// Deleting the first branch of a fork lets the remaining one take the spine (no empty slot).
{
  const cut = where(chart('c', step('a', [['c', 'y']], true) + step('c')));
  assert.strictEqual(cut.c.x, cut.a.x);
}

// The layout remembers nothing: rendering the same source twice gives the same positions.
{
  const src = chart(
    'c',
    step(
      'a',
      [
        ['b', 'x'],
        ['c', 'y'],
      ],
      true,
    ) +
      step('b') +
      step('c'),
  );
  assert.deepStrictEqual(where(src), where(src));
}

// Steps that are not reachable are listed in the UNUSED section below the chart; the reachable
// part does not move when it appears.
{
  const withUnused = where(
    chart('c', step('a', [['b', 'x']], true) + step('b') + step('z', [['y', 'q']]) + step('y')),
  );
  const without = where(chart('c', step('a', [['b', 'x']], true) + step('b')));
  assert.deepStrictEqual(withUnused.a, without.a);
  assert.deepStrictEqual(withUnused.b, without.b);
  assert(withUnused.z.y > withUnused.b.y);
}

console.log('sfc stable layout: ok');
