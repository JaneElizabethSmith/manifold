// Geometry checks for the ladder renderer: branches, splits and JOIN OR.
const assert = require('assert');
const { readExample } = require('../helpers/example_files.js');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));

const {
  series,
  railEnds,
  resetEnds,
  ENDS,
  PITCH_MIN,
  ROW_PITCH,
  MIN_COLS,
  BLOCK_MIN_COLS,
} = require(path.join(ROOT, 'js/render/ladder.js'));
const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));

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

const read = (f) => readExample(path.join(ROOT, 'examples', f));
const rungs = (f) => IL.parse(read(f)).items.filter((i) => i.type === 'Rung');
const rung = (f, name) => rungs(f).find((r) => r.name === name);
// Draw one rung body the way renderProgram does (top level, so splits record their rail ends).
function drawRung(r) {
  resetEnds();
  const s = series(r.body, true);
  return { s, svg: s.draw(0, 0) };
}
function textAt(svg, label, cls) {
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    '<text class="' + (cls || '[^"]*') + '" x="([^"]+)" y="([^"]+)"[^>]*>' + esc + '</text>',
    'g',
  );
  const all = [];
  let m;
  while ((m = re.exec(svg))) all.push({ x: Number(m[1]), y: Number(m[2]) });
  assert(all.length, 'missing text ' + label);
  return all;
}
const first = (svg, label, cls) => textAt(svg, label, cls)[0];
const count = (svg, re) => (svg.match(re) || []).length;
const clean = (svg) => assert(!/NaN|undefined/.test(svg), 'no NaN or undefined in the SVG');

// Numeric endpoints use their own symbols and remain distinct AST nodes.
test('NMI and NMO render numeric input/output symbols', () => {
  const ast = IL.parse(`RUNG numeric
  NMI input_number;
  ADD gain;
  NMO output_number;
END_RUNG;`);
  const { s, svg } = drawRung(ast.items[0]);
  assert(svg.includes('input_number') && svg.includes('output_number'));
  assert.strictEqual(textAt(svg, '#', 'b').length, 2, 'both numeric symbols contain #');
  assert(s.w > 0);
  assert.strictEqual(ast.items[0].body[0].type, 'NumberIn');
  assert.strictEqual(ast.items[0].body[2].type, 'NumberOut');
});

// ---- seal-in: two branches, then series contacts ----
test('seal-in: branch contacts share a column and stack vertically', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_seal_in'));
  const start = first(svg, 'start_pb'),
    motor = first(svg, 'motor');
  assert.strictEqual(start.x, motor.x, 'same column');
  assert(motor.y > start.y, 'second branch below the first');
});

test('seal-in: contacts after the group are to its right, on the main line', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_seal_in'));
  const start = first(svg, 'start_pb'),
    stop = first(svg, 'stop_pb'),
    guard = first(svg, 'guard_closed');
  const coil = textAt(svg, 'motor').pop();
  assert(stop.x > start.x && guard.x > stop.x, 'series order is left to right');
  assert(coil.x > guard.x, 'coil is last');
  assert.strictEqual(stop.y, start.y, 'series contacts share the main line');
});

test('seal-in: the group has no JOIN label when the IL has no JOIN', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_seal_in'));
  assert(!svg.includes('JOIN'));
});

test('seal-in: normally-closed contact gets the slash glyph', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_seal_in'));
  assert(svg.includes('>/</text>'), 'XIO draws "/"');
});

test('seal-in: a first-position branch uses the left power rail as its source', () => {
  const r = rung('branches-splits.ld', 'motor_seal_in');
  resetEnds(28);
  const s = series(r.body, true);
  const svg = s.draw(34, 0);
  resetEnds();
  // The two paths start at the power rail; the renderer must not draw a detached
  // vertical splitter at the start of the rung. Both paths join on the column boundary after
  // their contacts: the group is one column wide, and its rows are one row pitch apart.
  const bus = 34 + PITCH_MIN;
  assert(!svg.includes(`<line class="w" x1="34" y1="0" x2="34" y2="${ROW_PITCH}"/>`));
  assert(svg.includes(`<line class="w" x1="28" y1="${ROW_PITCH}" x2="34" y2="${ROW_PITCH}"/>`));
  assert(svg.includes(`<line class="w" x1="${bus}" y1="0" x2="${bus}" y2="${ROW_PITCH}"/>`));
});

test('a branch group later in a rung keeps a local split bar', () => {
  const ast = IL.parse(`RUNG local_split
    XIC enable;
    BRANCH XIC first;
    END_BRANCH;
    BRANCH XIC second;
    END_BRANCH;
END_RUNG;`);
  resetEnds(28);
  const s = series(ast.items[0].body, true);
  const svg = s.draw(34, 0);
  resetEnds();
  // `series` without a grid is the sequential layout: the group starts right after the 100 px
  // contact, and its split bar is one row pitch tall (the paths are whole rows apart).
  const bar = 34 + 100;
  assert(svg.includes(`<line class="w" x1="${bar}" y1="0" x2="${bar}" y2="${ROW_PITCH}"/>`));
});

test('seal-in: each branch is selectable as a range of source lines', () => {
  const r = rung('branches-splits.ld', 'motor_seal_in');
  const { svg } = drawRung(r);
  r.body[0].branches.forEach((b) =>
    assert(svg.includes('data-from="' + b.line + '" data-to="' + b.endLine + '"')),
  );
});

// ---- splits ----
test('splits: consecutive SPLITs and the main path form one vertical fan', () => {
  const { s, svg } = drawRung(rung('branches-splits.ld', 'motor_indication'));
  assert.strictEqual(s.fanned, true);
  const lamp = first(svg, 'run_lamp'),
    horn = first(svg, 'horn'),
    ok = first(svg, 'motor_ok');
  // What follows the SPLITs is not a SPLIT: it carries on along the main line, and the SPLITs
  // drop below it, stacked bottom-up in source order.
  assert(ok.y < horn.y && horn.y < lamp.y, 'tail on the main line, SPLITs below in reverse order');
});

test('splits: the path after the SPLITs stays level with the main rung line', () => {
  const r = IL.parse(
    'RUNG r\n\tXIC a;\n\tXIC b;\n\tSPLIT\n\t\tOTE x;\n\tEND_SPLIT;\n\tSPLIT\n\t\tOTE y;\n\tEND_SPLIT;\n\tOTE z;\nEND_RUNG;\n',
  ).items[0];
  const { svg } = drawRung(r);
  clean(svg);
  const contact = first(svg, 'b'),
    z = first(svg, 'z');
  // contact and coil labels sit at slightly different heights above their wire
  assert(Math.abs(z.y - contact.y) < 5, 'OTE z (no SPLIT) is on the line of the contacts');
  assert(first(svg, 'y').y > z.y && first(svg, 'x').y > first(svg, 'y').y, 'SPLITs below it');
});

test('splits: the fan opens with a dot on the rail for each side path', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_indication'));
  assert.strictEqual(count(svg, /<circle class="dot"/g), 3, 'two side paths and the tail');
});

test('splits: first element of each side path starts in the same column', () => {
  const { svg } = drawRung(rung('branches-splits.ld', 'motor_indication'));
  const lamp = first(svg, 'run_lamp'),
    ok = first(svg, 'motor_ok');
  assert.strictEqual(lamp.x, ok.x);
  assert(first(svg, 'horn').x > lamp.x, 'horn follows the timer, so it is further right');
});

test('a block SCOPE after the final SPLIT remains attached to its block in the fan tail', () => {
  const svg = renderProgram(IL.parse(read('split-tail-block-scope.ld')));
  assert.strictEqual(textAt(svg, 'reset_pb').length, 3, 'all three R contacts are rendered');
  assert.strictEqual(textAt(svg, 'R').length, 3, 'all three latches retain their R pins');
  const contacts = textAt(svg, 'reset_pb');
  const latches = ['run_latch', 'horn_latch', 'ok_latch'].map((name) => first(svg, name, 'b'));
  contacts.forEach((contact, i) => {
    assert(contact.x < latches[i].x, `R contact ${i + 1} is to the left of its latch`);
  });
});

test('splits: every path of the fan reaches the right rail', () => {
  const r = rung('branches-splits.ld', 'motor_indication');
  const { s } = drawRung(r);
  assert.strictEqual(ENDS.length, 3, 'one rail end per path');
  const ys = ENDS.map((e) => e.y);
  assert.strictEqual(new Set(ys).size, 3, 'at different heights');
  const R = 500;
  const rails = railEnds(s, 0, R, 0);
  assert.strictEqual(count(rails, new RegExp('x2="' + R + '"', 'g')), 3);
});

test('splits: the rung grows downward to make room for the side paths', () => {
  const flat = series(IL.parse('RUNG r\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n').items[0].body, true);
  const fan = drawRung(rung('branches-splits.ld', 'motor_indication')).s;
  assert(fan.down > flat.down + 40);
});

