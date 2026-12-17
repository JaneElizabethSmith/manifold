'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const { renderProgram } = require('../../js/render/program.js');
const commentCommands = require('../../js/editor/commands/comments.js');
const programFile = require('../../js/program-file.js');
const mainStyles = fs.readFileSync(path.join(__dirname, '../../styles/main.css'), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (error) {
    console.log('FAIL ' + name + '\n     ' + error.stack);
    process.exitCode = 1;
  }
}

function roundTrips(text) {
  const ast = IL.parse(text);
  const printed = IL.print(ast);
  const reparsed = IL.parse(printed);
  assert.deepStrictEqual(IL.stripLines(reparsed), IL.stripLines(ast));
  assert.strictEqual(IL.print(reparsed), printed);
  return { ast, printed };
}

test('block comments become structured AST entries and round-trip around declarations and LD', () => {
  const source = `(* file heading *)\nVAR\n\tstart : bool;\n\tmotor (* type note *) : bool;\n\t(* declaration block ending note *)\nEND_VAR;\nRUNG motor_control\n\tXIC (* operand explanation *) start;\n\t(* output explanation *)\n\tOTE motor;\n\t(* before rung end *)\nEND_RUNG;\n(* file footer *)\n`;
  const { ast, printed } = roundTrips(source);
  assert.deepStrictEqual(ast.items[0].leading[0], { kind: 'block', text: '(* file heading *)' });
  assert.deepStrictEqual(ast.items[0].vars[1].leading[0], {
    kind: 'block',
    text: '(* type note *)',
  });
  assert.deepStrictEqual(ast.items[1].body[0].leading[0], {
    kind: 'block',
    text: '(* operand explanation *)',
  });
  assert(printed.includes('\t(* operand explanation *)\n\tXIC start;'));
  assert(printed.includes('\t(* before rung end *)\nEND_RUNG;'));
  assert.deepStrictEqual(ast.eofComments[0], { kind: 'block', text: '(* file footer *)' });
});

test('inline block comments are moved onto their own lines before the affected instruction', () => {
  const { printed } = roundTrips('RUNG r\n\tXIC (* note *) ready;\nEND_RUNG;\n');
  assert.strictEqual(printed, 'RUNG r\n\t(* note *)\n\tXIC ready;\nEND_RUNG;\n');
});

test('block comments in FBD calls are preserved', () => {
  const source = `DIAGRAM calculate\n\t(* block note *)\n\tsum1(in1 := a (* input note *), in2 := b, out => result);\nEND_DIAGRAM;\n`;
  const { ast, printed } = roundTrips(source);
  assert.strictEqual(ast.items[0].body[0].leading[0].text, '(* block note *)');
  assert.strictEqual(ast.items[0].body[0].leading[1].text, '(* input note *)');
  assert(printed.includes('\t(* input note *)\n\tsum1(in1 := a, in2 := b, out => result);'));
});

test('block comments in SFC headers, FOR targets and transitions are preserved', () => {
  const source = `CHART c\nINITIAL STEP (* initial note *) idle\n\tACTION NOW\n\t\tFOR (* target note *) motor;\n\tEND_ACTION;\n\t(* transition note *)\n\tTRANSITION TO running WHEN start;\n\t(* closing note *)\nEND_STEP;\nSTEP running\nEND_STEP;\nEND_CHART;\n`;
  const { ast, printed } = roundTrips(source);
  const step = ast.items[0].body[0];
  assert.strictEqual(step.leading[0].text, '(* initial note *)');
  assert.strictEqual(step.body[0].forLeading[0].text, '(* target note *)');
  assert.strictEqual(step.body[1].leading[0].text, '(* transition note *)');
  assert(printed.includes('\t\t\t(* target note *)\n\t\t\tFOR motor;'));
  assert(printed.includes('\t\t(* closing note *)\n\tEND_STEP;'));
});

