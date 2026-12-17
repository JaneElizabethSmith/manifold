// Syntax highlighting: token classes, HTML painting, the backdrop layer, and the colours.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const highlight = require('../../js/editor/highlight.js');

const ROOT = path.join(__dirname, '..', '..');
const mainStyles = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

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

const kinds = (text) =>
  highlight
    .tokenize(text)
    .filter((segment) => segment.kind)
    .map((segment) => [segment.kind, segment.text]);

test('control words and instructions are keywords (purple)', () => {
  assert.deepStrictEqual(kinds('VAR\nRUNG r\n  XIC start;\nEND_RUNG;'), [
    ['keyword', 'VAR'],
    ['keyword', 'RUNG'],
    ['variable', 'r'],
    ['keyword', 'XIC'],
    ['variable', 'start'],
    ['keyword', 'END_RUNG'],
  ]);
  assert.deepStrictEqual(kinds('IF count < 10 THEN count := count + 1; END_IF;'), [
    ['keyword', 'IF'],
    ['variable', 'count'],
    ['operator', '<'],
    ['number', '10'],
    ['keyword', 'THEN'],
    ['variable', 'count'],
    ['operator', ':='],
    ['variable', 'count'],
    ['operator', '+'],
    ['number', '1'],
    ['keyword', 'END_IF'],
  ]);
  assert.deepStrictEqual(kinds('DEVICE plc ON linux'), [
    ['keyword', 'DEVICE'],
    ['variable', 'plc'],
    ['keyword', 'ON'],
    ['variable', 'linux'],
  ]);
  assert.deepStrictEqual(
    kinds('PROGRAM p VAR x : bool; END_VAR; END_PROGRAM; FUNCTION f END_FUNCTION; FUNCTION_BLOCK fb END_FUNCTION_BLOCK;'),
    [
      ['keyword', 'PROGRAM'],
      ['variable', 'p'],
      ['keyword', 'VAR'],
      ['variable', 'x'],
      ['type', 'bool'],
      ['keyword', 'END_VAR'],
      ['keyword', 'END_PROGRAM'],
      ['keyword', 'FUNCTION'],
      ['variable', 'f'],
      ['keyword', 'END_FUNCTION'],
      ['keyword', 'FUNCTION_BLOCK'],
      ['variable', 'fb'],
      ['keyword', 'END_FUNCTION_BLOCK'],
    ],
  );
});

test('TRUE and FALSE are boolean literals (blue), not keywords', () => {
  assert.deepStrictEqual(kinds('motor := TRUE; ready := false;'), [
    ['variable', 'motor'],
    ['operator', ':='],
    ['boolean', 'TRUE'],
    ['variable', 'ready'],
    ['operator', ':='],
    ['boolean', 'false'],
  ]);
  assert.deepStrictEqual(kinds('IF TRUE AND FALSE THEN END_IF;'), [
    ['keyword', 'IF'],
    ['boolean', 'TRUE'],
    ['keyword', 'AND'],
    ['boolean', 'FALSE'],
    ['keyword', 'THEN'],
    ['keyword', 'END_IF'],
  ]);
});

test('the CTUD example: an upper-case instruction is a keyword, its lower-case type is teal', () => {
  assert.deepStrictEqual(kinds('CTUD last_block();'), [
    ['keyword', 'CTUD'],
    ['variable', 'last_block'],
  ]);
  assert.deepStrictEqual(kinds('first_block : ctud;'), [
    ['variable', 'first_block'],
    ['type', 'ctud'],
  ]);
  // The same rule for every standard function-block instruction/type pair.
  [
    ['TON', 'ton'],
    ['CTU', 'ctu'],
    ['SR', 'sr'],
    ['R_TRIG', 'r_trig'],
    ['SEL', 'sel'],
  ].forEach(([instruction, type]) => {
    assert.deepStrictEqual(kinds(instruction), [['keyword', instruction]]);
    assert.deepStrictEqual(kinds(type), [['type', type]]);
  });
});

test('data, function-block and event types are types (teal), in any case', () => {
  assert.deepStrictEqual(kinds('x : bool; y : REAL; t : ton;'), [
    ['variable', 'x'],
    ['type', 'bool'],
    ['variable', 'y'],
    ['type', 'REAL'],
    ['variable', 't'],
    ['type', 'ton'],
  ]);
  assert.deepStrictEqual(kinds('grid : array[1..3] of int;'), [
    ['variable', 'grid'],
    ['type', 'array'],
    ['number', '1'],
    ['operator', '..'],
    ['number', '3'],
    ['keyword', 'of'],
    ['type', 'int'],
  ]);
  assert.deepStrictEqual(kinds('start : manage; done : call;'), [
    ['variable', 'start'],
    ['type', 'manage'],
    ['variable', 'done'],
    ['type', 'call'],
  ]);
});

