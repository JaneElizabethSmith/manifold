// Syntax highlighting: token classes, HTML painting, the backdrop layer, and the colours.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const highlight = require('../js/editor/highlight.js');

const ROOT = path.join(__dirname, '..');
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

test('keywords are classified, including ST words inside LOOP bodies', () => {
  assert.deepStrictEqual(kinds('VAR\nRUNG r\n  XIC start;\nEND_RUNG;'), [
    ['keyword', 'VAR'],
    ['keyword', 'RUNG'],
    ['keyword', 'XIC'],
    ['keyword', 'END_RUNG'],
  ]);
  assert.deepStrictEqual(kinds('IF count < 10 THEN count := count + 1; END_IF;'), [
    ['keyword', 'IF'],
    ['keyword', 'THEN'],
    ['keyword', 'END_IF'],
  ]);
  assert.deepStrictEqual(kinds('DEVICE plc ON linux\n  APPLICATION app\nEND_DEVICE'), [
    ['keyword', 'DEVICE'],
    ['keyword', 'ON'],
    ['keyword', 'APPLICATION'],
    ['keyword', 'END_DEVICE'],
  ]);
});

test('data types, block types and event types are classified as types', () => {
  assert.deepStrictEqual(kinds('x : bool; y : REAL; t : ton := T#5s; grid : array[1..3] of int;'), [
    ['type', 'bool'],
    ['type', 'REAL'],
    ['type', 'ton'],
    ['type', 'array'],
    ['keyword', 'of'],
    ['type', 'int'],
  ]);
  assert.deepStrictEqual(kinds('start : manage; done : call;'), [
    ['type', 'manage'],
    ['type', 'call'],
  ]);
  // A joined word only matches when it is exactly the type name.
  assert.deepStrictEqual(kinds('integer := 1;'), []);
});

test('line and block comments are classified, and comment text is not re-scanned', () => {
  assert.deepStrictEqual(kinds('// VAR RUNG\nXIC a; // trailing note\n'), [
    ['comment', '// VAR RUNG'],
    ['keyword', 'XIC'],
    ['comment', '// trailing note'],
  ]);
  assert.deepStrictEqual(kinds('(* RUNG\n   VAR *)\nRUNG r'), [
    ['comment', '(* RUNG\n   VAR *)'],
    ['keyword', 'RUNG'],
  ]);
  // An unfinished block comment simply runs to the end of the text.
  assert.deepStrictEqual(kinds('RUNG r\n(* never closed'), [
    ['keyword', 'RUNG'],
    ['comment', '(* never closed'],
  ]);
});

test('strings stay inert: keywords, // and (* inside them are not highlighted', () => {
  assert.deepStrictEqual(kinds("message := 'VAR // not a comment (* nor this *)';"), []);
  assert.deepStrictEqual(kinds('note := "IF THEN"; RUNG r;'), [['keyword', 'RUNG']]);
  // A doubled quote is an escaped delimiter, not the end of the string.
  assert.deepStrictEqual(kinds("s := 'it''s // fine'; RUNG r"), [['keyword', 'RUNG']]);
  // An unterminated string ends at the line break, so later lines are scanned normally.
  assert.deepStrictEqual(kinds("s := 'open\nRUNG r"), [['keyword', 'RUNG']]);
});

test('tokenizing covers the whole text exactly and never throws', () => {
  const source = 'VAR\n\tx : bool; // note\nEND_VAR;\nRUNG r\n\t(* block *)\n\tXIC x;\nEND_RUNG;\n';
  const segments = highlight.tokenize(source);
  assert.strictEqual(
    segments.map((segment) => segment.text).join(''),
    source,
    'the segments must join back to the original text',
  );
  [null, undefined, '', 42, "unclosed ' string", '(* unclosed'].forEach((value) =>
    assert.doesNotThrow(() => highlight.tokenize(value)),
  );
});

test('highlightHtml paints the document classes and escapes markup', () => {
  const htmlText = highlight.highlightHtml("RUNG r (* a <tag> & 'quote' *)\n  XIC x;");
  assert(htmlText.includes('<span class="hl-kw">RUNG</span>'));
  assert(htmlText.includes('<span class="hl-comment">(* a &lt;tag&gt; &amp; \'quote\' *)</span>'));
  assert(htmlText.includes('<span class="hl-kw">XIC</span>'));
  assert(!htmlText.includes('<tag>'), 'raw markup from comments must not leak into the layer');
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

test('the three token colours and the graphical comment colour are defined', () => {
  assert.match(mainStyles, /\.src-highlight \.hl-kw\s*\{[^}]*color:\s*#c586c0/i);
  assert.match(mainStyles, /\.src-highlight \.hl-type\s*\{[^}]*color:\s*#4ec9b0/i);
  assert.match(mainStyles, /\.src-highlight \.hl-comment\s*\{[^}]*color:\s*#6a9955/i);
  assert.match(mainStyles, /svg \.diagram-comment-text\s*\{[^}]*fill:\s*#6a9955/i, 'diagram comments use the same green');
  assert.match(mainStyles, /#src\s*\{[^}]*color:\s*transparent/s, 'the textarea text is transparent');
  assert.match(mainStyles, /#src\s*\{[^}]*caret-color:\s*var\(--fg\)/s, 'the caret stays visible');
});

console.log(`\n${passed} syntax highlighting tests passed`);
