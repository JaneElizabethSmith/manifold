/*
 * A tiny DOM stand-in that is just enough to drive the project drag in js/editor/reorder.js:
 * we build the SYSTEM structure by hand, dispatch pointerdown/move/up and check which edit runs.
 */
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const reorder = require(path.join(ROOT, 'js/editor/reorder.js'));

function matches(el, sel) {
  return String(sel)
    .split(',')
    .map((s) => s.trim())
    .some((one) => {
      if (!one) return false;
      const attr = /^([a-zA-Z]+)?(?:\.([\w-]+))?(?:\[([\w-]+)(?:([\^$*]?=)"([^"]*)")?\])?$/.exec(one);
      if (!attr) return false;
      const [, tag, cls, name, op, val] = attr;
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      if (cls && !el.classList.contains(cls)) return false;
      if (name) {
        const v = el.getAttribute(name);
        if (v === null) return false;
        if (op === '^=' && !String(v).startsWith(val)) return false;
        if (op === '=' && String(v) !== val) return false;
      }
      return true;
    });
}

let DOC = null;
class El {
  constructor(tag, attrs) {
    this.tagName = tag;
    this.nodeName = tag;
    this.attrs = attrs || {};
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this._classes = new Set(String(this.attrs.class || '').split(/\s+/).filter(Boolean));
    this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    this._listeners = {};
  }
  appendChild(c) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentNode = null;
  }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(c);
    else this.children.splice(i, 0, c);
    return c;
  }
  get firstChild() {
    return this.children[0] || null;
  }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return this.parentNode.children[i + 1] || null;
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  getAttribute(k) {
    return this.attrs[k] === undefined ? null : this.attrs[k];
  }
  hasAttribute(k) {
    return this.attrs[k] !== undefined;
  }
  get classList() {
    const s = this._classes;
    return {
      add: (...c) => c.forEach((x) => s.add(x)),
      remove: (...c) => c.forEach((x) => s.delete(x)),
      toggle: (c, f) => {
        const on = f === undefined ? !s.has(c) : !!f;
        if (on) s.add(c);
        else s.delete(c);
        return on;
      },
      contains: (c) => s.has(c),
    };
  }
  matches(sel) {
    return matches(this, sel);
  }
  closest(sel) {
    let n = this;
    while (n) {
      if (n.matches && n.matches(sel)) return n;
      n = n.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => n.children.forEach((c) => { if (c.matches(sel)) out.push(c); walk(c); });
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  contains(n) {
    if (n === this) return true;
    return this.children.some((c) => c.contains(n));
  }
  getBoundingClientRect() {
    return this._rect;
  }
  getBBox() {
    return this._rect;
  }
  cloneNode() {
    const c = new El(this.tagName, Object.assign({}, this.attrs));
    this.children.forEach((ch) => c.appendChild(ch.cloneNode()));
    return c;
  }
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  removeEventListener(type, fn) {
    const l = this._listeners[type] || [];
    const i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    let n = this;
    while (n) {
      (n._listeners[ev.type] || []).forEach((fn) => fn(ev));
      n = n.parentNode;
    }
    return true;
  }
  get ownerDocument() {
    return DOC;
  }
  rect(left, top, width, height) {
    this._rect = { left, top, right: left + width, bottom: top + height, width, height };
    return this;
  }
}

function el(tag, attrs) {
  return new El(tag, attrs);
}

// ---------- the fake document ----------
const view = el('div', { id: 'view' });
const viewpane = el('div', { id: 'viewpane' });
const body = el('body', {});
DOC = {
  body,
  defaultView: { getComputedStyle: () => ({ overflowY: 'visible' }) },
  addEventListener(type, fn) {
    (this._l = this._l || {});
    (this._l[type] = this._l[type] || []).push(fn);
  },
  removeEventListener() {},
  dispatchEvent(ev) {
    (this._l && this._l[ev.type] || []).forEach((fn) => fn(ev));
    return true;
  },
  getElementById: (id) => (id === 'viewpane' ? viewpane : null),
  createElementNS: (_ns, tag) => el(tag),
  createElement: (tag) => el(tag),
  elementFromPoint: () => DOC._under || null,
};

// ---------- the project structure ----------
// DEVICE plc1 > RESOURCE res1 > APPLICATION monitoring (with one map)
const plc1 = el('g', { class: 'pj-device-wrap' }).rect(0, 0, 230, 200);
const plc1Frame = el('rect', { class: 'pj-device pj-device-frame' }).rect(0, 0, 230, 200);
const plc1DevTitle = el('g', { class: 'pj pj-device-title', 'data-pid': 'dev|plc1' }).rect(10, 6, 90, 22);
const plc1Res = el('g', { class: 'pj-device-resource-wrap' }).rect(20, 66, 190, 120);
const plc1ResBlock = el('rect', { class: 'pj-resblock' }).rect(0, 0, 190, 120);
const plc1Dres = el('g', { class: 'pj pj-device-resource-title', 'data-pid': 'dres|plc1|res1' });
const monitoring = el('g', { class: 'pj-app-wrap' });
const monitoringTitle = el('g', { class: 'pj pj-app-title', 'data-pid': 'app|monitoring' }).rect(20, 60, 90, 20);
monitoring.appendChild(el('rect', { class: 'pj-chip' }).rect(10, 50, 170, 60));
monitoring.appendChild(monitoringTitle);
plc1Res.appendChild(plc1ResBlock);
plc1Res.appendChild(plc1Dres);
plc1Res.appendChild(monitoring);
plc1.appendChild(plc1Frame);
plc1.appendChild(plc1DevTitle);
plc1.appendChild(plc1Res);

// DEVICE edge1 > RESOURCE res1 > APPLICATION line_control (three maps)
const edge1 = el('g', { class: 'pj-device-wrap' }).rect(300, 0, 230, 220);
const edge1Frame = el('rect', { class: 'pj-device pj-device-frame' }).rect(300, 0, 230, 220);
const edge1DevTitle = el('g', { class: 'pj pj-device-title', 'data-pid': 'dev|edge1' }).rect(310, 6, 90, 22);
const edge1Res = el('g', { class: 'pj-device-resource-wrap' }).rect(320, 66, 190, 150);
const edge1ResBlock = el('rect', { class: 'pj-resblock' }).rect(300, 0, 190, 200);
const edge1Dres = el('g', { class: 'pj pj-device-resource-title', 'data-pid': 'dres|edge1|res1' });
const lineControl = el('g', { class: 'pj-app-wrap' });
const lineControlTitle = el('g', { class: 'pj pj-app-title', 'data-pid': 'app|line_control' }).rect(320, 60, 100, 20);
lineControl.appendChild(el('rect', { class: 'pj-chip' }).rect(310, 50, 170, 140));
lineControl.appendChild(lineControlTitle);
lineControl.appendChild(el('g', { class: 'pj', 'data-pid': 'map|line_control|conveyor' }).rect(320, 90, 140, 18));
lineControl.appendChild(el('g', { class: 'pj', 'data-pid': 'map|line_control|vision' }).rect(320, 115, 140, 18));
lineControl.appendChild(el('g', { class: 'pj', 'data-pid': 'map|line_control|safety_loop' }).rect(320, 140, 140, 18));
edge1Res.appendChild(edge1ResBlock);
edge1Res.appendChild(edge1Dres);
edge1Res.appendChild(lineControl);
edge1.appendChild(edge1Frame);
edge1.appendChild(edge1DevTitle);
edge1.appendChild(edge1Res);

// DEVICE standalone > RESOURCE res1 (empty: no application drawn yet)
const standalone = el('g', { class: 'pj-device-wrap' }).rect(560, 0, 230, 200);
const standaloneFrame = el('rect', { class: 'pj-device pj-device-frame' }).rect(560, 0, 230, 200);
const standaloneTitle = el('g', { class: 'pj pj-device-title', 'data-pid': 'dev|standalone' }).rect(570, 6, 90, 22);
const standaloneRes = el('g', { class: 'pj-device-resource-wrap' }).rect(580, 66, 190, 120);
const standaloneResBlock = el('rect', { class: 'pj-resblock' }).rect(580, 66, 190, 120);
const standaloneDres = el('g', { class: 'pj pj-device-resource-title', 'data-pid': 'dres|standalone|res1' });
standaloneRes.appendChild(standaloneResBlock);
standaloneRes.appendChild(standaloneDres);
standalone.appendChild(standaloneFrame);
standalone.appendChild(standaloneTitle);
standalone.appendChild(standaloneRes);

const svg = el('svg', { class: 'pj-svg' });
svg.appendChild(plc1);
svg.appendChild(edge1);
svg.appendChild(standalone);
view.appendChild(svg);
viewpane.appendChild(view);

// ---------- the editor ----------
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));
const rp = require(path.join(ROOT, 'js/render/project.js'));
const fs = require('fs');
let ast = PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61499.iec'), 'utf8'));
let lastEdit = null;
const ed = {
  els: { view },
  mode: { get: () => 'proj' },
  sel: {},
  proj: {
    ast: () => ast,
    selection: () => null,
    apply: (fn) => {
      lastEdit = fn(ast);
    },
    editor: E,
  },
  rewrite: () => {},
  update: () => {},
  note: () => {},
  info: () => {},
  floating: { refresh: () => {} },
  toolbar: { sync: () => {} },
};

