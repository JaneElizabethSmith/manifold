const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));
const rp = require(path.join(ROOT, 'js/render/project.js'));

const text = fs.readFileSync(path.join(ROOT, 'examples/project-61131.iec'), 'utf8');
const paramOf = (ast, res, task, name) => {
  const t = E.resolve(ast, ['task', res, task]);
  const p = t.params.find((x) => x.name === name);
  return p ? p.value : undefined;
};

const ast = PF.parse(text);
// change one parameter in place
assert(!E.setTaskParam(ast, 'plc1', 'fast', 'priority', '9').error);
assert.strictEqual(paramOf(ast, 'plc1', 'fast', 'priority'), '9');
assert.strictEqual(paramOf(ast, 'plc1', 'fast', 'interval'), 'T#10ms', 'the other parameters are untouched');
// add a parameter that was not there
assert(!E.setTaskParam(ast, 'plc1', 'fast', 'core', '2').error);
assert.strictEqual(paramOf(ast, 'plc1', 'fast', 'core'), '2');
// an empty value removes the parameter
assert(!E.setTaskParam(ast, 'plc1', 'fast', 'core', '').error);
assert.strictEqual(paramOf(ast, 'plc1', 'fast', 'core'), undefined);
// it round-trips through the printer
const printed = PF.print(ast);
const again = PF.parse(printed);
assert.strictEqual(paramOf(again, 'plc1', 'fast', 'priority'), '9');

// the render marks each task parameter so it can be edited
const svg = rp.renderProject(PF.parse(text), {}).svg;
assert(/data-pj-field="param" data-pj-param="interval"/.test(svg), 'the cycle time is a parameter field');
assert(/data-pj-field="param" data-pj-param="priority"/.test(svg), 'the priority is a parameter field');
assert(/data-pj-field="param" data-pj-param="watchdog_time"/.test(svg), 'the watchdog is a parameter field');
assert(/data-pj-field="name"[^>]*>fast</.test(svg), 'the task name is a name field');
assert(/class="pj-field-hit" data-pj-field="param" data-pj-param="interval"/.test(svg), 'the handle has a hit box');
assert(/class="pj-field-hit" data-pj-field="name"/.test(svg), 'name handles have a hit box');
assert(/data-pj-field="name"[^>]*>p_run</.test(svg), 'the program name is a name field');

console.log('task params: ok');