test('SFC action qualifiers after ACTION use the same teal as type words', () => {
  assert.deepStrictEqual(kinds('ACTION NOW'), [
    ['keyword', 'ACTION'],
    ['type', 'NOW'],
  ]);
  assert.deepStrictEqual(kinds('ACTION SET FOR motor := TRUE;'), [
    ['keyword', 'ACTION'],
    ['type', 'SET'],
    ['keyword', 'FOR'],
    ['variable', 'motor'],
    ['operator', ':='],
    ['boolean', 'TRUE'],
  ]);
  // Two-word qualifiers are teal on both words.
  [
    'STO DEL',
    'DEL STO',
    'STO LIM',
    'PUL RIS',
    'PUL FAL',
  ].forEach((qualifier) => {
    assert.deepStrictEqual(kinds('ACTION ' + qualifier), [
      ['keyword', 'ACTION'],
      ['type', qualifier.split(' ')[0]],
      ['type', qualifier.split(' ')[1]],
    ]);
  });
  // An ECC action holds an algorithm name, not a qualifier: it stays a variable.
  assert.deepStrictEqual(kinds('ACTION run_it'), [
    ['keyword', 'ACTION'],
    ['variable', 'run_it'],
  ]);
});

test('FBD gate names are types in declarations but ST logical operators stay keywords', () => {
  assert.deepStrictEqual(kinds('bay : ctud; unload_or : or; latch1 : sr;'), [
    ['variable', 'bay'],
    ['type', 'ctud'],
    ['variable', 'unload_or'],
    ['type', 'or'],
    ['variable', 'latch1'],
    ['type', 'sr'],
  ]);

  // The keyword/type overlap is resolved from the declaration context, not by
  // changing the spelling globally. The other built-in gate block types are teal too.
  assert.deepStrictEqual(kinds('a := b OR c AND NOT d;'), [
    ['variable', 'a'],
    ['operator', ':='],
    ['variable', 'b'],
    ['keyword', 'OR'],
    ['variable', 'c'],
    ['keyword', 'AND'],
    ['keyword', 'NOT'],
    ['variable', 'd'],
  ]);
  assert.deepStrictEqual(kinds('and1 : and; not1 : not; xor1 : xor; nand1 : nand;'), [
    ['variable', 'and1'], ['type', 'and'],
    ['variable', 'not1'], ['type', 'not'],
    ['variable', 'xor1'], ['type', 'xor'],
    ['variable', 'nand1'], ['type', 'nand'],
  ]);
  assert.deepStrictEqual(kinds('gate_array : array[1..3] of or;'), [
    ['variable', 'gate_array'],
    ['type', 'array'],
    ['number', '1'],
    ['operator', '..'],
    ['number', '3'],
    ['keyword', 'of'],
    ['type', 'or'],
  ]);
});

test('numbers are green, including array indices (array[80])', () => {
  assert.deepStrictEqual(kinds('data[80]'), [
    ['variable', 'data'],
    ['number', '80'],
  ]);
  assert.deepStrictEqual(kinds('total := 250; ratio := 10.0; eps := 1e-3;'), [
    ['variable', 'total'],
    ['operator', ':='],
    ['number', '250'],
    ['variable', 'ratio'],
    ['operator', ':='],
    ['number', '10.0'],
    ['variable', 'eps'],
    ['operator', ':='],
    ['number', '1e-3'],
  ]);
});

test('operators are purple', () => {
  assert.deepStrictEqual(kinds('a := b .. c <= d <> e >= f ** g + h - i * j / k = l < m > n'), [
    ['variable', 'a'],
    ['operator', ':='],
    ['variable', 'b'],
    ['operator', '..'],
    ['variable', 'c'],
    ['operator', '<='],
    ['variable', 'd'],
    ['operator', '<>'],
    ['variable', 'e'],
    ['operator', '>='],
    ['variable', 'f'],
    ['operator', '**'],
    ['variable', 'g'],
    ['operator', '+'],
    ['variable', 'h'],
    ['operator', '-'],
    ['variable', 'i'],
    ['operator', '*'],
    ['variable', 'j'],
    ['operator', '/'],
    ['variable', 'k'],
    ['operator', '='],
    ['variable', 'l'],
    ['operator', '<'],
    ['variable', 'm'],
    ['operator', '>'],
    ['variable', 'n'],
  ]);
});

