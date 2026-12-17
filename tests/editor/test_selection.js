// Text selection should light every SFC box belonging to the selected ACTION.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const q = require('../../js/editor/ast-query.js');
const sourceModule = require('../../js/editor/source.js');
const selectionModule = require('../../js/editor/selection.js');
const programFile = require('../../js/program-file.js');

const text = `CHART c
INITIAL STEP ramp_up
  ACTION NOW
    SCOPE pid1 setpoint
      FOR target := 300.0;
    END_SCOPE;
    SCOPE pid1 signal
      FOR motor_speed;
    END_SCOPE;
  END_ACTION;
END_STEP;
END_CHART;
`;
const ast = IL.parse(text);
const action = q.chartsOf(ast)[0].body[0].body.find((node) => node.type === 'Action');
assert.strictEqual(action.scopes.length, 2);

function classList() {
  const values = new Set();
  return {
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    contains(value) { return values.has(value); },
  };
}

function box() {
  return {
    attrs: {
      'data-line': String(action.line),
      'data-action-line': String(action.line),
    },
    classList: classList(),
    getAttribute(name) { return this.attrs[name] || null; },
    querySelector() { return null; },
    scrollIntoView() {},
  };
}

const boxes = [box(), box()];
boxes.forEach((node) => node.classList.add('sfc-action-qualifier'));
const view = {
  querySelector() { return null; },
  querySelectorAll(selector) {
    if (selector === 'g.sel') return boxes.filter((node) => node.classList.contains('sel'));
    let match = selector.match(/^g\[data-line="(\d+)"\]$/);
    if (match) return boxes.filter((node) => node.getAttribute('data-line') === match[1]);
    match = selector.match(/^g\[data-action-line="(\d+)"\]$/);
    if (match)
      return boxes.filter((node) => node.getAttribute('data-action-line') === match[1]);
    return [];
  },
  addEventListener(name, fn) { viewHandlers[name] = fn; },
};

const handlers = {};
const viewHandlers = {};
const textarea = {
  value: text,
  selectionStart: text.indexOf('ACTION NOW') + 2,
  scrollTop: 0,
  clientHeight: 400,
  addEventListener(name, fn) { handlers[name] = fn; },
  setSelectionRange() {},
  focus() {},
};
const els = { src: textarea, view, del: { disabled: true }, gut: {} };
const ed = {
  els,
  sel: selectionModule.createSelection(),
  source: sourceModule.createSource(textarea, els.gut),
  tryParse: () => IL.parse(text),
  toolbar: { sync() {} },
  fbd: { markPin() {} },
  comments: { openEditor(_editor, details, target) { ed.openedComment = { details, target }; } },
};
const selection = selectionModule.install(ed);

assert.strictEqual(typeof handlers.select, 'function', 'mouse text selection is observed');

assert.strictEqual(typeof viewHandlers.dblclick, 'function', 'diagram comments support double-click editing');
{
  const comment = {
    getAttribute(name) {
      return {
        'data-comment-owner-line': '1',
        'data-comment-slot': 'leading',
        'data-comment-index': '0',
      }[name];
    },
  };
  const event = {
    target: { closest(selector) { return selector === '.diagram-comment' ? comment : null; } },
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
  };
  viewHandlers.dblclick(event);
  assert.deepStrictEqual(ed.openedComment.details, { ownerLine: '1', slot: 'leading', index: '0' });
  assert.strictEqual(ed.openedComment.target, comment);
  assert.strictEqual(event.prevented, true);
  assert.strictEqual(event.stopped, true);
}
handlers.select();
assert(
  boxes.every((node) => node.classList.contains('sel')),
  'selecting ACTION NOW must highlight both graphical SCOPE boxes owned by the ACTION',
);

