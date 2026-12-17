const assert = require('assert');
const { renameInExpression, renameAll } = require('../../js/editor/ast-edit.js');

const r = (text) => renameInExpression(text, 'start_pb', 'go_pb');
assert.strictEqual(r('start_pb'), 'go_pb');
assert.strictEqual(r('start_pb AND NOT stop_pb'), 'go_pb AND NOT stop_pb');
assert.strictEqual(r('(start_pb) OR start_pb'), '(go_pb) OR go_pb');
assert.strictEqual(r('start_pb2 AND my.start_pb'), 'start_pb2 AND my.start_pb', 'longer names and members of others stay');
assert.strictEqual(r("name = 'start_pb' AND start_pb"), "name = 'start_pb' AND go_pb", 'strings stay');
assert.strictEqual(renameInExpression('timer1.Q AND x', 'timer1', 'delay1'), 'delay1.Q AND x', 'members of the renamed name follow');
assert.strictEqual(renameInExpression('state = start_pb#a', 'start_pb', 'go_pb'), 'state = start_pb#a', 'enum literals stay');

const tree = { type: 'Chart', body: [{ type: 'Step', body: [{ type: 'Transition', cond: 'start_pb', to: ['b'] }] }, { type: 'JoinTransition', cond: 'a AND start_pb', from: [], to: [] }] };
renameAll(tree, 'start_pb', 'go_pb');
assert.strictEqual(tree.body[0].body[0].cond, 'go_pb');
assert.strictEqual(tree.body[1].cond, 'a AND go_pb');
console.log('rename condition: ok');
