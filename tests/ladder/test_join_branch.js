const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const ladder = require(path.join(ROOT, 'js/editor/commands/ladder.js'));

const source = `RUNG two_groups
	BRANCH
		XIC a;
		XIC b;
	END_BRANCH;
	BRANCH
		XIC c;
	END_BRANCH;
	BRANCH
		XIC d;
	END_BRANCH;
	BRANCH
		XIO e;
	END_BRANCH;
	OTL alarm;
END_RUNG;
`;
const rungOf = (text) => IL.parse(text).items.find((it) => it.type === 'Rung');

// Join after the middle branch: the group splits and the JOIN sits right after "XIC c".
{
  const ast = IL.parse(source);
  const c = q.rungsOf(ast)[0].body[0].branches[1];
  const r = ladder.addJoinAtBranch(ast, { from: c.line, to: c.endLine }, 'OR');
  assert(!r.error, r.error);
  const printed = IL.print(ast);
  const lines = printed.split('\n').map((l) => l.trim());
  const ci = lines.indexOf('XIC c;');
  const ji = lines.indexOf('JOIN OR;');
  const di = lines.indexOf('XIC d;');
  assert(ji > ci && ji < di, 'JOIN OR comes right after the selected branch and before the rest');
  assert.strictEqual(lines.filter((l) => l === 'JOIN OR;').length, 1, 'exactly one JOIN');
  const body = rungOf(printed).body;
  assert.strictEqual(body.filter((e) => e.type === 'BranchGroup').length, 2, 'two groups in series');
  assert.strictEqual(body[0].join.op, 'OR');
  assert.strictEqual(body[1].join, null, 'the rest of the branches stay open');
}

// The operator is honoured.
{
  const ast = IL.parse(source);
  const c = q.rungsOf(ast)[0].body[0].branches[1];
  ladder.addJoinAtBranch(ast, { from: c.line, to: c.endLine }, 'ADD');
  assert(/JOIN ADD;/.test(IL.print(ast)), 'JOIN ADD is written');
}

// A last branch just closes its group (no split).
{
  const ast = IL.parse(source);
  const e = q.rungsOf(ast)[0].body[0].branches[3];
  ladder.addJoinAtBranch(ast, { from: e.line, to: e.endLine }, 'OR');
  const body = rungOf(IL.print(ast)).body;
  assert.strictEqual(body.filter((x) => x.type === 'BranchGroup').length, 1, 'no split for the last branch');
  assert.strictEqual(body[0].join.op, 'OR');
}

// Nest still wraps a single instruction in a new nested group.
{
  const ast = IL.parse(source);
  const c = q.rungsOf(ast)[0].body[0].branches[1].body[0];
  const node = { type: 'Contact', op: 'XIC', operand: 'extra' };
  const r = ladder.nestParallelBranch(ast, { line: c.line }, node);
  assert(!r.error, r.error);
  const body = rungOf(IL.print(ast)).body;
  const group = body[0].branches[1].body[0];
  assert.strictEqual(group.type, 'BranchGroup', 'the selected instruction is wrapped in a nested group');
  assert.strictEqual(group.branches.length, 2);
}
console.log('join branch: ok');
