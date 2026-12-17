'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const paneLayout = require('../../js/editor/pane-layout.js');

class ClassList {
  constructor() { this.values = new Set(); }
  toggle(name, force) {
    const on = force === undefined ? !this.values.has(name) : Boolean(force);
    if (on) this.values.add(name);
    else this.values.delete(name);
    return on;
  }
  contains(name) { return this.values.has(name); }
}

class Button {
  constructor(mode) {
    this.mode = mode;
    this.attributes = { 'data-editor-layout': mode };
    this.listeners = {};
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  click() { this.listeners.click(); }
}

function fixture(savedMode) {
  const buttons = paneLayout.MODES.map((mode) => new Button(mode));
  const arrowButtons = [new Button('diagram'), new Button('text')];
  const soloPaneButtons = [new Button('split'), new Button('split')];
  soloPaneButtons[0].attributes['data-solo-pane'] = 'diagram';
  soloPaneButtons[1].attributes['data-solo-pane'] = 'text';
  const allButtons = buttons.concat(arrowButtons, soloPaneButtons);
  const store = new Map();
  if (savedMode) store.set(paneLayout.STORAGE_KEY, savedMode);
  const doc = {
    body: { classList: new ClassList() },
    defaultView: {
      localStorage: {
        getItem: (key) => store.get(key) || null,
        setItem: (key, value) => store.set(key, value),
      },
    },
    querySelectorAll: (selector) => selector === '[data-editor-layout]' ? allButtons : [],
  };
  return { doc, buttons, arrowButtons, soloPaneButtons, store };
}

function test(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (error) {
    console.error('FAIL ' + name + '\n     ' + error.message);
    process.exitCode = 1;
  }
}

test('pane layout installs in split mode by default and marks the active choice', () => {
  const { doc, buttons } = fixture();
  const layout = paneLayout.install(doc);
  assert.strictEqual(layout.get(), 'split');
  assert.deepStrictEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  assert.strictEqual(doc.body.classList.contains('editor-layout-text-only'), false);
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), false);
});

test('pane layout can show only the text editor and persists that choice', () => {
  const { doc, buttons, store } = fixture();
  const layout = paneLayout.install(doc);
  buttons[1].click();
  assert.strictEqual(layout.get(), 'text');
  assert.strictEqual(doc.body.classList.contains('editor-layout-text-only'), true);
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), false);
  assert.deepStrictEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.strictEqual(store.get(paneLayout.STORAGE_KEY), 'text');
});

test('pane layout can show only the graphical editor and restore split view', () => {
  const { doc, buttons } = fixture();
  const layout = paneLayout.install(doc);
  buttons[2].click();
  assert.strictEqual(layout.get(), 'diagram');
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), true);
  buttons[0].click();
  assert.strictEqual(layout.get(), 'split');
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), false);
  assert.strictEqual(buttons[0].getAttribute('aria-pressed'), 'true');
});

test('pane layout restores a valid saved choice and ignores invalid values', () => {
  let setup = fixture('diagram');
  let layout = paneLayout.install(setup.doc);
  assert.strictEqual(layout.get(), 'diagram');
  assert.strictEqual(setup.doc.body.classList.contains('editor-layout-diagram-only'), true);
  setup = fixture('unknown');
  layout = paneLayout.install(setup.doc);
  assert.strictEqual(layout.get(), 'split');
});


