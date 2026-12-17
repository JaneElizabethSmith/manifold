'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const IL = require(path.join(ROOT, 'js/il.js'));
const events = require(path.join(ROOT, 'js/editor/commands/events.js'));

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

const SOURCE = `BASIC basic_one
\tEVENT_INPUT
\t\tstart : manage;
\t\trequest : call;
\tEND_EVENT;
\tEVENT_OUTPUT
\t\tdone : respond;
\tEND_EVENT;
\tCHART
\t\tINITIAL STEP idle
\t\t\tACTION
\t\t\t\tFOR done;
\t\t\tEND_ACTION;
\t\t\tTRANSITION TO idle WHEN request;
\t\tEND_STEP;
\tEND_CHART;
\tCONNECT FROM self.start TO self.done;
END_BASIC;
COMPOSITE composite_two
END_COMPOSITE;
`;
const change = (source, fn) => events.tryChange(source, fn);
const lineOf = (block, name) =>
  events.tableOf({ items: [block] })[0].rows.find((row) => row.name === name).line;

test('event row indices are left-aligned independently of the variable table', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(css, /\.event-table\s+\.vt-c-n\s*\{[^}]*text-align:\s*left\s*;/s);
  assert.match(css, /\.event-table\s+\.vt-c-n\s*\{[^}]*padding-left:\s*8px\s*!important\s*;/s);
});

test('event table lists input and output events grouped under each Holon block', () => {
  const table = events.tableOf(IL.parse(SOURCE));
  assert.deepStrictEqual(table.map((scope) => scope.label), [
    'BASIC basic_one',
    'COMPOSITE composite_two',
  ]);
  assert.deepStrictEqual(
    table[0].rows.map((row) => [row.name, row.eventBlock, row.eventType]),
    [
      ['start', 'EVENT_INPUT', 'manage'],
      ['request', 'EVENT_INPUT', 'call'],
      ['done', 'EVENT_OUTPUT', 'respond'],
    ],
  );
  assert.deepStrictEqual(table[1].rows, []);
});

