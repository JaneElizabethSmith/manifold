'use strict';

const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const fbd = require(path.join(ROOT, 'js/editor/commands/fbd.js'));
const selection = require(path.join(ROOT, 'js/editor/selection.js'));

function control() {
  return {
    value: '',
    disabled: false,
    title: '',
    textContent: '',
    listeners: {},
    addEventListener(type, callback) {
      (this.listeners[type] = this.listeners[type] || []).push(callback);
    },
    click() {
      (this.listeners.click || []).forEach((callback) => callback({}));
    },
    focus() {},
  };
}

const sourceText = `VAR
    added : add_real;
END_VAR;
DIAGRAM main
    added();
END_DIAGRAM;`;

const attrs = {
  'data-line': '7',
  'data-fbd-block': 'added',
  'data-diagram': 'main',
  'data-x': '100',
  'data-y': '80',
  'data-min-x': '0',
};
const selectedClasses = new Set();
const blockGroup = {
  classList: {
    add(name) { selectedClasses.add(name); },
    remove(name) { selectedClasses.delete(name); },
  },
  getAttribute(name) { return attrs[name] == null ? null : attrs[name]; },
  setAttribute(name, value) { attrs[name] = String(value); },
  removeAttribute(name) { delete attrs[name]; },
  setPointerCapture() {},
  scrollIntoView() {},
};
const target = {
  classList: { contains() { return false; } },
  closest(selector) {
    if (selector === 'g.fbd-block' || selector === 'g[data-line]') return blockGroup;
    return null;
  },
};

const redrawnRows = [];
const viewListeners = {};
const documentListeners = {};
const view = {
  ownerDocument: {
    addEventListener(type, callback) {
      (documentListeners[type] = documentListeners[type] || []).push(callback);
    },
  },
  addEventListener(type, callback) {
    (viewListeners[type] = viewListeners[type] || []).push(callback);
  },
  querySelector(selector) {
    if (selector === 'svg') return null;
    return null;
  },
  querySelectorAll(selector) {
    if (selector === 'g[data-line="7"]') return [blockGroup];
    if (selector === '.fbd-variable-row') return redrawnRows;
    return [];
  },
};

const els = {
  bt: control(),
  bty: control(),
  nm: control(),
  pv: control(),
  pinType: control(),
  pset: control(),
  pclr: control(),
  pnet: control(),
  pasg: control(),
  fbadd: control(),
  del: control(),
  fbdLayoutMode: control(),
  fbdAutoArrange: control(),
  fbdRouteReset: control(),
  src: control(),
  view,
};

let source = sourceText;
const sel = {
  line: 0,
  from: 0,
  to: 0,
  rung: 0,
  pin: null,
  clear() { this.line = this.from = this.to = this.rung = 0; },
};
const sourceSelections = [];
let updateCalls = 0;
const ed = {
  els,
  sel,
  source: {
    select(from, to) { sourceSelections.push([from, to]); },
    lineAt() { return 0; },
  },
  toolbar: { sync() {} },
  info() {},
  note(message) { throw new Error(message); },
  tryParse() { return IL.parse(source); },
  onLayoutUpdate() {},
  update() {
    updateCalls++;
    const position = ed.fbd.getLayoutDocument().diagrams.main.blocks.added;
    attrs['data-x'] = String(position.x);
    attrs['data-y'] = String(position.y);
  },
};

ed.fbd = fbd.install(ed);
ed.selection = selection.install(ed);
ed.fbd.setLayoutDocument({
  diagrams: {
    main: {
      layout: 'free',
      blocks: { added: { x: 100, y: 80 } },
      inputSlots: ['first_input', 'second_input', null],
      inputOrder: ['first_input', 'second_input'],
    },
  },
});

let prevented = false;
// A plain click must not redraw/replace the block before the click selection handler runs.
(viewListeners.pointerdown || []).forEach((callback) => callback({
  target,
  clientX: 10,
  clientY: 20,
  pointerId: 1,
  preventDefault() { prevented = true; },
}));
(viewListeners.pointerup || []).forEach((callback) => callback({ target, pointerId: 1 }));
assert.strictEqual(updateCalls, 0, 'a stationary block click must not redraw the SVG');
assert.strictEqual(prevented, false, 'pressing a free-layout block must not cancel click selection');
(viewListeners.click || []).forEach((callback) => callback({ target }));
assert.strictEqual(sel.line, 7);
assert.strictEqual(els.del.disabled, false);
assert(selectedClasses.has('sel'), 'the clicked block is visibly highlighted');
assert.deepStrictEqual(sourceSelections[sourceSelections.length - 1], [7, 7]);