test('left arrow collapses the divider left and right arrow collapses it right', () => {
  const { doc, buttons, arrowButtons, store } = fixture();
  const layout = paneLayout.install(doc);
  arrowButtons[0].click();
  assert.strictEqual(layout.get(), 'diagram', 'left arrow hides the left text pane');
  assert.deepStrictEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  assert.strictEqual(arrowButtons[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(store.get(paneLayout.STORAGE_KEY), 'diagram');
  arrowButtons[1].click();
  assert.strictEqual(layout.get(), 'text', 'right arrow hides the right diagram pane');
  assert.strictEqual(arrowButtons[1].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(buttons[1].getAttribute('aria-pressed'), 'true');
});

test('single-pane edge arrows restore split view from the corresponding pane edge', () => {
  const { doc, soloPaneButtons, store } = fixture();
  const layout = paneLayout.install(doc);

  layout.set('diagram');
  soloPaneButtons[0].click();
  assert.strictEqual(layout.get(), 'split', 'right arrow at the diagram pane left edge restores the text pane');
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), false);
  assert.strictEqual(soloPaneButtons[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(store.get(paneLayout.STORAGE_KEY), 'split');

  layout.set('text');
  soloPaneButtons[1].click();
  assert.strictEqual(layout.get(), 'split', 'left arrow at the text pane right edge restores the diagram pane');
  assert.strictEqual(doc.body.classList.contains('editor-layout-text-only'), false);
  assert.strictEqual(soloPaneButtons[1].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(store.get(paneLayout.STORAGE_KEY), 'split');
});

test('pane layout rejects unknown modes without changing the current layout', () => {
  const { doc } = fixture();
  assert.strictEqual(paneLayout.apply(doc, 'split'), true);
  assert.strictEqual(paneLayout.apply(doc, 'both-hidden'), false);
  assert.strictEqual(doc.body.classList.contains('editor-layout-text-only'), false);
  assert.strictEqual(doc.body.classList.contains('editor-layout-diagram-only'), false);
});

test('index and styles expose accessible controls and full-width single-pane states', () => {
  const root = path.join(__dirname, '..', '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles/main.css'), 'utf8');
  assert(/role="group" aria-label="Editor layout"/.test(html));
  assert(/id="splitControls"[^>]*role="group"/.test(html));
  assert(/id="soloPaneControls"[^>]*role="group"/.test(html));
  assert(/data-editor-layout="split"[^>]*data-solo-pane="diagram"[^>]*aria-label="Restore split view and show the text editor"[^>]*title="Show the text editor alongside the diagram"[^>]*><span aria-hidden="true">→<\/span>/.test(html),
    'diagram-only mode has a right arrow to restore the text pane');
  assert(/data-editor-layout="split"[^>]*data-solo-pane="text"[^>]*aria-label="Restore split view and show the graphical editor"[^>]*title="Show the graphical editor alongside the text"[^>]*><span aria-hidden="true">←<\/span>/.test(html),
    'text-only mode has a left arrow to restore the graphical pane');
  const controlsStart = html.indexOf('id="splitControls"');
  const controlsEnd = html.indexOf('</div>', controlsStart);
  const controls = html.slice(controlsStart, controlsEnd);
  assert(/data-editor-layout="diagram"[^>]*aria-label="Collapse the divider to the left; show only the graphical editor"[^>]*title="Collapse the divider left; hide the text editor"[^>]*><span aria-hidden="true">←<\/span>/.test(controls),
    'the left arrow collapses the left text pane');
  assert(/data-editor-layout="text"[^>]*aria-label="Collapse the divider to the right; show only the text editor"[^>]*title="Collapse the divider right; hide the graphical editor"[^>]*><span aria-hidden="true">→<\/span>/.test(controls),
    'the right arrow collapses the right diagram pane');
  assert(/#splitControls\s*\{[^}]*position:\s*absolute/s.test(css),
    'the arrow controls float over the divider');
  assert(/body\.editor-layout-diagram-only #soloPaneControls\s*\{[^}]*left:\s*0;[^}]*display:\s*flex/s.test(css),
    'diagram-only mode places the right arrow at the graphical pane left edge');
  assert(/body\.editor-layout-text-only #soloPaneControls\s*\{[^}]*right:\s*0;[^}]*display:\s*flex/s.test(css),
    'text-only mode places the left arrow at the text pane right edge');
  assert(/body\.plain-text-mode #soloPaneControls\s*\{[^}]*display:\s*none\s*!important/s.test(css),
    'plain-text files do not show a control for a missing graphical pane');
  assert(/#splitControls\s*\{[^}]*gap:\s*1px;[^}]*padding:\s*1px;[^}]*border-radius:\s*5px/s.test(css),
    'the arrow control group uses compact spacing');
  assert(/#splitControls button\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;[^}]*font-size:\s*15px/s.test(css),
    'the arrow buttons are compact without changing their actions');
  ['split', 'text', 'diagram'].forEach((mode) => {
    assert(html.includes(`data-editor-layout="${mode}"`), `missing ${mode} layout control`);
  });
  assert(html.includes('js/editor/pane-layout.js'), 'pane layout module is loaded');
  assert(/editor-layout-text-only #ed\s*\{[^}]*width:\s*100%\s*!important/s.test(css));
  assert(/editor-layout-text-only #ed\s*\{[^}]*height:\s*100%\s*!important/s.test(css));
  assert(/editor-layout-diagram-only #viewpane\s*\{[^}]*width:\s*100%/s.test(css));
  assert(/body\.editor-layout-diagram-only #view > svg\s*\{[^}]*margin-inline:\s*auto/s.test(css),
    'diagram-only mode centers graphical SVGs when they fit the pane');
  assert(/#view > svg\s*\{[^}]*display:\s*block;[^}]*max-width:\s*none/s.test(css),
    'the base SVG rule leaves split-view alignment unchanged and preserves natural diagram width');
  assert(/editor-layout-text-only #viewpane/.test(css));
  assert(/editor-layout-diagram-only #ed/.test(css));
  assert(/plain-text-mode\.editor-layout-diagram-only #ed\s*\{[^}]*display:\s*flex\s*!important/s.test(css),
    'plain-text files keep the text editor visible when a saved layout is diagram-only');
  const splitter = fs.readFileSync(path.join(root, 'js/editor/splitter.js'), 'utf8');
  assert(/if \(!soloView && ed\.style\.flex\) setSize\(current\(\)\)/.test(splitter),
    'resizing the browser must not modify the divider position while a pane is hidden');
});