test('a SPLIT inside a branch puts the path that follows it on the line, the side path below', () => {
  const r = IL.parse(
    'RUNG r\n\tXIC a;\n\tBRANCH\n\t\tXIC b;\n\t\tSPLIT\n\t\t\tOTE c;\n\t\tEND_SPLIT;\n\t\tOTE e;\n\tEND_BRANCH;\n\tOTE d;\nEND_RUNG;\n',
  ).items[0];
  const { svg } = drawRung(r);
  clean(svg);
  // coil and contact labels sit at different heights above the wire, so allow for that offset
  assert(
    Math.abs(first(svg, 'e').y - first(svg, 'b').y) < 5,
    'what follows the split continues the line',
  );
  assert(first(svg, 'c').y > first(svg, 'e').y, 'the side path is drawn below it');
});

// ---- JOIN OR ----
test('join: both groups show JOIN OR', () => {
  const { svg } = drawRung(rung('join-or.ld', 'two_groups'));
  assert.strictEqual(count(svg, />JOIN OR</g), 2);
});

test('JOIN label has its own graphical selection target and source line', () => {
  const ast = IL.parse(`RUNG join_select
    BRANCH
      XIC a;
    END_BRANCH;
    BRANCH
      XIC b;
    END_BRANCH;
    JOIN OR;
END_RUNG;`);
  const joinLine = ast.items[0].body[0].join.line;
  const svg = renderProgram(ast);
  assert(
    new RegExp(`<g data-line="${joinLine}"><rect class="hit"`).test(svg),
    'JOIN has an independent hit area wrapped by its own data-line',
  );
});

test('join: the second group sits to the right of the first, in series', () => {
  const { svg } = drawRung(rung('join-or.ld', 'two_groups'));
  const a = first(svg, 'a'),
    b = first(svg, 'b'),
    c = first(svg, 'c'),
    d = first(svg, 'd'),
    e = first(svg, 'e');
  assert(b.x > a.x, 'a and b are in series inside the first branch');
  assert(d.x > b.x && d.x > c.x, 'second group starts after the first one ends');
  assert.strictEqual(d.x, e.x, 'second group branches share a column');
  assert(c.y > a.y && e.y > d.y, 'alternatives stack downward');
  assert.strictEqual(c.x, a.x, 'first column of the first group');
});

test('join: the output coil is after both groups', () => {
  const { svg } = drawRung(rung('join-or.ld', 'two_groups'));
  assert(textAt(svg, 'alarm')[0].x > first(svg, 'd').x);
});

test('join: JOIN OR is labelled under the last branch at the group exit', () => {
  const r = rung('join-or.ld', 'two_groups');
  const { svg } = drawRung(r);
  const join = textAt(svg, 'JOIN OR', 'm');
  const c = first(svg, 'c'),
    e = first(svg, 'e');
  assert(join[0].y > c.y, 'label under the first group');
  assert(join[1].y > e.y, 'label under the second group');
  assert(join[1].x > join[0].x, 'second JOIN is to the right of the first');
});

test('join: a group without JOIN is shorter than the same group with JOIN', () => {
  const body = (j) =>
    IL.parse(
      'RUNG r\n\tBRANCH\n\t\tXIC a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC b;\n\tEND_BRANCH;\n' +
        (j ? '\tJOIN OR;\n' : '') +
        '\tOTE o;\nEND_RUNG;\n',
    ).items[0];
  assert(drawRung(body(true)).s.down > drawRung(body(false)).s.down, 'JOIN reserves a label row');
});

test('join: bypass wire (empty branch) draws without a contact', () => {
  const { s, svg } = drawRung(rung('join-or.ld', 'with_bypass'));
  clean(svg);
  assert.strictEqual(count(svg, />JOIN OR</g), 1);
  assert(s.down > 0);
  assert.strictEqual(textAt(svg, 'a').length, 1);
});

test('join: bypass branch is still selectable', () => {
  const r = rung('join-or.ld', 'with_bypass');
  const b = r.body[0].branches[1];
  assert(drawRung(r).svg.includes('data-from="' + b.line + '" data-to="' + b.endLine + '"'));
});

test('join: nested groups produce one JOIN label per group', () => {
  const { svg } = drawRung(rung('join-or.ld', 'nested'));
  const joins = textAt(svg, 'JOIN OR', 'm');
  assert.strictEqual(joins.length, 2);
  assert.strictEqual(
    joins[0].x,
    joins[1].x,
    'nested and outer JOIN labels share the convergence bus',
  );
  const a = first(svg, 'a'),
    b = first(svg, 'b'),
    c = first(svg, 'c'),
    d = first(svg, 'd');
  assert(b.x > a.x && c.x > a.x, 'nested group is after "a" inside the branch');
  assert.strictEqual(b.x, c.x);
  assert(c.y > b.y);
  assert(d.y > c.y, 'the outer second branch is below the nested group');
});

