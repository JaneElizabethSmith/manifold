// The in-app dialog (js/editor/dialog.js), driven through a small fake DOM.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const dialog = require(path.join(__dirname, '..', '..', 'js/editor/dialog.js'));
const dialogCss = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');

let passed = 0;
const queue = [];
function test(name, fn) {
  queue.push({ name, fn });
}

class ClassList {
  constructor(owner) { this.owner = owner; this.set = new Set(); }
  add(n) { this.set.add(n); }
  remove(n) { this.set.delete(n); }
  contains(n) { return this.set.has(n); }
}

class El {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentNode = null;
    this.classList = new ClassList(this);
    this.listeners = {};
    this.disabled = false;
    this.value = '';
    this._text = '';
    this.isConnected = false;
    this.style = {};
    this.offsetWidth = 380;
    this.offsetHeight = 300;
  }
  set className(v) { String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); }
  get className() { return Array.from(this.classList.set).join(' '); }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  appendChild(c) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.children.push(c);
    this.ownerDocument._connect(c, this.isConnected);
    return c;
  }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentNode = null;
    this.ownerDocument._connect(c, false);
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
  click() { if (!this.disabled) this.fire('click', { target: this }); }
  fire(type, event) {
    event.type = type;
    (this.listeners[type] || []).forEach((fn) => fn(event));
  }
  find(pred, out = []) {
    if (pred(this)) out.push(this);
    this.children.forEach((c) => c.find(pred, out));
    return out;
  }
}

function makeDoc() {
  const doc = {
    activeElement: null,
    docListeners: { keydown: [] },
    defaultView: null,
    documentElement: { clientWidth: 1200, clientHeight: 900 },
    _connect(node, on) { node.isConnected = on; node.children.forEach((c) => doc._connect(c, on)); },
    createElement(tag) { return new El(doc, tag); },
    addEventListener(type, fn, capture) { (doc.docListeners[type] = doc.docListeners[type] || []).push({ fn, capture: !!capture }); },
    removeEventListener(type, fn) { doc.docListeners[type] = (doc.docListeners[type] || []).filter((l) => l.fn !== fn); },
    // Capture listeners on the document run first, then the target and its ancestors bubble up.
    key(target, key, extra) {
      const event = Object.assign({
        key, target, defaultPrevented: false, stopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; },
      }, extra || {});
      (doc.docListeners.keydown || []).filter((l) => l.capture).forEach((l) => { if (!event.stopped) l.fn(event); });
      for (let n = target; n && !event.stopped; n = n.parentNode) n.fire('keydown', event);
      (doc.docListeners.keydown || []).filter((l) => !l.capture).forEach((l) => { if (!event.stopped) l.fn(event); });
      return event;
    },
  };
  const body = new El(doc, 'body');
  body.isConnected = true;
  doc.body = body;
  const page = new El(doc, 'button');
  body.appendChild(page);
  doc.page = page;
  page.focus();
  return doc;
}

const byClass = (root, cls) => root.find((n) => n.classList.contains(cls));
const settle = () => new Promise((r) => setTimeout(r, 200));

function nameTypeOptions(extra) {
  return Object.assign({
    title: 'Add input variable',
    badge: 'VAR_INPUT',
    tone: 'input',
    confirmLabel: 'Add variable',
    fields: [
      {
        id: 'name', label: 'Name', value: 'input1',
        validate: (v) => (!v ? 'Enter a name' : !/^[A-Za-z_]\w*$/.test(v) ? 'Letters, digits and _ only' : v === 'taken' ? 'Already declared' : ''),
      },
      {
        id: 'type', label: 'Data type', value: 'BOOL',
        chips: [{ label: 'Common', items: ['BOOL', 'INT', 'REAL'].map((value) => ({ value })) }, { label: 'Your types', items: [{ value: 'Motor' }] }],
        validate: (v) => (v ? '' : 'Choose a type'),
      },
    ],
  }, extra || {});
}

function open(doc, options) {
  const promise = dialog.open(doc, options || nameTypeOptions());
  const backdrop = doc.body.children.find((c) => c.classList.contains('mf-dialog-backdrop'));
  const inputs = byClass(backdrop, 'mf-field-input');
  return { promise, backdrop, inputs, card: byClass(backdrop, 'mf-dialog')[0] };
}

