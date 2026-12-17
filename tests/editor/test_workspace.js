const assert = require('assert');
const { reorderPaths, findPairedSidecars } = require('../../js/workspace.js');

function test(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (error) {
    console.error('FAIL ' + name + '\n     ' + error.message);
    process.exitCode = 1;
  }
}

test('dragging a tab before another tab preserves the remaining order', () => {
  assert.deepStrictEqual(reorderPaths(['a', 'b', 'c', 'd'], 'd', 'b'), ['a', 'd', 'b', 'c']);
});

test('dragging a tab to the end appends it', () => {
  assert.deepStrictEqual(reorderPaths(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
});

test('moving a tab to its current position keeps the order unchanged', () => {
  assert.deepStrictEqual(reorderPaths(['a', 'b', 'c'], 'b', 'c'), ['a', 'b', 'c']);
});

test('an unknown tab path leaves the order unchanged', () => {
  assert.deepStrictEqual(reorderPaths(['a', 'b'], 'missing', 'a'), ['a', 'b']);
});


test('a .hd companion JSON is paired with its source file for the cog action', () => {
  const files = [
    { kind: 'file', name: 'adapter-bundle.hd', path: 'adapter-bundle.hd' },
    { kind: 'file', name: 'adapter-bundle.json', path: 'adapter-bundle.json' },
  ];
  const pairs = findPairedSidecars(files, (name) => name.replace(/\.hd$/i, '.json'));
  assert.strictEqual(pairs.get('adapter-bundle.hd'), files[1]);
});

test('only JSON files paired with graphical sources are hidden from the file tree', () => {
  const files = [
    { kind: 'file', name: 'adapter-bundle.hd', path: 'adapter-bundle.hd' },
    { kind: 'file', name: 'adapter-bundle.json', path: 'adapter-bundle.json' },
    { kind: 'file', name: 'settings.json', path: 'settings.json' },
    { kind: 'file', name: 'plain.ld', path: 'plain.ld' },
  ];
  const pairs = findPairedSidecars(files, (name) => name.replace(/\.hd$/i, '.json'));
  const hiddenPaths = new Set(Array.from(pairs.values()).map((file) => file.path));
  assert.deepStrictEqual(files.filter((file) => !hiddenPaths.has(file.path)).map((file) => file.name), [
    'adapter-bundle.hd',
    'settings.json',
    'plain.ld',
  ]);
});

test('a sidecar in one directory does not pair with a source in another directory', () => {
  const files = [
    { kind: 'file', name: 'adapter-bundle.hd', path: 'one/adapter-bundle.hd' },
    { kind: 'file', name: 'adapter-bundle.json', path: 'two/adapter-bundle.json' },
  ];
  const pairs = findPairedSidecars(files, (name) => name.replace(/\.hd$/i, '.json'));
  assert.strictEqual(pairs.size, 0);
});

test('FBD layout JSON uses the same hidden companion-file convention', () => {
  const files = [
    { kind: 'file', name: 'feedback-state.fbd', path: 'feedback-state.fbd' },
    { kind: 'file', name: 'feedback-state.json', path: 'feedback-state.json' },
  ];
  const pairs = findPairedSidecars(files, (name) => name.replace(/\.(?:hd|fbd)$/i, '.json'));
  assert.strictEqual(pairs.get('feedback-state.fbd'), files[1]);
});
