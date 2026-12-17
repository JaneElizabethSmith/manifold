const assert = require('assert');
const { connectionOf, compatible, portKeyForPid } = require('../../js/editor/connect.js');

assert.deepStrictEqual(connectionOf('task|plc1|fast', 'prog|plc1|p_run'), { kind: 'program', resource: 'plc1', program: 'p_run', task: 'fast' });
assert.deepStrictEqual(connectionOf('prog|plc1|p_run', 'task|plc1|fast'), { kind: 'program', resource: 'plc1', program: 'p_run', task: 'fast' });
assert.deepStrictEqual(connectionOf('bg|plc1|', 'prog|plc1|p_run'), { kind: 'program', resource: 'plc1', program: 'p_run', task: '' });
assert.ok(connectionOf('task|plc2|alarm', 'prog|plc1|p_run').error, 'tasks and programs of different resources do not connect');
assert.deepStrictEqual(connectionOf('map|app|blk', 'dres|d1|r1'), { kind: 'block', app: 'app', block: 'blk', device: 'd1', resource: 'r1' });
assert.ok(connectionOf('task|a|t', 'task|a|u').error);
assert.ok(compatible('task|a|t', 'prog|a|p'), 'a task and a program of the same resource connect');
assert.ok(!compatible('task|a|t', 'task|a|u'), 'two tasks do not connect');
assert.deepStrictEqual(connectionOf('app|line_control|', 'dres|plc1|res1'), { kind: 'newblock', app: 'line_control', device: 'plc1', resource: 'res1' });
assert.deepStrictEqual(connectionOf('dres|plc1|res1', 'app|line_control|'), { kind: 'newblock', app: 'line_control', device: 'plc1', resource: 'res1' });
// A project element's box maps to its connection point.
assert.strictEqual(portKeyForPid('task|plc1|slow'), 'task|plc1|slow');
assert.strictEqual(portKeyForPid('prog|plc1|p_loops'), 'prog|plc1|p_loops');
assert.strictEqual(portKeyForPid('dres|plc1|res1'), 'dres|plc1|res1');
assert.strictEqual(portKeyForPid('app|line_control'), 'app|line_control|');
assert.strictEqual(portKeyForPid('dev|plc1'), null, 'a device has no connection point');
console.log('connect: ok');

// Connecting a task to a background program gives the program that task (a WITH link).
{
  const fs = require('fs');
  const path = require('path');
  const ROOT = path.join(__dirname, '..', '..');
  const PF = require(path.join(ROOT, 'js/project-file.js'));
  const E = require(path.join(ROOT, 'js/editor/project-edit.js'));
  const ast = PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61131.iec'), 'utf8'));
  assert.strictEqual(E.resolve(ast, ['prog', 'plc1', 'p_loops']).task, null, 'p_loops starts as a background program');
  const c = connectionOf('task|plc1|fast', 'prog|plc1|p_loops');
  assert.deepStrictEqual(c, { kind: 'program', resource: 'plc1', program: 'p_loops', task: 'fast' });
  assert(!E.mapProgram(ast, c.resource, c.program, c.task).error);
  assert.strictEqual(E.resolve(ast, ['prog', 'plc1', 'p_loops']).task, 'fast');
  assert(E.resolve(ast, ['link', 'plc1', 'p_loops']), 'the link now exists');
  console.log('connect task->background program: ok');
}
