const assert = require('assert');
const { createHistory } = require('../../js/editor/history.js');

// The editor's history is the source of undo for graphical/toolbar edits (the textarea's own
// undo stack never sees them). A programmatic write pushes a state, and goState(-1) restores it.
const h = createHistory(100);
h.reset('line0\n');
h.pushState('line0\nline1\n'); // a command wrote this
assert.strictEqual(h.canUndo(), true);
assert.strictEqual(h.goState(-1).text, 'line0\n', 'undo restores the text before the command');
assert.strictEqual(h.canRedo(), true);
assert.strictEqual(h.goState(1).text, 'line0\nline1\n', 'redo returns to the command result');

// Identical states are not recorded twice.
const h2 = createHistory(10);
h2.reset('a');
h2.pushState('a');
h2.pushState('b');
h2.pushState('b');
assert.strictEqual(h2.goState(-1).text, 'a');
assert.strictEqual(h2.goState(-1), null, 'no duplicate step');

console.log('history: ok');