// Clicking one qualifier box selects only that box; the other SCOPE box of the same ACTION
// stays unselected.
{
  const clicked = boxes[0];
  const clickTarget = {
    classList: { contains() { return false; } },
    closest(selector) {
      if (selector === 'g[data-line]') return clicked;
      return null;
    },
  };
  viewHandlers.click({ target: clickTarget, preventDefault() {}, stopPropagation() {} });
  assert(clicked.classList.contains('sel'), 'the clicked qualifier box is highlighted');
  assert(!boxes[1].classList.contains('sel'), 'the sibling qualifier box is not highlighted');
}

// Escape clears a graphical selection on keydown. The matching keyup must not
// restore it from the caret that was placed on the clicked source line.
selection.mark(action.line, false);
selection.mark(0, false);
handlers.keyup({ key: 'Escape' });
assert.strictEqual(ed.sel.line, 0, 'Escape keyup must not restore the graphical selection');
assert(
  boxes.every((node) => !node.classList.contains('sel')),
  'Escape leaves all graphical SCOPE boxes deselected after a single press',
);
handlers.keyup({ key: 'ArrowRight' });
assert.strictEqual(ed.sel.line, action.line, 'normal keyboard navigation can select from the caret again');

// The selection class alone is not enough: the SFC renderer's visible rectangles must use the
// blue accent too. This guards against regressions where only the transparent hit area is styled.
const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles/main.css'), 'utf8');
assert.match(
  css,
  /svg g\[data-action-line\]\.sel > \.bx\s*\{[^}]*stroke:\s*var\(--accent\)/s,
  'selected ACTION boxes must draw a visible accent-coloured outline',
);
assert.match(
  css,
  /svg g\[data-action-line\]\.sel > \.bx\s*\{[^}]*fill:\s*var\(--accent\)/s,
  'selected ACTION boxes must have a visible accent-coloured fill',
);
assert.match(
  css,
  /svg \.sfc-action-row\.sel > \.hit\s*\{[^}]*fill-opacity:\s*0\.12/s,
  'a selected FOR row uses the same light fill as the other action boxes',
);
assert.doesNotMatch(
  css,
  /\.sfc-action-row\.sel > \.actvar|\.sfc-action-row\.sel > \.actval/,
  'selected FOR rows must not fill the transparent variable/value edit areas solid',
);
console.log('Text selection correctly highlights every box of an SFC ACTION.');

