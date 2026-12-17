'use strict';
// Escape is the one "leave this selection" key: the global handler must reach every feature's
// own selection (tables, FBD wires/pins, Holon wires/bundles, project elements) as well as the
// ordinary diagram / source-line selection.
const assert = require('assert');
const IL = require('../../js/il.js');
const sourceModule = require('../../js/editor/source.js');
const selectionModule = require('../../js/editor/selection.js');

const text = 'CHART c\nINITIAL STEP s\nEND_STEP;\nEND_CHART;\n';
const docHandlers = {};
const doc = { addEventListener(name, fn) { (docHandlers[name] = docHandlers[name] || []).push(fn); } };
const textarea = {
  value: text,
  selectionStart: 0,
  selectionEnd: 0,
  scrollTop: 0,
  clientHeight: 400,
  ownerDocument: doc,
  addEventListener() {},
  setSelectionRange() {},
  focus() {},
};
const view = { ownerDocument: doc, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const els = { src: textarea, view, del: { disabled: true }, gut: {} };

const cleared = [];
const spy = (name) => ({ clearSelection() { cleared.push(name); }, markPin() {} });
const ed = {
  els,
  sel: selectionModule.createSelection(),
  source: sourceModule.createSource(textarea, els.gut),
  tryParse: () => IL.parse(text),
  toolbar: { sync() {} },
  vars: spy('vars'),
  events: spy('events'),
  fbd: spy('fbd'),
  hd: spy('hd'),
  proj: spy('proj'),
};
selectionModule.install(ed);

function press(target) {
  let prevented = false;
  (docHandlers.keydown || []).forEach((fn) =>
    fn({ key: 'Escape', isComposing: false, target, preventDefault() { prevented = true; } }),
  );
  return prevented;
}

assert.ok(press(textarea), 'Escape is handled');
assert.deepStrictEqual(
  cleared.sort(),
  ['events', 'fbd', 'hd', 'proj', 'vars'],
  'Escape clears table, FBD, Holon and project selections too',
);

cleared.length = 0;
assert.strictEqual(press({ tagName: 'SELECT' }), false, 'a native select keeps Escape for its own option list');
assert.deepStrictEqual(cleared, [], 'nothing is cleared while a native select handles Escape');

console.log('ok   Escape clears every kind of selection');
