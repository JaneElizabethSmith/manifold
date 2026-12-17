const assert = require('assert');
const IL = require('../../js/il.js');
const { findElement, moveToNode, contains, swapElements, swapGroupWithElement, swapBranches, swapSplits, swapFanPaths } = require('../../js/editor/nodes.js');

const source = `RUNG r
	XIC a;
	XIO b;
	OTE c;
END_RUNG;
`;
const ast = IL.parse(source);
const [a, b, c] = ast.items.find((i) => i.type === 'Rung').body;
assert(findElement(ast, b.line));
assert(contains(a, a.line) && !contains(a, b.line));

// move the first contact behind the second one: node "after b"
assert.strictEqual(moveToNode(ast, a.line, { after: b.line, before: 0 }), null);
assert.deepStrictEqual(ast.items.find((i) => i.type === 'Rung').body.map((e) => e.operand), ['b', 'a', 'c']);

// move the coil to the start of the rung: node "before b"
assert.strictEqual(moveToNode(ast, c.line, { after: 0, before: b.line }), null);
assert.deepStrictEqual(ast.items.find((i) => i.type === 'Rung').body.map((e) => e.operand), ['c', 'b', 'a']);

assert(moveToNode(ast, 9999, { after: b.line, before: 0 }));

// Dragging the only element out of one BRANCH path drops that path and inlines the one that
// remains, so the drawing collapses back onto the main rung line.
{
  const ast = IL.parse(`RUNG motor_seal_in
	BRANCH
		XIC start_pb;
	END_BRANCH;
	BRANCH
		XIC motor; // seal-in
	END_BRANCH;
	XIO stop_pb;
	XIC guard_closed;
	OTE motor;
END_RUNG;
`);
  const rung = ast.items[0];
  const [group, stop, guard, coil] = rung.body;
  const start = group.branches[0].body[0];
  assert.strictEqual(moveToNode(ast, start.line, { after: guard.line, before: 0 }), null);
  assert.deepStrictEqual(
    rung.body.map((e) => e.operand),
    ['motor', 'stop_pb', 'guard_closed', 'start_pb', 'motor'],
    'the remaining branch is inlined and start_pb lands after guard_closed',
  );
  assert(!rung.body.some((e) => e.type === 'BranchGroup'), 'the empty parallel group is gone');
  assert.strictEqual(rung.body[0].line, 6, 'the motor path keeps its own source line');
}

// Dropping the removed path's element on its sibling's end node puts it into that surviving
// path, which is then inlined and collapses upward.
{
  const ast = IL.parse(`RUNG motor_seal_in
	BRANCH
		XIC start_pb;
	END_BRANCH;
	BRANCH
		XIC motor; // seal-in
	END_BRANCH;
	XIO stop_pb;
	XIC guard_closed;
	OTE motor;
END_RUNG;
`);
  const rung = ast.items[0];
  const group = rung.body[0];
  const start = group.branches[0].body[0];
  const motor = group.branches[1].body[0];
  assert.strictEqual(moveToNode(ast, start.line, { after: motor.line, before: 0 }), null);
  assert.deepStrictEqual(
    rung.body.map((e) => e.operand),
    ['motor', 'start_pb', 'stop_pb', 'guard_closed', 'motor'],
    'start_pb follows motor in the collapsed branch',
  );
  assert(!rung.body.some((e) => e.type === 'BranchGroup'), 'the parallel group collapses upward');
}