test('opens as a modal dialog with the suggested name focused and selected', async () => {
  const doc = makeDoc();
  const d = open(doc);
  assert(dialog.isOpen());
  assert.strictEqual(d.card.getAttribute('role'), 'dialog');
  assert.strictEqual(d.card.getAttribute('aria-modal'), 'true');
  assert.strictEqual(d.card.getAttribute('data-tone'), 'input');
  assert.strictEqual(d.inputs[0].value, 'input1');
  assert.strictEqual(doc.activeElement, d.inputs[0]);
  assert(d.inputs[0].selected, 'the suggestion is selected so typing replaces it');
  d.inputs[0].fire('input', {});
  dialog.cancelOpen();
  await d.promise;
});

test('Enter confirms and resolves with trimmed values', async () => {
  const doc = makeDoc();
  const d = open(doc);
  d.inputs[0].value = '  start_pb  ';
  d.inputs[0].fire('input', {});
  const event = doc.key(d.inputs[0], 'Enter');
  assert(event.defaultPrevented);
  assert.deepStrictEqual(await d.promise, { name: 'start_pb', type: 'BOOL' });
  assert(!dialog.isOpen());
});

test('the confirm button adds the variable too', async () => {
  const doc = makeDoc();
  const d = open(doc);
  byClass(d.backdrop, 'mf-btn-primary')[0].click();
  assert.deepStrictEqual(await d.promise, { name: 'input1', type: 'BOOL' });
});

test('Esc, Cancel, the close button and a backdrop press all resolve null', async () => {
  for (const how of ['esc', 'cancel', 'close', 'backdrop']) {
    const doc = makeDoc();
    const d = open(doc);
    if (how === 'esc') doc.key(d.inputs[0], 'Escape');
    if (how === 'cancel') byClass(d.backdrop, 'mf-btn-quiet')[0].click();
    if (how === 'close') byClass(d.backdrop, 'mf-dialog-close')[0].click();
    if (how === 'backdrop') d.backdrop.fire('mousedown', { target: d.backdrop });
    assert.strictEqual(await d.promise, null, how);
  }
});

test('a press inside the card does not dismiss it', async () => {
  const doc = makeDoc();
  const d = open(doc);
  d.backdrop.fire('mousedown', { target: d.card });
  assert(dialog.isOpen());
  dialog.cancelOpen();
  assert.strictEqual(await d.promise, null);
});

test('an anchored dialog opens beside its trigger instead of dimming the page', async () => {
  const doc = makeDoc();
  const trigger = new El(doc, 'g');
  trigger.getBoundingClientRect = () => ({ left: 900, right: 920, top: 100, bottom: 120, width: 20, height: 20 });
  doc.body.appendChild(trigger);
  const d = open(doc, nameTypeOptions({ anchor: trigger }));
  assert(d.backdrop.classList.contains('mf-dialog-anchored'), 'the backdrop switches to anchored mode');
  assert.strictEqual(d.card.style.position, 'fixed');
  assert.strictEqual(Number.parseFloat(d.card.style.left), 540, 'the card is right-aligned to the trigger when needed');
  assert.strictEqual(Number.parseFloat(d.card.style.top), 128, 'the card sits below the trigger');
  dialog.cancelOpen();
  await settle();
});

test('invalid and duplicate names are rejected and keep the dialog open', async () => {
  const doc = makeDoc();
  const d = open(doc);
  const confirm = byClass(d.backdrop, 'mf-btn-primary')[0];
  const message = byClass(d.backdrop, 'mf-field-message')[0];
  d.inputs[0].value = '1bad';
  d.inputs[0].fire('input', {});
  assert(confirm.disabled && /Letters/.test(message.textContent));
  assert(message.classList.contains('mf-error'));
  assert.strictEqual(d.inputs[0].getAttribute('aria-invalid'), 'true');
  doc.key(d.inputs[0], 'Enter');
  assert(dialog.isOpen(), 'Enter on an invalid form does not close it');
  d.inputs[0].value = 'taken';
  d.inputs[0].fire('input', {});
  assert(/Already declared/.test(message.textContent));
  d.inputs[0].value = 'ok_name';
  d.inputs[0].fire('input', {});
  assert(!confirm.disabled && !message.classList.contains('mf-error'));
  dialog.cancelOpen();
  await d.promise;
});

test('a type chip fills the field, and the matching chip shows as pressed', async () => {
  const doc = makeDoc();
  const d = open(doc);
  const chips = byClass(d.backdrop, 'mf-chip');
  assert.deepStrictEqual(chips.map((c) => c.textContent), ['BOOL', 'INT', 'REAL', 'Motor'], 'common and declared types are both offered');
  chips.find((c) => c.textContent === 'REAL').click();
  assert.strictEqual(d.inputs[1].value, 'REAL');
  assert.strictEqual(chips.find((c) => c.textContent === 'REAL').getAttribute('aria-pressed'), 'true');
  assert.strictEqual(chips.find((c) => c.textContent === 'BOOL').getAttribute('aria-pressed'), 'false');
  assert.strictEqual(doc.activeElement, d.inputs[1]);
  byClass(d.backdrop, 'mf-btn-primary')[0].click();
  assert.deepStrictEqual(await d.promise, { name: 'input1', type: 'REAL' });
});

