/*
 * In-app modal dialog. The editor uses this instead of the browser's window.prompt()
 * so that input windows look and behave like the rest of the application: they are
 * themed, validate as you type, trap keyboard focus and can offer suggestions.
 *
 *   IEC.dialog.open(document, {
 *     title, subtitle, badge, tone, confirmLabel, cancelLabel,
 *     fields: [{ id, label, value, placeholder, help, mono, chips: [{ label, items: [{ value }] }],
 *                validate(value, values) -> '' | 'error message' }],
 *   }) -> Promise<{ [fieldId]: string } | null>
 *
 * The promise resolves with the trimmed field values on confirm, or null when the
 * dialog is cancelled (Esc, Cancel, the close button or a click on the backdrop).
 * Only one dialog is open at a time; opening another cancels the first.
 *
 * The module keeps references to the elements it creates instead of querying the
 * DOM, so it needs only a small DOM surface and can be exercised without a browser.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).dialog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CLOSE_MS = 140;
  let active = null;
  let uid = 0;

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function toggleClass(node, name, on) {
    if (!node.classList) return;
    if (on) node.classList.add(name);
    else node.classList.remove(name);
  }

  function open(doc, options) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.body) return Promise.resolve(null);
    if (active) active.cancel();

    const config = options || {};
    const id = `mf-dialog-${++uid}`;
    const previousFocus = doc.activeElement || null;
    const view = doc.defaultView || null;

    let settle;
    const promise = new Promise((resolve) => { settle = resolve; });

    const backdrop = el(doc, 'div', 'mf-dialog-backdrop');
    const anchored = !!(config.anchor && typeof config.anchor.getBoundingClientRect === 'function');
    if (anchored) toggleClass(backdrop, 'mf-dialog-anchored', true);
    const card = el(doc, 'div', 'mf-dialog');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', `${id}-title`);
    if (config.subtitle) card.setAttribute('aria-describedby', `${id}-sub`);
    if (config.tone) card.setAttribute('data-tone', config.tone);

    // ----- header -----
    const head = el(doc, 'div', 'mf-dialog-head');
    if (config.badge) head.appendChild(el(doc, 'span', 'mf-dialog-badge', config.badge));
    const heading = el(doc, 'div', 'mf-dialog-heading');
    const title = el(doc, 'h2', 'mf-dialog-title', config.title || '');
    title.setAttribute('id', `${id}-title`);
    heading.appendChild(title);
    if (config.subtitle) {
      const sub = el(doc, 'p', 'mf-dialog-sub', config.subtitle);
      sub.setAttribute('id', `${id}-sub`);
      heading.appendChild(sub);
    }
    head.appendChild(heading);
    const closeButton = el(doc, 'button', 'mf-dialog-close', '\u00d7');
    closeButton.setAttribute('type', 'button');
    closeButton.setAttribute('aria-label', 'Close');
    head.appendChild(closeButton);
    card.appendChild(head);

    // ----- fields -----
    const body = el(doc, 'div', 'mf-dialog-body');
    const fields = (config.fields || []).map((spec, index) => {
      const inputId = `${id}-field-${index}`;
      const wrap = el(doc, 'div', 'mf-field');
      const label = el(doc, 'label', 'mf-field-label', spec.label || '');
      label.setAttribute('for', inputId);
      const input = el(doc, 'input', `mf-field-input${spec.mono === false ? '' : ' mf-mono'}`);
      input.setAttribute('id', inputId);
      input.setAttribute('type', 'text');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('spellcheck', 'false');
      if (spec.placeholder) input.setAttribute('placeholder', spec.placeholder);
      input.value = spec.value === undefined || spec.value === null ? '' : String(spec.value);
      const message = el(doc, 'p', 'mf-field-message', spec.help || '');
      message.setAttribute('id', `${inputId}-msg`);
      message.setAttribute('aria-live', 'polite');
      input.setAttribute('aria-describedby', `${inputId}-msg`);
      wrap.appendChild(label);
      wrap.appendChild(input);

      const chips = [];
      (spec.chips || []).forEach((group) => {
        if (!group || !Array.isArray(group.items) || !group.items.length) return;
        const row = el(doc, 'div', 'mf-chip-group');
        if (group.label) row.appendChild(el(doc, 'span', 'mf-chip-label', group.label));
        const list = el(doc, 'div', 'mf-chip-list');
        group.items.forEach((item) => {
          const value = String(item.value);
          const chip = el(doc, 'button', 'mf-chip', item.label || value);
          chip.setAttribute('type', 'button');
          chips.push({ node: chip, value });
          list.appendChild(chip);
        });
        row.appendChild(list);
        wrap.appendChild(row);
      });
      wrap.appendChild(message);
      body.appendChild(wrap);
      return { spec, input, message, wrap, chips, touched: false, error: '' };
    });
    card.appendChild(body);

    // ----- footer -----
    const foot = el(doc, 'div', 'mf-dialog-foot');
    const keys = el(doc, 'div', 'mf-dialog-keys');
    [['Enter', 'confirm'], ['Esc', 'cancel']].forEach(([key, what]) => {
      keys.appendChild(el(doc, 'kbd', '', key));
      keys.appendChild(el(doc, 'span', '', what));
    });
    const actions = el(doc, 'div', 'mf-dialog-actions');
    const cancelButton = el(doc, 'button', 'mf-btn mf-btn-quiet', config.cancelLabel || 'Cancel');
    cancelButton.setAttribute('type', 'button');
    const confirmButton = el(doc, 'button', 'mf-btn mf-btn-primary', config.confirmLabel || 'OK');
    confirmButton.setAttribute('type', 'button');
    actions.appendChild(cancelButton);
    actions.appendChild(confirmButton);
    foot.appendChild(keys);
    foot.appendChild(actions);
    card.appendChild(foot);
    backdrop.appendChild(card);

    // ----- behaviour -----
    const valuesOf = () => {
      const values = {};
      fields.forEach((field) => { values[field.spec.id] = field.input.value.trim(); });
      return values;
    };

    function validate() {
      const values = valuesOf();
      let firstInvalid = null;
      fields.forEach((field) => {
        const value = values[field.spec.id];
        field.error = typeof field.spec.validate === 'function' ? field.spec.validate(value, values) || '' : '';
        const shown = field.touched && field.error;
        field.message.textContent = shown ? field.error : field.spec.help || '';
        toggleClass(field.message, 'mf-error', !!shown);
        toggleClass(field.wrap, 'mf-invalid', !!shown);
        field.input.setAttribute('aria-invalid', shown ? 'true' : 'false');
        field.chips.forEach((chip) => {
          const on = chip.value.toLowerCase() === value.toLowerCase();
          chip.node.setAttribute('aria-pressed', on ? 'true' : 'false');
          toggleClass(chip.node, 'mf-chip-on', on);
        });
        if (field.error && !firstInvalid) firstInvalid = field;
      });
      confirmButton.disabled = !!firstInvalid;
      confirmButton.setAttribute('aria-disabled', firstInvalid ? 'true' : 'false');
      return firstInvalid;
    }

    let closed = false;
    function close(result) {
      if (closed) return;
      closed = true;
      if (active && active.card === card) active = null;
      doc.removeEventListener('keydown', onKey, true);
      toggleClass(backdrop, 'mf-closing', true);
      toggleClass(backdrop, 'mf-open', false);
      const remove = () => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        if (previousFocus && previousFocus.isConnected !== false && typeof previousFocus.focus === 'function') {
          try { previousFocus.focus({ preventScroll: true }); } catch (error) { previousFocus.focus(); }
        }
      };
      if (typeof setTimeout === 'function') setTimeout(remove, CLOSE_MS);
      else remove();
      settle(result);
    }

    function submit() {
      fields.forEach((field) => { field.touched = true; });
      const invalid = validate();
      if (invalid) {
        invalid.input.focus();
        return false;
      }
      close(valuesOf());
      return true;
    }

    function cancel() {
      close(null);
    }

    function focusables() {
      const list = [closeButton];
      fields.forEach((field) => {
        list.push(field.input);
        field.chips.forEach((chip) => list.push(chip.node));
      });
      list.push(cancelButton, confirmButton);
      return list.filter((node) => !node.disabled);
    }

    /** Keep an anchored dialog next to its trigger, inside the viewport. */
    function placeAnchored() {
      if (!anchored || !card.style) return;
      const box = config.anchor.getBoundingClientRect();
      const cardBox = typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
      const width = (cardBox && cardBox.width) || card.offsetWidth || 380;
      const height = (cardBox && cardBox.height) || card.offsetHeight || 0;
      const docEl = doc.documentElement || {};
      const viewWidth = (view && view.innerWidth) || docEl.clientWidth || 0;
      const viewHeight = (view && view.innerHeight) || docEl.clientHeight || 0;
      if (!viewWidth || !viewHeight) return;
      const margin = 8;
      const gap = 8;
      let left = box.left;
      if (left + width > viewWidth - margin) left = box.right - width;
      left = Math.max(margin, Math.min(left, viewWidth - width - margin));
      let top = box.bottom + gap;
      if (height && top + height > viewHeight - margin) top = box.top - height - gap;
      top = Math.max(margin, Math.min(top, viewHeight - Math.max(0, height) - margin));
      card.style.position = 'fixed';
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
        return;
      }
      if (event.key === 'Enter') {
        const target = event.target;
        // Enter activates a focused button as usual; everywhere else it confirms.
        if (target && target.tagName === 'BUTTON' && target !== confirmButton) return;
        event.preventDefault();
        event.stopPropagation();
        submit();
        return;
      }
      if (event.key === 'Tab') {
        const order = focusables();
        if (!order.length) return;
        const index = order.indexOf(event.target);
        const next = event.shiftKey
          ? order[index <= 0 ? order.length - 1 : index - 1]
          : order[index < 0 || index === order.length - 1 ? 0 : index + 1];
        event.preventDefault();
        next.focus();
      }
    }

    fields.forEach((field) => {
      field.input.addEventListener('input', () => {
        field.touched = true;
        validate();
      });
      field.input.addEventListener('blur', () => {
        field.touched = true;
        validate();
      });
      field.chips.forEach((chip) => {
        chip.node.addEventListener('click', () => {
          field.input.value = chip.value;
          field.touched = true;
          validate();
          field.input.focus();
        });
      });
    });
    closeButton.addEventListener('click', cancel);
    cancelButton.addEventListener('click', cancel);
    confirmButton.addEventListener('click', submit);
    // Only a press that starts on the dim backdrop itself dismisses the dialog, so
    // selecting text inside the card and releasing outside it does not.
    backdrop.addEventListener('mousedown', (event) => {
      if (event.target === backdrop) cancel();
    });
    // Keys typed inside the dialog belong to it alone: the editor's document-level
    // shortcuts (Delete, Backspace, Esc...) must not act on the diagram behind it.
    backdrop.addEventListener('keydown', (event) => event.stopPropagation());
    doc.addEventListener('keydown', onKey, true);

    doc.body.appendChild(backdrop);
    validate();
    placeAnchored();
    const raf = view && typeof view.requestAnimationFrame === 'function' ? view.requestAnimationFrame.bind(view) : null;
    if (raf) raf(() => { toggleClass(backdrop, 'mf-open', true); placeAnchored(); });
    else toggleClass(backdrop, 'mf-open', true);

    const first = fields[0];
    if (first) {
      first.input.focus();
      if (typeof first.input.select === 'function') first.input.select();
    } else confirmButton.focus();

    active = { card, cancel };
    return promise;
  }

  /** Close the open dialog, if any, as if it had been cancelled. */
  function cancelOpen() {
    if (active) active.cancel();
  }

  function isOpen() {
    return !!active;
  }

  return { open, cancelOpen, isOpen };
});