// Dragging the only element out of a SCOPE row leaves the SCOPE (and its pin lead) empty
// instead of rejecting the move like a parallel path.
{
  const ast = IL.parse(`RUNG counter
	CTUD bay(PV := 10);
	SCOPE bay R
		XIC reset_pb;
	END_SCOPE;
END_RUNG;
RUNG latch
	SR latch1();
	SCOPE latch1 Q1
		OTE not_empty_lamp;
	END_SCOPE;
END_RUNG;
`);
  const source = ast.items[0].body.find((e) => e.type === 'Scope');
  const target = ast.items[1].body.find((e) => e.type === 'Scope');
  const reset = source.body[0];
  const svg = require('../../js/render/program.js').renderProgram(ast, { nodes: true });
  assert(
    svg.includes(`data-node-before="${target.line}"`),
    'the node between the block and its main-output SCOPE inserts into that SCOPE',
  );
  assert.strictEqual(moveToNode(ast, reset.line, { before: target.line, after: 0 }, true), null);
  assert.deepStrictEqual(source.body, [], 'the bay.R line is left empty');
  assert.deepStrictEqual(target.body.map((e) => e.operand), ['reset_pb', 'not_empty_lamp']);
}

// Without Shift a whole BRANCH group is placed on a connection node, not swapped with an
// instruction.
{
  const ast = IL.parse(`RUNG r
	BRANCH
		XIC a;
	END_BRANCH;
	BRANCH
		XIC b;
	END_BRANCH;
	XIO c;
	OTE d;
END_RUNG;
`);
  const body = ast.items[0].body;
  const group = body[0];
  const c = body[1];
  assert.strictEqual(moveToNode(ast, group.line, { after: c.line, before: 0 }), null);
  assert.deepStrictEqual(
    ast.items[0].body.map((e) => e.type),
    ['Contact', 'BranchGroup', 'Coil'],
    'the group moves to the node instead of trading places',
  );
}

// ---------------------------------------------------------------------------------------------
// Where the nodes are drawn: in the middle of every stretch of wire between two neighbours (power
// rail, symbol, block pin, bar where paths split or join), and nowhere else.
const { renderProgram } = require('../../js/render/program.js');

const nodesOf = (source) => {
  const ast = IL.parse(source);
  const svg = renderProgram(ast, { nodes: true });
  const nodes = [...svg.matchAll(/<g class="ld-node" data-node-(after|before|rung)="(\d+)">\s*<circle class="ld-node-hit" cx="([\d.]+)" cy="([\d.]+)"/g)].map(
    (m) => ({ kind: m[1], line: Number(m[2]), x: Number(m[3]), y: Number(m[4]) }),
  );
  return { ast, svg, nodes };
};
const near = (a, b, msg) => assert(Math.abs(a - b) < 0.6, `${msg}: ${a} is not ${b}`);
const lines = (svg) =>
  [...svg.matchAll(/<line class="(\w+)" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"\/>/g)].map((m) => ({
    cls: m[1],
    x1: +m[2],
    y1: +m[3],
    x2: +m[4],
    y2: +m[5],
  }));

// Contacts in a row: a node between the rail and the first contact, one between neighbours and
// one between the last contact and the right rail, each in the middle of its wire.
{
  const { ast, svg, nodes } = nodesOf(`RUNG r\n\tXIC a;\n\tXIC b;\nEND_RUNG;\n`);
  const [a, b] = ast.items.find((i) => i.type === 'Rung').body;
  assert.deepStrictEqual(
    nodes.map((n) => [n.kind, n.line]),
    [['before', a.line], ['after', a.line], ['after', b.line]],
  );
  const rails = lines(svg).filter((l) => l.cls === 'r');
  const [left, right] = [rails[0].x1, rails[1].x1];
  // the two bars of a contact are the short vertical wires, 24 high
  const bars = lines(svg).filter((l) => l.cls === 'w' && l.x1 === l.x2 && Math.abs(l.y2 - l.y1) === 24).map((l) => l.x1).sort((x, y) => x - y);
  assert.strictEqual(bars.length, 4);
  near(nodes[0].x, (left + bars[0]) / 2, 'rail -> first contact');
  near(nodes[1].x, (bars[1] + bars[2]) / 2, 'contact -> contact');
  near(nodes[2].x, (bars[3] + right) / 2, 'last contact -> rail');
}

