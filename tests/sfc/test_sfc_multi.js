const assert = require('assert');
const { forkPlan, syncPlan } = require('../../js/editor/sfc-multi.js');
const s = (name) => ({ name, line: 1, chart: 'c' });

assert.ok(forkPlan([s('a'), s('b')]).error);
const fork = forkPlan([s('idle'), s('ramp_up'), s('running')]);
assert.strictEqual(fork.basis.name, 'idle');
assert.deepStrictEqual(fork.targets.map((x) => x.name), ['ramp_up', 'running']);
assert.ok(syncPlan([s('a'), s('b')]).error);
const sync = syncPlan([s('a'), s('b'), s('end')]);
assert.deepStrictEqual(sync.sources.map((x) => x.name), ['a', 'b']);
assert.strictEqual(sync.target.name, 'end');
console.log('sfc-multi: ok');
