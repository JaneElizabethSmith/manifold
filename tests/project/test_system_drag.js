const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));
const rp = require(path.join(ROOT, 'js/render/project.js'));

const load = () => PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61499.iec'), 'utf8'));

// Drag "conveyor" (a MAP of line_control) from plc1.res1 onto edge1.res1.
{
  const ast = load();
  const before = E.resolve(ast, ['map', 'line_control', 'conveyor']);
  assert.strictEqual(before.device, 'plc1');
  assert.strictEqual(before.resource, 'res1');
  const r = E.mapBlock(ast, 'line_control', 'conveyor', 'edge1', 'res1');
  assert(!r.error, r.error);
  const after = E.resolve(ast, ['map', 'line_control', 'conveyor']);
  assert.strictEqual(after.device, 'edge1');
  assert.strictEqual(after.resource, 'res1');
  // it prints and re-parses, and the block now appears on edge1
  const again = PF.parse(PF.print(ast));
  assert.strictEqual(E.resolve(again, ['map', 'line_control', 'conveyor']).device, 'edge1');
  const svg = rp.renderProject(again, {}).svg;
  assert(svg.includes('conveyor'), 'the block is still drawn');
}

// Drag the whole application line_control onto edge1.res1 (every MAP moves there).
{
  const ast = load();
  const r = E.moveApplication(ast, 'line_control', 'edge1', 'res1');
  assert(!r.error, r.error);
  const a = ast.applications.find((x) => x.name === 'line_control');
  assert(a.maps.every((m) => m.device === 'edge1' && m.resource === 'res1'), 'every map moved');
}

// Drag the application back: from edge1.res1 onto plc1.res1.
{
  const ast = load();
  E.moveApplication(ast, 'line_control', 'edge1', 'res1');
  const r = E.moveApplication(ast, 'line_control', 'plc1', 'res1');
  assert(!r.error, r.error);
  const a = ast.applications.find((x) => x.name === 'line_control');
  assert(a.maps.every((m) => m.device === 'plc1' && m.resource === 'res1'), 'the whole application moved back');
  const svg = rp.renderProject(PF.parse(PF.print(ast)), {}).svg;
  assert(svg.includes('line_control'), 'the application is still drawn');
}

console.log('system drag: ok');