// Dragging persists the new coordinates and explicitly restores selection after redraw.
sel.clear();
els.del.disabled = true;
selectedClasses.clear();
(viewListeners.pointerdown || []).forEach((callback) => callback({
  target,
  clientX: 10,
  clientY: 20,
  pointerId: 2,
  preventDefault() { prevented = true; },
}));
(viewListeners.pointermove || []).forEach((callback) => callback({
  target,
  clientX: 35,
  clientY: 55,
  pointerId: 2,
}));
assert.strictEqual(attrs.transform, 'translate(25 35)');
(viewListeners.pointerup || []).forEach((callback) => callback({ target, pointerId: 2 }));
assert.deepStrictEqual(ed.fbd.getLayoutDocument().diagrams.main.blocks.added, { x: 125, y: 115 });
assert.strictEqual(attrs.transform, undefined);
assert.strictEqual(updateCalls, 1, 'a real drag should redraw exactly once');
assert.strictEqual(sel.line, 7, 'a dragged block remains selected after the SVG redraw');
assert.strictEqual(els.del.disabled, false, 'Delete remains enabled after dragging');
assert(selectedClasses.has('sel'), 'the moved block is visibly highlighted after redraw');

// A subsequent click at the moved position must still select the block and must not redraw.
sel.clear();
els.del.disabled = true;
selectedClasses.clear();
(viewListeners.pointerdown || []).forEach((callback) => callback({
  target,
  clientX: 35,
  clientY: 55,
  pointerId: 3,
  preventDefault() { prevented = true; },
}));
(viewListeners.pointerup || []).forEach((callback) => callback({ target, pointerId: 3 }));
assert.strictEqual(updateCalls, 1, 'clicking a moved block must not replace its SVG node');
(viewListeners.click || []).forEach((callback) => callback({ target }));
assert.strictEqual(sel.line, 7, 'the moved block can be selected again');
assert.strictEqual(els.del.disabled, false, 'Delete is enabled when the moved block is selected');
assert(selectedClasses.has('sel'));

// A pin's variable/constant (g[data-in-pin]) or output target (g[data-out-target]) lives inside the
// block but is its own item: a press must stay a click (no pointer capture, so the click reaches
// the label), and only a real movement turns it into a block drag.
{
  let captured = 0;
  const original = blockGroup.setPointerCapture;
  blockGroup.setPointerCapture = () => { captured += 1; };
  const pinLabel = {
    classList: { contains() { return false; } },
    closest(selector) {
      if (selector === 'g.fbd-block' || selector === 'g[data-line]') return blockGroup;
      if (selector.includes('data-in-pin')) return {};
      return null;
    },
  };
  const before = ed.fbd.getLayoutDocument().diagrams.main.blocks.added;
  (viewListeners.pointerdown || []).forEach((cb) => cb({ target: pinLabel, clientX: 35, clientY: 55, pointerId: 8, preventDefault() {} }));
  assert.strictEqual(captured, 0, 'pressing a pin variable does not capture the pointer, so its click is not redirected to the block');
  (viewListeners.pointermove || []).forEach((cb) => cb({ target: pinLabel, clientX: 37, clientY: 56, pointerId: 8, preventDefault() {} }));
  assert.strictEqual(attrs.transform, undefined, 'a tiny movement is still a click, not a block drag');
  (viewListeners.pointerup || []).forEach((cb) => cb({ target: pinLabel, pointerId: 8 }));
  assert.deepStrictEqual(ed.fbd.getLayoutDocument().diagrams.main.blocks.added, before, 'the block did not move');
  (viewListeners.pointerdown || []).forEach((cb) => cb({ target: pinLabel, clientX: 35, clientY: 55, pointerId: 9, preventDefault() {} }));
  (viewListeners.pointermove || []).forEach((cb) => cb({ target: pinLabel, clientX: 75, clientY: 55, pointerId: 9, preventDefault() {} }));
  assert.strictEqual(captured, 1, 'a real drag from a pin variable captures the pointer and moves the block');
  assert.ok(attrs.transform, 'the block follows the pointer');
  attrs.transform && delete attrs.transform;
  (viewListeners.pointercancel || []).forEach((cb) => cb({ target: pinLabel, pointerId: 9, type: 'pointercancel' }));
  blockGroup.setPointerCapture = original;
}