// A rung without an element has one node in the middle between the rails; it names the rung.
{
  const { ast, svg, nodes } = nodesOf(`RUNG r\nEND_RUNG;\n`);
  const rails = lines(svg).filter((l) => l.cls === 'r');
  assert.strictEqual(nodes.length, 1);
  assert.strictEqual(nodes[0].kind, 'rung');
  assert.strictEqual(nodes[0].line, ast.items.find((i) => i.type === 'Rung').line);
  near(nodes[0].x, (rails[0].x1 + rails[1].x1) / 2, 'empty rung');
  // ... and an element can be moved into it
  const moved = IL.parse(`RUNG r\nEND_RUNG;\nRUNG s\n\tXIC a;\n\tXIC b;\nEND_RUNG;\n`);
  const [r1, r2] = moved.items.filter((i) => i.type === 'Rung');
  assert.strictEqual(
    moveToNode(moved, r2.body[0].line, { after: 0, before: 0, rung: r1.line }, true),
    null,
  );
  assert.deepStrictEqual(r1.body.map((e) => e.operand), ['a']);
  assert.deepStrictEqual(r2.body.map((e) => e.operand), ['b']);

  const blocked = IL.parse(`RUNG r\nEND_RUNG;\nRUNG s\n\tXIC a;\nEND_RUNG;\n`);
  const [br, bs] = blocked.items.filter((i) => i.type === 'Rung');
  assert.match(
    moveToNode(blocked, bs.body[0].line, { rung: br.line }, false),
    /cross-dragging/,
    'moving to another rung is gated by the toggle',
  );
}

// A BRANCH group that starts at the rail and a JOIN bar: no node on the bar or the rail, one on each
// wire next to them. The nodes name the element beside them.
{
  const { ast, nodes } = nodesOf(
    `RUNG r\n\tBRANCH\n\t\tXIC a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC b;\n\tEND_BRANCH;\n\tXIC c;\n\tOTE d;\nEND_RUNG;\n`,
  );
  const body = ast.items.find((i) => i.type === 'Rung').body;
  const [a, b] = body[0].branches.map((br) => br.body[0]);
  const c = body[1];
  const d = body[2];
  const key = (n) => `${n.kind}:${n.line}`;
  assert.deepStrictEqual(
    nodes.map(key).sort(),
    [
      `before:${a.line}`, // rail -> a
      `after:${a.line}`, // a -> bar
      `before:${b.line}`, // rail -> b
      `after:${b.line}`, // b -> bar
      `before:${c.line}`, // bar -> c
      `after:${c.line}`, // c -> d
      `after:${d.line}`, // d -> right rail
    ].sort(),
  );
  // the two paths are on their own rows, and the bar -> c node is on the main wire
  const at = (n) => nodes.find((x) => key(x) === n);
  assert(at(`before:${b.line}`).y > at(`before:${a.line}`).y);
  assert.strictEqual(at(`before:${c.line}`).y, at(`before:${a.line}`).y);
}

// Function block pins are neighbours, not nodes: the wire to a pin and the wire from a pin each get one,
// a pin with a row of its own gets its nodes in that row.
{
  const { ast, nodes } = nodesOf(
    `RUNG r\n\tCTUD first_block();\n\tSCOPE first_block CD\n\t\tXIC down;\n\tEND_SCOPE;\n\tSCOPE first_block QD\n\t\tOTE done;\n\tEND_SCOPE;\n\tCTUD last_block();\nEND_RUNG;\n`,
  );
  const body = ast.items.find((i) => i.type === 'Rung').body;
  const first = body[0];
  const last = body[body.length - 1];
  const down = body[1].body[0];
  const done = body[2].body[0];
  const key = (n) => `${n.kind}:${n.line}`;
  const keys = nodes.map(key);
  [
    `before:${first.line}`, // rail -> CU
    `after:${first.line}`, // QU -> CU of the next block
    `after:${last.line}`, // QU -> right rail
    `before:${down.line}`, // rail -> contact on CD
    `after:${down.line}`, // contact -> CD
    `before:${done.line}`, // QD -> coil
    `after:${done.line}`, // coil -> right rail
  ].forEach((k) => assert(keys.includes(k), `missing node ${k}`));
  assert.strictEqual(new Set(keys).size, keys.length, 'one node per place');
}