test('all JOIN operators merge nested branch groups onto one straight convergence bus', () => {
  ['OR', 'ADD', 'SUB', 'MUL', 'DIV'].forEach((op) => {
    const ast = IL.parse(`RUNG nested_${op.toLowerCase()}
      BRANCH
        XIC a;
        BRANCH
          XIC b;
        END_BRANCH;
        BRANCH
          XIC c;
        END_BRANCH;
        JOIN ${op};
      END_BRANCH;
      BRANCH
        XIC d;
      END_BRANCH;
      JOIN ${op};
      OTE out;
    END_RUNG;`);
    const { svg } = drawRung(ast.items[0]);
    const joins = textAt(svg, 'JOIN ' + op, 'm');
    assert.strictEqual(joins.length, 2, op + ' keeps both operation labels');
    assert.strictEqual(joins[0].x, joins[1].x, op + ' labels share one bus');
    const verticalBars = [
      ...svg.matchAll(/<line class="w" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"\/>/g),
    ]
      .map((m) => ({
        x1: Number(m[1]),
        y1: Number(m[2]),
        x2: Number(m[3]),
        y2: Number(m[4]),
      }))
      .filter((line) => line.x1 === line.x2 && line.y1 !== line.y2 && line.x1 === joins[0].x);
    assert.strictEqual(verticalBars.length, 1, op + ' draws one shared vertical convergence line');
  });
});

test('a nested JOIN in the final outer branch extends the shared bus to its lowest path', () => {
  const ast = IL.parse(`RUNG nested_last_branch
    BRANCH
      XIC a;
    END_BRANCH;
    BRANCH
      XIC b;
      BRANCH
        XIC c;
      END_BRANCH;
      BRANCH
        XIC d;
      END_BRANCH;
      JOIN OR;
    END_BRANCH;
    JOIN OR;
    OTE out;
  END_RUNG;`);
  const { svg } = drawRung(ast.items[0]);
  const joins = textAt(svg, 'JOIN OR', 'm');
  assert.strictEqual(joins[0].x, joins[1].x);
  const d = first(svg, 'd');
  const bus = [
    ...svg.matchAll(/<line class="w" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"\/>/g),
  ]
    .map((m) => ({ x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) }))
    .find((line) => line.x1 === line.x2 && line.x1 === joins[0].x && line.y1 === 0);
  assert(bus && bus.y2 >= d.y + 18, 'shared bus reaches the lowest nested branch path');
});

test('join: numeric JOIN operators are labelled with the operator', () => {
  const r = IL.parse(
    'RUNG r\n\tBRANCH\n\t\tMOV 1;\n\tEND_BRANCH;\n\tBRANCH\n\t\tMOV 2;\n\tEND_BRANCH;\n\tJOIN ADD;\nEND_RUNG;\n',
  ).items[0];
  assert(drawRung(r).svg.includes('>JOIN ADD<'));
});

// ---- whole program ----
test('every ladder example renders in renderProgram without NaN', () => {
  ['branches-splits.ld', 'join-or.ld', 'join-numeric.ld'].forEach((f) => {
    const svg = renderProgram(IL.parse(read(f)));
    assert(svg.startsWith('<svg'));
    clean(svg);
  });
});

test('branches-splits example retains its seal-in and three-output networks', () => {
  const ast = IL.parse(read('branches-splits.ld'));
  const sealIn = rung('branches-splits.ld', 'motor_seal_in');
  const sealSvg = drawRung(sealIn).svg;
  clean(sealSvg);
  assert.strictEqual(sealIn.body.filter((e) => e.type === 'BranchGroup').length, 1);
  assert.strictEqual(sealIn.body[0].branches.length, 2);
  ['start_pb', 'motor', 'stop_pb', 'guard_closed'].forEach((name) => {
    assert(sealSvg.includes(name), 'seal-in renders ' + name);
  });

  const outputs = rung('branches-splits.ld', 'motor_indication');
  const outputSvg = drawRung(outputs).svg;
  clean(outputSvg);
  assert.strictEqual(outputs.body.filter((e) => e.type === 'Split').length, 2);
  ['run_lamp', 'horn', 'motor_ok'].forEach((name) => {
    assert(outputSvg.includes(name), 'three-output network renders ' + name);
  });
  const whole = renderProgram(ast);
  clean(whole);
  assert(whole.includes('run_lamp') && whole.includes('motor'));
});

test('renderProgram draws two rails per rung and a header per rung', () => {
  const f = 'join-or.ld';
  const svg = renderProgram(IL.parse(read(f)));
  assert.strictEqual(count(svg, /<g class="rt" data-rung="/g), rungs(f).length);
  const rails = (svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).length;
  assert.strictEqual(rails, rungs(f).length * 2);
});

test('renderProgram: a fanned rung reaches the right rail on every path', () => {
  const svg = renderProgram(IL.parse(read('branches-splits.ld')));
  const R = Math.max(
    ...(svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map((l) =>
      Number(l.match(/x1="([\d.]+)"/)[1]),
    ),
  );
  const ends = count(
    svg,
    new RegExp('<line class="w" x1="[\\d.]+" y1="[\\d.]+" x2="' + R + '"', 'g'),
  );
  assert.strictEqual(
    ends,
    1 + 3,
    'seal-in rung has one wire into the rail, the fanned rung has three',
  );
});

test('drawing a rung twice gives the same output', () => {
  const r = rung('branches-splits.ld', 'motor_indication');
  assert.strictEqual(drawRung(r).svg, drawRung(r).svg);
});

test('examples are stable under parse and print', () => {
  ['branches-splits.ld', 'join-or.ld', 'function-blocks.ld', 'scope-ladder.ld'].forEach((f) =>
    assert.strictEqual(IL.print(IL.parse(read(f))), read(f), f),
  );
});

test('ladder block direct input values and => output assignments are individually selectable', () => {
  const src = `VAR
    timer1 : tonr;
    reset_signal : BOOL;
    preset_time : TIME;
    timer_done : BOOL;
    elapsed_time : TIME;
END_VAR;
RUNG control
    XIC start;
    TONR timer1(R := reset_signal, PT := preset_time, Q => timer_done, ET => elapsed_time);
END_RUNG;`;
  const svg = renderProgram(IL.parse(src));
  assert(
    svg.includes('data-in-pin="PT" data-in-value="preset_time"'),
    'a direct side-input value has its own clickable selection group',
  );
  assert(
    svg.includes('data-out-pin="Q" data-out-target="timer_done"'),
    'an assigned output has its own clickable selection group',
  );
  assert(svg.includes('data-out-pin="ET" data-out-target="elapsed_time"'));
});

test('ladder FB output assignments share the output pin baseline', () => {
  const src = read('function-blocks.ld')
    .replace('\tc_both : ctud;', '\tc_both : ctud;\n\tcount : dint;')
    .replace(
      'CTUD c_both(CD := clear, PV := 10);',
      'CTUD c_both(CD := clear, PV := 10, CV => count);',
    );
  const svg = renderProgram(IL.parse(src));
  const cvs = textAt(svg, 'CV', 'm');
  const countLabel = first(svg, 'count');
  const cv = cvs.find((pin) => pin.y === countLabel.y);
  assert(
    cv,
    'the assigned output variable sits on the same horizontal baseline as its CV pin name',
  );
  const group = svg.match(
    /<g data-line=\"\d+\" data-out-pin=\"CV\" data-out-target=\"count\">([\s\S]*?)<\/g>/,
  );
  assert(group, 'the output value remains independently selectable');
  const target = group[1].match(
    /<rect class=\"hit\" x=\"[^\"]+\" y=\"([\d.]+)\" width=\"[\d.]+\" height=\"([\d.]+)\"/,
  );
  assert(target, 'the output label retains its clickable hit target');
  assert.strictEqual(
    Number(target[1]),
    countLabel.y - 12,
    'the hit target is centered on the label baseline',
  );
  assert.strictEqual(Number(target[2]), 16, 'the hit target covers the one-line label');
});

test('function-block instructions draw as the FBD block: name, type, pins, pin circles', () => {
  const { pinsOf } = require(path.join(ROOT, 'js/render/block.js'));
  const rs = rungs('function-blocks.ld');
  const ops = [
    'TON',
    'TOF',
    'TP',
    'TONR',
    'TOFR',
    'RTO',
    'RTOR',
    'CTU',
    'CTD',
    'CTUD',
    'R_TRIG',
    'F_TRIG',
    'SR',
    'RS',
  ];
  const seen = [];
  rs.forEach((r) => {
    const { svg } = drawRung(r);
    clean(svg);
    r.body.forEach((n) => {
      if (ops.indexOf(n.op) < 0) return;
      const type = n.op.toLowerCase();
      const name = first(svg, n.instance, 'b'); // instance name, bold, on top
      const kind = textAt(svg, type, 'm').find((t) => t.x === name.x);
      assert(kind && kind.y > name.y, n.op + ': type directly below the name');
      const pins = pinsOf(type);
      pins.i.forEach((p) =>
        assert(
          svg.includes('data-b="' + n.instance + '" data-p="' + p + '" data-d="i" data-ld="1"'),
          n.instance + '.' + p + ' has an input circle',
        ),
      );
      pins.o.forEach((p) =>
        assert(
          svg.includes('data-b="' + n.instance + '" data-p="' + p + '" data-d="o" data-ld="1"'),
          n.instance + '.' + p + ' has an output circle',
        ),
      );
      seen.push(n.op);
    });
  });
  assert.deepStrictEqual(seen.sort(), ops.slice().sort());
});

test('custom Ladder function blocks expand to keep long input and output pin labels apart', () => {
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
RUNG main
    XIC start_button;
    drive_instance();
END_RUNG;
`;
  const svg = renderProgram(IL.parse(source));
  const box = svg.match(/<rect class="bx" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/);
  assert(box, 'custom function-block rectangle exists');
  const bx = Number(box[1]);
  const width = Number(box[2]);
  const pinText = (name, anchor) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = svg.match(
      new RegExp(
        `<text class="m" x="([\\d.]+)" y="[\\d.]+" text-anchor="${anchor}">${escaped}</text>`,
      ),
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

test('a custom ladder FB renders and exposes its assigned output pin', () => {
  const source = `FUNCTION_BLOCK CustomDrive
VAR_OUTPUT
    measured_velocity : REAL;
END_VAR;
END_FUNCTION_BLOCK;
VAR
    drive1 : CustomDrive;
    velocity : REAL;
END_VAR;
RUNG main
    XIC start;
    drive1(measured_velocity => velocity);
END_RUNG;`;
  const svg = renderProgram(IL.parse(source));
  assert(svg.includes('data-b="drive1" data-p="measured_velocity" data-d="o" data-ld="1"'));
  assert(svg.includes('data-out-pin="measured_velocity" data-out-target="velocity"'));
  assert(svg.includes('>velocity</text>'), 'the assigned output target is visible beside the pin');
});

test('function block in a rung: pin names left and right, rung wire on the first pins', () => {
  const r = IL.parse(
    'VAR t : ton; END_VAR;\nRUNG a\n\tXIC x;\n\tTON t(PT := T#2s);\n\tOTE y;\nEND_RUNG;\n',
  ).items[1];
  const { svg } = drawRung(r);
  const inPin = /data-p="IN" data-d="i" data-ld="1" cx="([^"]+)" cy="([^"]+)"/.exec(svg);
  const qPin = /data-p="Q" data-d="o" data-ld="1" cx="([^"]+)" cy="([^"]+)"/.exec(svg);
  assert(inPin && qPin);
  assert.strictEqual(inPin[2], '0', 'IN sits on the rung wire');
  assert.strictEqual(qPin[2], '0', 'Q sits on the rung wire');
  const inName = first(svg, 'IN', 'm'),
    qName = first(svg, 'Q', 'm');
  assert(inName.x > Number(inPin[1]), 'input names are inside, right of the left edge');
  assert(qName.x < Number(qPin[1]), 'output names are inside, left of the right edge');
  const ets = first(svg, 'ET', 'm');
  assert(ets.y > qName.y, 'second output below the first');
  assert(svg.includes('>T#2s</text>'), 'the preset is written next to the PT pin');
});

test('a called block (FbCall) in a rung takes its pins from the declared type', () => {
  const { setTypes } = require(path.join(ROOT, 'js/render/ladder.js'));
  const ast = IL.parse('VAR f : sr; END_VAR;\nRUNG a\n\tXIC x;\n\tf(R := y);\nEND_RUNG;\n');
  setTypes({ f: 'sr' });
  const { svg } = drawRung(ast.items[1]);
  setTypes({});
  first(svg, 'f', 'b');
  first(svg, 'sr', 'm');
  ['S1', 'R', 'Q1'].forEach((p) => first(svg, p, 'm'));
});

test('math and compare instructions stay plain boxes (no pins)', () => {
  const r = IL.parse('RUNG a\n\tXIC x;\n\tGRT limit;\n\tOTE y;\nEND_RUNG;\n').items[0];
  assert(!/class="pin"/.test(drawRung(r).svg));
});

// ---- scopes of a block's pins ----
const SCOPED = `VAR
\tc : ctud;
END_VAR;

RUNG counters
\tXIC pulse;
\tCTUD c(PV := 10);
\tSCOPE c CD
\t\tXIC clear;
\tEND_SCOPE;
\tSCOPE c QD
\t\tOTD output5;
\tEND_SCOPE;
\tOTE full;
END_RUNG;
`;
const pinAt = (svg, p) => {
  const m = new RegExp(
    'data-p="' + p + '" data-d="[io]" data-ld="1" cx="([^"]+)" cy="([^"]+)"',
  ).exec(svg);
  assert(m, 'pin ' + p);
  return { x: Number(m[1]), y: Number(m[2]) };
};

const pinOf = (svg, instance, pin, direction) => {
  const m = new RegExp(
    'data-b="' +
      instance +
      '" data-p="' +
      pin +
      '" data-d="' +
      direction +
      '" data-ld="1" cx="([^"]+)" cy="([^"]+)"',
  ).exec(svg);
  assert(m, 'pin ' + instance + '.' + pin);
  return { x: Number(m[1]), y: Number(m[2]) };
};

test('the rung wire implicitly feeds each block default input, including a previous block output', () => {
  const r = IL.parse(
    'VAR c_up : ctu; c_down : ctd; c_both : ctud; latch_sr : sr; latch_rs : rs; END_VAR;\n' +
      'RUNG implicit_inputs\n' +
      '\tXIC pulse;\n' +
      '\tCTU c_up(CU := pulse, PV := 10);\n' +
      '\tCTD c_down(CD := pulse, PV := 10);\n' +
      '\tCTUD c_both(CU := pulse, CD := clear, PV := 10);\n' +
      '\tXIC set_pb;\n' +
      '\tSR latch_sr(S1 := set_pb, R := reset_pb);\n' +
      '\tRS latch_rs(S := set_pb, R1 := reset_pb);\n' +
      'END_RUNG;\n',
  ).items[1];
  const { svg } = drawRung(r);
  clean(svg);

  // Repeated named assignments of the first input are redundant: only the
  // contact is drawn, while other named arguments remain visible.
  assert.strictEqual(textAt(svg, 'pulse').length, 1, 'no duplicate label on CU/CD');
  assert.strictEqual(textAt(svg, 'set_pb').length, 1, 'no duplicate label on S1/S');
  first(svg, 'clear');
  first(svg, 'reset_pb');

  const pins = [
    pinOf(svg, 'c_up', 'CU', 'i'),
    pinOf(svg, 'c_down', 'CD', 'i'),
    pinOf(svg, 'c_both', 'CU', 'i'),
    pinOf(svg, 'latch_sr', 'S1', 'i'),
    pinOf(svg, 'latch_rs', 'S', 'i'),
  ];
  pins.forEach((pin) => assert.strictEqual(pin.y, 0, 'default input is on the rung wire'));
  assert(
    pins.every((pin, i) => !i || pin.x > pins[i - 1].x),
    'each preceding block output feeds the next block default input in series',
  );
  const downQ = pinOf(svg, 'c_down', 'Q', 'o');
  const bothCu = pinOf(svg, 'c_both', 'CU', 'i');
  assert.strictEqual(downQ.y, 0, 'c_down.Q stays on the rung wire');
  assert(downQ.x < bothCu.x, 'c_down.Q is wired into c_both.CU');
  assert(pinOf(svg, 'c_both', 'CD', 'i').y > 0, 'the other named input stays a side pin');
});

test('a scoped output pin: its logic is on its own row, to the right of the box, not in series', () => {
  const r = IL.parse(SCOPED).items[1];
  const { svg, s } = drawRung(r);
  clean(svg);
  assert(!/SCOPE c/.test(svg), 'no dashed scope frame');
  const qd = pinAt(svg, 'QD');
  const out = first(svg, 'output5');
  const full = first(svg, 'full');
  assert(out.x > qd.x, 'the coil is right of the pin');
  assert(out.y > full.y, 'on a row below the rung wire');
  assert.strictEqual(out.y + 20, qd.y, 'the row is at the height of its pin: the wire is straight');
  assert(!/ V[\d.]+ H/.test(svg), 'no bent wires');
  assert(s.fanned, 'the rung ends in several places');
  assert(
    ENDS.some((e) => e.y > 0),
    'the scope row ends at the right rail',
  );
  assert(
    ENDS.some((e) => e.y === 0),
    'and so does the rung wire',
  );
});

test('a side input of the first block is fed directly from the left power rail', () => {
  const svg = renderProgram(IL.parse(SCOPED));
  const cd = pinAt(svg, 'CD');
  const clear = first(svg, 'clear');
  const pulse = first(svg, 'pulse');
  assert(clear.x < cd.x, 'the contact is left of the pin');
  assert(clear.y > pulse.y, 'below the rung wire');
  assert.strictEqual(clear.y + 18, cd.y, 'straight into its pin, no bend');
  assert(
    new RegExp('<line class="w" x1="28" y1="' + cd.y + '" x2="').test(svg),
    'a straight feed starts at the left power rail',
  );
  assert(!/class="stub"/.test(svg), 'no continuation square on the first block input');
});

test('first, middle and last blocks use the correct side-pin boundary connections', () => {
  const src = `VAR a : ctud; m : ctud; b : ctud; END_VAR;
RUNG pin_boundaries
  CTUD a();
  SCOPE a CD
    XIC a_cd;
  END_SCOPE;
  SCOPE a QD
    OTE a_qd;
  END_SCOPE;
  CTUD m();
  SCOPE m CD
    XIC m_cd;
  END_SCOPE;
  SCOPE m QD
    OTE m_qd;
  END_SCOPE;
  CTUD b();
  SCOPE b CD
    XIC b_cd;
  END_SCOPE;
  SCOPE b QD
    OTE b_qd;
  END_SCOPE;
END_RUNG;`;
  const svg = renderProgram(IL.parse(src));
  const aCd = first(svg, 'a_cd');
  const mCd = first(svg, 'm_cd');
  const bCd = first(svg, 'b_cd');
  const aQd = first(svg, 'a_qd');
  const mQd = first(svg, 'm_qd');
  const bQd = first(svg, 'b_qd');
  const squares = [...svg.matchAll(/<rect class="stub" x="([\d.]+)" y="([\d.]+)"/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
  const atRow = (label, rowOffset, before) =>
    squares.some(
      (p) =>
        p.y + 4 === label.y + rowOffset &&
        (before === undefined ? true : before ? p.x < label.x : p.x > label.x),
    );
  assert(atRow(mCd, 18, true), 'the middle block input begins with a square before its contact');
  assert(atRow(bCd, 18, true), 'the last block input begins with a square before its contact');
  assert(atRow(aQd, 20, false), 'the first block output coil ends in a square');
  assert(atRow(mQd, 20, false), 'the middle block output coil ends in a square');
  assert(!atRow(aCd, 18, true), 'the first block input is not disconnected from the left rail');
  assert(!atRow(bQd, 20, false), 'the last block output is not terminated by a square');
  const rightRail = Math.max(
    ...(svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map((m) =>
      Number(m.match(/x1="([\d.]+)"/)[1]),
    ),
  );
  assert(
    new RegExp(
      '<line class="w" x1="[\\d.]+" y1="' + (bQd.y + 20) + '" x2="' + rightRail + '"',
    ).test(svg),
    'the last block output continues to the right power rail',
  );
});

test('a leading BRANCH in a power-rail-fed SCOPE fans directly from the left rail', () => {
  const svg = renderProgram(IL.parse(read('scope-ladder.ld')));
  // In the load_latch example, the R SCOPE is fed from the left power rail.
  // Both alternatives should get their own horizontal feed from that rail;
  // the branch group must not add a second, local splitter between the rail
  // and the two contacts.
  const lines = [
    ...svg.matchAll(/<line class="w" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"\/>/g),
  ].map((m) => m.slice(1).map(Number));
  const rail = Math.min(...lines.map((l) => l[0]));
  const branchContacts = ['reset_pb', 'manual_unload'].map((n) => first(svg, n).y);
  const feeds = lines.filter(
    (l) => l[0] === rail && l[1] === l[3] && l[2] - l[0] < 60 && l[1] > 500,
  );
  assert(feeds.length >= 2, 'each alternative has its own feed from the rail');
  const rows = feeds.map((l) => l[1]).slice(-2);
  assert(rows[1] > rows[0] && branchContacts[1] > branchContacts[0]);
  const verticals = lines.filter((l) => l[0] === l[2] && l[1] <= rows[0] && l[3] >= rows[1]);
  assert(
    !verticals.some((l) => l[0] < feeds[0][2] + 10),
    'no redundant vertical splitter inside the input SCOPE',
  );
  assert(
    verticals.some((l) => l[0] > feeds[0][2] + 40),
    'the paths still merge on their common right side',
  );
});

test('a BRANCH later in a SCOPE keeps its local splitter', () => {
  const source = `VAR f : custom_latch; END_VAR;
RUNG local_scope_branch
  FUN f();
  SCOPE f set
    XIC permit_set;
    BRANCH XIC manual;
    END_BRANCH;
    BRANCH XIC automatic;
    END_BRANCH;
    JOIN OR;
  END_SCOPE;
END_RUNG;`;
  const svg = renderProgram(IL.parse(source));
  const permit = first(svg, 'permit_set');
  const bars = (
    svg.match(/<line class="w" x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"\/>/g) || []
  )
    .map((l) => l.match(/"([\d.]+)"/g).map((n) => Number(n.replace(/"/g, ''))))
    .filter((l) => l[3] - l[1] === ROW_PITCH);
  assert(
    bars.some((l) => l[0] > permit.x),
    'a branch after preceding SCOPE logic needs a local splitter',
  );
  assert(svg.includes('>permit_set</text>'));
});

test('a scope on a main pin stays inline; rows of different pins do not overlap', () => {
  const r = IL.parse(
    'VAR t : tonr; END_VAR;\nRUNG a\n\tXIC x;\n\tTONR t();\n\tSCOPE t IN\n\t\tXIC y;\n\tEND_SCOPE;\n\tSCOPE t ET\n\t\tOTE e1;\n\tEND_SCOPE;\n\tSCOPE t Q\n\t\tOTE q1;\n\tEND_SCOPE;\nEND_RUNG;\n',
  ).items[1];
  const { svg } = drawRung(r);
  assert(!/SCOPE t\.(IN|Q|ET)/.test(svg), 'SCOPE labels are source-only');
  assert(!/SCOPE t\.ET/.test(svg));
});

test('FUN draws as a typed block with a default rung input and scoped named pins', () => {
  const { setTypes } = require(path.join(ROOT, 'js/render/ladder.js'));
  const ast = IL.parse(
    'VAR f : custom_latch; END_VAR;\n' +
      'RUNG user_function\n' +
      '\tXIC enable;\n' +
      '\tFUN f(in := enable);\n' +
      '\tSCOPE f set\n' +
      '\t\tXIC start;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE f reset\n' +
      '\t\tXIO stop;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE f out\n' +
      '\t\tOTE done;\n' +
      '\tEND_SCOPE;\n' +
      'END_RUNG;\n',
  );
  setTypes({ f: 'custom_latch' });
  const { svg, s } = drawRung(ast.items[1]);
  setTypes({});
  clean(svg);
  first(svg, 'f', 'b');
  first(svg, 'custom_latch', 'm');
  assert.strictEqual(textAt(svg, 'enable').length, 1, 'FUN.in is not labelled a second time');
  const defaultIn = pinAt(svg, 'in');
  const set = pinAt(svg, 'set');
  const reset = pinAt(svg, 'reset');
  const out = pinAt(svg, 'out');
  assert.strictEqual(defaultIn.y, 0, 'the rung wire enters FUN.in');
  assert(set.y > defaultIn.y && reset.y > set.y, 'named input scopes have their own pins');
  assert.strictEqual(out.y, 0, 'the default output remains on the rung wire');
  assert(
    first(svg, 'start').x < Number(/data-p="set" data-d="i" data-ld="1" cx="([^"]+)"/.exec(svg)[1]),
  );
  assert(first(svg, 'done').x > out.x, 'the output scope follows the block output');
  assert(!/SCOPE|class="sc"/.test(svg), 'scope syntax is not drawn');
  assert(s.down > 0, 'the rung grows to fit the input scope rows');
});

test('FUN infers custom pin directions when its declared type is not in the block library', () => {
  const { setTypes } = require(path.join(ROOT, 'js/render/ladder.js'));
  const ast = IL.parse(
    'VAR f : custom_latch; END_VAR;\n' +
      'RUNG custom_function\n' +
      '\tXIC enable;\n' +
      '\tFUN f();\n' +
      '\tSCOPE f set\n' +
      '\t\tXIC start;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE f reset\n' +
      '\t\tXIO stop;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE f ready\n' +
      '\t\tOTE ready_lamp;\n' +
      '\tEND_SCOPE;\n' +
      'END_RUNG;\n',
  );
  setTypes({ f: 'custom_latch' });
  const { svg } = drawRung(ast.items[1]);
  setTypes({});
  first(svg, 'custom_latch', 'm');
  pinAt(svg, 'in');
  const set = pinAt(svg, 'set');
  const reset = pinAt(svg, 'reset');
  const ready = pinAt(svg, 'ready');
  assert(set.y > 0 && reset.y > set.y, 'contact-driven scopes are input pins');
  assert(ready.y > 0, 'coil-driven scopes are output pins');
  assert(first(svg, 'ready_lamp').x > ready.x, 'the output coil is to the right of its pin');
  assert(!/SCOPE|class="sc"/.test(svg), 'scope syntax is not drawn');
});

test('FUN without a declared type still renders using its default pins and scoped pins', () => {
  const ast = IL.parse(
    'RUNG anonymous_function\n' +
      '\tXIC enable;\n' +
      '\tFUN latch1();\n' +
      '\tSCOPE latch1 set\n' +
      '\t\tXIC start;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE latch1 reset\n' +
      '\t\tXIC stop;\n' +
      '\tEND_SCOPE;\n' +
      '\tSCOPE latch1 out\n' +
      '\t\tOTE done;\n' +
      '\tEND_SCOPE;\n' +
      'END_RUNG;\n',
  );
  const { svg } = drawRung(ast.items[0]);
  first(svg, 'latch1', 'b');
  first(svg, 'FUN', 'm');
  pinAt(svg, 'in');
  pinAt(svg, 'set');
  pinAt(svg, 'reset');
  pinAt(svg, 'out');
  assert(!/SCOPE|class="sc"/.test(svg), 'scope syntax is not drawn');
});

test('scope rows of neighbouring pins are stacked, not on top of each other', () => {
  const r = IL.parse(
    'VAR c : ctud; END_VAR;\nRUNG a\n\tXIC x;\n\tCTUD c();\n\tSCOPE c QD\n\t\tOTE a1;\n\tEND_SCOPE;\n\tSCOPE c CV\n\t\tOTE a2;\n\tEND_SCOPE;\nEND_RUNG;\n',
  ).items[1];
  const { svg, s } = drawRung(r);
  const a1 = first(svg, 'a1'),
    a2 = first(svg, 'a2');
  assert(a2.y - a1.y >= 40, 'one coil height apart at least');
  assert(s.down >= a2.y, 'the rung is tall enough for the last row');
});

test('an input row of a later block starts with a continuation square, below what is left of the block', () => {
  const { resetEnds } = require(path.join(ROOT, 'js/render/ladder.js'));
  const r = IL.parse(
    'VAR a : ctu; c : ctud; END_VAR;\nRUNG x\n\tXIC p;\n\tCTU a(PV := 1);\n\tCTUD c();\n\tSCOPE c R\n\t\tXIC rst;\n\tEND_SCOPE;\nEND_RUNG;\n',
  ).items[1];
  resetEnds(0); // the left rail is at x = 0, the rung starts at 6
  const svg = series(r.body, true).draw(6, 0);
  clean(svg);
  const pinOf = (blk, p) => {
    const m = new RegExp(
      'data-b="' + blk + '" data-p="' + p + '" data-d="[io]" data-ld="1" cx="([^"]+)" cy="([^"]+)"',
    ).exec(svg);
    assert(m, blk + '.' + p);
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  const pin = pinOf('c', 'R');
  const aBottom = pinOf('a', 'PV').y + 14; // the bottom edge of the CTU box
  assert(pin.y > aBottom, 'the pin is below the box to its left');
  const stub = new RegExp('<rect class="stub" x="[\\d.]+" y="' + (pin.y - 4) + '"');
  assert(stub.test(svg), 'a continuation square starts the input row');
  const wire = new RegExp('<line class="w" x1="0" y1="' + pin.y + '" x2="');
  assert(!wire.test(svg), 'a later block input does not reconnect to the left power rail');
  assert(!/class="r"/.test(svg), 'no short power rail is drawn before the contact');
  resetEnds();
});

test('first-block output rows end in squares, while last-block output rows reach the right rail', () => {
  const r = IL.parse(
    'VAR a : ctu; c : ctud; END_VAR;\nRUNG x\n\tXIC p;\n\tCTU a();\n\tSCOPE a CV\n\t\tOTE first_output;\n\tEND_SCOPE;\n\tCTUD c();\n\tSCOPE c CV\n\t\tOTE last_output;\n\tEND_SCOPE;\nEND_RUNG;\n',
  ).items[1];
  const { svg } = drawRung(r);
  clean(svg);
  assert.strictEqual(count(svg, /class="stub"/g), 1, 'one stub at the first block output');
  const stub = /class="stub" x="([\d.]+)" y="([\d.]+)"/.exec(svg);
  const firstOutput = first(svg, 'first_output'),
    lastOutput = first(svg, 'last_output');
  assert(Number(stub[1]) > firstOutput.x, 'the square follows the first block output coil');
  assert.strictEqual(Number(stub[2]) + 4, firstOutput.y + 20, 'the square is on the output row');
  assert(lastOutput.x > firstOutput.x, 'the last block output is further right');
  // The last output row and the rung wire both continue to the right rail.
  assert.strictEqual(ENDS.length, 2, 'ends: the rung wire and the last block output');
  assert(
    ENDS.every((e) => e.x > Number(stub[1])),
    'no rail wire starts at the first block output stub',
  );
});

test('rows outside the top level (BRANCH) always end in a stub: there is no rail to reach', () => {
  const r = IL.parse(
    'VAR c : ctud; END_VAR;\nRUNG x\n\tBRANCH\n\t\tCTUD c();\n\t\tSCOPE c CV\n\t\t\tOTE o;\n\t\tEND_SCOPE;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC y;\n\tEND_BRANCH;\n\tOTE z;\nEND_RUNG;\n',
  ).items[1];
  const { svg } = drawRung(r);
  assert.strictEqual(count(svg, /class="stub"/g), 1);
});

// ---- IEC contacts and coils ----
test('IEC contacts and coils: each symbol draws its IEC letter', () => {
  const r = IL.parse(read('iec-contacts-coils.ld')).items.filter((i) => i.type === 'Rung');
  const glyph = (op) => {
    const node = q.flat({ items: r }).find((n) => n.op === op);
    assert(node, 'example uses ' + op);
    const { svg } = drawRung({ body: [node] });
    clean(svg);
    return (svg.match(/<text class="b"[^>]*>([^<]*)<\/text>/) || [])[1];
  };
  const expected = {
    XIC: undefined,
    XIO: '/',
    XIP: 'P',
    XIN: 'N',
    OTE: undefined,
    OTD: '/',
    OTL: 'S',
    OTU: 'R',
    OTP: 'P',
    OTN: 'N',
  };
  Object.keys(expected).forEach((op) => assert.strictEqual(glyph(op), expected[op], op));
});

test('IEC contacts and coils: the example draws as a whole page', () => {
  const svg = renderProgram(IL.parse(read('iec-contacts-coils.ld')));
  assert.strictEqual(typeof svg, 'string');
  clean(svg);
});

test('the consolidated numeric JOIN example renders every operator and output', () => {
  const file = 'join-numeric.ld';
  const ast = IL.parse(read(file));
  const svg = renderProgram(ast);
  clean(svg);
  ['JOIN ADD', 'JOIN SUB', 'JOIN MUL', 'JOIN DIV'].forEach((label) =>
    assert(svg.includes(label), file + ' shows ' + label),
  );
  [
    'input_number',
    'add_result',
    'subtract_result',
    'multiply_result',
    'divide_result',
    'over_threshold',
  ].forEach((label) => assert(svg.includes(label), file + ' renders ' + label));
});

// ---- column grid: elements are aligned by position across the rungs of a program ----
const xsOf = (svg, label, cls) => textAt(svg, label, cls).map((t) => t.x);

test('grid: the first contacts of all rungs, and the blocks of each column, line up', () => {
  const svg = renderProgram(IL.parse(read('function-blocks.ld')));
  const starts = xsOf(svg, 'start_pb');
  assert(starts.length >= 3 && new Set(starts).size === 1, 'start_pb is in column 0 everywhere');
  // block names are centred over the body of the block, so equal x means equal columns
  const col1 = ['t_on', 't_ret', 'c_up', 'rt', 'latch_sr'].map((n) => first(svg, n, 'b').x);
  assert.strictEqual(new Set(col1).size, 1, 'second column: ' + col1);
  const col2 = ['t_off', 't_offr', 'c_down', 'ft', 'latch_rs'].map((n) => first(svg, n, 'b').x);
  assert.strictEqual(new Set(col2).size, 1, 'third column: ' + col2);
  const col3 = ['t_pulse', 't_rto', 'c_both'].map((n) => first(svg, n, 'b').x);
  assert.strictEqual(new Set(col3).size, 1, 'fourth column: ' + col3);
});

test('grid: coils of different rungs share one column at the right power rail', () => {
  const svg = renderProgram(IL.parse(read('function-blocks.ld')));
  const coils = ['lamp', 'full', 'latched'].map((n) => first(svg, n).x);
  assert.strictEqual(new Set(coils).size, 1, 'coils are in one column: ' + coils);
  const rails = (svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map((l) =>
    Number(l.match(/x1="([\d.]+)"/)[1]),
  );
  const rail = Math.max(...rails);
  const left = Math.min(...rails);
  const gapRight = rail - coils[0];
  const gapLeft = first(svg, 'start_pb').x - left;
  assert(Math.abs(gapRight - gapLeft) < 12, 'gap to the right rail ~ gap to the left rail');
});

test('grid: a coil is pushed to the right even when its rung is short', () => {
  const ast = IL.parse(
    'RUNG a\n\tXIC a;\n\tXIC b;\n\tXIC c;\n\tXIC d;\n\tOTE out1;\nEND_RUNG;\nRUNG b\n\tXIC e;\n\tOTE out2;\nEND_RUNG;\n',
  );
  const svg = renderProgram(ast);
  assert.strictEqual(first(svg, 'out1').x, first(svg, 'out2').x);
  assert(first(svg, 'out2').x > first(svg, 'e').x + 200, 'far from the contact');
});

test('grid: the coils of a SPLIT fan, including the one before the SPLIT, stand in one column', () => {
  const svg = renderProgram(IL.parse(read('iec-contacts-coils.ld')));
  assert.strictEqual(first(svg, 'idle_lamp').x, textAt(svg, 'alarm')[0].x, 'one coil column');
  const motorCoil = textAt(svg, 'motor').find((t) => t.y < first(svg, 'idle_lamp').y);
  assert.strictEqual(motorCoil.x, first(svg, 'idle_lamp').x, 'motor and idle_lamp are parallel');
  assert(first(svg, 'idle_lamp').y > motorCoil.y, 'idle_lamp is on the side path below');
});

test('grid: fan paths end in the coil column and every path reaches the right rail', () => {
  const svg = renderProgram(IL.parse(read('branches-splits.ld')));
  const coils = ['run_lamp', 'horn', 'motor_ok'].map((n) => first(svg, n).x);
  assert.strictEqual(new Set(coils).size, 1, 'outputs of the fan share a column: ' + coils);
  const rail = Math.max(
    ...(svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map((l) =>
      Number(l.match(/x1="([\d.]+)"/)[1]),
    ),
  );
  assert(coils[0] < rail && rail - coils[0] < PITCH_MIN, 'close to the right rail');
});

test('grid: contacts feeding the input pins of a block stand in the column before it', () => {
  const svg = renderProgram(IL.parse(read('scope-ladder.ld')));
  const xs = ['part_in', 'part_out', 'reset_pb'].map((n) => first(svg, n).x);
  assert.strictEqual(new Set(xs).size, 1, 'one column: ' + xs);
  const bay = first(svg, 'bay', 'b').x;
  assert(xs[0] < bay, 'left of the block');
});

test('grid: coils reading the output pins of a block stand in the coil column', () => {
  const svg = renderProgram(IL.parse(read('scope-ladder.ld')));
  const xs = ['bay_full', 'bay_empty', 'not_empty_lamp'].map((n) => first(svg, n).x);
  assert.strictEqual(new Set(xs).size, 1, 'one column: ' + xs);
  assert(xs[0] > first(svg, 'bay', 'b').x + 120, 'well right of the block');
});

test('grid: a rung of column widths from every rung makes all rungs equally wide', () => {
  const svg = renderProgram(IL.parse(read('function-blocks.ld')));
  clean(svg);
  const rails = new Set(
    (svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map(
      (l) => l.match(/x1="([\d.]+)"/)[1],
    ),
  );
  assert.strictEqual(rails.size, 2, 'one left and one right rail x for the whole program');
});

test('grid: the SVG is wide enough for a long rung comment', () => {
  const comment = 'x'.repeat(120);
  const svg = renderProgram(
    IL.parse('// ' + comment + '\nRUNG a\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n'),
  );
  const width = Number(/<svg[^>]* width="([\d.]+)"/.exec(svg)[1]);
  assert(width >= (comment.length + 3) * 8, 'comment fits: ' + width);
});

test('grid: drawing a rung through the grid twice gives the same output', () => {
  const src = read('scope-ladder.ld');
  assert.strictEqual(renderProgram(IL.parse(src)), renderProgram(IL.parse(src)));
});

// ---- anchors, centred blocks, NOT, and a JOIN bar shared with the output fan ----
const dots = (svg) => (svg.match(/class="dot"/g) || []).length;

test('NOT is drawn as --| NOT |-- and takes no operand', () => {
  const svg = renderProgram(IL.parse('RUNG r\n\tXIC a;\n\tNOT;\n\tOTE b;\nEND_RUNG;\n'));
  assert(textAt(svg, 'NOT', 'b').length === 1, 'the word NOT is drawn once');
  assert(
    first(svg, 'NOT', 'b').y > first(svg, 'a').y,
    'the label of a contact sits above its wire',
  );
});

test('anchors: a contact lines up with the contacts inside a BRANCH group of another rung', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG g\n\tBRANCH\n\t\tXIC p;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC q;\n\tEND_BRANCH;\n\tOTE o1;\nEND_RUNG;\n' +
        'RUNG c\n\tXIC r;\n\tOTE o2;\nEND_RUNG;\n',
    ),
  );
  assert.strictEqual(first(svg, 'p').x, first(svg, 'q').x);
  assert.strictEqual(
    first(svg, 'p').x,
    first(svg, 'r').x,
    'plain contact under the group contacts',
  );
});

test('a block alone in its rung stands on the grid, like the blocks of the other rungs', () => {
  const svg = renderProgram(
    IL.parse(
      // the wide group takes two columns of rung g; rung c is not stretched to fit it
      'RUNG g\n\tBRANCH\n\t\tXIC p;\n\t\tXIC q;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC s;\n\tEND_BRANCH;\n\tOTE o1;\nEND_RUNG;\n' +
        'RUNG c\n\tXIC a;\n\tTON t1(PT := T#1s);\n\tOTE x;\nEND_RUNG;\n',
    ),
  );
  const a = first(svg, 'a').x;
  const x = first(svg, 'x').x;
  const t = first(svg, 't1', 'b').x;
  // `a` is centred in column 0, the block in the middle of columns 1-2, the coil in column 4
  assert.strictEqual(t - a, 1.5 * PITCH_MIN, 'block spans columns 1 and 2');
  assert.strictEqual(x - a, MIN_COLS * PITCH_MIN, 'coil in the coil column');
});

test('a block in a fan path stands in the middle between the bar and the coils', () => {
  const svg = renderProgram(IL.parse(read('branches-splits.ld')));
  const bar = first(svg, 'motor').x; // the contact that feeds the fan
  const coil = first(svg, 'horn').x;
  const t = first(svg, 'timer1', 'b').x;
  assert(t > bar + 100 && t < coil - 100, 'between the bar and the coils');
  assert(Math.abs(t - (bar + coil) / 2) < 80, 'roughly centred');
});

test('Siemens network: branch rows line up, one shared bar, coil before the SPLIT on the top row', () => {
  const svg = renderProgram(IL.parse(read('not-element.ld')));
  assert.strictEqual(first(svg, 'req_a').x, first(svg, 'req_b').x, 'contacts in one column');
  assert.strictEqual(first(svg, 'lamp_a').x, first(svg, 'lamp_b').x, 'lamps in one column');
  assert.strictEqual(
    first(svg, 'accepted').x,
    first(svg, 'rejected').x,
    'outputs in the coil column',
  );
  assert.strictEqual(
    first(svg, 'accepted').y,
    first(svg, 'lamp_a').y,
    'accepted is on the top row',
  );
  assert.strictEqual(
    first(svg, 'rejected').y,
    first(svg, 'lamp_b').y,
    'rejected is on the second row',
  );
  assert(textAt(svg, 'NOT', 'b')[0].x < first(svg, 'rejected').x, 'NOT is before its coil');
  assert.strictEqual(dots(svg), 0, 'the JOIN bar is the fan bar: no extra junction dots');
  // one bar from the top row to the second row, reaching both
  const bars = [
    ...svg.matchAll(/<line class="w" x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"\/>/g),
  ];
  const topY = first(svg, 'accepted').y + 20;
  const lowY = first(svg, 'rejected').y + 20;
  assert(
    bars.some((m) => Number(m[2]) <= topY && Number(m[3]) >= lowY),
    'a vertical bar joins the top and the second row',
  );
});

test('the symbols of different BRANCH paths line up, whatever the lengths of their names', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG r\n\tBRANCH\n\t\tXIC start_pb;\n\t\tOTE a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC main_markerrrrrr;\n\t\tOTE a_much_longer_coil_name;\n\tEND_BRANCH;\n\tOTE out;\nEND_RUNG;\n',
    ),
  );
  assert.strictEqual(first(svg, 'start_pb').x, first(svg, 'main_markerrrrrr').x, 'contacts');
  assert.strictEqual(first(svg, 'a').x, first(svg, 'a_much_longer_coil_name').x, 'coils in a path');
});

test('a seal-in rung looks the same for every name length (no splitter appears at the rail)', () => {
  for (let n = 1; n <= 45; n++) {
    const name = 'm'.repeat(n);
    const svg = renderProgram(
      IL.parse(
        `RUNG r\n\tBRANCH\n\t\tXIC start_pb;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC ${name};\n\tEND_BRANCH;\n\tXIO stop_pb;\n\tOTE motor;\nEND_RUNG;\n`,
      ),
    );
    assert.strictEqual(dots(svg), 0, `no junction dots with a ${n}-character name`);
    assert.strictEqual(
      first(svg, 'start_pb').x,
      first(svg, name).x,
      `aligned with ${n} characters`,
    );
  }
});

// ---- the spacing rule (Siemens TIA Portal): equal columns, whole rows, one coil column ----
const textXs = (svg, labels) => labels.map((n) => first(svg, n).x);
const diffs = (xs) => xs.slice(1).map((x, i) => x - xs[i]);
const railsOf = (svg) =>
  (svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/g) || []).map((l) =>
    Number(l.match(/x1="([\d.]+)"/)[1]),
  );

test('spacing: consecutive contacts are exactly one pitch apart, whatever their names', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG a\n\tXIC a;\n\tXIC much_longer_name;\n\tXIC b;\n\tXIC cc;\n\tOTE out;\nEND_RUNG;\n',
    ),
  );
  const xs = textXs(svg, ['a', 'much_longer_name', 'b', 'cc']);
  diffs(xs).forEach((d) => assert.strictEqual(d, PITCH_MIN, 'pitch between contacts: ' + xs));
});

test('spacing: a long name in one rung does not make columns unequal in another', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG a\n\tXIC x1;\n\tXIC x2;\n\tXIC x3;\n\tOTE o1;\nEND_RUNG;\n' +
        'RUNG b\n\tXIC an_extremely_long_operand_name;\n\tXIC y2;\n\tOTE o2;\nEND_RUNG;\n',
    ),
  );
  const a = diffs(textXs(svg, ['x1', 'x2', 'x3']));
  const b = diffs(textXs(svg, ['an_extremely_long_operand_name', 'y2']));
  const pitch = a[0];
  assert(
    [...a, ...b].every((d) => d === pitch),
    `one pitch everywhere: ${a} ${b}`,
  );
  assert(
    pitch >= 'an_extremely_long_operand_name'.length * 7.3,
    'the pitch holds the longest name',
  );
  assert.strictEqual(pitch % 10, 0, 'the pitch is rounded to the 10 px grid');
});

test('spacing: the coil column is the same in every rung, after at least MIN_COLS columns', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG a\n\tXIC p;\n\tOTE o1;\nEND_RUNG;\nRUNG b\n\tXIC p;\n\tXIC q;\n\tXIC r;\n\tOTE o2;\nEND_RUNG;\n',
    ),
  );
  const [o1, o2, p] = textXs(svg, ['o1', 'o2', 'p']);
  assert.strictEqual(o1, o2, 'coils of a short and a long rung stand at one x');
  assert.strictEqual(
    o1 - p,
    MIN_COLS * PITCH_MIN,
    'the coil is MIN_COLS columns after the first contact',
  );
  const rails = railsOf(svg);
  assert.strictEqual(
    Math.max(...rails) - o1,
    first(svg, 'p').x - Math.min(...rails),
    'the coil is as far from the right rail as the first contact from the left rail',
  );
});

test('spacing: a rung longer than MIN_COLS pushes the coil column of every rung right, equally', () => {
  const long =
    'RUNG a\n' +
    ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `\tXIC ${n};\n`).join('') +
    '\tOTE o1;\nEND_RUNG;\n';
  const svg = renderProgram(IL.parse(long + 'RUNG b\n\tXIC g;\n\tOTE o2;\nEND_RUNG;\n'));
  assert.strictEqual(first(svg, 'o1').x, first(svg, 'o2').x);
  assert.strictEqual(first(svg, 'o1').x - first(svg, 'a').x, 6 * PITCH_MIN);
});

test('spacing: parallel paths are a whole number of rows apart', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG a\n\tBRANCH\n\t\tXIC p;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC q;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC r;\n\tEND_BRANCH;\n\tOTE o;\nEND_RUNG;\n' +
        'RUNG b\n\tXIC a;\n\tOTE o1;\n\tSPLIT\n\t\tOTE o2;\n\tEND_SPLIT;\nEND_RUNG;\n',
    ),
  );
  const ys = ['p', 'q', 'r'].map((n) => first(svg, n).y);
  diffs(ys).forEach((d) => assert.strictEqual(d % ROW_PITCH, 0, 'branch rows: ' + ys));
  const fan = [first(svg, 'o1').y, first(svg, 'o2').y];
  assert.strictEqual((fan[1] - fan[0]) % ROW_PITCH, 0, 'fan rows: ' + fan);
});

test('spacing: a path below a tall block is a whole number of rows down, clear of the block', () => {
  const svg = renderProgram(
    IL.parse(
      'VAR c : ctud; END_VAR;\nRUNG a\n\tXIC a;\n\tBRANCH\n\t\tCTUD c();\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC q;\n\tEND_BRANCH;\n\tOTE o;\nEND_RUNG;\n',
    ),
  );
  const gap = first(svg, 'q').y - first(svg, 'a').y; // contact labels sit at the same offset above their wires
  assert.strictEqual(gap % ROW_PITCH, 0, 'whole rows: ' + gap);
  assert(
    gap >= 2 * ROW_PITCH,
    'the CTUD is taller than one row, so the next path is two rows down: ' + gap,
  );
});

test('spacing: the vertical bars of a BRANCH group stand on column boundaries', () => {
  const svg = renderProgram(
    IL.parse(
      'RUNG a\n\tXIC s;\n\tBRANCH\n\t\tXIC p;\n\t\tXIC q;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC r;\n\tEND_BRANCH;\n\tXIC t;\n\tOTE o;\nEND_RUNG;\n',
    ),
  );
  const rail = Math.min(...railsOf(svg)) + 6;
  // (the plates of the contacts are vertical lines too; the bars are at least a row tall)
  const bars = (
    svg.match(/<line class="w" x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"\/>/g) || []
  )
    .map((l) => (l.match(/"[\d.]+"/g) || []).map((n) => Number(n.replace(/"/g, ''))))
    .filter((l) => l[3] - l[1] >= ROW_PITCH)
    .map((l) => l[0]);
  assert(bars.length >= 2, 'the group draws its bars');
  bars.forEach((x) =>
    assert.strictEqual((x - rail) % PITCH_MIN, 0, `bar at ${x} is on a boundary`),
  );
  // contacts inside the group are centred in the columns that follow `s`
  const s0 = first(svg, 's').x;
  assert.strictEqual(first(svg, 'p').x - s0, PITCH_MIN);
  assert.strictEqual(first(svg, 'q').x - s0, 2 * PITCH_MIN);
  assert.strictEqual(first(svg, 'r').x, first(svg, 'p').x, 'second path starts in the same column');
  assert.strictEqual(
    first(svg, 't').x - s0,
    3 * PITCH_MIN,
    'the contact after the group is in the column after it',
  );
});

test('spacing: function blocks take at least BLOCK_MIN_COLS columns and stand centred on them', () => {
  const svg = renderProgram(
    IL.parse(
      'VAR t1 : ton; t2 : ton; END_VAR;\nRUNG a\n\tXIC a;\n\tTON t1(PT := T#1s);\n\tOTE x;\nEND_RUNG;\n' +
        'RUNG b\n\tXIC a;\n\tTON t2(PT := T#500ms);\n\tOTE y;\nEND_RUNG;\n',
    ),
  );
  const a = first(svg, 'a').x;
  const [t1, t2] = textXs(svg, ['t1', 't2']).map((x) => x);
  assert.strictEqual(t1, t2, 'blocks of different rungs share a column');
  assert.strictEqual(t1 - a, ((BLOCK_MIN_COLS + 1) / 2) * PITCH_MIN);
});

test('spacing: the same program laid out twice, or with names renamed to the same length, is identical in x', () => {
  const a = renderProgram(IL.parse('RUNG a\n\tXIC aaaa;\n\tXIO bbbb;\n\tOTE cccc;\nEND_RUNG;\n'));
  const b = renderProgram(IL.parse('RUNG a\n\tXIC dd;\n\tXIO eeeeeeee;\n\tOTE ff;\nEND_RUNG;\n'));
  assert.deepStrictEqual(
    textXs(a, ['aaaa', 'bbbb', 'cccc']),
    textXs(b, ['dd', 'eeeeeeee', 'ff']),
    'positions do not depend on the length of the names',
  );
});

console.log('\n' + passed + ' ladder layout tests passed');

// The continuation squares of a pin row are click targets that name their pin.
{
  const IL2 = require(path.join(ROOT, 'js/il.js'));
  const { renderProgram } = require(path.join(ROOT, 'js/render/program.js'));
  const ast = IL2.parse(`VAR
    a : bool;
    b : bool;
    c : bool;
    d : bool;
    first_block : ctud;
    middle_block : ctud;
    last_block : ctud;
END_VAR;
RUNG chain
    XIC a;
    CTUD first_block(PV := 1);
    SCOPE first_block QD
        OTE d;
    END_SCOPE;
    CTUD middle_block(PV := 2);
    SCOPE middle_block CD
        XIC b;
    END_SCOPE;
    CTUD last_block(PV := 3);
END_RUNG;`);
  const svg = renderProgram(ast);
  const hits = [
    ...svg.matchAll(/<rect class="nethit" data-b="([^"]+)" data-p="([^"]+)" data-d="([io])"/g),
  ];
  assert(hits.length > 0, 'pin-row squares carry a network hit target');
  assert(
    hits.some((m) => m[1] === 'first_block' && m[2] === 'QD' && m[3] === 'o'),
    'an output row square names its block, pin and direction',
  );
  assert(
    hits.some((m) => m[1] === 'middle_block' && m[2] === 'CD' && m[3] === 'i'),
    'an input row square names its block, pin and direction',
  );
  assert.strictEqual(
    (svg.match(/class="stub"/g) || []).length,
    hits.length,
    'every continuation square has exactly one hit target',
  );
  console.log('ok   pin-row squares are clickable network handles');
}

// Selecting a function block lights up its outline only: the box must not stretch over the
// SCOPE rows (pin logic and coils) drawn beside it.
test('a function block selection box surrounds only the block outline', () => {
  const r = rung('block-pin-boundaries.ld', 'block_pin_boundaries');
  const { svg } = drawRung(r);
  const block = r.body.find(
    (e) => e.type === 'Counter' && (e.instance || e.name) === 'middle_block',
  );
  const re = new RegExp(
    '<g data-line="' +
      block.line +
      '"><rect class="hit" x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"',
  );
  const m = re.exec(svg);
  assert(m, 'the block has a selection box');
  const right = Number(m[1]) + Number(m[3]);
  // the coil of the pin's SCOPE is drawn to the right of the block and stays outside the box
  assert(
    first(svg, 'middle_down_done').x > right,
    'the output coil is not inside the selection box',
  );
});

// The first BRANCH of a group starts on the same line as the group. The drawing offers a path
// (g.fm) for that line, which the editor selects before the surrounding group.
test('every BRANCH line, including the first of a group, has its own path to select', () => {
  const r = rung('join-or.ld', 'nested');
  const { svg } = drawRung(r);
  const group = r.body[0];
  assert.strictEqual(
    group.line,
    group.branches[0].line,
    'the group starts on its first BRANCH line',
  );
  group.branches.forEach((b) =>
    assert(svg.includes('class="fm" data-from="' + b.line + '"'), 'path for BRANCH line ' + b.line),
  );
  const inner = group.branches[0].body.find((e) => e.type === 'BranchGroup');
  inner.branches.forEach((b) =>
    assert(
      svg.includes('class="fm" data-from="' + b.line + '"'),
      'path for nested BRANCH line ' + b.line,
    ),
  );
});

// A SPLIT that opens the rung keeps its bar clear of the left power rail.
{
  const { renderProgram: renderLd } = require(path.join(ROOT, 'js/render/program.js'));
  const ast = IL.parse(`RUNG r
    SPLIT
        OTE run_lamp;
    END_SPLIT;
    SPLIT
        TON timer1(PT := T#3s);
        OTE horn;
    END_SPLIT;
    XIC motor;
    OTE motor_ok;
END_RUNG;
`);
  const svg = renderLd(ast, {});
  const rail = Number(svg.match(/<line class="r" x1="([\d.]+)" y1="[\d.]+" x2="\1"/)[1]);
  const bars = Array.from(
    svg.matchAll(/<line class="w" x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"/g),
  )
    .filter((m) => Number(m[3]) > Number(m[2]) && Number(m[1]) > rail && Number(m[1]) < rail + 120)
    .map((m) => Number(m[1]));
  assert(bars.length, 'the split bar is drawn');
  assert(Math.min(...bars) - rail >= 30, 'the split bar stands clear of the power rail');
}