test('Tab and Shift+Tab stay inside the dialog', async () => {
  const doc = makeDoc();
  const d = open(doc);
  const close = byClass(d.backdrop, 'mf-dialog-close')[0];
  const confirm = byClass(d.backdrop, 'mf-btn-primary')[0];
  confirm.focus();
  doc.key(confirm, 'Tab');
  assert.strictEqual(doc.activeElement, close, 'Tab from the last control wraps to the first');
  doc.key(close, 'Tab', { shiftKey: true });
  assert.strictEqual(doc.activeElement, confirm, 'Shift+Tab from the first control wraps to the last');
  doc.key(d.inputs[0], 'Tab');
  assert(d.backdrop.find((n) => n === doc.activeElement).length === 1, 'focus never leaves the dialog');
  dialog.cancelOpen();
  await d.promise;
});

test('Enter on a focused chip activates it instead of confirming', async () => {
  const doc = makeDoc();
  const d = open(doc);
  const chip = byClass(d.backdrop, 'mf-chip')[0];
  chip.focus();
  const event = doc.key(chip, 'Enter');
  assert(!event.defaultPrevented && dialog.isOpen());
  dialog.cancelOpen();
  await d.promise;
});

test('keystrokes typed in the dialog never reach the editor behind it', async () => {
  const doc = makeDoc();
  const reached = [];
  doc.addEventListener('keydown', (e) => reached.push(e.key), false);
  const d = open(doc);
  doc.key(d.inputs[0], 'Delete');
  doc.key(d.inputs[0], 'Backspace');
  doc.key(d.inputs[0], 'a');
  assert.deepStrictEqual(reached, [], 'Delete/Backspace/letters stay in the dialog');
  const esc = doc.key(d.inputs[0], 'Escape');
  assert(esc.stopped && reached.length === 0, 'Esc cancels the dialog only, not the editor selection');
  await d.promise;
});

test('focus returns to the element that had it, and the dialog leaves the DOM', async () => {
  const doc = makeDoc();
  assert.strictEqual(doc.activeElement, doc.page);
  const d = open(doc);
  assert.notStrictEqual(doc.activeElement, doc.page);
  doc.key(d.inputs[0], 'Escape');
  await d.promise;
  await settle();
  assert.strictEqual(doc.activeElement, doc.page);
  assert(!doc.body.children.includes(d.backdrop));
});

test('opening a second dialog cancels the first; only one is ever open', async () => {
  const doc = makeDoc();
  const first = open(doc);
  const second = open(doc);
  assert.strictEqual(await first.promise, null);
  assert(dialog.isOpen());
  dialog.cancelOpen();
  assert.strictEqual(await second.promise, null);
  assert(!dialog.isOpen());
});

test('a missing document resolves null instead of throwing', async () => {
  assert.strictEqual(await dialog.open(null, {}), null);
  assert.strictEqual(await dialog.open({}, {}), null);
});

test('input and output dialogs share the blue accent, and their buttons stay on one line', () => {
  const outputTone = dialogCss.match(/\.mf-dialog\[data-tone='output'\]\s*\{([^}]*)\}/);
  assert(outputTone && /--tone:\s*var\(--accent\)/.test(outputTone[1]), 'output uses the same blue accent as input');
  assert.match(dialogCss, /\.mf-btn\s*\{[^}]*white-space:\s*nowrap/, 'button labels never wrap');
  assert.match(dialogCss, /\.mf-btn-primary\s*\{[^}]*min-width:\s*112px/, 'the primary button has a proper width');
  assert.match(dialogCss, /\.mf-dialog-foot\s*\{[^}]*flex-wrap:\s*wrap/, 'footer actions wrap instead of clipping at the right edge');
  assert.match(dialogCss, /\.mf-dialog-actions\s*\{[^}]*margin-left:\s*auto/, 'footer actions stay right-aligned when they wrap');
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      await fn();
      passed++;
      console.log('ok   ' + name);
    } catch (e) {
      console.log('FAIL ' + name + '\n     ' + e.message);
      process.exitCode = 1;
    }
    dialog.cancelOpen();
  }
  await settle();
  console.log(`\n${passed} passed`);
})();