// Empty SCOPE rows still get a node on their pin lead, anchored to the SCOPE line so the
// first element can be added inside that SCOPE.
{
  const { ast, nodes } = nodesOf(
    `RUNG r\n\tCTUD bay(PV := 10);\n\tSCOPE bay LD\n\tEND_SCOPE;\n\tSCOPE bay QD\n\tEND_SCOPE;\nEND_RUNG;\n`,
  );
  const body = ast.items.find((i) => i.type === 'Rung').body;
  const scopes = body.filter((e) => e.type === 'Scope');
  const keys = nodes.map((n) => `${n.kind}:${n.line}`);
  scopes.forEach((scope) => {
    assert(
      keys.includes(`before:${scope.line}`) || keys.includes(`after:${scope.line}`),
      `an empty ${scope.pin} row still has a node`,
    );
  });
  const ladder = require('../../js/editor/commands/ladder.js');
  const target = scopes.find((scope) => scope.pin === 'LD');
  ladder.insertAfterSelection(ast, { line: target.line, insertBefore: true }, {
    type: 'Contact',
    op: 'XIC',
    operand: 'added',
  });
  assert.deepStrictEqual(target.body.map((e) => e.operand), ['added']);
}

// Every node of every ladder example names a real element (or an empty rung).
{
  const fs = require('fs');
  const path = require('path');
  const { readExample } = require('../helpers/example_files.js');
  const dir = path.join(__dirname, '..', '..', 'examples');
  fs.readdirSync(dir)
    .filter((f) => f.endsWith('.ld'))
    .forEach((f) => {
      const { ast, nodes } = nodesOf(readExample(path.join(dir, f)));
      const rungs = ast.items.filter((i) => i.type === 'Rung');
      nodes.forEach((n) => {
        const ok = n.kind === 'rung' ? rungs.some((r) => r.line === n.line && !r.body.length) : !!findElement(ast, n.line);
        assert(ok, `${f}: node ${n.kind} ${n.line} names nothing`);
      });
    });
}

// Cross-dragging can swap an element with one in another rung when the toggle is on.
{
  const ast = IL.parse(`RUNG one
	XIC a;
END_RUNG;
RUNG two
	OTE b;
END_RUNG;
`);
  const [one, two] = ast.items.filter((e) => e.type === 'Rung');
  const a = one.body[0];
  const b = two.body[0];
  assert.strictEqual(swapElements(ast, a.line, b.line), false, 'off by default');
  assert(swapElements(ast, a.line, b.line, true), 'the toggle allows cross-rung swapping');
  assert.strictEqual(one.body[0].operand, 'b');
  assert.strictEqual(two.body[0].operand, 'a');
}

// ---------------------------------------------------------------------------------------------
// Dragging parallel paths and individual instructions swaps them in the source.
{
  const ast = IL.parse(`RUNG r
	BRANCH
		XIC a;
	END_BRANCH;
	BRANCH
		XIC b;
	END_BRANCH;
	XIC c;
END_RUNG;
`);
  const branches = ast.items[0].body[0].branches;
  assert(swapBranches(ast, branches[0].line, branches[1].line));
  assert.deepStrictEqual(
    ast.items[0].body[0].branches.map((b) => b.body[0].operand),
    ['b', 'a'],
    'the two parallel paths trade places',
  );
  assert(IL.print(ast).indexOf('XIC b;') < IL.print(ast).indexOf('XIC a;'));
}

{
  const ast = IL.parse(`RUNG r
	BRANCH
		XIC a;
	END_BRANCH;
	BRANCH
		XIC b;
	END_BRANCH;
	XIO c;
	OTE d;
END_RUNG;
`);
  const body = ast.items[0].body;
  const group = body[0];
  const c = body[1];
  assert(swapGroupWithElement(ast, group.line, c.line));
  assert.deepStrictEqual(
    ast.items[0].body.map((e) => e.type),
    ['Contact', 'BranchGroup', 'Coil'],
    'the whole parallel group trades places with one instruction',
  );
  assert.strictEqual(ast.items[0].body[0].operand, 'c');
}

