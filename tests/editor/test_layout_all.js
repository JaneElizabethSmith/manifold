'use strict';
// The global lock unlocks every diagram, and locks them all again once none is locked.
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const fbd = require(path.join(ROOT, 'js/editor/commands/fbd.js'));

const control = () => ({
  value: '', disabled: false, title: '', textContent: '', listeners: {},
  addEventListener(type, cb) { (this.listeners[type] = this.listeners[type] || []).push(cb); },
  click() { (this.listeners.click || []).forEach((cb) => cb({})); },
});
const text = [
  'VAR t1 : ton := T#1s; t2 : ton := T#1s; END_VAR;',
  'DIAGRAM one', '\tt1();', 'END_DIAGRAM;',
  'DIAGRAM two', '\tt2();', 'END_DIAGRAM;',
].join('\n');
const view = { ownerDocument: { addEventListener() {} }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
const els = {
  bt: control(), bty: control(), nm: control(), pv: control(), pinType: control(), pset: control(), pclr: control(),
  pnet: control(), pasg: control(), fbadd: control(), del: control(), fbdLayoutMode: control(),
  fbdAutoArrange: control(), fbdRouteReset: control(), src: control(), view,
};
const sel = { line: 0, from: 0, to: 0, rung: 0, pin: null, clear() {} };
let updates = 0;
const ed = {
  els, sel, source: { select() {}, lineAt() { return 0; } }, toolbar: { sync() {} },
  info() {}, note(m) { throw new Error(m); }, tryParse: () => IL.parse(text), onLayoutUpdate() {}, update() { updates++; },
};
ed.fbd = fbd.install(ed);
const layout = () => ed.fbd.getLayoutDocument().diagrams;

ed.fbd.toggleLayoutAll();
assert.strictEqual(layout().one.layout, 'free');
assert.strictEqual(layout().two.layout, 'free');
ed.fbd.toggleLayoutAll();
assert.strictEqual(layout().one.layout, 'locked');
assert.strictEqual(layout().two.layout, 'locked');
// a mixed state unlocks everything first
layout().one.layout = 'free';
ed.fbd.toggleLayoutAll();
assert.strictEqual(layout().one.layout, 'free');
assert.strictEqual(layout().two.layout, 'free');
assert.strictEqual(updates, 3, 'every toggle redraws once');
console.log('layout all: ok');