test('block comments inside raw ST LOOP bodies remain byte-for-byte source text', () => {
  const source = `LOOP control\n\t(* first comment\n\t   second line *)\n\tvalue := 1;\nEND_LOOP;\n`;
  const ast = IL.parse(source);
  assert.strictEqual(ast.items[0].source, source.slice(source.indexOf('\n'), source.lastIndexOf('END_LOOP;')));
  assert.strictEqual(IL.print(ast), source);
  assert.deepStrictEqual(IL.stripLines(IL.parse(IL.print(ast))), IL.stripLines(ast));
});

test('multiline block comments keep their complete spelling', () => {
  const source = '(* heading\n * continued\n *)\nRUNG r\n XIC a;\nEND_RUNG;\n';
  const { ast, printed } = roundTrips(source);
  assert.strictEqual(ast.items[0].leading[0].text, '(* heading\n * continued\n *)');
  assert(printed.startsWith('(* heading\n * continued\n *)\nRUNG r'));
});

test('multiline comments moved from an instruction remain intact as a standalone block', () => {
  const source = 'RUNG r\n\tXIC (* first line\nsecond line *) ready;\nEND_RUNG;\n';
  const { printed } = roundTrips(source);
  assert.strictEqual(
    printed,
    'RUNG r\n\t(* first line\nsecond line *)\n\tXIC ready;\nEND_RUNG;\n',
  );
});

test('nested block comments are rejected with the nested opener location', () => {
  assert.throws(
    () => IL.parse('RUNG r\n\t(* outer\n\t (* inner *)\n\t*)\nEND_RUNG;\n'),
    (error) => {
      assert(error instanceof IL.ParseError);
      assert.match(error.message, /nested block comments are not supported/);
      assert.strictEqual(error.line, 3);
      assert.strictEqual(error.col, 3);
      return true;
    },
  );
});

test('unterminated block comments report their opening location', () => {
  assert.throws(
    () => IL.parse('RUNG r\n\t(* never closed\nEND_RUNG;\n'),
    (error) => {
      assert(error instanceof IL.ParseError);
      assert.match(error.message, /unterminated block comment/);
      assert.strictEqual(error.line, 2);
      assert.strictEqual(error.col, 2);
      return true;
    },
  );
});

test('diagram rendering shows preserved block comments and accounts for their width', () => {
  const ast = IL.parse('(* a long comment above the motor control rung *)\nRUNG r\n\tXIC a;\n\tOTE b;\nEND_RUNG;\n');
  const svg = renderProgram(ast);
  assert(svg.includes('(* a long comment above the motor control rung *)'));
  const width = Number(svg.match(/<svg[^>]*width="([0-9.]+)"/)[1]);
  assert(width > 28 + '(* a long comment above the motor control rung *)'.length * 8);
});