{
  const ast = IL.parse(`RUNG r
	XIC motor;
	SPLIT
		OTE run_lamp;
	END_SPLIT;
	SPLIT
		TON timer1(PT := T#3s);
		OTE horn;
	END_SPLIT;
	OTE motor_ok;
END_RUNG;
`);
  const [first, second] = ast.items[0].body.filter((e) => e.type === 'Split');
  assert(swapSplits(ast, first.line, second.line));
  assert.deepStrictEqual(
    ast.items[0].body.filter((e) => e.type === 'Split').map((e) => e.body[0].type),
    ['Timer', 'Coil'],
    'the two SPLIT paths trade places and the main tail stays last',
  );
}

{
  const ast = IL.parse(`RUNG r
	XIC motor;
	SPLIT
		OTE run_lamp;
	END_SPLIT;
	SPLIT
		TON timer1(PT := T#3s);
		OTE horn;
	END_SPLIT;
	OTE motor_ok;
END_RUNG;
`);
  const body = ast.items[0].body;
  const first = body.find((e) => e.type === 'Split');
  const tail = body[body.length - 1];
  assert(swapFanPaths(ast, first.line, tail.line));
  assert.deepStrictEqual(
    ast.items[0].body.filter((e) => e.type === 'Split').map((e) => e.body[0].type),
    ['Coil', 'Timer'],
    'the chosen SPLIT takes the old main path',
  );
  const movedTail = ast.items[0].body[ast.items[0].body.length - 1];
  assert.strictEqual(movedTail.operand, 'run_lamp', 'the old SPLIT body becomes the main path');
  assert.strictEqual(ast.items[0].body[1].body[0].operand, 'motor_ok');
}

{
  const ast = IL.parse(`RUNG r
	XIC a;
	XIO b;
	OTE c;
END_RUNG;
`);
  const [a, b, c] = ast.items[0].body;
  assert(swapElements(ast, a.line, c.line));
  assert.deepStrictEqual(
    ast.items[0].body.map((e) => e.operand),
    ['c', 'b', 'a'],
    'individual instructions trade places',
  );
}

{
  const ast = IL.parse(`RUNG r
	TON timer1(PT := T#3s);
	SCOPE timer1 Q
		OTE done;
	END_SCOPE;
	XIC x;
END_RUNG;
`);
  const body = ast.items[0].body;
  const block = body[0];
  assert(swapElements(ast, block.line, body[2].line));
  assert.deepStrictEqual(
    ast.items[0].body.map((e) => e.type),
    ['Contact', 'Timer', 'Scope'],
    'a function block carries its SCOPE rows when it is swapped',
  );
  assert.deepStrictEqual(ast.items[0].body[2].body.map((e) => e.operand), ['done']);
}