reorder.install(DOC, ed);

function drag(from, to, x0, y0, x1, y1) {
  lastEdit = null;
  const ev = (o) => Object.assign({ preventDefault() {}, stopPropagation() {} }, o);
  view.dispatchEvent(ev({ type: 'pointerdown', button: 0, target: from, clientX: x0, clientY: y0 }));
  DOC._under = to;
  DOC.dispatchEvent(ev({ type: 'pointermove', clientX: x1, clientY: y1 }));
  DOC.dispatchEvent(ev({ type: 'pointerup', clientX: x1, clientY: y1 }));
}

// 1) drag the "conveyor" map from plc1.res1 onto the edge1.res1 resource frame
drag(lineControl.children[2], edge1ResBlock, 330, 95, 400, 100);
assert(lastEdit, 'the map drag ran an edit');
assert.strictEqual(E.resolve(ast, ['map', 'line_control', 'conveyor']).device, 'edge1', 'conveyor moved to edge1');

// 2) drag the whole application line_control from edge1.res1 onto the plc1.res1 resource frame
//    (same ast as after step 1, exactly as the editor does)
drag(lineControlTitle, plc1ResBlock, 330, 70, 60, 60);
assert(lastEdit, 'the application drag ran an edit');
const a = ast.applications.find((x) => x.name === 'line_control');
assert(a.maps.every((m) => m.device === 'plc1' && m.resource === 'res1'), 'every map moved to plc1.res1');

// 3) drag the application onto the whole DEVICE frame: it resolves to the nearest resource
ast = PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61499.iec'), 'utf8'));
drag(lineControlTitle, plc1Frame, 330, 70, 40, 20);
assert(lastEdit, 'a drop on the device frame ran an edit');
const b = ast.applications.find((x) => x.name === 'line_control');
assert(b.maps.every((m) => m.device === 'plc1' && m.resource === 'res1'), 'the nearest resource was used');

// 4) drag a MAP cell onto an EMPTY resource: the application block is created there
ast = PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61499.iec'), 'utf8'));
drag(lineControl.children[2], standaloneResBlock, 330, 95, 600, 100);
assert(lastEdit, 'a drop on an empty resource ran an edit');
assert.strictEqual(E.resolve(ast, ['map', 'line_control', 'conveyor']).device, 'standalone', 'the cell moved to the empty resource');
const drawn = rp.renderProject(PF.parse(PF.print(ast)), {}).svg;
assert(drawn.includes('conveyor'), 'the new application block is drawn with the cell');

console.log('reorder dom: ok');
