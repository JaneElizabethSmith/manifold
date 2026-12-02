/*
 * The Holon Diagram event table. Like the variable table, this is a view of the source AST:
 * editing a row changes the EVENT_INPUT / EVENT_OUTPUT declarations and the next render rebuilds
 * the table from the text. Event renames and deletion go through hd-edit so CONNECT and ECC
 * references are kept consistent.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../il.js'), require('../hd-edit.js'));
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).events = factory(root.IL, iec.hdEdit);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, hdEdit) {
  'use strict';

  const HOLON_TYPES = ['BasicBlock', 'CompositeBlock', 'ServiceBlock'];
  const STORAGE_KEY = 'iec-editor-eventtable-open';
  const EVENT_TYPES = (IL.EVENT_TYPES || ['manage', 'call', 'respond']).slice();
  const EVENT_CLASSES = ['EVENT_INPUT', 'EVENT_OUTPUT'];
  const WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function blocksOf(ast) {
    return (ast && ast.items ? ast.items : [])
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => HOLON_TYPES.includes(node.type));
  }

  /** The block-grouped rows displayed by the table. */
  function tableOf(ast) {
    return blocksOf(ast).map(({ node, index }) => {
      const rows = [];
      (node.body || []).forEach((item) => {
        if (item.type !== 'EventBlock') return;
        item.events.forEach((event) => {
          rows.push({
            line: event.line,
            name: event.name,
            direction: item.direction,
            eventBlock: item.direction === 'input' ? 'EVENT_INPUT' : 'EVENT_OUTPUT',
            eventType: event.eventType,
            // Match the Variables table: the Comment cell edits the trailing comment on
            // the declaration, while leading comments remain attached to the AST node.
            comment: typeof event.trailing === 'string' ? event.trailing : '',
          });
        });
      });
      return {
        blockIndex: index,
        label: `${node.type.replace('Block', '').toUpperCase()} ${node.name}`,
        rows,
      };
    });
  }

  /**
   * Source lines in one Holon block that refer to an event. Unlike data-variable references,
   * event references are commonly qualified (`self.started`), so the identifier after a dot
   * counts as a match. Comments and longer identifiers do not.
   */
  function usageLines(text, block, name) {
    if (!block || !WORD.test(String(name))) return [];
    const lines = String(text).split('\n');
    const first = Math.max(1, Number(block.line) || 1);
    const last = Math.min(lines.length, Number(block.endLine) || lines.length);
    const re = new RegExp('(^|[^A-Za-z0-9_])' + escapeRe(name) + '(?![A-Za-z0-9_])', 'gi');
    const out = [];
    for (let line = first; line <= last; line++) {
      const code = lines[line - 1].replace(/\/\/.*$/, '');
      re.lastIndex = 0;
      if (re.test(code)) out.push(line);
    }
    return out;
  }

  /** Resolves the identifier under the caret to an event declared by its enclosing Holon block. */
  function eventAtCaret(text, ast, selectionStart, selectionEnd) {
    if (!ast) return null;
    const source = String(text || '');
    let start = Math.max(0, Number(selectionStart) || 0);
    let end = Math.max(start, Number(selectionEnd) || start);
    if (end > start) {
      if (!WORD.test(source.slice(start, end))) return null;
    } else {
      while (start > 0 && /[A-Za-z0-9_]/.test(source[start - 1])) start--;
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end++;
      if (start === end) return null;
    }
    const name = source.slice(start, end);
    if (!WORD.test(name)) return null;
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;
    if (source.slice(lineStart, start).includes('//')) return null;
    const line = source.slice(0, start).split('\n').length;
    for (const { node, index } of blocksOf(ast)) {
      if (line < node.line || line > (node.endLine || node.line)) continue;
      const declared = (node.body || []).some(
        (item) =>
          item.type === 'EventBlock' &&
          item.events.some((event) => event.name.toLowerCase() === name.toLowerCase()),
      );
      if (declared && usageLines(source, node, name).includes(line))
        return { blockIndex: index, name };
    }
    return null;
  }

  function freshName(block) {
    const used = new Set(hdEdit.declarations(block).map((d) => d.node.name.toLowerCase()));
    let n = 1;
    while (used.has(`event${n}`)) n++;
    return `event${n}`;
  }

  function addEvent(ast, blockIndex, direction, name, eventType) {
    const pair = blocksOf(ast).find((entry) => entry.index === blockIndex);
    if (!pair) return { error: 'There is no Holon block to add an event to.' };
    if (direction !== 'input' && direction !== 'output')
      return { error: 'Choose EVENT_INPUT or EVENT_OUTPUT.' };
    const eventName = String(name || '').trim() || freshName(pair.node);
    const type = String(eventType || 'manage').trim();
    const result = hdEdit.addDeclaration(pair.node, {
      kind: direction === 'input' ? 'eventIn' : 'eventOut',
      name: eventName,
      type,
    });
    return result.error ? result : { ok: true, name: eventName, blockIndex, direction };
  }

  function setField(ast, blockIndex, line, field, value) {
    const pair = blocksOf(ast).find((entry) => entry.index === blockIndex);
    if (!pair) return { error: 'That Holon block is no longer there.' };
    const found = hdEdit.findAt(pair.node, Number(line));
    if (!found || found.type !== 'declaration' || !['eventIn', 'eventOut'].includes(found.kind))
      return { error: 'That event is no longer there.' };

    if (field === 'name') {
      const result = hdEdit.renameDecl(pair.node, Number(line), value);
      return result.error ? result : { ok: true, name: result.name, blockIndex, field };
    }
    if (field === 'type') {
      const type = String(value || '').trim();
      if (!EVENT_TYPES.includes(type))
        return { error: `The event type must be ${EVENT_TYPES.join(', ')}.` };
      found.node.eventType = type;
      return { ok: true, name: found.node.name, blockIndex, field };
    }
    if (field === 'comment') {
      const comment = String(value === undefined || value === null ? '' : value).trim();
      if (comment) found.node.trailing = comment;
      else delete found.node.trailing;
      return { ok: true, name: found.node.name, blockIndex, field };
    }
    if (field === 'class') {
      const eventClass = String(value || '').trim();
      if (!EVENT_CLASSES.includes(eventClass))
        return { error: `The event class must be ${EVENT_CLASSES.join(' or ')}.` };
      const direction = eventClass === 'EVENT_INPUT' ? 'input' : 'output';
      if (direction === found.container.direction)
        return { ok: true, name: found.node.name, blockIndex, field };

      // Move the existing AST node so comments and its source metadata remain attached to it.
      // Event blocks are kept in their canonical order: inputs, outputs, then data declarations.
      const body = pair.node.body || (pair.node.body = []);
      let target = body.find((item) => item.type === 'EventBlock' && item.direction === direction);
      if (!target) {
        target = { type: 'EventBlock', direction, events: [] };
        const rank = (item) => {
          if (item.type === 'EventBlock') return item.direction === 'input' ? 0 : 1;
          if (item.type === 'VarBlock')
            return { VAR_INPUT: 2, VAR_OUTPUT: 3, VAR_IN_OUT: 3, VAR: 4 }[item.kind] || 4;
          return item.type === 'Chart' ? 5 : 6;
        };
        let at = body.findIndex((item) => rank(item) > rank(target));
        if (at < 0) at = body.length;
        body.splice(at, 0, target);
      }

      const source = found.container;
      source.events.splice(source.events.indexOf(found.node), 1);
      target.events.push(found.node);
      // Keep an emptied source block when it owns comments; otherwise remove the redundant shell.
      const hasTrivia =
        (source.leading && source.leading.length) ||
        (source.dangling && source.dangling.length) ||
        source.trailing !== undefined ||
        source.endTrailing !== undefined;
      if (!source.events.length && !hasTrivia) body.splice(body.indexOf(source), 1);
      return { ok: true, name: found.node.name, blockIndex, field };
    }
    return { error: `Unknown event field ${field}.` };
  }

  function removeEvent(ast, blockIndex, line) {
    const pair = blocksOf(ast).find((entry) => entry.index === blockIndex);
    if (!pair) return { error: 'That Holon block is no longer there.' };
    const found = hdEdit.findAt(pair.node, Number(line));
    if (!found || found.type !== 'declaration' || !['eventIn', 'eventOut'].includes(found.kind))
      return { error: 'That event is no longer there.' };
    return hdEdit.removeAt(pair.node, Number(line));
  }

  /** Removes several event declarations from one AST using their original source locations. */
  function removeEvents(ast, refs) {
    const ordered = (refs || []).slice().sort((a, b) => Number(b.line) - Number(a.line));
    let removed = 0;
    for (const ref of ordered) {
      const result = removeEvent(ast, Number(ref.blockIndex), Number(ref.line));
      if (result && result.error) return result;
      removed++;
    }
    return removed ? { removed } : { error: 'The selected events are no longer there.' };
  }

  /** Applies a pure AST edit to source text and verifies that the printed result still parses. */
  function tryChange(text, fn) {
    let ast;
    try {
      ast = IL.parse(text);
    } catch (error) {
      return { error: error.message };
    }
    let result;
    try {
      result = fn(ast);
    } catch (error) {
      return { error: error.message };
    }
    if (result && result.error) return { error: result.error };
    try {
      const out = IL.print(ast);
      IL.parse(out);
      return { text: out, result };
    } catch (error) {
      return { error: error.message };
    }
  }

  // ------------------------------------------------------------------ the drawer

  function install(ed) {
    const view = ed.els && ed.els.view;
    const doc = view && view.ownerDocument;
    const host = doc && doc.getElementById('vartable');
    const panel = doc && doc.getElementById('eventPanel');
    const lid = doc && doc.getElementById('eventLid');
    const count = doc && doc.getElementById('eventCount');
    if (!host || !panel || !lid)
      return { render() {}, stale() {}, open() {}, isOpen: () => false };

    const win = doc.defaultView;
    const el = (tag, cls, text) => {
      const element = doc.createElement(tag);
      if (cls) element.className = cls;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    // `BASIC name`, `FUNCTION_BLOCK name`, `PROGRAM`: the keyword in an inline code box, then the name.
    const scopeName = (label) => {
      const name = el('span', 'vt-scope-name');
      const parts = /^([A-Z][A-Z_]*)(?: (.+))?$/.exec(label);
      if (!parts) {
        name.textContent = label;
        return name;
      }
      name.appendChild(el('code', 'vt-keyword', parts[1]));
      if (parts[2]) name.appendChild(el('span', 'vt-scope-id', ' ' + parts[2]));
      return name;
    };
    const src = ed.els.src;
    const table = el('table', 'vt-table event-table');
    const selectionToolbar = el('div', 'vt-selection-toolbar');
    selectionToolbar.appendChild(el('span', 'vt-selection-hint', 'Ctrl-click rows to select multiple · Esc clears selection'));
    /**
     * "Fill editor": the drawer normally stops at a maximum height and scrolls. This button makes
     * the open table take over the whole graphical pane so every row is in view; pressing it
     * again (or closing / switching drawers) gives the diagram its space back.
     */
    const fillToggle = el('button', 'vt-fill-toggle', 'Fill editor');
    fillToggle.type = 'button';
    fillToggle.title = 'Let the table fill the graphical editor so every row is in view';
    fillToggle.setAttribute('aria-pressed', 'false');
    function setFill(on) {
      const next = !!on;
      if (host.classList) host.classList.toggle('table-fill', next);
      if (host.parentElement && host.parentElement.classList) host.parentElement.classList.toggle('table-fill-pane', next);
      fillToggle.textContent = next ? 'Restore' : 'Fill editor';
      fillToggle.title = next
        ? 'Give the diagram its space back'
        : 'Let the table fill the graphical editor so every row is in view';
      fillToggle.setAttribute('aria-pressed', String(next));
    }
    fillToggle.addEventListener('click', () => setFill(!(host.classList && host.classList.contains('table-fill'))));
    const toolbarActions = el('div', 'vt-toolbar-actions');
    toolbarActions.appendChild(fillToggle);
    const deleteSelected = el('button', 'vt-delete-selected', 'Delete selected (0)');
    deleteSelected.type = 'button';
    deleteSelected.disabled = true;
    toolbarActions.appendChild(deleteSelected);
    selectionToolbar.appendChild(toolbarActions);
    panel.appendChild(selectionToolbar);
    panel.appendChild(table);
    const selectedRows = new Set();

    function updateSelectedRows() {
      const visible = new Set();
      table.querySelectorAll('tr[data-select-key]').forEach((row) => {
        const key = row.dataset.selectKey;
        const selected = selectedRows.has(key);
        if (selected) visible.add(key);
        row.classList.toggle('vt-row-multiselected', selected);
        row.setAttribute('aria-selected', String(selected));
      });
      selectedRows.forEach((key) => {
        if (!visible.has(key)) selectedRows.delete(key);
      });
      table.classList.toggle('has-multi-selection', selectedRows.size > 0);
      deleteSelected.disabled = selectedRows.size === 0;
      deleteSelected.textContent = `Delete selected (${selectedRows.size})`;
    }

    let opened = false;
    let ownEdit = false;
    let focusAfter = null;
    try {
      opened = win.localStorage.getItem(STORAGE_KEY) === '1';
    } catch (_) {
      /* local storage is optional */
    }

    function setOpen(next) {
      if (!!next !== opened) setFill(false); // only a real open/close gives the diagram its space back
      opened = !!next;
      if (opened && ed.vars && ed.vars.isOpen()) ed.vars.open(false);
      host.classList.toggle('events-open', opened);
      lid.setAttribute('aria-expanded', String(opened));
      panel.hidden = !opened;
      try {
        win.localStorage.setItem(STORAGE_KEY, opened ? '1' : '0');
      } catch (_) {
        /* local storage is optional */
      }
    }
    lid.addEventListener('click', () => setOpen(!opened));

    function focusRow(blockIndex, name, field, selectText) {
      const row = Array.from(table.querySelectorAll('tr[data-event-name]')).find(
        (item) => Number(item.dataset.bi) === Number(blockIndex) && item.dataset.eventName === name,
      );
      const control = row && row.querySelector(`[data-field="${field}"]`);
      if (!control) return;
      control.focus();
      if (selectText && typeof control.select === 'function') control.select();
    }

    // ---- event selection: a focused event-table row highlights every drawing that uses it

    let selection = null; // one text/caret selection, or an array of table selections
    let tableSelectionActive = false;
    // Escape dismisses a caret-derived highlight until the caret moves again.
    let caretSelectionSuppressed = false;
    const selectionSource = src;

    function selectionFromTable() {
      if (tableSelectionActive) {
        const selected = Array.from(table.querySelectorAll('tr[data-select-key]'))
          .filter((row) => selectedRows.has(row.dataset.selectKey))
          .map((row) => ({
            blockIndex: Number(row.dataset.bi),
            name: row.dataset.eventName,
            origin: 'table',
          }));
        return selected.length ? selected : null;
      }
      const active = doc.activeElement;
      const row = active && table.contains(active) && active.closest('tr[data-event-name]');
      return row
        ? { blockIndex: Number(row.dataset.bi), name: row.dataset.eventName, origin: 'table' }
        : null;
    }

    function selectionsOf(value) {
      return Array.isArray(value) ? value : value ? [value] : [];
    }

    function selectionFromCaret(ast) {
      if (!ast || caretSelectionSuppressed || table.contains(doc.activeElement)) return null;
      const text = selectionSource.value;
      let start = selectionSource.selectionStart;
      let end = selectionSource.selectionEnd;
      if (end > start) {
        if (!WORD.test(text.slice(start, end))) return null;
      } else {
        while (start > 0 && /\w/.test(text[start - 1])) start--;
        while (end < text.length && /\w/.test(text[end])) end++;
        if (start === end) return null;
      }
      const name = text.slice(start, end);
      if (!WORD.test(name)) return null;
      const line = text.slice(0, start).split('\n').length;
      for (const { node, index } of blocksOf(ast)) {
        const match = (node.body || []).some(
          (item) =>
            item.type === 'EventBlock' &&
            item.events.some(
              (event) =>
                event.line === line && event.name.toLowerCase() === name.toLowerCase(),
            ),
        );
        if (match) return { blockIndex: index, name, origin: 'text' };
      }
      return null;
    }

    function syncCaretRow(ast) {
      table.querySelectorAll('.vt-row-caret-selected').forEach((row) =>
        row.classList.remove('vt-row-caret-selected'),
      );
      if (
        tableSelectionActive ||
        caretSelectionSuppressed ||
        table.contains(doc.activeElement)
      )
        return;
      const match = eventAtCaret(src.value, ast, src.selectionStart, src.selectionEnd);
      if (!match) return;
      const row = Array.from(table.querySelectorAll('tr[data-event-name]')).find(
        (candidate) =>
          Number(candidate.dataset.bi) === match.blockIndex &&
          candidate.dataset.eventName.toLowerCase() === match.name.toLowerCase(),
      );
      if (!row) return;
      row.classList.add('vt-row-caret-selected');
      if (!opened) setOpen(true);
    }

    function applySelection(ast) {
      syncCaretRow(ast);
      view.querySelectorAll('.useevent').forEach((group) => group.classList.remove('useevent'));
      const selections = selectionsOf(selection);
      // Every table-selected declaration is marked in the text pane, and the diagram highlight
      // is the union of all selected events (including selections from different Holon blocks).
      if (ed.selection && typeof ed.selection.markText === 'function') {
        const lines = selections
          .filter((item) => item.origin === 'table')
          .map((item) =>
            Array.from(table.querySelectorAll('tr[data-event-name]')).find(
              (row) =>
                Number(row.dataset.bi) === item.blockIndex && row.dataset.eventName === item.name,
            ),
          )
          .filter(Boolean)
          .map((row) => Number(row.dataset.line))
          .filter((line) => line > 0);
        if (lines.length)
          ed.selection.markText(Array.from(new Set(lines)), { owner: 'events', readonly: true });
        else if (typeof ed.selection.clearTextMarks === 'function')
          ed.selection.clearTextMarks('events');
      }
      if (!selections.length || !ast) return;
      // The event table takes over diagram highlighting from any stale text-caret variable match.
      view.querySelectorAll('.usevar').forEach((group) => group.classList.remove('usevar'));
      const drawn = (line) => Array.from(view.querySelectorAll(`g[data-line="${line}"]`));
      selections.forEach((selected) => {
        const block = ast.items[selected.blockIndex];
        if (!block || !HOLON_TYPES.includes(block.type)) return;
        const name = selected.name.toLowerCase();
        const lines = usageLines(selectionSource.value, block, selected.name);
        const ownEventEndpoint = (ref) => {
          const parts = String(ref || '').split('.');
          return (
            (parts.length === 1 && parts[0].toLowerCase() === name) ||
            (parts.length === 2 &&
              parts[0].toLowerCase() === 'self' &&
              parts[1].toLowerCase() === name)
          );
        };
        lines.forEach((line) => {
          drawn(line).forEach((group) => {
            // A CONNECT line can draw several wires. Only highlight the event wire that touches
            // this block's own event pin; other wires on the same multi-target line stay neutral.
            if (
              group.classList.contains('hd-wire-group') &&
              !ownEventEndpoint(group.getAttribute('data-from')) &&
              !ownEventEndpoint(group.getAttribute('data-to'))
            ) return;
            group.classList.add('useevent');
          });
        });
      });
    }

    function setSelection(next) {
      selection = next;
      applySelection(ed.tryParse());
    }

    /** Clear this table's selection and the graphical/text highlights it owns. */
    function clearSelection() {
      tableSelectionActive = false;
      selectedRows.clear();
      updateSelectedRows();
      caretSelectionSuppressed = true;
      selection = null;
      table.querySelectorAll('.vt-row-caret-selected').forEach((row) =>
        row.classList.remove('vt-row-caret-selected'),
      );
      view.querySelectorAll('.useevent').forEach((group) => group.classList.remove('useevent'));
      if (ed.selection && typeof ed.selection.clearTextMarks === 'function')
        ed.selection.clearTextMarks('events');
    }

    function onCaret(event) {
      // Escape itself (and a select event caused by collapsing a native text range) must not
      // immediately recreate the very caret selection that Escape just dismissed.
      if (
        event &&
        (event.key === 'Escape' || (caretSelectionSuppressed && event.type === 'select'))
      ) return;
      if (table.contains(doc.activeElement)) return;
      // A source-editor caret takes over from the last table click. Clear the stale table
      // multi-selection before resolving the event declaration/reference under the caret.
      caretSelectionSuppressed = false;
      if (tableSelectionActive || selectedRows.size) {
        tableSelectionActive = false;
        selectedRows.clear();
        updateSelectedRows();
      }
      setSelection(selectionFromCaret(ed.tryParse()));
    }
    ['click', 'keyup', 'select', 'input'].forEach((type) =>
      selectionSource.addEventListener(type, onCaret),
    );

    table.addEventListener('focusin', () => {
      const next = selectionFromTable();
      if (next) setSelection(next);
    });
    table.addEventListener('focusout', (event) => {
      if (event.relatedTarget && table.contains(event.relatedTarget)) return;
      tableSelectionActive = false;
      if (selectionsOf(selection).some((item) => item.origin === 'table')) setSelection(null);
    });

    function draw(data) {
      table.textContent = '';
      const head = el('thead').appendChild(el('tr'));
      head.appendChild(el('th', 'vt-c-n', '#'));
      head.appendChild(el('th', 'vt-h-name', 'Name'));
      head.appendChild(el('th', 'vt-h-kind', 'Class'));
      head.appendChild(el('th', 'vt-h-type', 'Type'));
      head.appendChild(el('th', 'vt-h-comment', 'Comment'));
      head.appendChild(el('th', 'vt-c-act'));
      table.appendChild(head.parentNode);

      const body = el('tbody');
      if (!data.length) {
        const row = el('tr');
        const cell = el('td', 'vt-empty', 'Events can be added after a BASIC, COMPOSITE or SERVICE block is declared.');
        cell.colSpan = 6;
        row.appendChild(cell);
        body.appendChild(row);
      }

      data.forEach((scope) => {
        const section = el('tr', 'vt-scope');
        const sectionCell = el('td');
        sectionCell.colSpan = 5;
        sectionCell.appendChild(scopeName(scope.label));
        ['input', 'output'].forEach((direction) => {
          const add = el('button', 'vt-add', direction === 'input' ? '+ Input event' : '+ Output event');
          add.type = 'button';
          add.dataset.act = 'add';
          add.dataset.bi = scope.blockIndex;
          add.dataset.direction = direction;
          add.title = direction === 'input' ? 'Add an EVENT_INPUT declaration' : 'Add an EVENT_OUTPUT declaration';
          sectionCell.appendChild(add);
        });
        section.appendChild(sectionCell);
        body.appendChild(section);

        if (!scope.rows.length) {
          const empty = el('tr', 'vt-none');
          const cell = el('td', '', 'No events');
          cell.colSpan = 6;
          empty.appendChild(cell);
          body.appendChild(empty);
        }

        scope.rows.forEach((row, index) => {
          const tr = el('tr', 'vt-row event-row');
          tr.dataset.bi = scope.blockIndex;
          tr.dataset.line = row.line;
          tr.dataset.eventName = row.name;
          tr.dataset.selectKey = `${scope.blockIndex}:${String(row.name).toLowerCase()}`;
          tr.appendChild(el('td', 'vt-c-n', String(index + 1)));

          const nameCell = el('td', 'vt-c-name');
          const name = el('input');
          name.type = 'text';
          name.spellcheck = false;
          name.value = row.name;
          name.dataset.field = 'name';
          name.setAttribute('aria-label', `Event name ${row.name}`);
          nameCell.appendChild(name);
          tr.appendChild(nameCell);

          const classCell = el('td', 'vt-c-kind');
          const eventClass = el('select');
          eventClass.dataset.field = 'class';
          eventClass.setAttribute('aria-label', `Class for event ${row.name}`);
          EVENT_CLASSES.forEach((eventClassName) => {
            const option = el('option', '', eventClassName);
            option.value = eventClassName;
            eventClass.appendChild(option);
          });
          eventClass.value = row.eventBlock;
          classCell.appendChild(eventClass);
          tr.appendChild(classCell);

          const typeCell = el('td', 'vt-c-type');
          const type = el('select');
          type.dataset.field = 'type';
          type.setAttribute('aria-label', `Event type for ${row.name}`);
          EVENT_TYPES.forEach((eventType) => {
            const option = el('option', '', eventType);
            option.value = eventType;
            type.appendChild(option);
          });
          type.value = row.eventType;
          typeCell.appendChild(type);
          tr.appendChild(typeCell);

          const commentCell = el('td', 'vt-c-comment');
          const comment = el('input');
          comment.type = 'text';
          comment.spellcheck = false;
          comment.value = row.comment;
          comment.dataset.field = 'comment';
          comment.setAttribute('aria-label', `Comment for event ${row.name}`);
          commentCell.appendChild(comment);
          tr.appendChild(commentCell);

          const action = el('td', 'vt-c-act');
          const remove = el('button', 'vt-del', '×');
          remove.type = 'button';
          remove.dataset.act = 'delete';
          remove.title = `Delete event ${row.name}`;
          remove.setAttribute('aria-label', `Delete event ${row.name}`);
          action.appendChild(remove);
          tr.appendChild(action);
          body.appendChild(tr);
        });
      });
      table.appendChild(body);
    }

    function restoreFocus(focus) {
      if (!focus) return;
      focusRow(focus.blockIndex, focus.name, focus.field, focus.select);
    }

    function render(ast) {
      if (!ast) return;
      panel.classList.remove('stale');
      table.querySelectorAll('input, select, button').forEach((control) => (control.disabled = false));
      const data = tableOf(ast);
      const total = data.reduce((sum, scope) => sum + scope.rows.length, 0);
      if (count) count.textContent = String(total);

      const active = doc.activeElement;
      const keepRow = !ownEdit && active && table.contains(active) ? active.closest('tr[data-event-name]') : null;
      const keep = keepRow
        ? {
            blockIndex: Number(keepRow.dataset.bi),
            name: keepRow.dataset.eventName,
            field: active.dataset && active.dataset.field,
          }
        : null;
      draw(data);
      updateSelectedRows();
      restoreFocus(focusAfter || keep);
      focusAfter = null;
      selection = tableSelectionActive || table.contains(doc.activeElement)
        ? selectionFromTable()
        : selectionFromCaret(ast);
      applySelection(ast);
    }

    function stale() {
      panel.classList.add('stale');
      selection = null;
      view.querySelectorAll('.useevent').forEach((group) => group.classList.remove('useevent'));
      table.querySelectorAll('input, select, button').forEach((control) => (control.disabled = true));
      deleteSelected.disabled = true;
    }

    function commit(res, focus) {
      if (res.error) {
        ed.note(res.error);
        render(ed.tryParse());
        return false;
      }
      ownEdit = true;
      focusAfter = focus || null;
      src.value = res.text;
      ed.programmaticWrite = true;
      ed.update();
      ownEdit = false;
      return res.result;
    }

    function onCell(control) {
      const row = control.closest('tr[data-event-name]');
      if (!row) return;
      const blockIndex = Number(row.dataset.bi);
      const line = Number(row.dataset.line);
      const field = control.dataset.field;
      const value = control.value;
      const res = tryChange(src.value, (ast) => setField(ast, blockIndex, line, field, value));
      commit(res, { blockIndex, name: field === 'name' ? value.trim() : row.dataset.eventName, field });
    }

    table.addEventListener('change', (event) => {
      const control = event.target;
      if (control && control.dataset && control.dataset.field) onCell(control);
    });
    table.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && event.target && event.target.tagName === 'SELECT') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        clearSelection();
        render(ed.tryParse());
        if (table.contains(doc.activeElement) && typeof doc.activeElement.blur === 'function')
          doc.activeElement.blur();
        return;
      }
      const control = event.target;
      if (!control || !control.dataset || !control.dataset.field) return;
      if (event.key === 'Enter') control.blur();
    });
    table.addEventListener('click', (event) => {
      const button = event.target && event.target.closest && event.target.closest('button[data-act]');
      const row = !button && event.target && event.target.closest && event.target.closest('tr[data-select-key]');
      if (row) {
        const key = row.dataset.selectKey;
        tableSelectionActive = true;
        if (event.ctrlKey) {
          if (selectedRows.has(key)) selectedRows.delete(key);
          else selectedRows.add(key);
        } else {
          selectedRows.clear();
          selectedRows.add(key);
        }
        updateSelectedRows();
        setSelection(selectionFromTable());
      }
      if (!button) return;
      if (button.dataset.act === 'add') {
        const blockIndex = Number(button.dataset.bi);
        const direction = button.dataset.direction;
        const res = tryChange(src.value, (ast) => addEvent(ast, blockIndex, direction, '', 'manage'));
        const result = res.result;
        commit(
          res,
          result && result.name
            ? { blockIndex, name: result.name, field: 'name', select: true }
            : null,
        );
      } else if (button.dataset.act === 'delete') {
        const row = button.closest('tr[data-event-name]');
        if (!row) return;
        const res = tryChange(src.value, (ast) =>
          removeEvent(ast, Number(row.dataset.bi), Number(row.dataset.line)),
        );
        commit(res, null);
      }
    });

    deleteSelected.addEventListener('click', () => {
      const refs = Array.from(table.querySelectorAll('tr[data-select-key]'))
        .filter((row) => selectedRows.has(row.dataset.selectKey))
        .map((row) => ({ blockIndex: Number(row.dataset.bi), line: Number(row.dataset.line) }));
      if (!refs.length) return;
      const res = tryChange(src.value, (ast) => removeEvents(ast, refs));
      const changed = commit(res, null);
      if (changed) {
        selectedRows.clear();
        selection = null;
      }
      updateSelectedRows();
      applySelection(ed.tryParse());
    });

    setOpen(opened);
    return { render, stale, open: setOpen, isOpen: () => opened, clearSelection };
  }

  return {
    EVENT_CLASSES,
    EVENT_TYPES,
    blocksOf,
    tableOf,
    usageLines,
    eventAtCaret,
    addEvent,
    setField,
    removeEvent,
    removeEvents,
    tryChange,
    install,
  };
});