// The renderer marks each draggable path and keeps its frame and drawing together.
{
  const { readExample } = require('../helpers/example_files.js');
  const path = require('path');
  const svg = renderProgram(
    IL.parse(readExample(path.join(__dirname, '..', '..', 'examples/branches-splits.ld'))),
    { nodes: false },
  );
  assert.match(svg, /<g class="ld-path" data-ld-kind="branch" data-ld-from="\d+"/);
  assert.match(svg, /<g class="fm"[^>]*data-ld-kind="split"[^>]*data-ld-from="\d+"/);
  assert.match(svg, /<g class="fm"[^>]*data-ld-kind="tail"[^>]*data-ld-from="\d+"/);
  assert.match(svg, /data-ld-group-block="1"/);
  assert.match(svg, /class="ld-group-grip"/);
  const drag = require('fs').readFileSync(path.join(__dirname, '..', '..', 'js/editor/nodes.js'), 'utf8');
  assert.match(drag, /startElementSwap/);
  assert.match(drag, /swapBranches\(ast, d\.sourceLine, targetLine\)/);
  assert.match(drag, /swapFanPaths\(ast, d\.sourceLine, targetLine\)/);
  assert.match(drag, /swapGroupWithElement\(ast, d\.sourceLine, targetLine\)/);
  assert.match(drag, /mode: asGroup \? 'group' : 'element'/);
  assert.match(drag, /flipSwappedElements\(records\)/, 'element swaps animate across the redraw');
  assert.match(drag, /const pathMode = d\.mode === 'path';/);
  assert.match(drag, /const dx = pathMode\s*\n?\s*\? 0/, 'path drags are locked to the vertical axis');
  assert.match(drag, /pathMode\s*\n?\s*\? `translateY\(\$\{dy\}px\)`/, 'path drags move only in Y');
  assert.match(
    drag,
    /translateY\(\$\{d\.sourceCenter\.y - d\.target\.y\}px\)/,
    'the hovered sibling moves only vertically',
  );
  assert.match(
    drag,
    /translateY\(\$\{d\.target\.y - d\.sourceCenter\.y\}px\)/,
    'the dropped path settles only vertically',
  );
  assert.match(
    drag,
    /if \(ev\.clientY >= r\.top && ev\.clientY <= r\.bottom\) return el;/,
    'path targets are found by row, not horizontal pointer position',
  );
  const css = require('fs').readFileSync(path.join(__dirname, '..', '..', 'styles/main.css'), 'utf8');
  assert.match(css, /\.ld-element-flip\s*\{[^}]*transition:\s*transform/s);
  assert.match(css, /\[data-ld-kind="split"\] \.fbox[^{]*\{[^}]*pointer-events:\s*all/s);
  const toolbar = require('fs').readFileSync(
    path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'),
    'utf8',
  );
  assert.match(toolbar, /optionButton\(\s*'crossdrag'/, 'the view options have a cross-drag toggle');
  assert.match(toolbar, /crossdrag:\s*'<path /, 'the cross-drag button keeps its own icon');
  assert.match(
    toolbar,
    /crossdrag:\s*m === 'ld' \|\| m === 'fbd' \|\| m === 'sfc'/,
    'the toggle appears in FBD, LD and SFC',
  );
  assert.match(toolbar, /OPTION_MODES/, 'the view-option order is shared by all modes');
  assert.match(toolbar, /orderOptionButtons\(\)/, 'the strip reorders shared buttons first');
  const sfc = require('fs').readFileSync(
    path.join(__dirname, '..', '..', 'js/editor/commands/sfc.js'),
    'utf8',
  );
  assert.match(sfc, /!ed\.crossDragEnabled && entry\.chart !== stepDrag\.chartName/);
  assert.match(sfc, /swapSfcStepContents\(ast, drag\.line, drag\.targetLine, !!ed\.crossDragEnabled\)/);
  assert.match(sfc, /swapSfcConditions\(ast, drag\.line, drag\.targetLine, !!ed\.crossDragEnabled\)/);
  const fbd = require('fs').readFileSync(
    path.join(__dirname, '..', '..', 'js/editor/commands/fbd.js'),
    'utf8',
  );
  assert.match(fbd, /startDiagramMove/, 'locked FBD blocks can be dragged to another diagram');
  assert.match(fbd, /moveFbdBlockToDiagram\(ast, d\.sourceLine, targetName\)/);
  assert.doesNotMatch(fbd, /\.prompt\(|\.confirm\(/, 'FBD variable editing no longer uses browser dialogs');
  assert.match(fbd, /dialogUi\s*\.open\(doc, \{[\s\S]*?Rename input variable/, 'renaming uses the in-app dialog');
  assert.match(fbd, /event\.key === 'Delete'[\s\S]*?deleteVariableFromColumn/, 'Del deletes the highlighted variable row');
  assert.match(fbd, /classList\.add\('sel'\)/, 'the selected variable row is highlighted');
  assert.doesNotMatch(
    fbd,
    /contextmenu[\s\S]{0,600}deleteVariableFromColumn/,
    'right-click no longer deletes a variable row',
  );
  assert.match(css, /\.fbd-diagram-drop-target\s*\{/);
}

console.log('nodes: ok');
