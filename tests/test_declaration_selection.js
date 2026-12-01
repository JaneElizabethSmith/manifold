'use strict';

const assert = require('assert');
const declaration = require('../js/editor/commands/declaration');
const IL = require('../js/il');
const vars = require('../js/editor/commands/vars');

function targetFor(matches) {
  return {
    closest(selector) {
      return matches[selector] || null;
    },
  };
}

function node(dataset) {
  return { dataset };
}

// A textbox inside a STRUCT row should resolve to the member, not the owning STRUCT card.
const structMember = node({ declStartLine: '5', declEndLine: '5' });
const structCard = node({ declStartLine: '2', declEndLine: '8' });
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-member-row': structMember, '.decl-card': structCard }),
  ),
  { start: 5, end: 5 },
);

// Each enum value and the default selector map to their own source line.
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-enum-value-row': node({ declStartLine: '8', declEndLine: '8' }) }),
  ),
  { start: 8, end: 8 },
);
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-enum-default': node({ declStartLine: '11', declEndLine: '11' }) }),
  ),
  { start: 11, end: 11 },
);

// Function-block interface fields should map to their specific variable declaration.
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-fb-variable': node({ declStartLine: '12', declEndLine: '12' }) }),
  ),
  { start: 12, end: 12 },
);

// Clicking a section header maps to the section; a general type field maps to its full type.
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-fb-section': node({ declStartLine: '10', declEndLine: '14' }) }),
  ),
  { start: 10, end: 14 },
);
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ '.decl-card': node({ declStartLine: '20', declEndLine: '24' }) }),
  ),
  { start: 20, end: 24 },
);

// Global-variable table controls and scope headers also select their source declarations.
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ 'tr.vt-row': node({ sourceLine: '31' }) }),
  ),
  { start: 31, end: 31 },
);
assert.deepStrictEqual(
  declaration.sourceRangeForTarget(
    targetFor({ 'tr.vt-scope': node({ sourceStartLine: '28', sourceEndLine: '35' }) }),
  ),
  { start: 28, end: 35 },
);

assert.strictEqual(declaration.sourceRangeForTarget(targetFor({})), null);
assert.strictEqual(
  declaration.sourceRangeForTarget(targetFor({ '.decl-card': node({ declStartLine: '0', declEndLine: '4' }) })),
  null,
);

assert.strictEqual(
  declaration.sourceSelectionMatchesRange(
    { els: { src: { value: 'one\ntwo\nthree' } }, selection: { textMarkLines: () => [2, 3] } },
    { start: 2, end: 3 },
  ),
  true,
  'the overlay helper recognizes the requested contiguous line range',
);
assert.strictEqual(
  declaration.sourceSelectionMatchesRange(
    { els: { src: { value: 'one\ntwo\nthree' } }, selection: { textMarkLines: () => [1, 3] } },
    { start: 2, end: 3 },
  ),
  false,
  'a disjoint overlay does not masquerade as a contiguous range',
);

console.log('Declaration graphical fields resolve to the corresponding source ranges.');

// A clicked graphical field highlights source with an overlay and remains editable immediately.
{
  const fs = require('fs');
  const path = require('path');
  const text = fs.readFileSync(path.join(__dirname, '../examples/adapter-bundle.hd'), 'utf8');
  const document = { activeElement: null };
  let cleared = 0;
  let selectedLines = [];
  let prevented = 0;
  const textarea = {
    value: text,
    selectionStart: 0,
    selectionEnd: 0,
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    scrollTop: 0,
    scrollLeft: 0,
    clientHeight: 200,
    focus() { assert.fail('a graphical field click must not steal focus'); },
  };
  const source = require('../js/editor/source');
  const ed = {
    els: { src: textarea },
    source: source.createSource(textarea, {
      set textContent(value) { this.value = value; },
      set scrollTop(value) {},
    }),
    selection: {
      clearTextMarks() { cleared++; },
      markText(lines) { selectedLines = lines; },
    },
  };
  const row = node({ sourceLine: '3' });
  const control = { closest(selector) { return selector === 'input, select, textarea' ? control : null; } };
  const target = {
    closest(selector) {
      if (selector === 'button, [data-decl-action]') return null;
      if (selector === 'input, select, textarea') return control;
      if (selector === 'tr.vt-row') return row;
      return null;
    },
  };
  const event = { preventDefault() { prevented++; } };
  const range = declaration.sourceRangeForTarget(target);
  assert.deepStrictEqual(range, { start: 3, end: 3 });
  assert.strictEqual(declaration.navigateFromPointer(ed, null, event, target), true);
  assert.deepStrictEqual(selectedLines, [3], 'the exact source line is highlighted with the overlay');
  const sourceOffset = declaration.sourceOffsetsForRange(text, { start: 3, end: 3 }).start;
  assert.strictEqual(textarea.selectionStart, sourceOffset);
  assert.strictEqual(textarea.selectionEnd, sourceOffset, 'the native range is collapsed to a caret');
  assert.strictEqual(document.activeElement, null, 'focus remains available to the graphical field');
  assert.strictEqual(prevented, 0, 'the first click is not cancelled');
  assert.strictEqual(cleared, 1);
  assert.strictEqual(declaration.navigateFromPointer(ed, control, event, target), true,
    'clicking again while the field is active does not require a navigation/edit toggle');
  assert.strictEqual(prevented, 0);
}

