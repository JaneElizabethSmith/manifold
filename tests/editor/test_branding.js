const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const workspace = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'workspace.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));

function test(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (error) {
    console.error('FAIL ' + name + '\n     ' + error.message);
    process.exitCode = 1;
  }
}

test('Manifold is the document title; the header shows only the brand mark, without a name or separator', () => {
  assert(/<title>Manifold<\/title>/.test(html));
  assert(!/<h1>/.test(html));
  assert(!/header h1::after/.test(css));
  assert(!/Graphical Editor for IL/.test(html));
  assert.strictEqual(packageJson.name, 'manifold');
});

test('the top-left brand mark uses the supplied Manifold asset instead of a menu button', () => {
  assert(/<img class="brand-mark" src="assets\/manifold-mark\.png"/.test(html));
  assert(!/id="filesToggle"/.test(html));
  assert(/header \.brand-mark\s*\{/.test(css));
});

test('the file explorer toolbar keeps only Open Folder', () => {
  const explorer = html.match(/<aside id="fileExplorer"[\s\S]*?<\/aside>/);
  assert(explorer, 'file explorer markup should exist');
  const actions = explorer[0].match(/<div class="explorer-actions">([\s\S]*?)<\/div>/);
  assert(actions, 'explorer action group should exist');
  assert(/id="openFolder"/.test(actions[1]));
  assert(!/id="(?:newFile|newFolder|saveAllFiles|refreshFiles)"/.test(actions[1]));
  assert(!/[＋+]\s*(?:File|Folder)|Save All|↻/.test(actions[1]));
});

test('the explorer no longer has a collapse control or collapse state', () => {
  assert(!/setExplorerCollapsed|filesToggle|explorer-collapsed|iec-explorer-collapsed/.test(workspace));
  assert(!/explorer-collapsed/.test(css));
  assert(!/id="filesToggle"/.test(html));
});