test('rendered comments preserve comment whitespace without adding structural diagram indentation', () => {
  const source = `(* top-level *)
CHART c
(* step comment *)
INITIAL STEP s
TRANSITION TO s WHEN go;
(* dangling step comment *)
END_STEP;
(* dangling chart comment *)
END_CHART;
`;
  const printed = IL.print(IL.parse(source));
  const svg = renderProgram(IL.parse(source));
  assert(printed.includes('\t(* step comment *)'));
  assert(printed.includes('\t\t(* dangling step comment *)'));
  const commentText = [...svg.matchAll(/<text class=\"diagram-comment-text\" x=\"([0-9.]+)\"[^>]*>/g)];
  assert.strictEqual(commentText.length, 4);
  assert(commentText.every((match) => Number(match[1]) === 28), 'all comments share the same left edge');
});

test('leading, trailing and dangling comments retain exact single- and multi-line ranges', () => {
  const source = `(* heading\n   continued *)\nRUNG r // header note\n\tXIC a;\n\t(* closing\n\t   note *)\nEND_RUNG;\n`;
  const ast = IL.parse(source);
  const rung = ast.items[0];
  assert.deepStrictEqual(rung._commentRanges.leading[0], { startLine: 1, endLine: 2 });
  assert.deepStrictEqual(rung._commentRanges.trailing[0], { startLine: 3, endLine: 3 });
  assert.deepStrictEqual(rung._commentRanges.dangling[0], { startLine: 5, endLine: 6 });

  const svg = renderProgram(ast);
  assert.match(svg, /data-comment-start-line="1" data-comment-end-line="2"/);
  assert.match(svg, /data-comment-start-line="3" data-comment-end-line="3"/);
  assert.match(svg, /data-comment-start-line="5" data-comment-end-line="6"/);
});

test('variable-highlight example comments retain their own source lines in the diagram', () => {
  const file = fs.readFileSync(path.join(__dirname, '../../examples/variable-highlight.ld'), 'utf8');
  const body = programFile.unwrap(file).body;
  const ast = IL.parse(body);
  const declarations = ast.items[0];

  assert.strictEqual(declarations.type, 'VarBlock');
  assert.strictEqual(declarations.line, 23, 'the owning VAR_INPUT block starts on line 23');
  assert.deepStrictEqual(declarations._commentRanges.leading[0], { startLine: 1, endLine: 1 });
  assert.deepStrictEqual(declarations._commentRanges.leading[21], { startLine: 22, endLine: 22 });

  const svg = renderProgram(ast);
  assert.match(
    svg,
    /data-comment-owner-line="23" data-comment-start-line="1" data-comment-end-line="1"/,
    'the SVG identifies the actual comment line separately from its VAR_INPUT owner',
  );
});

test('line comments retain and visibly render exact spaces and tabs after //', () => {
  const source = `//   start_pb      start_motor (inside a BRANCH), start_warning, start_edge
//\t  run_time\t  motor  
RUNG r
\tXIC a;
END_RUNG;
`;
  const ast = IL.parse(source);
  assert.deepStrictEqual(ast.items[0].leading, [
    '   start_pb      start_motor (inside a BRANCH), start_warning, start_edge',
    '\t  run_time\t  motor  ',
  ]);
  assert.strictEqual(IL.print(ast), source);
  const svg = renderProgram(ast);
  assert(svg.includes('xml:space=\"preserve\"'));
  assert(svg.includes('//   start_pb      start_motor (inside a BRANCH), start_warning, start_edge'));
  assert(svg.includes('//\t  run_time\t  motor  </text>'));
  assert.match(mainStyles, /svg \.diagram-comment-text\s*\{[^}]*white-space:\s*pre;[^}]*tab-size:\s*4/s);
});

test('rendered diagram comments expose the owner and exact AST comment entry for editing', () => {
  const ast = IL.parse(
    '(* declaration note *)\nVAR\n\tready : bool;\nEND_VAR;\n// rung note\nRUNG r\n\tXIC ready;\nEND_RUNG;\n',
  );
  const svg = renderProgram(ast);
  const declarationLine = ast.items[0].line;
  const rungLine = ast.items[1].line;
  const declarationRange = ast.items[0]._commentRanges.leading[0];
  const rungRange = ast.items[1]._commentRanges.leading[0];
  assert.match(
    svg,
    new RegExp(
      `data-comment-owner-line=\"${declarationLine}\" data-comment-start-line=\"${declarationRange.startLine}\" data-comment-end-line=\"${declarationRange.endLine}\" data-comment-slot=\"leading\" data-comment-index=\"0\"`,
    ),
  );
  assert.match(
    svg,
    new RegExp(
      `data-comment-owner-line=\"${rungLine}\" data-comment-start-line=\"${rungRange.startLine}\" data-comment-end-line=\"${rungRange.endLine}\" data-comment-slot=\"leading\" data-comment-index=\"0\"`,
    ),
  );
  assert(svg.includes('tabindex="0" role="button"'));
});

test('graphical line-comment edits update the AST and printed IL source', () => {
  const ast = IL.parse('// before\nRUNG r\n\tXIC ready;\nEND_RUNG;\n');
  const rung = ast.items[0];
  assert.strictEqual(commentCommands.setComment(ast, rung.line, 'leading', 0, 'after'), true);
  const printed = IL.print(ast);
  assert(printed.startsWith('// after\nRUNG r'));
  assert.deepStrictEqual(IL.parse(printed).items[0].leading, [' after']);
});

test('graphical block-comment edits preserve block delimiters and multiline content', () => {
  const ast = IL.parse('(* before *)\nRUNG r\n\tXIC ready;\nEND_RUNG;\n');
  const rung = ast.items[0];
  const comment = rung.leading[0];
  assert.strictEqual(commentCommands.commentPromptValue(comment), ' before ');
  assert.strictEqual(commentCommands.setComment(ast, rung.line, 'leading', 0, ' edited\n continued '), true);
  const printed = IL.print(ast);
  assert(printed.startsWith('(* edited\n continued *)\nRUNG r'));
  assert.deepStrictEqual(IL.parse(printed).items[0].leading[0], {
    kind: 'block',
    text: '(* edited\n continued *)',
  });
});

test('graphical comment editing removes an empty comment and keeps the owner selected after line shifts', () => {
  const source = '// remove me\nRUNG r\n\tXIC ready;\nEND_RUNG;\n';
  const prompts = [];
  const src = {
    value: source,
    ownerDocument: {
      defaultView: {
        prompt(label, initial) {
          prompts.push({ label, initial });
          return '';
        },
      },
    },
  };
  const ed = {
    els: { src },
    sel: { line: 2, rung: 0, from: 0, to: 0, pin: null, output: null },
    tryParse: () => IL.parse(src.value),
    note(message) { this.lastNote = message; },
    update() { this.updated = true; },
  };
  assert.strictEqual(
    commentCommands.edit(ed, { ownerLine: 2, slot: 'leading', index: 0 }),
    true,
  );
  assert.strictEqual(prompts[0].initial, ' remove me');
  assert.strictEqual(src.value, 'RUNG r\n\tXIC ready;\nEND_RUNG;\n');
  assert.strictEqual(ed.sel.line, 1);
  assert.strictEqual(ed.updated, true);
});


test('comment editor popup can be resized from its bottom-right corner', () => {
  assert.match(mainStyles, /\.diagram-comment-editor\s*\{[^}]*resize:\s*both/s);
  assert.match(mainStyles, /\.diagram-comment-editor\s*\{[^}]*overflow:\s*auto/s);
});

test('double-click editor opens inline and saves a line comment back to the source', () => {
  function element(tag) {
    return {
      tagName: tag,
      style: {},
      children: [],
      listeners: {},
      className: '',
      value: '',
      selectionStart: 0,
      selectionEnd: 0,
      parentNode: null,
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
      },
      removeChild(child) {
        this.children = this.children.filter((item) => item !== child);
        child.parentNode = null;
      },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      setAttribute() {},
      focus() {},
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    };
  }
  const doc = { createElement: element };
  const host = element('div');
  host.clientWidth = 700;
  host.clientHeight = 500;
  host.getBoundingClientRect = () => ({ left: 20, top: 30, width: 700, height: 500 });
  const src = { value: '// original\nRUNG r\n\tXIC ready;\nEND_RUNG;\n', ownerDocument: doc };
  const view = { parentNode: host };
  const ast = IL.parse(src.value);
  const ed = {
    els: { src, view },
    sel: { line: 2, rung: 0, from: 0, to: 0, pin: null, output: null },
    tryParse: () => IL.parse(src.value),
    note(message) { this.lastNote = message; },
    update() { this.updated = true; },
  };
  const target = { getBoundingClientRect: () => ({ left: 80, top: 55, right: 240, bottom: 72 }) };
  const editor = commentCommands.openEditor(ed, {
    ownerLine: ast.items[0].line,
    slot: 'leading',
    index: 0,
  }, target);
  assert(editor, 'an inline editor is opened');
  assert.strictEqual(editor.panel.style.height, '170px');
  assert.strictEqual(editor.field.value, ' original');
  assert.match(editor.panel.children[2].textContent, /Ctrl\+Z to undo/);
  editor.field.value = 'updated directly in the diagram';
  editor.field.selectionStart = 7;
  editor.field.selectionEnd = 8;
  editor.field.listeners.input();

  const keydown = (key, options = {}) => {
    let prevented = false;
    editor.field.listeners.keydown({
      key,
      ctrlKey: !!options.ctrlKey,
      shiftKey: !!options.shiftKey,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    return prevented;
  };
  assert.strictEqual(keydown('z', { ctrlKey: true }), true);
  assert.strictEqual(editor.field.value, ' original', 'Ctrl+Z undoes text typed in the popup');
  assert.strictEqual(keydown('z', { ctrlKey: true, shiftKey: true }), true);
  assert.strictEqual(editor.field.value, 'updated directly in the diagram', 'Ctrl+Shift+Z redoes it');

  assert.strictEqual(keydown('Tab'), true);
  assert.strictEqual(editor.field.value, 'updated\tdirectly in the diagram');
  assert.strictEqual(editor.field.selectionStart, 8);
  assert.strictEqual(keydown('z', { ctrlKey: true }), true);
  assert.strictEqual(editor.field.value, 'updated directly in the diagram', 'Ctrl+Z also undoes the custom Tab insertion');
  assert.strictEqual(keydown('y', { ctrlKey: true }), true);
  assert.strictEqual(editor.field.value, 'updated\tdirectly in the diagram', 'Ctrl+Y redoes the Tab insertion');
  assert.strictEqual(editor.save(), true);
  assert.strictEqual(src.value, '// updated\tdirectly in the diagram\nRUNG r\n\tXIC ready;\nEND_RUNG;\n');
  assert.strictEqual(ed.updated, true);
  assert.strictEqual(ed.sel.line, 2);
  assert.strictEqual(host.children.length, 0, 'the editor closes after saving');
});

test('double-click editor keeps multiline block comments in a textarea', () => {
  function element(tag) {
    return {
      tagName: tag,
      style: {},
      children: [],
      listeners: {},
      value: '',
      selectionStart: 0,
      selectionEnd: 0,
      parentNode: null,
      appendChild(child) { child.parentNode = this; this.children.push(child); },
      removeChild(child) { this.children = this.children.filter((item) => item !== child); child.parentNode = null; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      setAttribute() {},
      focus() {},
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    };
  }
  const doc = { createElement: element };
  const host = element('div');
  host.clientWidth = 700;
  host.clientHeight = 500;
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 700, height: 500 });
  const src = { value: '(* first\nsecond *)\nRUNG r\n\tXIC ready;\nEND_RUNG;\n', ownerDocument: doc };
  const ast = IL.parse(src.value);
  const ed = {
    els: { src, view: { parentNode: host } },
    sel: { line: 3, rung: 0, from: 0, to: 0, pin: null, output: null },
    tryParse: () => IL.parse(src.value),
    note(message) { this.lastNote = message; },
    update() { this.updated = true; },
  };
  const editor = commentCommands.openEditor(ed, {
    ownerLine: ast.items[0].line,
    slot: 'leading',
    index: 0,
  }, { getBoundingClientRect: () => ({ left: 40, top: 30, right: 180, bottom: 60 }) });
  assert.strictEqual(editor.field.tagName, 'textarea');
  assert.strictEqual(editor.panel.style.height, '220px');
  assert.strictEqual(editor.field.value, ' first\nsecond ');
  editor.field.selectionStart = 7;
  editor.field.selectionEnd = 7;
  let tabPrevented = false;
  editor.field.listeners.keydown({
    key: 'Tab',
    preventDefault() { tabPrevented = true; },
    stopPropagation() {},
  });
  assert.strictEqual(tabPrevented, true);
  assert.strictEqual(editor.field.value, ' first\n\tsecond ');
  editor.field.value = ' first edited\n\tsecond edited ';
  assert.strictEqual(editor.save(), true);
  assert(src.value.startsWith('(* first edited\n\tsecond edited *)\n'));
});

console.log(`\n${passed} comment tests passed`);
