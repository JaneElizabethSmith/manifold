const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const PF = require(path.join(ROOT, 'js/program-file.js'));
const q = require(path.join(ROOT, 'js/editor/ast-query.js'));
const { applyScope } = require(path.join(ROOT, 'js/editor/floating-toolbar.js'));

const load = () => {
  let src = fs.readFileSync(path.join(ROOT, 'examples/scope-sfc.sfc'), 'utf8');
  if (PF.appliesTo('scope-sfc.sfc')) src = PF.unwrap(src).body;
  return IL.parse(src);
};

// The action with a plain FOR target "motor_speed" gains a SCOPE "pid1.setpoint".
{
  const ast = load();
  const action = q.chartsOf(ast)[0].body.find((s) => s.type === 'Step' && s.body.some((b) => b.type === 'Action' && b.targets.some((t) => t.target === 'motor_speed')));
  const act = action.body.find((b) => b.type === 'Action' && b.targets.some((t) => t.target === 'motor_speed'));
  const target = act.targets.find((t) => t.target === 'motor_speed');
  assert.strictEqual(applyScope(ast, act.line, target.line, 'pid1', 'setpoint', q), true);
  const printed = IL.print(ast);
  assert(/SCOPE pid1 setpoint/.test(printed), 'the SCOPE is printed (canonical: "SCOPE instance pin")');
  assert(/FOR motor_speed;/.test(printed), 'the FOR row moved into the scope');
  // re-parses, and the action now has a scope and no plain target
  const again = IL.parse(printed);
  const act2 = q.chartsOf(again)[0].body.find((s) => s.type === 'Step' && s.body.some((b) => b.type === 'Action' && (b.scopes || []).some((sc) => sc.instance === 'pid1' && sc.pin === 'setpoint'))).body.find((b) => b.type === 'Action' && (b.scopes || []).some((sc) => sc.instance === 'pid1' && sc.pin === 'setpoint'));
  assert(act2.scopes.some((sc) => sc.instance === 'pid1' && sc.pin === 'setpoint'));
  assert.deepStrictEqual(act2.targets, [], 'the plain target list is now empty but still present');
}

// An action with two targets keeps the other one.
{
  const src = `CHART c
	INITIAL STEP s
		ACTION NOW
			FOR a;
			FOR b;
		END_ACTION;
	END_STEP;
END_CHART;
`;
  const ast = IL.parse(src);
  const act = q.chartsOf(ast)[0].body[0].body[0];
  const b = act.targets.find((t) => t.target === 'b');
  assert.strictEqual(applyScope(ast, act.line, b.line, 'x', 'y', q), true);
  const printed = IL.print(ast);
  assert(/FOR a;/.test(printed), 'the other target stays a plain FOR');
  const act2 = IL.parse(printed).items[0].body[0].body[0];
  assert.deepStrictEqual(act2.targets.map((t) => t.target), ['a']);
  assert.strictEqual(act2.scopes[0].instance, 'x');
}

console.log('sfc scope: ok');
