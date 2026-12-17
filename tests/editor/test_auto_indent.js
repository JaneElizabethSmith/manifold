'use strict';
const assert = require('assert');
const documentCommands = require('../../js/editor/commands/document.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (error) {
    console.log('FAIL ' + name + '\n     ' + error.message);
    process.exitCode = 1;
  }
}

function createControl() {
  return {
    addEventListener() {},
  };
}

function createEditor(text, selectionStart, selectionEnd = selectionStart) {
  const listeners = {};
  const doc = {
    addEventListener() {},
    execCommand() {
      return false;
    },
  };
  const src = {
    value: text,
    selectionStart,
    selectionEnd,
    ownerDocument: doc,
    addEventListener(type, listener) {
      (listeners[type] = listeners[type] || []).push(listener);
    },
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    dispatchEvent(event) {
      (listeners[event.type] || []).forEach((listener) => listener(event));
      return true;
    },
  };
  const dropTarget = {
    addEventListener() {},
    classList: { add() {}, remove() {} },
  };
  const els = {
    src,
    view: { closest: () => dropTarget },
    acts: createControl(),
    sfcReturn: createControl(),
    fbdJumps: createControl(),
    fmt: createControl(),
    undo: createControl(),
    redo: createControl(),
  };
  const ed = {
    els,
    sel: { clear() {} },
    history: {},
    source: { scrollGutter() {}, syncGutter() {} },
    typingDelay: 0,
    update() {},
    mode: { get: () => 'il' },
  };
  documentCommands.install(ed);
  return { src, listeners };
}

function pressEnter(editor, extra = {}) {
  const event = {
    key: 'Enter',
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra,
  };
  editor.listeners.keydown.forEach((listener) => listener(event));
  return event;
}

test('indentationAt keeps spaces from the current line', () => {
  const text = 'RUNG r\n    NMI input_number;\n  END_RUNG;';
  assert.strictEqual(documentCommands.indentationAt(text, text.indexOf('input_number')), '    ');
});

test('indentationAt keeps tabs and returns no indent for an unindented line', () => {
  const text = 'RUNG r\n\tNMI input_number;\nEND_RUNG;';
  assert.strictEqual(documentCommands.indentationAt(text, text.indexOf('input_number')), '\t');
  assert.strictEqual(documentCommands.indentationAt(text, text.indexOf('END_RUNG')), '');
});

test('Enter repeats the existing indentation after an indented statement', () => {
  const line = '    NMI input_number;';
  const initial = 'RUNG simple_number_operation\n' + line;
  const editor = createEditor(initial, initial.length);
  const event = pressEnter(editor);
  assert.strictEqual(event.defaultPrevented, true);
  assert.strictEqual(editor.src.value, initial + '\n    ');
  assert.strictEqual(editor.src.selectionStart, initial.length + 5);
  assert.strictEqual(editor.src.selectionEnd, initial.length + 5);
});

test('Enter repeats indentation when replacing a text selection', () => {
  const line = '    NMI input_number;';
  const initial = 'RUNG simple_number_operation\n' + line;
  const start = initial.indexOf('input_number');
  const end = start + 'input_number'.length;
  const editor = createEditor(initial, start, end);
  pressEnter(editor);
  assert.strictEqual(editor.src.value, initial.slice(0, start) + '\n    ' + initial.slice(end));
  assert.strictEqual(editor.src.selectionStart, start + 5);
});

test('Ctrl+Enter is left to the browser/editor shortcut handling', () => {
  const initial = '    NMI input_number;';
  const editor = createEditor(initial, initial.length);
  const event = pressEnter(editor, { ctrlKey: true });
  assert.strictEqual(event.defaultPrevented, false);
  assert.strictEqual(editor.src.value, initial);
});

function pressTab(editor, extra = {}) {
  const event = {
    key: 'Tab',
    shiftKey: false,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra,
  };
  editor.listeners.keydown.forEach((listener) => listener(event));
  return event;
}

test('Tab inserts an indent at the caret and keeps focus in the editor', () => {
  const editor = createEditor('abc', 1);
  const event = pressTab(editor);
  assert.strictEqual(event.defaultPrevented, true);
  assert.strictEqual(editor.src.value, 'a\tbc');
  assert.strictEqual(editor.src.selectionStart, 2);
});

test('Tab replaces a selection inside one line with an indent', () => {
  const editor = createEditor('abcd', 1, 3);
  pressTab(editor);
  assert.strictEqual(editor.src.value, 'a\td');
});

test('Tab indents every line of a multi-line selection', () => {
  const text = 'a\nb\n\nc';
  const editor = createEditor(text, 0, text.length);
  pressTab(editor);
  assert.strictEqual(editor.src.value, '\ta\n\tb\n\n\tc');
  assert.strictEqual(editor.src.selectionStart, 0);
  assert.strictEqual(editor.src.selectionEnd, editor.src.value.length);
});

test('Shift+Tab removes one tab or up to four spaces from the line', () => {
  let editor = createEditor('\t\tx', 3);
  pressTab(editor, { shiftKey: true });
  assert.strictEqual(editor.src.value, '\tx');
  assert.strictEqual(editor.src.selectionStart, 2);

  editor = createEditor('      x', 7);
  pressTab(editor, { shiftKey: true });
  assert.strictEqual(editor.src.value, '  x');

  editor = createEditor('  x', 3);
  pressTab(editor, { shiftKey: true });
  assert.strictEqual(editor.src.value, 'x');
});

test('Shift+Tab outdents every selected line and leaves unindented ones', () => {
  const text = '\ta\nb\n    c';
  const editor = createEditor(text, 0, text.length);
  pressTab(editor, { shiftKey: true });
  assert.strictEqual(editor.src.value, 'a\nb\nc');
});

test('a selection ending at the start of a line does not touch that line', () => {
  const text = 'a\nb\nc';
  const editor = createEditor(text, 0, 4); // "a\nb\n"
  pressTab(editor);
  assert.strictEqual(editor.src.value, '\ta\n\tb\nc');
});

test('Shift+Tab on an unindented line changes nothing but stays in the editor', () => {
  const editor = createEditor('x', 1);
  const event = pressTab(editor, { shiftKey: true });
  assert.strictEqual(event.defaultPrevented, true);
  assert.strictEqual(editor.src.value, 'x');
});

test('Ctrl+Tab is left to the browser', () => {
  const editor = createEditor('x', 1);
  const event = pressTab(editor, { ctrlKey: true });
  assert.strictEqual(event.defaultPrevented, false);
  assert.strictEqual(editor.src.value, 'x');
});

console.log(`\n${passed} auto-indent tests passed`);
