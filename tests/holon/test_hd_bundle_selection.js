'use strict';
// Selecting a CONNECT of a collapsed adapter bundle lights the plug/socket wire, and selecting
// that wire marks every CONNECT line behind it in the text.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const sourceModule = require('../../js/editor/source.js');
const selectionModule = require('../../js/editor/selection.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + e.message);
    process.exitCode = 1;
  }
}

const text = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'adapter-bundle.hd'), 'utf8');
const connectLines = IL.parse(text).items[0].body.filter((e) => e.type === 'Connect').map((e) => e.line);
const lineStart = (n) => text.split('\n').slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);

/** A drawn element with the few DOM methods the selection code uses. */
function element(attrs, classes) {
  const cls = new Set(classes || []);
  return {
    attrs,
    classList: {
      add: (c) => cls.add(c),
      remove: (c) => cls.delete(c),
      contains: (c) => cls.has(c),
    },
    getAttribute(name) {
      return name in this.attrs ? this.attrs[name] : null;
    },
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    scrollIntoView() {},
  };
}

function setup(opts) {
  const o = opts || {};
  // the collapsed bundle wire, and (for the expanded case) one wire per CONNECT line
  const bundle = element(
    { 'data-line': '0', 'data-wire': 'a.adapter->b.adapter', 'data-bundle': '0', 'data-bundle-lines': connectLines.join(' ') },
    ['hd-wire-group', 'hd-bundle-wire'],
  );
  const single = connectLines.map((n) => element({ 'data-line': String(n), 'data-wire': 'w' + n }, ['hd-wire-group']));
  const wires = o.expanded ? single : [bundle];
  const handle = element({ 'data-wire': 'a.adapter->b.adapter', 'data-line': '0' }, ['hd-route-handle']);
  const hasClass = (el, sel) => sel.split('.').filter(Boolean).every((c) => el.classList.contains(c));

  const view = {
    querySelector() {
      return null;
    },
    querySelectorAll(selector) {
      if (selector === '.hd-wire-group.selected') return wires.filter((w) => w.classList.contains('selected'));
      let m = selector.match(/^\.hd-wire-group\[data-line="(\d+)"\]$/);
      if (m) return wires.filter((w) => w.getAttribute('data-line') === m[1]);
      if (selector === '.hd-bundle-wire[data-bundle-lines]')
        return wires.filter((w) => w.classList.contains('hd-bundle-wire'));
      if (selector === 'g.sel') return [];
      return [];
    },
    addEventListener(name, fn) {
      view.handlers[name] = fn;
    },
    handlers: {},
  };
  const srcHandlers = {};
  const textarea = {
    value: text,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    clientHeight: 400,
    addEventListener(name, fn) {
      srcHandlers[name] = fn;
    },
    setSelectionRange(a, b) {
      this.selectionStart = a;
      this.selectionEnd = b;
    },
    focus() {
      textarea.focused = true;
    },
  };
  const els = { src: textarea, view, del: { disabled: true }, gut: {} };
  const ed = {
    els,
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, els.gut),
    tryParse: () => IL.parse(text),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  const api = selectionModule.install(ed);
  return { api, view, textarea, srcHandlers, bundle, single, wires, handle, hasClass };
}

/** A click target that sits inside `el` the way closest() would find it. */
const clickOn = (el, selectorMatches) => ({
  classList: { contains: () => false },
  closest(selector) {
    return selectorMatches(selector) ? el : null;
  },
});

test('selecting a CONNECT of a collapsed bundle in the text lights the plug/socket wire', () => {
  const t = setup();
  connectLines.forEach((n) => {
    t.api.mark(n, false);
    assert.ok(t.bundle.classList.contains('selected'), 'line ' + n);
  });
  t.api.mark(0, false);
  assert.ok(!t.bundle.classList.contains('selected'), 'clearing the selection clears the wire');
  // a line that is not a bundled CONNECT does not light it
  t.api.mark(2, false);
  assert.ok(!t.bundle.classList.contains('selected'));
});

test('selecting a CONNECT of an expanded bundle lights that wire, not a plug/socket wire', () => {
  const t = setup({ expanded: true });
  t.api.mark(connectLines[1], false);
  assert.deepStrictEqual(
    t.single.map((w) => w.classList.contains('selected')),
    [false, true, false, false],
  );
});

test('clicking a collapsed bundle wire marks all its CONNECT lines in the text', () => {
  const t = setup();
  t.textarea.selectionStart = 2;
  t.textarea.selectionEnd = 8;
  t.view.handlers.click({ target: clickOn(t.bundle, (s) => s === '.hd-bundle-wire[data-bundle-lines]') });
  assert.ok(t.bundle.classList.contains('selected'));
  assert.deepStrictEqual(t.api.textMarkLines(), connectLines);
  assert.strictEqual(t.textarea.selectionStart, 2);
  assert.strictEqual(t.textarea.selectionEnd, 2,
    'the overlay replaces an existing native selection without taking focus');
  assert.ok(!t.textarea.focused, 'the click does not move the focus into the text');
});

test('clicking a route handle of the bundle wire selects the bundle too', () => {
  const t = setup();
  t.view.querySelectorAll = ((orig) => (s) =>
    s === '.hd-bundle-wire[data-bundle-lines]' ? [t.bundle] : orig(s))(t.view.querySelectorAll);
  t.view.handlers.click({ target: clickOn(t.handle, (s) => s === '.hd-route-handle') });
  assert.deepStrictEqual(t.api.textMarkLines(), connectLines);
  assert.ok(t.bundle.classList.contains('selected'));
});

test('the marked lines of a bundle are only shown: Delete, Backspace and cut leave the text alone', () => {
  const t = setup();
  t.view.handlers.click({ target: clickOn(t.bundle, (s) => s === '.hd-bundle-wire[data-bundle-lines]') });
  const before = t.textarea.value;
  let prevented = false;
  t.srcHandlers.keydown({ key: 'Delete', preventDefault: () => (prevented = true) });
  t.srcHandlers.keydown({ key: 'Backspace', preventDefault: () => (prevented = true) });
  t.srcHandlers.cut({ clipboardData: { setData() { prevented = true; } }, preventDefault: () => (prevented = true) });
  assert.strictEqual(prevented, false, 'the text field handles these keys as usual');
  assert.strictEqual(t.textarea.value, before);
});

test('marked lines are cleared by the next selection', () => {
  const t = setup();
  t.view.handlers.click({ target: clickOn(t.bundle, (s) => s === '.hd-bundle-wire[data-bundle-lines]') });
  t.textarea.selectionStart = t.textarea.selectionEnd = lineStart(2);
  t.srcHandlers.click();
  assert.deepStrictEqual(t.api.textMarkLines(), []);
});

test('lines grouped by the SFC rails are still removed together (not read-only)', () => {
  const t = setup();
  t.api.markText([2, 3]);
  let prevented = false;
  t.srcHandlers.keydown({ key: 'Escape', preventDefault: () => (prevented = true) });
  assert.strictEqual(prevented, true, 'an ordinary group still takes over the keys');
});

console.log(passed + ' hd bundle selection tests passed');
