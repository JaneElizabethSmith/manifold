'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const toolbar = fs.readFileSync(path.join(root, 'js/editor/floating-toolbar.js'), 'utf8');

// Every structure element and project-file kind of the add menu has an icon file in the shared style.
const expected = [
  'structure/rung', 'structure/diagram',
  'sfc/chart', 'sfc/step', 'sfc/transition', 'sfc/action',
  'project/resource', 'project/task', 'project/program_instance',
  'project/device', 'project/application',
  'ecc/step', 'ecc/transition', 'ecc/action',
];
expected.forEach((name) => {
  const file = path.join(root, 'assets/block-icons', name + '.svg');
  assert.ok(fs.existsSync(file), `missing icon ${name}.svg`);
  const svg = fs.readFileSync(file, 'utf8');
  assert.match(svg, /viewBox="0 0 64 64"/, `${name}: 64x64 viewBox like the other block icons`);
  assert.match(svg, /stroke-width="3"/, `${name}: same stroke width as the other block icons`);
  assert.match(svg, /#EDEDED/, `${name}: uses the shared line colour`);
  assert.match(svg, /#7FB890/, `${name}: uses the shared accent colour`);
  assert.ok(toolbar.includes(`'${name}'`), `${name} is not wired into floating-toolbar.js`);
});

['resource', 'task', 'program', 'device', 'dresource', 'application'].forEach((kind) =>
  assert.match(toolbar, new RegExp(`\\b${kind}:\\s*'project/`), `project kind ${kind} has no icon`),
);

console.log('ok   add-element menu icons exist and are wired for rungs, diagrams, SFC and project files');