console.log('Graphical fields highlight source and stay editable on the first click.');

// Selecting a table entry in Diagram only must not reveal the text-editor pane.
{
  const text = 'TYPE example : BOOL;\n';
  const classes = new Set(['editor-layout-diagram-only']);
  let paneSwitches = 0;
  const doc = {
    body: { classList: { contains: (name) => classes.has(name) } },
    defaultView: {
      IEC: { paneLayout: { set(mode) { paneSwitches++; if (mode === 'split') classes.delete('editor-layout-diagram-only'); return true; } } },
    },
  };
  const textarea = {
    value: text,
    ownerDocument: doc,
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
  };
  let selectedLines = [];
  const ed = { els: { src: textarea }, selection: { clearTextMarks() {}, markText(lines) { selectedLines = lines; } } };
  const memberRow = node({ declStartLine: '1', declEndLine: '1' });
  const table = {};
  const target = {
    closest(selector) {
      if (selector === 'button, [data-decl-action]') return null;
      if (selector === '.decl-member-row') return memberRow;
      if (selector === 'table') return table;
      return null;
    },
  };
  assert.strictEqual(declaration.navigateFromPointer(ed, null, {}, target), true);
  assert.deepStrictEqual(selectedLines, [1], 'table selection still updates the source-line highlight');
  assert.strictEqual(classes.has('editor-layout-diagram-only'), true,
    'the table selection keeps the graphical-only layout');
  assert.strictEqual(paneSwitches, 0, 'table selection does not request split view');
}

// Multiline enum entries and its default line map to distinct graphical fields.
{
  const text = `TYPE some_struct_type : STRUCT
    run : bool;
END_STRUCT;
END_TYPE;

TYPE e_state : (
    idle,
    running,
    stopped
) := idle;
END_TYPE;
`;
  const ast = IL.parse(text);
  const enumNode = ast.items[1];
  assert.deepStrictEqual(enumNode.enumValueLines, [7, 8, 9]);
  assert.strictEqual(enumNode.enumDefaultLine, 10);
  assert.deepStrictEqual(declaration.locateDeclarationAtLine(ast, 7), {
    kind: 'enum-value', itemIndex: 1, valueIndex: 0,
  });
  assert.deepStrictEqual(declaration.locateDeclarationAtLine(ast, 8), {
    kind: 'enum-value', itemIndex: 1, valueIndex: 1,
  });
  assert.deepStrictEqual(declaration.locateDeclarationAtLine(ast, 9), {
    kind: 'enum-value', itemIndex: 1, valueIndex: 2,
  });
  assert.deepStrictEqual(declaration.locateDeclarationAtLine(ast, 10), {
    kind: 'enum-default', itemIndex: 1,
  });
  assert.deepStrictEqual(declaration.locateDeclarationAtLine(ast, 2), {
    kind: 'struct-member', itemIndex: 0, memberIndex: 0,
  });
}

// A source selection also reveals the text pane when the user had collapsed to Diagram only.
{
  const classes = new Set(['editor-layout-diagram-only']);
  const doc = {
    body: { classList: {
      contains(value) { return classes.has(value); },
      remove(value) { classes.delete(value); },
    } },
    defaultView: { IEC: { paneLayout: { set(mode) { classes.delete('editor-layout-diagram-only'); return mode === 'split'; } } } },
  };
  const ed = { els: { src: { ownerDocument: doc } } };
  assert.strictEqual(declaration.revealTextPane(ed), true);
  assert.strictEqual(classes.has('editor-layout-diagram-only'), false);
}


// The supplied Holon bundle example's variable table rows retain their real source lines.
{
  const fs = require('fs');
  const path = require('path');
  const source = fs.readFileSync(path.join(__dirname, '../examples/adapter-bundle.hd'), 'utf8');
  const rows = vars.tableOf(IL.parse(source), { hd: true }).flatMap((scope) => scope.rows);
  assert.deepStrictEqual(
    rows.map((row) => [row.name, row.line]),
    [['holon_block_basic_1', 3], ['holon_block_basic_2', 4]],
  );
  const row = rows.find((item) => item.name === 'holon_block_basic_1');
  assert.ok(row, 'the requested variable is present in adapter-bundle.hd');
  const offsets = declaration.sourceOffsetsForRange(source, { start: row.line, end: row.line });
  assert.strictEqual(source.slice(offsets.start, offsets.end),
    '\t\tholon_block_basic_1 : holon_block_basic;',
    'the row points to the exact declaration line, not its neighboring line');
  rows.forEach((row) => {
    const range = declaration.sourceRangeForTarget(
      targetFor({ 'tr.vt-row': node({ sourceLine: String(row.line) }) }),
    );
    assert.deepStrictEqual(range, { start: row.line, end: row.line });
  });
}

console.log('adapter-bundle.hd variable rows map to their actual declaration lines.');
