/*
 * The mode picker in the header: a button that shows the active mode (a coloured code badge and its
 * name) and opens a menu of every mode. The native <select id="mode"> stays in the page as the
 * single source of truth - it is only hidden from view - so modes.js, the tests and assistive
 * technology keep working. modes.js fires a `modesync` event on the select whenever the mode, the
 * list or the locked state changes; the picker redraws from the select each time.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).modePicker = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Short code on the badge, and a one-line description in the menu. */
  const INFO = {
    ld: { code: 'LD', hint: 'Rungs, contacts and coils' },
    fbd: { code: 'FBD', hint: 'Function blocks wired together' },
    sfc: { code: 'SFC', hint: 'Steps, transitions and actions' },
    st: { code: 'ST', hint: 'Structured Text source' },
    hd: { code: 'HD', hint: 'Distributed control via holons' },
    proj: { code: 'IEC', hint: 'Configuration or system file' },
    decl: { code: 'DECL', hint: 'Data types and global variables' },
    text: { code: 'TXT', hint: 'No language tools' },
  };

  /** "Ladder Diagram (LD)" -> "Ladder Diagram": the code is already on the badge. */
  const plainName = (label) => label.replace(/\s*\([A-Z]+\)\s*$/, '');

  function install(doc, select) {
    if (!select || !select.parentNode || typeof doc.createElement !== 'function') return null;
    const make = (tag, cls, text) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    const wrap = make('div', 'mode-picker');
    const button = make('button', 'mode-btn');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', 'Editor mode');
    const badge = make('span', 'mode-badge');
    const name = make('span', 'mode-name');
    const caret = make('span', 'mode-caret');
    caret.innerHTML =
      '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>';
    const lock = make('span', 'mode-lock');
    lock.innerHTML =
      '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" rx="1.3"/><path d="M4 5.5V4a2 2 0 014 0v1.5"/></svg>';
    button.appendChild(badge);
    button.appendChild(name);
    button.appendChild(lock);
    button.appendChild(caret);

    const menu = make('div', 'mode-menu');
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    wrap.appendChild(button);
    wrap.appendChild(menu);
    select.parentNode.insertBefore(wrap, select);
    select.classList.add('mode-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    let open = false;
    let active = -1;
    const rows = () => Array.from(menu.querySelectorAll('.mode-opt'));

    function drawMenu() {
      menu.innerHTML = '';
      Array.from(select.options).forEach((o) => {
        const info = INFO[o.value] || { code: o.value.toUpperCase().slice(0, 3), hint: '' };
        const row = make('button', 'mode-opt');
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.setAttribute('data-mode', o.value);
        row.appendChild(make('span', 'mode-badge', info.code)).setAttribute('data-mode', o.value);
        const text = make('span', 'mode-opt-text');
        text.appendChild(make('span', 'mode-opt-name', plainName(o.text)));
        if (info.hint) text.appendChild(make('span', 'mode-opt-hint', info.hint));
        row.appendChild(text);
        const tick = make('span', 'mode-tick');
        tick.innerHTML =
          '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.5l2.3 2.3 4.7-5"/></svg>';
        row.appendChild(tick);
        row.addEventListener('click', () => choose(o.value));
        row.addEventListener('mousemove', () => highlight(rows().indexOf(row), false));
        menu.appendChild(row);
      });
    }

    function sync() {
      if (menu.children.length !== select.options.length) drawMenu();
      const value = select.value;
      const info = INFO[value] || { code: String(value).toUpperCase().slice(0, 3) };
      const current = Array.from(select.options).find((o) => o.value === value);
      badge.textContent = info.code;
      badge.setAttribute('data-mode', value);
      name.textContent = current ? plainName(current.text) : '';
      button.disabled = !!select.disabled;
      button.classList.toggle('mode-locked', !!select.disabled);
      button.title = select.title || 'Choose which language tools are shown';
      rows().forEach((row) => {
        const on = row.getAttribute('data-mode') === value;
        row.classList.toggle('mode-on', on);
        row.setAttribute('aria-selected', String(on));
      });
      if (select.disabled && open) close();
    }

    function highlight(i, scroll) {
      const list = rows();
      if (!list.length) return;
      active = (i + list.length) % list.length;
      list.forEach((r, n) => r.classList.toggle('mode-active', n === active));
      if (scroll && list[active].scrollIntoView) list[active].scrollIntoView({ block: 'nearest' });
    }

    function openMenu() {
      if (select.disabled) return;
      open = true;
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      wrap.classList.add('mode-open');
      highlight(Math.max(0, Array.from(select.options).findIndex((o) => o.value === select.value)), true);
    }

    function close(refocus) {
      open = false;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      wrap.classList.remove('mode-open');
      if (refocus) button.focus();
    }

    function choose(value) {
      close(true);
      if (select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    button.addEventListener('click', () => (open ? close() : openMenu()));
    button.addEventListener('keydown', (e) => {
      if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        openMenu();
      }
    });
    wrap.addEventListener('keydown', (e) => {
      if (!open) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        highlight(active + (e.key === 'ArrowDown' ? 1 : -1), true);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        highlight(e.key === 'Home' ? 0 : rows().length - 1, true);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const row = rows()[active];
        if (row) choose(row.getAttribute('data-mode'));
      } else if (e.key === 'Tab') close();
    });
    doc.addEventListener('mousedown', (e) => {
      if (open && !wrap.contains(e.target)) close();
    });
    select.addEventListener('modesync', sync);
    select.addEventListener('change', sync);
    sync();
    return { sync, open: openMenu, close };
  }

  return { INFO, plainName, install };
});
