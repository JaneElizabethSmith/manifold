'use strict';
const assert = require('assert');
const projectCommands = require('../../js/editor/commands/project.js');

const sourceText = `CONFIGURATION c
\tRESOURCE r1 ON cpu
\t\tTASK fast (interval := T#10ms, priority := 1);
\tEND_RESOURCE;
END_CONFIGURATION;`;

function classList(initial) {
  const values = new Set(initial || []);
  return {
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    contains(value) { return values.has(value); },
  };
}

function control(value) {
  const handlers = {};
  return {
    value: value || '',
    disabled: false,
    placeholder: '',
    textContent: '',
    innerHTML: '',
    handlers,
    addEventListener(name, fn) { handlers[name] = fn; },
    appendChild() {},
    focus() {},
    click() { if (handlers.click) handlers.click({}); },
  };
}

const doc = { createElement: () => ({ value: '', textContent: '' }), defaultView: null };
const names = [
  'projKind', 'projArg', 'projArgs', 'projName', 'projAdd', 'projNewConfig', 'projNewSystem',
  'projRn', 'projRen', 'projVal', 'projSet', 'projMapTarget', 'projMap', 'projUnmap',
  'projEarlier', 'projLater', 'projHint', 'del', 'fmt',
];
const els = {};
names.forEach((name) => { els[name] = control(name === 'projKind' ? 'resource' : ''); });
els.src = control(sourceText);
els.src.ownerDocument = doc;
els.src.selectionStart = 0;
els.src.selectionEnd = 0;

const wrapper = { classList: classList(['pj-resource-wrap']) };
function drawnGroup(pid, parent) {
  return {
    parentElement: parent || null,
    classList: classList(['pj']),
    getAttribute(name) { return name === 'data-pid' ? pid : null; },
    scrollIntoView() {},
  };
}
const task = drawnGroup('task|r1|fast', wrapper);
const resourceHandle = drawnGroup('res|r1', wrapper);
const drawn = { 'task|r1|fast': task, 'res|r1': resourceHandle };
const viewHandlers = {};
const view = {
  innerHTML: '',
  addEventListener(name, fn) { viewHandlers[name] = fn; },
  querySelector(selector) {
    const match = /data-pid="([^"]+)"/.exec(selector);
    return match ? drawn[match[1]] || null : null;
  },
  querySelectorAll(selector) {
    if (selector === '.pj.sel') return [];
    if (selector === '.pj-resource-wrap.resource-selected') return wrapper.classList.contains('resource-selected') ? [wrapper] : [];
    return [];
  },
};

let selectedLine = null;
const source = {
  lineAt() { return 1; },
  select(line) { selectedLine = line; },
};
const ed = {
  els: Object.assign({ view }, els),
  source,
  mode: { get: () => 'proj' },
  selection: { clearTextMarks() {} },
  vars: { render: () => true, stale() {} },
  projectContext: () => ({}),
  note() {},
  info() {},
  describeDiagnostic: () => '',
  update() {},
};

const api = projectCommands.install(ed);
api.update();

function clickGroup(group) {
  viewHandlers.click({
    target: {
      closest(selector) { return selector === 'g[data-pid]' ? group : null; },
    },
  });
}

clickGroup(task);
assert.deepStrictEqual(api.selection(), ['task', 'r1', 'fast'], 'clicking the task selects the task, not its resource');
assert.strictEqual(selectedLine, 3, 'the task click moves the text selection to the task source line');
assert.ok(!wrapper.classList.contains('resource-selected'), 'a child task click does not select the resource frame');

clickGroup(resourceHandle);
assert.deepStrictEqual(api.selection(), ['res', 'r1'], 'the resource name handle selects the resource');
assert.ok(wrapper.classList.contains('resource-selected'), 'the selected handle outlines its complete resource frame');

clickGroup(task);
assert.deepStrictEqual(api.selection(), ['task', 'r1', 'fast'], 'the task remains independently selectable after the resource');
assert.ok(!wrapper.classList.contains('resource-selected'), 'selecting the child clears the resource-frame highlight');

// Escape (selection.js calls ed.proj.clearSelection) leaves nothing selected, frame outline included.
clickGroup(resourceHandle);
assert.ok(wrapper.classList.contains('resource-selected'));
api.clearSelection();
assert.strictEqual(api.selection(), null, 'Escape clears the project element selection');
assert.ok(!wrapper.classList.contains('resource-selected'), 'Escape removes the resource frame outline');
assert.strictEqual(els.del.disabled, true, 'Escape disables Delete, as nothing is selected');

// The green target pill ("... ON cpu") belongs to the resource handle, so clicking it selects
// the resource and a double-click edits the target through the same field as the toolbar.
const PF = require('../../js/project-file.js');
const R = require('../../js/render/project.js');
const rendered = R.renderProject(PF.parse(sourceText), {}).svg;
const resourceGroup = /<g class="pj pj-resource-title" data-pid="res\|r1"[^>]*>([\s\S]*?)<\/g>/.exec(rendered);
assert.ok(resourceGroup, 'the resource has a selectable title handle');
assert.match(resourceGroup[1], /pj-target-badge/, 'the green target pill is part of the resource handle');
assert.match(resourceGroup[1], /data-pj-field="value"/, 'the target is an editable project field');

console.log('IEC 61131 project selection routes resource-handle and task clicks independently, with source highlighting.');
