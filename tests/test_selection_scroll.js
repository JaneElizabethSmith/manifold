const assert = require('assert');
const IL = require('../js/il.js');
const sourceModule = require('../js/editor/source.js');
const selectionModule = require('../js/editor/selection.js');

function classList() {
  const values = new Set();
  return {
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    contains(value) { return values.has(value); },
  };
}

// Selecting a source line scrolls only the graphical pane, rather than calling
// scrollIntoView() on an SVG node (which can also scroll outer page containers).
{
  const text = 'RUNG r\n  XIC start_pb;\nEND_RUNG;\n';
  const handlers = {};
  let targetRect = { top: 420, bottom: 440, left: 70, right: 110 };
  const target = {
    attrs: { 'data-line': '2' },
    classList: classList(),
    getAttribute(name) { return this.attrs[name] || null; },
    matches() { return false; },
    getBoundingClientRect() { return targetRect; },
    scrollIntoViewCalls: 0,
    scrollIntoView() { this.scrollIntoViewCalls += 1; },
  };
  const scrollCalls = [];
  let clickHandler = null;
  const view = {
    clientTop: 0,
    clientLeft: 0,
    clientHeight: 200,
    clientWidth: 240,
    scrollTop: 0,
    scrollLeft: 0,
    getBoundingClientRect() { return { top: 100, bottom: 300, left: 50, right: 290 }; },
    scrollTo(options) {
      scrollCalls.push(options);
      this.scrollTop = options.top;
      this.scrollLeft = options.left;
    },
    addEventListener(name, fn) { if (name === 'click') clickHandler = fn; },
    querySelector(selector) {
      if (selector === 'g[data-line="2"]') return target;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'g.sel') return target.classList.contains('sel') ? [target] : [];
      if (selector === 'g[data-line="2"]') return [target];
      return [];
    },
  };
  const textarea = {
    value: text,
    selectionStart: text.indexOf('XIC'),
    selectionEnd: text.indexOf('XIC'),
    scrollTop: 0,
    scrollLeft: 12,
    clientHeight: 300,
    focusOptions: null,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus(options) { this.focusOptions = options; },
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
  selectionModule.install(ed);

  handlers.keyup();
  assert(target.classList.contains('sel'), 'the matching graphical element is highlighted');
  assert.strictEqual(scrollCalls.length, 1, 'the off-screen element triggers one pane-local scroll');
  assert.strictEqual(scrollCalls[0].top, 140, 'the pane scrolls just enough to reveal the element');
  assert.strictEqual(scrollCalls[0].behavior, 'smooth', 'the graphical pane scroll is smooth');
  assert.strictEqual(target.scrollIntoViewCalls, 0, 'selection never invokes ancestor-scrolling scrollIntoView');

  // A direct click on an already visible diagram element must not cause the pane to jump.
  targetRect = { top: 160, bottom: 180, left: 70, right: 110 };
  const clickTarget = {
    classList: { contains() { return false; } },
    closest(selector) { return selector === 'g[data-line]' ? target : null; },
    getAttribute(name) { return target.getAttribute(name); },
  };
  const priorCalls = scrollCalls.length;
  clickHandler({ target: clickTarget });
  if (handlers.select) handlers.select(); // mirror the browser select event after setSelectionRange()
  assert.strictEqual(scrollCalls.length, priorCalls, 'clicking an already-visible element does not move the pane');
  assert.deepStrictEqual(textarea.focusOptions, { preventScroll: true }, 'diagram clicks do not trigger a browser focus jump');
}

// Selecting a diagram item also reveals its matching source line with a smooth local scroll.
{
  const textarea = {
    value: Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n'),
    scrollTop: 0,
    scrollLeft: 18,
    clientHeight: 100,
    setSelectionRange() {},
    scrollCalls: [],
    scrollTo(options) { this.scrollCalls.push(options); this.scrollTop = options.top; },
  };
  const source = sourceModule.createSource(textarea, {});
  source.select(20, 20);
  assert.deepStrictEqual(textarea.scrollCalls[0], {
    top: 16 * sourceModule.LINE_HEIGHT,
    left: 18,
    behavior: 'smooth',
  });

  textarea.scrollCalls.length = 0;
  source.select(20, 20);
  assert.strictEqual(textarea.scrollCalls.length, 0, 'a source line already in view does not scroll again');
}

// When a line overlay is connected, source.select paints line strips and
// leaves only a collapsed caret in the textarea instead of creating a native text selection.
{
  const textarea = {
    value: Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n'),
    selectionStart: 4,
    selectionEnd: 12,
    scrollTop: 0,
    scrollLeft: 18,
    clientHeight: 100,
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    scrollCalls: [],
    scrollTo(options) {
      this.scrollCalls.push(options);
      this.scrollTop = options.top;
    },
  };
  const source = sourceModule.createSource(textarea, {});
  let highlighted = null;
  source.setLineHighlighter((lines, options) => {
    highlighted = { lines, options };
  });
  source.select(20, 22);
  const start = textarea.value.split('\n').slice(0, 19).join('\n').length + 1;
  assert.deepStrictEqual(highlighted, {
    lines: [20, 21, 22],
    options: { scroll: false },
  });
  assert.strictEqual(textarea.selectionStart, start);
  assert.strictEqual(textarea.selectionEnd, start, 'the real selection collapses to a caret');
  assert.deepStrictEqual(textarea.scrollCalls[0], {
    top: 16 * sourceModule.LINE_HEIGHT,
    left: 18,
    behavior: 'smooth',
  });
}

console.log('Cross-pane selection scrolls smoothly within each editor pane.');