test('string text is orange and $ escapes are gold', () => {
  assert.deepStrictEqual(kinds("'Pump $'A ready'"), [
    ['string', "'Pump "],
    ['escape', "$'"],
    ['string', "A ready'"],
  ]);
  assert.deepStrictEqual(kinds('"温度 $N 正常"'), [
    ['string', '"温度 '],
    ['escape', '$N'],
    ['string', ' 正常"'],
  ]);
  // A doubled quote is ordinary string text, not an escape.
  assert.deepStrictEqual(kinds("'it''s'"), [['string', "'it''s'"]]);
  // IEC character codes: two hex digits in STRING, four in WSTRING.
  assert.deepStrictEqual(kinds("'a$0Ab'"), [
    ['string', "'a"],
    ['escape', '$0A'],
    ['string', "b'"],
  ]);
  assert.deepStrictEqual(kinds('"$0041x"'), [
    ['string', '"'],
    ['escape', '$0041'],
    ['string', 'x"'],
  ]);
  // An unfinished string ends at the line break, so later lines are scanned normally.
  assert.deepStrictEqual(kinds("s := 'open\nRUNG r"), [
    ['variable', 's'],
    ['operator', ':='],
    ['string', "'open"],
    ['keyword', 'RUNG'],
    ['variable', 'r'],
  ]);
});

test('comments are green and their text is not re-scanned', () => {
  assert.deepStrictEqual(kinds('// VAR RUNG\nXIC a; // trailing note\n'), [
    ['comment', '// VAR RUNG'],
    ['keyword', 'XIC'],
    ['variable', 'a'],
    ['comment', '// trailing note'],
  ]);
  assert.deepStrictEqual(kinds('(* RUNG 250 *)\nRUNG r'), [
    ['comment', '(* RUNG 250 *)'],
    ['keyword', 'RUNG'],
    ['variable', 'r'],
  ]);
  // An unfinished block comment simply runs to the end of the text.
  assert.deepStrictEqual(kinds('RUNG r\n(* never closed'), [
    ['keyword', 'RUNG'],
    ['variable', 'r'],
    ['comment', '(* never closed'],
  ]);
});

test('tokenizing covers the whole text exactly and never throws', () => {
  const source =
    "VAR\n\tcount : int := 0; // note\nEND_VAR;\nRUNG r\n\t(* block *)\n\tCTUD count();\n\tmsg := 'a$Nb';\nEND_RUNG;\n";
  const segments = highlight.tokenize(source);
  assert.strictEqual(
    segments.map((segment) => segment.text).join(''),
    source,
    'the segments must join back to the original text',
  );
  [null, undefined, '', 42, "unclosed ' string", '(* unclosed', 'x := 1.2.3;'].forEach((value) =>
    assert.doesNotThrow(() => highlight.tokenize(value)),
  );
});

test('highlightHtml paints every class and escapes markup', () => {
  const out = highlight.highlightHtml("RUNG r (* a <tag> & 'quote' *)\n  CTUD x := 10;");
  assert(out.includes('<span class="hl-kw">RUNG</span>'));
  assert(out.includes('<span class="hl-kw">CTUD</span>'));
  assert(out.includes('<span class="hl-var">x</span>'));
  assert(out.includes('<span class="hl-num">10</span>'));
  assert(out.includes('<span class="hl-op">:=</span>'));
  assert(out.includes('<span class="hl-comment">(* a &lt;tag&gt; &amp; \'quote\' *)</span>'));
  assert(!out.includes('<tag>'), 'raw markup from comments must not leak into the layer');
});

test('install paints a backdrop layer behind the textarea and keeps it in sync', () => {
  function element(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      attrs: {},
      children: [],
      parentNode: null,
      innerHTML: '',
      scrollTop: 0,
      scrollLeft: 0,
      listeners: {},
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
      addEventListener(name, fn) {
        (this.listeners[name] = this.listeners[name] || []).push(fn);
      },
      insertBefore(node, reference) {
        node.parentNode = this;
        const index = this.children.indexOf(reference);
        this.children.splice(index < 0 ? this.children.length : index, 0, node);
      },
      appendChild(node) {
        node.parentNode = this;
        this.children.push(node);
      },
    };
  }
  const host = element('div');
  const src = element('textarea');
  src.ownerDocument = { createElement: element };
  src.value = 'RUNG r\n// note\nEND_RUNG;\n';
  src.scrollTop = 40;
  src.scrollLeft = 5;
  host.appendChild(src);

  const api = highlight.install({ els: { src } });
  assert(api.layer, 'a layer is created when a DOM is available');
  assert.strictEqual(api.layer.className, 'src-highlight');
  assert.strictEqual(api.layer.attrs['aria-hidden'], 'true');
  assert.strictEqual(host.children.indexOf(api.layer) + 1, host.children.indexOf(src), 'layer sits before the textarea');
  assert(api.layer.innerHTML.includes('<span class="hl-kw">RUNG</span>'));
  assert(api.layer.innerHTML.includes('<span class="hl-comment">// note</span>'));
  assert.strictEqual(api.layer.scrollTop, 40, 'the layer scrolls with the textarea');
  assert.strictEqual(api.layer.scrollLeft, 5);

  src.value = '// only a comment\n';
  src.listeners.input[0]();
  assert(api.layer.innerHTML.includes('<span class="hl-comment">// only a comment</span>'));

  src.scrollTop = 12;
  src.listeners.scroll[0]();
  assert.strictEqual(api.layer.scrollTop, 12);
});