test('adds input and output events to the selected Holon block', () => {
  let result = change(SOURCE, (ast) => events.addEvent(ast, 1, 'input', 'ready', 'call'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /COMPOSITE composite_two\n\tEVENT_INPUT\n\t\tready : call;/);
  result = change(result.text, (ast) => events.addEvent(ast, 1, 'output', 'finished', 'respond'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /EVENT_OUTPUT\n\t\tfinished : respond;/);
  assert.deepStrictEqual(events.tableOf(IL.parse(result.text))[1].rows.map((row) => row.name), [
    'ready',
    'finished',
  ]);
});

test('an empty add name produces a unique editable event name', () => {
  const result = change(SOURCE, (ast) => events.addEvent(ast, 0, 'input', '', 'manage'));
  assert.ok(!result.error, result.error);
  assert.strictEqual(result.result.name, 'event1');
  assert.ok(result.text.includes('event1 : manage;'));
});

test('renaming an event updates CONNECT, ECC action and transition references', () => {
  const ast = IL.parse(SOURCE);
  const block = ast.items[0];
  const line = lineOf(block, 'request');
  const result = change(SOURCE, (next) => events.setField(next, 0, line, 'name', 'client_request'));
  assert.ok(!result.error, result.error);
  assert.ok(result.text.includes('WHEN client_request;'), result.text);
  assert.ok(!result.text.includes('WHEN request;'), result.text);
  assert.ok(result.text.includes('FOR done;'));
  const outputLine = events.tableOf(IL.parse(result.text))[0].rows.find((row) => row.name === 'done').line;
  const renamedOutput = change(result.text, (next) => events.setField(next, 0, outputLine, 'name', 'complete'));
  assert.ok(!renamedOutput.error, renamedOutput.error);
  assert.ok(renamedOutput.text.includes('FOR complete;'));
  assert.ok(renamedOutput.text.includes('self.start TO self.complete'));
});

test('changes an event type while preserving its direction and name', () => {
  const block = IL.parse(SOURCE).items[0];
  const line = lineOf(block, 'start');
  const result = change(SOURCE, (ast) => events.setField(ast, 0, line, 'type', 'respond'));
  assert.ok(!result.error, result.error);
  assert.ok(result.text.includes('start : respond;'));
  assert.ok(events.tableOf(IL.parse(result.text))[0].rows.some((row) => row.name === 'start' && row.eventBlock === 'EVENT_INPUT' && row.eventType === 'respond'));
});

test('event table exposes trailing comments on individual event declarations', () => {
  const source = `BASIC event_comments
\tEVENT_INPUT
\t\tstart : manage; // begins the sequence
\t\trequest : call;
\tEND_EVENT;
END_BASIC;
`;
  const rows = events.tableOf(IL.parse(source))[0].rows;
  assert.deepStrictEqual(rows.map((row) => [row.name, row.comment]), [
    ['start', ' begins the sequence'],
    ['request', ''],
  ]);
});

test('adds, edits and clears an event comment in the source', () => {
  const source = `BASIC event_comments
\tEVENT_INPUT
\t\tstart : manage;
\tEND_EVENT;
END_BASIC;
`;
  const startLine = lineOf(IL.parse(source).items[0], 'start');
  let result = change(source, (ast) => events.setField(ast, 0, startLine, 'comment', 'starts the sequence'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /start : manage; \/\/ starts the sequence/);
  assert.strictEqual(events.tableOf(IL.parse(result.text))[0].rows[0].comment, ' starts the sequence');

  const updatedLine = lineOf(IL.parse(result.text).items[0], 'start');
  result = change(result.text, (ast) => events.setField(ast, 0, updatedLine, 'comment', 'updated note'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /start : manage; \/\/ updated note/);
  assert.strictEqual(events.tableOf(IL.parse(result.text))[0].rows[0].comment, ' updated note');

  const finalLine = lineOf(IL.parse(result.text).items[0], 'start');
  result = change(result.text, (ast) => events.setField(ast, 0, finalLine, 'comment', ''));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /start : manage;\n/);
  assert.doesNotMatch(result.text, /updated note/);
  assert.strictEqual(events.tableOf(IL.parse(result.text))[0].rows[0].comment, '');
});

test('moving an event between classes preserves its trailing comment', () => {
  const source = `BASIC event_comment_move
\tEVENT_INPUT
\t\tready : manage; // ready note
\tEND_EVENT;
END_BASIC;
`;
  const readyLine = lineOf(IL.parse(source).items[0], 'ready');
  const result = change(source, (ast) => events.setField(ast, 0, readyLine, 'class', 'EVENT_OUTPUT'));
  assert.ok(!result.error, result.error);
  const row = events.tableOf(IL.parse(result.text))[0].rows[0];
  assert.strictEqual(row.eventBlock, 'EVENT_OUTPUT');
  assert.strictEqual(row.comment, ' ready note');
  assert.match(result.text, /ready : manage; \/\/ ready note/);
});

test('changes an event class by moving it between EVENT_INPUT and EVENT_OUTPUT blocks', () => {
  let ast = IL.parse(SOURCE);
  let line = lineOf(ast.items[0], 'start');
  let result = change(SOURCE, (next) => events.setField(next, 0, line, 'class', 'EVENT_OUTPUT'));
  assert.ok(!result.error, result.error);
  let rows = events.tableOf(IL.parse(result.text))[0].rows;
  assert.ok(rows.some((row) => row.name === 'start' && row.eventBlock === 'EVENT_OUTPUT'));
  assert.ok(!rows.some((row) => row.name === 'start' && row.eventBlock === 'EVENT_INPUT'));
  assert.match(result.text, /EVENT_OUTPUT[\s\S]*start : manage;/);
  assert.match(result.text, /EVENT_INPUT[\s\S]*request : call;/);

  ast = IL.parse(result.text);
  line = lineOf(ast.items[0], 'done');
  result = change(result.text, (next) => events.setField(next, 0, line, 'class', 'EVENT_INPUT'));
  assert.ok(!result.error, result.error);
  rows = events.tableOf(IL.parse(result.text))[0].rows;
  assert.ok(rows.some((row) => row.name === 'done' && row.eventBlock === 'EVENT_INPUT'));
  assert.ok(!rows.some((row) => row.name === 'done' && row.eventBlock === 'EVENT_OUTPUT'));
});

test('class changes create a missing event block and preserve comments on an emptied block', () => {
  const source = `BASIC comment_case
\t// Keep this note with the input declaration block.
\tEVENT_INPUT // input heading
\t\tready : manage; // event note
\tEND_EVENT; // input footer
END_BASIC;
`;
  const line = lineOf(IL.parse(source).items[0], 'ready');
  const result = change(source, (ast) => events.setField(ast, 0, line, 'class', 'EVENT_OUTPUT'));
  assert.ok(!result.error, result.error);
  assert.match(result.text, /EVENT_INPUT \/\/ input heading[\s\S]*END_EVENT; \/\/ input footer/);
  assert.match(result.text, /EVENT_OUTPUT[\s\S]*ready : manage; \/\/ event note/);
  assert.deepStrictEqual(
    events.tableOf(IL.parse(result.text))[0].rows.map((row) => [row.name, row.eventBlock]),
    [['ready', 'EVENT_OUTPUT']],
  );
});

test('refuses unknown event classes and treats selecting the current class as a no-op', () => {
  const line = lineOf(IL.parse(SOURCE).items[0], 'start');
  assert.match(change(SOURCE, (ast) => events.setField(ast, 0, line, 'class', 'VAR_INPUT')).error, /EVENT_INPUT or EVENT_OUTPUT/);
  const result = change(SOURCE, (ast) => events.setField(ast, 0, line, 'class', 'EVENT_INPUT'));
  assert.ok(!result.error, result.error);
  assert.strictEqual(result.text, IL.print(IL.parse(SOURCE)));
});

test('event table uses the shared variable-table header names, width classes and dropdown controls', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/events.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /vt-h-name', 'Name'/);
  assert.match(source, /vt-h-kind', 'Class'/);
  assert.match(source, /vt-h-type', 'Type'/);
  assert.match(source, /el\('td', 'vt-c-name'\)/);
  assert.match(source, /el\('td', 'vt-c-kind'\)/);
  assert.match(source, /el\('td', 'vt-c-type'\)/);
  assert.match(source, /eventClass = el\('select'\)/);
  assert.match(source, /EVENT_CLASSES = \['EVENT_INPUT', 'EVENT_OUTPUT'\]/);
  assert.match(source, /vt-h-comment', 'Comment'/);
  assert.match(source, /const commentCell = el\('td', 'vt-c-comment'\)/);
  assert.match(source, /comment\.dataset\.field = 'comment'/);
  assert.match(source, /comment\.value = row\.comment/);
  assert.match(css, /\.vt-h-name,\s*\n\.vt-c-name\s*\{\s*width:\s*17%/);
  assert.match(css, /\.vt-h-kind,\s*\n\.vt-c-kind\s*\{\s*width:\s*12%/);
  assert.match(css, /\.vt-h-type,\s*\n\.vt-c-type\s*\{\s*width:\s*15%/);
});

test('refuses invalid event types, invalid names and duplicate names', () => {
  const startLine = lineOf(IL.parse(SOURCE).items[0], 'start');
  assert.match(change(SOURCE, (ast) => events.setField(ast, 0, startLine, 'type', 'boolean')).error, /manage, call, respond/);
  assert.ok(change(SOURCE, (ast) => events.setField(ast, 0, startLine, 'name', 'not valid')).error);
  assert.match(change(SOURCE, (ast) => events.addEvent(ast, 0, 'input', 'done', 'manage')).error, /already declared/);
  assert.ok(change(SOURCE, (ast) => events.addEvent(ast, 0, 'sideways', 'x', 'manage')).error);
});

test('deleting an event removes connections and ECC references, and drops an empty event block', () => {
  const requestLine = lineOf(IL.parse(SOURCE).items[0], 'request');
  const result = change(SOURCE, (ast) => events.removeEvent(ast, 0, requestLine));
  assert.ok(!result.error, result.error);
  assert.ok(!result.text.includes('request'));
  const doneLine = lineOf(IL.parse(result.text).items[0], 'done');
  const withoutOutput = change(result.text, (ast) => events.removeEvent(ast, 0, doneLine));
  assert.ok(!withoutOutput.error, withoutOutput.error);
  assert.ok(!withoutOutput.text.includes('EVENT_OUTPUT'));
  assert.ok(!withoutOutput.text.includes('FOR done'));
  assert.ok(!withoutOutput.text.includes('self.start TO self.done'));
  assert.doesNotThrow(() => IL.parse(withoutOutput.text));
});

test('deletes multiple selected events from a single parsed AST', () => {
  const source = change(SOURCE, (ast) => events.addEvent(ast, 1, 'input', 'started', 'manage')).text;
  const rows = events.tableOf(IL.parse(source));
  const refs = [
    ...rows[0].rows.filter((row) => row.name === 'start' || row.name === 'done'),
    ...rows[1].rows,
  ].map((row) => ({
    blockIndex: row.name === 'started' ? 1 : 0,
    line: row.line,
  }));
  const result = change(source, (ast) => events.removeEvents(ast, refs));
  assert.ok(!result.error, result.error);
  assert.strictEqual(result.result.removed, 3);
  const remaining = events.tableOf(IL.parse(result.text));
  assert.deepStrictEqual(remaining[0].rows.map((row) => row.name), ['request']);
  assert.deepStrictEqual(remaining[1].rows, []);
  assert.doesNotThrow(() => IL.parse(result.text));
});

test('event table source edits round-trip through the IL parser and printer', () => {
  const result = change(SOURCE, (ast) => events.addEvent(ast, 1, 'output', 'complete', 'call'));
  assert.ok(!result.error, result.error);
  assert.strictEqual(IL.print(IL.parse(result.text)), result.text);
});

test('event usage lines include declarations, ECC references, transitions and qualified CONNECT pins', () => {
  const source = `BASIC event_usage
\tEVENT_INPUT
\t\tstarted : manage;
\t\tstarted_extra : manage;
\tEND_EVENT;
\tEVENT_OUTPUT
\t\tdone : respond;
\tEND_EVENT;
\tCHART
\t\tINITIAL STEP idle
\t\t\tACTION
\t\t\t\tFOR started;
\t\t\tEND_ACTION;
\t\t\tTRANSITION TO idle WHEN started AND ready;
\t\tEND_STEP;
\tEND_CHART;
\tCONNECT FROM self.started TO self.ready; // started in a comment is ignored
\tCONNECT FROM self.other TO self.done;
END_BASIC;
BASIC another_block
\tEVENT_INPUT
\t\tstarted : manage;
\tEND_EVENT;
END_BASIC;
`;
  const ast = IL.parse(source);
  const lines = events.usageLines(source, ast.items[0], 'started');
  assert.deepStrictEqual(lines, [3, 12, 14, 17]);
  assert.deepStrictEqual(events.usageLines(source, ast.items[0], 'not_valid!'), []);
  assert.deepStrictEqual(events.usageLines(source, null, 'started'), []);
});

test('event table focus selection is wired to diagram highlighting and shares variable highlight styling', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/events.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /table\.addEventListener\('focusin'/);
  assert.match(source, /table\.addEventListener\('focusout'/);
  assert.match(source, /function applySelection\(ast\)/);
  assert.match(source, /group\.classList\.add\('useevent'\)/);
  assert.match(source, /selectionFromCaret\(ast\)/);
  assert.match(source, /ed\.selection\.markText/);
  assert.match(source, /owner: 'events', readonly: true/,
    'event declaration highlights must use a separate owner channel');
  assert.match(source, /clearTextMarks\('events'\)/,
    'clearing event selection must not erase graphical source highlights');
  assert.match(source, /\['click', 'keyup', 'select', 'input'\]/,
    'event selection follows source changes as well as caret movement');
  assert.match(source, /tr\.dataset\.line = row\.line/);
  assert.match(css, /svg g\.useevent/);
  assert.match(css, /svg \.hd-wire-group\.useevent \.hd-wire/);
});

test('caret on an event reference resolves the corresponding event-table row', () => {
  const ast = IL.parse(SOURCE);
  const declaration = SOURCE.indexOf('request');
  const usage = SOURCE.indexOf('request', declaration + 1);
  const comment = SOURCE + '// request is not an event reference\n';
  const commentAt = comment.lastIndexOf('request');
  assert.deepStrictEqual(events.eventAtCaret(SOURCE, ast, declaration + 1, declaration + 1), {
    blockIndex: 0,
    name: 'request',
  });
  assert.deepStrictEqual(events.eventAtCaret(SOURCE, ast, usage + 1, usage + 1), {
    blockIndex: 0,
    name: 'request',
  });
  assert.strictEqual(events.eventAtCaret(comment, ast, commentAt + 1, commentAt + 1), null);
});

test('caret-to-event-row selection uses the orange use highlight and opens the table', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/events.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /function syncCaretRow\(ast\)/);
  assert.match(source, /eventAtCaret\(src\.value, ast, src\.selectionStart, src\.selectionEnd\)/);
  assert.match(source, /row\.classList\.add\('vt-row-caret-selected'\)/);
  assert.match(source, /if \(!opened\) setOpen\(true\)/);
  assert.match(css, /\.vt-row\.vt-row-caret-selected td[\s\S]*?var\(--use\)/);
  assert.match(source, /caretSelectionSuppressed/);
  assert.match(source, /function onCaret\(event\)[\s\S]*?tableSelectionActive = false;[\s\S]*?selectedRows\.clear\(\)/);
});

test('Escape clears event-table selections and event usage highlights', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/events.js'), 'utf8');
  assert.match(source, /function clearSelection\(\)[\s\S]*?selectedRows\.clear\(\)[\s\S]*?selection = null[\s\S]*?\.useevent/);
  assert.match(source, /return \{ render, stale, open: setOpen, isOpen: \(\) => opened, clearSelection \}/);
});

test('event table rows support Ctrl multi-selection and bulk deletion controls', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/events.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  assert.match(source, /if \(event\.ctrlKey\)/);
  assert.match(source, /vt-row-multiselected/);
  assert.match(source, /Delete selected \(\$\{selectedRows\.size\}\)/);
  assert.match(source, /removeEvents\(ast, refs\)/);
  assert.match(source, /tableSelectionActive/);
  assert.match(source, /const selections = selectionsOf\(selection\)/);
  assert.match(source, /selections\.forEach\(\(selected\)/);
  assert.match(source, /setSelection\(selectionFromTable\(\)\)/);
  assert.match(css, /\.vt-row\.vt-row-multiselected td/);
});

console.log('\n' + passed + ' event table tests passed');