// Pointer dragging previews the reordering and commits the variable at the slot under the pointer.
function makeClassList() {
  const values = new Set();
  return {
    add(...names) { names.forEach((name) => values.add(name)); },
    remove(...names) { names.forEach((name) => values.delete(name)); },
    contains(name) { return values.has(name); },
  };
}
function makeSlot(index, top, extraAttrs) {
  const slotAttrs = {
    'data-slot-index': String(index),
    'data-direction': 'input',
    'data-diagram': 'main',
    ...(extraAttrs || {}),
  };
  return {
    classList: makeClassList(),
    attrs: slotAttrs,
    getAttribute(name) { return this.attrs[name] == null ? null : this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    getBoundingClientRect() { return { top, bottom: top + 26 }; },
    closest(selector) {
      if (selector === '.fbd-variable-row' && this.attrs['data-variable']) return this;
      if (selector === '.fbd-variable-column') return column;
      return null;
    },
    setPointerCapture() {},
  };
}
const secondSlot = makeSlot(1, 120, { 'data-variable': 'second_input' });
const emptySlot = makeSlot(2, 154);
const column = {
  getAttribute(name) { return name === 'data-row-step' ? '34' : null; },
  querySelectorAll(selector) { return selector === '.fbd-variable-slot' ? [firstSlot, secondSlot, emptySlot] : []; },
};
const firstSlot = makeSlot(0, 86, { 'data-variable': 'first_input' });
const variableTarget = {
  closest(selector) {
    if (selector === '.fbd-variable-move') return null;
    if (selector === '.fbd-variable-row') return firstSlot;
    return null;
  },
};
firstSlot.closest = (selector) => {
  if (selector === '.fbd-variable-move') return null;
  if (selector === '.fbd-variable-row') return firstSlot;
  if (selector === '.fbd-variable-column') return column;
  return null;
};

(viewListeners.pointerdown || []).forEach((callback) => callback({
  target: variableTarget,
  clientX: 100,
  clientY: 99,
  pointerId: 4,
}));
let dragPrevented = false;
(viewListeners.pointermove || []).forEach((callback) => callback({
  target: variableTarget,
  clientX: 112,
  clientY: 167,
  pointerId: 4,
  preventDefault() { dragPrevented = true; },
}));
assert(dragPrevented, 'a real variable drag suppresses browser text selection');
assert.strictEqual(firstSlot.attrs.transform, 'translate(12 68)', 'the dragged cell follows the pointer');
assert(secondSlot.classList.contains('fbd-variable-dragging') === false);
assert(emptySlot.classList.contains('fbd-variable-drop-target'), 'empty cells can be highlighted as drop targets');
(viewListeners.pointerup || []).forEach((callback) => callback({ target: variableTarget, pointerId: 4, type: 'pointerup' }));
assert.deepStrictEqual(
  ed.fbd.getLayoutDocument().diagrams.main.inputSlots.slice(0, 3),
  ['second_input', null, 'first_input'],
  'dropping into an empty slot shifts the intervening variable smoothly into the vacated slot',
);

// Arrow keys on a variable row keep working: the move redraws the diagram, so focus must be put
// back on the same variable in its new slot (otherwise only the first key press has any effect).
{
  let focused = 0;
  const redrawn = {
    attrs: { 'data-variable': 'first_input', 'data-direction': 'input', 'data-diagram': 'main' },
    getAttribute(name) { return this.attrs[name] == null ? null : this.attrs[name]; },
    querySelectorAll() { return []; },
    focus() { focused += 1; },
  };
  redrawnRows.push(redrawn);
  const row = {
    attrs: { 'data-variable': 'first_input', 'data-direction': 'input', 'data-diagram': 'main', 'data-slot-index': '2' },
    getAttribute(name) { return this.attrs[name] == null ? null : this.attrs[name]; },
    closest(selector) { return selector === '.fbd-variable-row' ? this : null; },
  };
  const before = ed.fbd.getLayoutDocument().diagrams.main.inputSlots.slice(0, 3);
  (viewListeners.keydown || []).forEach((callback) =>
    callback({ target: row, key: 'ArrowUp', preventDefault() {} }),
  );
  const after = ed.fbd.getLayoutDocument().diagrams.main.inputSlots.slice(0, 3);
  assert.deepStrictEqual(before, ['second_input', null, 'first_input']);
  assert.deepStrictEqual(after, ['second_input', 'first_input', null], 'ArrowUp moves the variable up one slot');
  assert.strictEqual(focused, 1, 'focus returns to the moved variable after the redraw so the next arrow press works');
  redrawnRows.length = 0;
}

// Escape dismisses the selected FBD connection and any pending variable-to-pin selection.
ed.fbd.clickVariable('added', 'input', 'main');
assert(ed.fbd.pendingVariable);
ed.fbd.selectWire('main', 'main-wire');
assert.strictEqual(els.fbdRouteReset.disabled, false, 'selecting an editable connection enables route reset');
let escapePrevented = false;
(documentListeners.keydown || []).forEach((callback) => callback({
  key: 'Escape',
  target: { tagName: 'DIV' },
  isComposing: false,
  preventDefault() { escapePrevented = true; },
}));
assert(escapePrevented, 'Escape is handled by the editor');
assert.strictEqual(ed.fbd.pendingVariable, null, 'Escape cancels the pending variable selection');
assert.strictEqual(els.fbdRouteReset.disabled, true, 'Escape clears the selected connection');

// Dragging the VAR_OUTPUT column past the old SVG edge grows the canvas with it, so the
// column is not clipped while the pointer moves to the right. The original width is restored
// for the redraw that commits the new column position.
{
  const svgAttrs = { width: '500' };
  const svgEl = {
    getAttribute(name) { return svgAttrs[name] == null ? null : String(svgAttrs[name]); },
    setAttribute(name, value) { svgAttrs[name] = String(value); },
  };
  const columnAttrs = { 'data-column-width': '146' };
  const columnGroup = {
    ownerSVGElement: svgEl,
    classList: makeClassList(),
    getAttribute(name) { return columnAttrs[name] == null ? null : columnAttrs[name]; },
    removeAttribute(name) { delete columnAttrs[name]; },
    setAttribute(name, value) { columnAttrs[name] = String(value); },
    closest(selector) {
      return selector === '.fbd-variable-column' ? columnGroup : null;
    },
  };
  const handleAttrs = {
    'data-diagram': 'main',
    'data-column-x': '200',
    'data-min-x': '150',
    'data-max-x': '20000',
  };
  const columnHandle = {
    ownerSVGElement: svgEl,
    getAttribute(name) { return handleAttrs[name] == null ? null : handleAttrs[name]; },
    closest(selector) {
      if (selector === '.fbd-variable-column-handle') return columnHandle;
      if (selector === '.fbd-variable-column') return columnGroup;
      return null;
    },
    setPointerCapture() {},
  };
  const columnTarget = {
    closest(selector) {
      return selector === '.fbd-variable-column-handle' ? columnHandle : null;
    },
  };
  (viewListeners.pointerdown || []).forEach((callback) => callback({
    target: columnTarget,
    clientX: 200,
    clientY: 50,
    pointerId: 5,
    preventDefault() {},
  }));
  (viewListeners.pointermove || []).forEach((callback) => callback({
    target: columnTarget,
    clientX: 800,
    clientY: 50,
    pointerId: 5,
  }));
  assert(
    Number(svgAttrs.width) >= 800 + 146 + 30,
    `the canvas grows with the dragged column (${svgAttrs.width})`,
  );
  (viewListeners.pointerup || []).forEach((callback) => callback({
    target: columnTarget,
    pointerId: 5,
    type: 'pointerup',
  }));
  assert.strictEqual(ed.fbd.getLayoutDocument().diagrams.main.outputColumnX, 800);
  assert.strictEqual(svgAttrs.width, '500', 'the pre-drag canvas width is restored for the redraw');
}

console.log('ok   free-layout FBD blocks remain selectable/deletable and draggable');