test('install degrades safely without a DOM', () => {
  const api = highlight.install({ els: { src: { value: 'VAR x;', scrollTop: 3 } } });
  assert.strictEqual(api.layer, null);
  assert.doesNotThrow(() => api.refresh());
  assert.doesNotThrow(() => api.syncScroll());
  assert.doesNotThrow(() => highlight.install(null));
});

test('the editor wires the highlighter into the update loop', () => {
  const editor = fs.readFileSync(path.join(ROOT, 'js/editor/editor.js'), 'utf8');
  assert(editor.includes("require('./highlight.js')"), 'the module is required');
  assert(editor.includes('highlightModule.install(ed)'), 'the module is installed on the editor');
  assert(/source\.syncGutter\(\);\s*if \(ed\.highlight\) ed\.highlight\.refresh\(\);/.test(editor));
  assert(html.includes('js/editor/highlight.js'), 'the page loads the module');
  assert(/<div id="srcwrap">[\s\S]*?<textarea id="src"/.test(html), 'the textarea sits in the highlight wrapper');
});

test('the Dark+ token colours and the graphical comment colour are defined', () => {
  assert.match(mainStyles, /\.src-highlight \.hl-kw,[^{]*\{[^}]*color:\s*#c586c0/i, 'keywords are purple');
  assert.match(mainStyles, /\.src-highlight \.hl-op\s*\{[^}]*color:\s*#c586c0/i, 'operators are purple');
  assert.match(mainStyles, /\.src-highlight \.hl-type\s*\{[^}]*color:\s*#4ec9b0/i, 'types are teal');
  assert.match(
    mainStyles,
    /\.src-highlight \.hl-bool\s*\{[^}]*color:\s*#569cd6/i,
    'booleans use the VS Code blue of true and false',
  );
  assert.match(mainStyles, /\.src-highlight \.hl-var\s*\{[^}]*color:\s*#9cdcfe/i, 'variables are light blue');
  assert.match(mainStyles, /\.src-highlight \.hl-num\s*\{[^}]*color:\s*#b5cea8/i, 'numbers are light green');
  assert.match(mainStyles, /\.src-highlight \.hl-str\s*\{[^}]*color:\s*#ce9178/i, 'strings are orange');
  assert.match(mainStyles, /\.src-highlight \.hl-esc\s*\{[^}]*color:\s*#d7ba7d/i, 'escapes are gold');
  assert.match(mainStyles, /\.src-highlight \.hl-comment\s*\{[^}]*color:\s*#6a9955/i, 'comments are green');
  assert.match(mainStyles, /svg \.diagram-comment-text\s*\{[^}]*fill:\s*#6a9955/i, 'diagram comments use the same green');
  assert.match(mainStyles, /#src\s*\{[^}]*color:\s*transparent/s, 'the textarea text is transparent');
  assert.match(mainStyles, /#src\s*\{[^}]*caret-color:\s*var\(--fg\)/s, 'the caret stays visible');
});

test('the name after a declaration colon is a type, including user-defined ones', () => {
  assert.deepStrictEqual(
    kinds('VAR\n  run : bool;\n  s : some_struct_type;\n  p : set_idle_program;\nEND_VAR;'),
    [
      ['keyword', 'VAR'],
      ['variable', 'run'],
      ['type', 'bool'],
      ['variable', 's'],
      ['type', 'some_struct_type'],
      ['variable', 'p'],
      ['type', 'set_idle_program'],
      ['keyword', 'END_VAR'],
    ],
  );
  assert.deepStrictEqual(kinds('a : ARRAY[0..3] OF my_type;'), [
    ['variable', 'a'],
    ['type', 'ARRAY'],
    ['number', '0'],
    ['operator', '..'],
    ['number', '3'],
    ['keyword', 'OF'],
    ['type', 'my_type'],
  ]);
  assert.deepStrictEqual(kinds('q : lib.thing := 5;'), [
    ['variable', 'q'],
    ['type', 'lib'],
    ['type', 'thing'],
    ['operator', ':='],
    ['number', '5'],
  ]);
});

test('a CASE label colon does not turn the next variable into a type', () => {
  assert.deepStrictEqual(kinds('CASE x OF 1: y := 1; END_CASE;'), [
    ['keyword', 'CASE'],
    ['variable', 'x'],
    ['keyword', 'OF'],
    ['number', '1'],
    ['variable', 'y'],
    ['operator', ':='],
    ['number', '1'],
    ['keyword', 'END_CASE'],
  ]);
});

console.log(`\n${passed} syntax highlighting tests passed`);