// A closing END_STEP line refers to its owning step, just like the step's header line.
{
  const stepText =
    'CHART alternative_branch\n' +
    'INITIAL STEP S1\n' +
    '  TRANSITION TO S2 WHEN t1;\n' +
    '  TRANSITION TO S3 WHEN t2;\n' +
    'END_STEP;\n' +
    'STEP S2\nEND_STEP;\n' +
    'STEP S3\nEND_STEP;\n' +
    'END_CHART;\n';
  const stepAst = IL.parse(stepText);
  const chart = stepAst.items.find((node) => node.type === 'Chart');
  const step = chart.body.find((node) => node.type === 'Step' && node.name === 'S1');
  const selected = new Set();
  const stepGroup = {
    attrs: { 'data-line': String(step.line) },
    classList: {
      add(name) { if (name === 'sel') selected.add(stepGroup); },
      remove(name) { if (name === 'sel') selected.delete(stepGroup); },
      contains(name) { return name === 'sel' && selected.has(stepGroup); },
    },
    getAttribute(name) { return this.attrs[name] || null; },
    matches() { return false; },
    querySelector() { return null; },
  };
  const handlers = {};
  const view = {
    addEventListener(name, fn) { handlers['view:' + name] = fn; },
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (selector === 'g.sel') return Array.from(selected);
      const match = selector.match(/^g\[data-line="(\d+)"\]$/);
      if (match) return Number(match[1]) === step.line ? [stepGroup] : [];
      return [];
    },
  };
  const closingOffset = stepText.indexOf('END_STEP;');
  const textarea = {
    value: stepText,
    selectionStart: closingOffset,
    selectionEnd: closingOffset,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  const stepEd = {
    els: { src: textarea, view, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => IL.parse(stepText),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  const stepSelection = selectionModule.install(stepEd);
  handlers.keyup();
  assert.strictEqual(stepEd.sel.line, step.line, 'the selected source identity is the owning step');
  assert(selected.has(stepGroup), 'clicking END_STEP highlights the S1 graphical step');

  stepEd.source.select(2, 3);
  assert.deepStrictEqual(
    stepSelection.textMarkLines(),
    [2, 3],
    'source navigation is rendered by the same painted overlay',
  );
  assert.strictEqual(textarea.selectionStart, textarea.selectionEnd,
    'programmatic line highlighting leaves the caret untouched');
}
console.log('Closing SFC block lines resolve to their owning graphical element.');

// Independent features can own source overlays without replacing each other's highlights.
{
  const ownerText = 'first\nsecond\nthird\nfourth\n';
  const textarea = {
    value: ownerText,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener() {},
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  const view = {
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const ownerEd = {
    els: { src: textarea, view, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => IL.parse('VAR\n  ready : BOOL;\nEND_VAR;\n'),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  const ownerSelection = selectionModule.install(ownerEd);
  ownerSelection.markText([2, 4]);
  ownerSelection.markText([3], { owner: 'events', readonly: true });
  assert.deepStrictEqual(
    ownerSelection.textMarkLines(),
    [2, 4],
    'event overlays do not replace graphical highlights',
  );
  assert.deepStrictEqual(
    ownerSelection.textMarkLines('events'),
    [3],
    'event highlights are queryable independently',
  );
  ownerSelection.clearTextMarks('events');
  assert.deepStrictEqual(
    ownerSelection.textMarkLines('events'),
    [],
    'clearing the event overlay clears only its owner',
  );
  assert.deepStrictEqual(
    ownerSelection.textMarkLines(),
    [2, 4],
    'clearing an event overlay preserves the graphical highlight',
  );
  ownerSelection.markText([1], { owner: 'events', readonly: true });
  ownerSelection.clearTextMarks();
  assert.deepStrictEqual(
    ownerSelection.textMarkLines(),
    [],
    'clearing the graphical selection clears its own channel',
  );
  assert.deepStrictEqual(
    ownerSelection.textMarkLines('events'),
    [1],
    'clearing the graphical selection preserves other owners',
  );
}
console.log('Source-line highlights are isolated by owner.');

// Clicking unused graphical canvas space clears variable/event table selection as well as the
// ordinary diagram selection. Clicks on actual diagram objects continue through their own paths.
{
  const handlers = {};
  const viewHandlers = {};
  const text = 'RUNG r\n  XIC start_pb;\nEND_RUNG;\n';
  const view = {
    addEventListener(name, fn) { viewHandlers[name] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const textarea = {
    value: text,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  let variablesCleared = 0;
  let eventsCleared = 0;
  const ed = {
    els: { src: textarea, view, del: { disabled: false }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => IL.parse(text),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
    vars: { clearSelection() { variablesCleared++; } },
    events: { clearSelection() { eventsCleared++; } },
  };
  selectionModule.install(ed);
  ed.sel.line = 2;
  const emptyCanvasTarget = {
    classList: { contains() { return false; } },
    closest() { return null; },
  };
  viewHandlers.click({ target: emptyCanvasTarget });
  assert.strictEqual(variablesCleared, 1, 'empty canvas clears the variable-table selection');
  assert.strictEqual(eventsCleared, 1, 'empty canvas clears the event-table selection');
  assert.strictEqual(ed.sel.line, 0, 'empty canvas clears the ordinary diagram selection');
  assert.strictEqual(ed.els.del.disabled, true, 'empty canvas disables diagram deletion');
}
console.log('Clicking empty graphical canvas clears table and diagram selections.');

// A rendered comment belongs to its AST owner, but its source highlight must cover the comment.
{
  const commentText = '// first note\n// second note\nVAR_INPUT\n  ready : bool;\nEND_VAR;\n';
  const handlers = {};
  const viewHandlers = {};
  const view = {
    addEventListener(name, fn) { viewHandlers[name] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const textarea = {
    value: commentText,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  const commentEd = {
    els: { src: textarea, view, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => IL.parse(commentText),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
    comments: { openEditor() {} },
  };
  const commentSelection = selectionModule.install(commentEd);
  const comment = {
    getAttribute(name) {
      return {
        'data-comment-owner-line': '3',
        'data-comment-start-line': '1',
        'data-comment-end-line': '2',
        'data-comment-slot': 'leading',
        'data-comment-index': '0',
      }[name];
    },
  };
  viewHandlers.click({
    target: { closest(selector) { return selector === '.diagram-comment' ? comment : null; } },
  });
  assert.strictEqual(commentEd.sel.line, 3, 'the graphical owner remains selected');
  assert.deepStrictEqual(commentSelection.textMarkLines(), [1, 2], 'the comment lines are highlighted');
  assert.strictEqual(textarea.selectionStart, textarea.selectionEnd, 'the native range remains collapsed');
}
console.log('Diagram comments highlight their actual source lines, not their AST owner line.');

// An FBD call and its `pin => variable` output stub carry the same source line.
// Text selection must choose the block wrapper, not the later-drawn output group.
{
  const fbdText = 'DIAGRAM d\n  c3(CU := rt.Q, CV => level);\nEND_DIAGRAM;\n';
  const lineStart = fbdText.indexOf('c3(');
  const selected = new Set();
  function group(attrs) {
    return {
      attrs,
      classList: {
        add(name) { selected.add(this.owner); },
        remove(name) { selected.delete(this.owner); },
        contains(name) { return selected.has(this.owner); },
        owner: null,
      },
      getAttribute(name) { return this.attrs[name] || null; },
      querySelector() { return null; },
      scrollIntoView() {},
    };
  }
  const blockGroup = group({ 'data-line': '2' });
  const outputGroup = group({ 'data-line': '2', 'data-out-pin': 'CV', 'data-out-target': 'level' });
  blockGroup.classList.owner = blockGroup;
  outputGroup.classList.owner = outputGroup;
  const viewHandlers = {};
  const view = {
    addEventListener(name, fn) { viewHandlers[name] = fn; },
    querySelector(selector) {
      if (selector === 'g.fbd-node[data-line="2"]') return blockGroup;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'g.sel') return [blockGroup, outputGroup].filter((node) => selected.has(node));
      if (selector === 'g[data-line="2"]') return [blockGroup, outputGroup];
      return [];
    },
  };
  const handlers = {};
  const textarea = {
    value: fbdText,
    selectionStart: lineStart,
    selectionEnd: lineStart,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange() {},
    focus() {},
  };
  const els = { src: textarea, view, del: { disabled: true }, gut: {} };
  const ed = {
    els,
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, els.gut),
    tryParse: () => IL.parse(fbdText),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  selectionModule.install(ed);
  handlers.keyup();
  assert(selected.has(blockGroup), 'text selection highlights the FBD call block');
  assert(!selected.has(outputGroup), 'text selection does not highlight its output stub');

  const outputTarget = {
    classList: { contains() { return false; } },
    closest(selector) { return selector === 'g[data-line]' ? outputGroup : null; },
  };
  viewHandlers.click({ target: outputTarget });
  assert(!selected.has(blockGroup), 'clicking an output stub clears the block highlight');
  assert(selected.has(outputGroup), 'clicking an output stub still highlights the stub itself');
  assert.deepStrictEqual(ed.sel.output, { pin: 'CV', target: 'level' });

  // The text selection made by the click comes back through the text's own handlers
  // (select, keyup): it must not replace the stub by the block.
  handlers.keyup();
  assert(selected.has(outputGroup) && !selected.has(blockGroup), 'echoed text selection keeps the stub');
  assert.deepStrictEqual(ed.sel.output, { pin: 'CV', target: 'level' });

  // An input argument is selected on its own in the same way.
  const inputGroup = group({ 'data-line': '2', 'data-in-pin': 'CU', 'data-in-value': 'rt.Q' });
  inputGroup.classList.owner = inputGroup;
  const inputTarget = {
    classList: { contains() { return false; } },
    closest(selector) { return selector === 'g[data-line]' ? inputGroup : null; },
  };
  viewHandlers.click({ target: inputTarget });
  assert(selected.has(inputGroup) && !selected.has(blockGroup) && !selected.has(outputGroup));
  assert.deepStrictEqual(ed.sel.input, { pin: 'CU', value: 'rt.Q' });
  assert.strictEqual(ed.sel.output, null);
  handlers.keyup();
  assert(selected.has(inputGroup) && !selected.has(blockGroup), 'echoed text selection keeps the input');

  // Typing in the text ends that protection: the caret's line selects the block again.
  handlers.input();
  handlers.keyup();
  assert(selected.has(blockGroup), 'after an edit the line selects the block');
  assert.strictEqual(ed.sel.input, null);
}
console.log('Text selection targets FBD blocks while direct output-stub clicks remain precise.');

// A ladder FB invocation and its literal input label share a source line. Moving the caret
// anywhere on that line means the whole block; clicking the literal value in the diagram
// remains a precise input-pin selection.
{
  const ldText = [
    'RUNG motor_indication',
    '  XIC motor;',
    '  SPLIT',
    '    OTE run_lamp;',
    '  END_SPLIT;',
    '  SPLIT',
    '    TON timer1(PT := T#3s);',
    '  END_SPLIT;',
    'END_RUNG;',
  ].join('\n') + '\n';
  const tonLine = ldText.slice(0, ldText.indexOf('TON')).split('\n').length;
  const tonOffset = ldText.indexOf('TON');
  const handlers = {};
  const viewHandlers = {};
  const selected = new Set();
  function group(attrs) {
    const node = {
      attrs,
      classList: {
        add() { selected.add(node); },
        remove() { selected.delete(node); },
        contains() { return selected.has(node); },
      },
      getAttribute(name) { return attrs[name] || null; },
      querySelector() { return null; },
      scrollIntoView() {},
    };
    return node;
  }
  const blockGroup = group({ 'data-line': String(tonLine) });
  const ptValueGroup = group({
    'data-line': String(tonLine),
    'data-in-pin': 'PT',
    'data-in-value': 'T#3s',
  });
  const view = {
    addEventListener(name, fn) { viewHandlers[name] = fn; },
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (selector === 'g.sel') return Array.from(selected);
      if (selector === `g[data-line="${tonLine}"]`) return [blockGroup, ptValueGroup];
      return [];
    },
  };
  const textarea = {
    value: ldText,
    selectionStart: tonOffset,
    selectionEnd: tonOffset,
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focusCalls: 0,
    focus() { this.focusCalls++; },
  };
  const ed = {
    els: { src: textarea, view, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => IL.parse(ldText),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  selectionModule.install(ed);
  handlers.keyup();
  assert(selected.has(blockGroup), 'caret on the TON invocation line highlights the whole block');
  assert(!selected.has(ptValueGroup), 'caret on the TON line does not select its PT literal');
  assert.strictEqual(ed.sel.input, null);

  const ptTarget = {
    classList: { contains() { return false; } },
    closest(selector) { return selector === 'g[data-line]' ? ptValueGroup : null; },
  };
  viewHandlers.click({ target: ptTarget });
  assert.strictEqual(textarea.focusCalls, 0, 'a diagram click does not place the text caret');
  assert(selected.has(ptValueGroup) && !selected.has(blockGroup),
    'clicking the PT literal in the diagram still selects that input');
  assert.deepStrictEqual(ed.sel.input, { pin: 'PT', value: 'T#3s' });
  handlers.keyup();
  assert(selected.has(ptValueGroup) && !selected.has(blockGroup),
    'diagram-originated PT selection survives the caret update from that click');

  handlers.input();
  handlers.keyup();
  assert(selected.has(blockGroup) && !selected.has(ptValueGroup),
    'after source editing, the caret again selects the enclosing TON block');
  assert.strictEqual(ed.sel.input, null);
}
console.log('Text caret on a ladder function-block line selects the block, not its literal input pin.');

// Grouped line selection (diverge / converge rails): what copy and delete do with it.
{
  const doc = ['a', '  b', '  c', 'd', '  e', 'f'].join('\n');
  const apply = (plan) => doc.slice(0, plan.start) + plan.replacement + doc.slice(plan.end);
  assert.strictEqual(selectionModule.textOfLines(doc, [2, 5]), '  b\n  e', 'copy joins the lines');
  assert.strictEqual(apply(selectionModule.planLineRemoval(doc, [2, 3])), 'a\nd\n  e\nf', 'adjacent');
  assert.strictEqual(apply(selectionModule.planLineRemoval(doc, [2, 5])), 'a\n  c\nd\nf', 'gap kept');
  assert.strictEqual(apply(selectionModule.planLineRemoval(doc, [1])), '  b\n  c\nd\n  e\nf', 'first');
  assert.strictEqual(apply(selectionModule.planLineRemoval(doc, [5, 6])), 'a\n  b\n  c\nd', 'span at the end');
  assert.strictEqual(apply(selectionModule.planLineRemoval(doc, [6, 6, 1])), '  b\n  c\nd\n  e', 'both ends');
  assert.strictEqual(selectionModule.planLineRemoval(doc, []), null);
  assert.strictEqual(selectionModule.planLineRemoval(doc, [9]), null, 'out of range lines are ignored');
  const only = selectionModule.planLineRemoval('x', [1]);
  assert.strictEqual('x'.slice(0, only.start) + only.replacement + 'x'.slice(only.end), '', 'the only line');
}

// Declaration-file text selection is resolved by the declaration renderer rather than SVG line groups.
{
  const declText = 'TYPE settings_t : STRUCT\n  enabled : bool;\nEND_STRUCT;\nEND_TYPE;\n';
  const declHandlers = {};
  const declViewHandlers = {};
  const declView = {
    addEventListener(name, fn) { declViewHandlers[name] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const declSource = {
    value: declText,
    selectionStart: declText.indexOf('enabled'),
    selectionEnd: declText.indexOf('enabled'),
    scrollTop: 0,
    clientHeight: 300,
    addEventListener(name, fn) { declHandlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  const selectedLines = [];
  const declEd = {
    els: { src: declSource, view: declView, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(declSource, {}),
    mode: { get: () => 'decl' },
    decl: { selectLine(line, scroll) { selectedLines.push({ line, scroll }); return true; }, clearSourceSelection() {} },
    tryParse: () => IL.parse(declText),
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  selectionModule.install(declEd);
  declHandlers.keyup();
  assert.deepStrictEqual(selectedLines, [{ line: 2, scroll: true }],
    'moving the caret to a declaration member asks the declaration renderer to highlight its matching element');
}
console.log('Declaration-file text selection is routed to its graphical element.');

// Selecting the outer BranchGroup header selects both parallel paths, not only the first path.
{
  const wrapped = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'not-element.ld'), 'utf8');
  const sourceText = programFile.unwrap(wrapped).body;
  const ast = IL.parse(sourceText);
  const branchGroup = q.flat(ast).find((node) => node.type === 'BranchGroup');
  assert(branchGroup, 'the NOT example contains a top-level BRANCH group');
  const firstLine = branchGroup.branches[0].line;
  const lastLine = branchGroup.branches[branchGroup.branches.length - 1].endLine;
  const expectedLines = Array.from({ length: lastLine - firstLine + 1 }, (_, i) => firstLine + i);
  const selected = new Set();
  const handlers = {};
  const viewHandlers = {};
  const outerGroup = {
    attrs: { 'data-line': String(branchGroup.line) },
    classList: {
      add(name) { if (name === 'sel') selected.add(outerGroup); },
      remove(name) { if (name === 'sel') selected.delete(outerGroup); },
      contains(name) { return name === 'sel' && selected.has(outerGroup); },
    },
    getAttribute(name) { return this.attrs[name] || null; },
    matches() { return false; },
    querySelector() { return null; },
  };
  const view = {
    addEventListener(name, fn) { viewHandlers[name] = fn; },
    querySelector(selector) {
      return selector === `g[data-line="${branchGroup.line}"]` ? outerGroup : null;
    },
    querySelectorAll(selector) {
      if (selector === 'g.sel') return Array.from(selected);
      const match = /^g\[data-line="(\d+)"\]$/.exec(selector);
      return match && Number(match[1]) === branchGroup.line ? [outerGroup] : [];
    },
  };
  const textarea = {
    value: sourceText,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    clientHeight: 500,
    addEventListener(name, fn) { handlers[name] = fn; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    focus() {},
  };
  const branchEd = {
    els: { src: textarea, view, del: { disabled: true }, gut: {} },
    sel: selectionModule.createSelection(),
    source: sourceModule.createSource(textarea, {}),
    tryParse: () => ast,
    toolbar: { sync() {} },
    fbd: { markPin() {} },
  };
  const branchSelection = selectionModule.install(branchEd);
  // Clicking the BRANCH source line may select its graphical owner, but it must not create
  // the special whole-group source overlay. That overlay is reserved for diagram clicks.
  const branchOffset = sourceText.split('\n').slice(0, branchGroup.line - 1)
    .reduce((total, line) => total + line.length + 1, 0);
  textarea.selectionStart = branchOffset;
  textarea.selectionEnd = branchOffset;
  handlers.click();
  assert.deepStrictEqual(
    branchSelection.textMarkLines(),
    [],
    'clicking the BRANCH keyword in source does not paint the graphical whole-group overlay',
  );
  assert(selected.has(outerGroup), 'source navigation may still select the matching graphical group');

  const target = {
    classList: { contains() { return false; } },
    closest(selector) { return selector === 'g[data-line]' ? outerGroup : null; },
  };
  viewHandlers.click({ target });

  assert(selected.has(outerGroup), 'the whole parallel group receives the selected class');
  assert.deepStrictEqual(
    branchSelection.textMarkLines(),
    expectedLines,
    'the source overlay covers both BRANCH blocks through their END_BRANCH lines',
  );
  const highlightedText = branchSelection.textMarkLines().map((line) => sourceText.split('\n')[line - 1]);
  assert.deepStrictEqual(
    highlightedText,
    [
      '\tBRANCH',
      '\t\tXIC req_a;',
      '\t\tOTE lamp_a;',
      '\tEND_BRANCH;',
      '\tBRANCH',
      '\t\tXIC req_b;',
      '\t\tOTE lamp_b;',
      '\tEND_BRANCH;',
    ],
    'both request/lamp branches are highlighted while JOIN remains outside the text highlight',
  );
  assert.strictEqual(textarea.selectionStart, textarea.selectionEnd, 'highlighting uses the overlay and leaves the caret untouched');
  assert.strictEqual(q.branchGroupForSelection(ast, { line: branchGroup.line }), branchGroup);

  // A later click back in the source removes the diagram-only group overlay again.
  textarea.selectionStart = branchOffset;
  textarea.selectionEnd = branchOffset;
  handlers.click();
  assert.deepStrictEqual(
    branchSelection.textMarkLines(),
    [],
    'clicking the BRANCH source line does not leave the graphical-only overlay behind',
  );
}
console.log('Top-level BRANCH source highlighting is only triggered by graphical selection.');

