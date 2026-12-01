/*
 * Graphical editor for IEC declaration files (.decl): custom types, STRUCT members,
 * enumerations, aliases/arrays/subranges, and function-block interface summaries.
 * Global variables are edited by the shared variable table.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../../il.js'), require('../../declaration-file.js'));
  else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).declaration = factory(root.IL, iec.declarationFile);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, declarationFile) {
  'use strict';

  /** Resolve a source line to the most specific declaration represented in the graphical view. */
  function locateDeclarationAtLine(ast, line) {
    const n = Number(line);
    if (!ast || !Number.isInteger(n) || n < 1) return null;
    const within = (node) => n >= Number(node.line || 0) && n <= Number(node.endLine || node.line || 0);

    for (let itemIndex = 0; itemIndex < (ast.items || []).length; itemIndex++) {
      const item = ast.items[itemIndex];
      if (item.type === 'VarBlock' && item.kind === 'VAR_GLOBAL') {
        const variableIndex = item.vars.findIndex((v) => within(v));
        if (variableIndex >= 0) return { kind: 'global-variable', itemIndex, variableIndex };
        if (within(item)) return { kind: 'global-block', itemIndex };
      }
      if (item.type === 'StructType') {
        const memberIndex = item.vars.findIndex((v) => within(v));
        if (memberIndex >= 0) return { kind: 'struct-member', itemIndex, memberIndex };
      }
      if (item.type === 'EnumType') {
        const valueIndex = n > Number(item.line || 0)
          ? (item.enumValueLines || []).findIndex((valueLine) => Number(valueLine) === n)
          : -1;
        if (valueIndex >= 0) return { kind: 'enum-value', itemIndex, valueIndex };
        if (n > Number(item.line || 0) && Number(item.enumDefaultLine) === n)
          return { kind: 'enum-default', itemIndex };
      }
      if (item.type === 'FunctionBlockDecl') {
        for (let blockIndex = 0; blockIndex < (item.blocks || []).length; blockIndex++) {
          const block = item.blocks[blockIndex];
          const variableIndex = block.vars.findIndex((v) => within(v));
          if (variableIndex >= 0)
            return { kind: 'function-block-variable', itemIndex, blockIndex, variableIndex };
          if (within(block)) return { kind: 'function-block-section', itemIndex, blockIndex };
        }
      }
      if (within(item)) return { kind: 'type', itemIndex };
    }
    return null;
  }

  /** Resolve a clicked graphical declaration field to the source range it represents. */
  function sourceRangeForTarget(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const selectors = [
      '.decl-enum-value-row',
      '.decl-enum-default',
      '.decl-member-row',
      '.decl-fb-variable',
      '.decl-fb-section',
      'tr.vt-row',
      'tr.vt-scope',
      '.decl-card',
    ];
    for (const selector of selectors) {
      const node = target.closest(selector);
      if (!node || !node.dataset) continue;
      const start = Number(
        node.dataset.declStartLine || node.dataset.sourceLine || node.dataset.sourceStartLine || 0,
      );
      const end = Number(
        node.dataset.declEndLine || node.dataset.sourceEndLine || node.dataset.sourceLine || start,
      );
      if (Number.isInteger(start) && start > 0 && Number.isInteger(end) && end >= start)
        return { start, end };
    }
    return null;
  }

  /** Return the textarea offsets selected by source.select() for an inclusive line range. */
  function sourceOffsetsForRange(text, range) {
    if (
      !range ||
      !Number.isInteger(range.start) ||
      !Number.isInteger(range.end) ||
      range.start < 1 ||
      range.end < range.start
    )
      return null;
    const lines = String(text).split('\n');
    if (range.start > lines.length || range.end > lines.length) return null;
    let start = 0;
    for (let i = 0; i < range.start - 1; i++) start += lines[i].length + 1;
    let end = start;
    for (let i = range.start - 1; i < range.end; i++) {
      end += lines[i].length + (i < range.end - 1 ? 1 : 0);
    }
    return { start, end };
  }

  /** Show the text pane before focusing it when the user has collapsed to Diagram only. */
  function revealTextPane(ed) {
    const textarea = ed && ed.els && ed.els.src;
    const doc = textarea && textarea.ownerDocument;
    if (!doc || !doc.body || !doc.body.classList.contains('editor-layout-diagram-only'))
      return false;
    const win = doc.defaultView;
    const paneLayout = win && win.IEC && win.IEC.paneLayout;
    if (paneLayout && typeof paneLayout.set === 'function') return paneLayout.set('split');
    doc.body.classList.remove('editor-layout-diagram-only');
    Array.from(doc.querySelectorAll('[data-editor-layout]')).forEach((button) => {
      const active = button.getAttribute('data-editor-layout') === 'split';
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return true;
  }

  /** Whether the painted source overlay currently covers exactly this line range. */
  function sourceSelectionMatchesRange(ed, range) {
    const textarea = ed && ed.els && ed.els.src;
    const selected =
      ed && ed.selection && typeof ed.selection.textMarkLines === 'function'
        ? ed.selection.textMarkLines()
        : null;
    if (!textarea || !selected) return false;
    const offsets = sourceOffsetsForRange(textarea.value, range);
    if (!offsets) return false;
    const expected = Array.from(
      { length: range.end - range.start + 1 },
      (_, index) => range.start + index,
    );
    return (
      selected.length === expected.length &&
      selected.every((line, index) => line === expected[index])
    );
  }

  /** Highlight a source range without taking focus away from the graphical field being edited. */
  function selectSourceRange(ed, range, options) {
    const textarea = ed && ed.els && ed.els.src;
    if (!sourceOffsetsForRange(textarea ? textarea.value : '', range)) return false;
    if (!(options && options.preserveDiagramOnly)) revealTextPane(ed);
    if (ed.selection && typeof ed.selection.clearTextMarks === 'function')
      ed.selection.clearTextMarks();
    if (ed.selection && typeof ed.selection.markText === 'function') {
      const offsets = sourceOffsetsForRange(textarea.value, range);
      const lines = [];
      for (let line = range.start; line <= range.end; line++) lines.push(line);
      // Keep a caret, not a native highlighted range, so the overlay is the only app-generated
      // line highlight while the graphical field keeps focus.
      if (typeof textarea.setSelectionRange === 'function')
        textarea.setSelectionRange(offsets.start, offsets.start);
      ed.selection.markText(lines);
      return true;
    }
    // Older integrations without the overlay can still retain the line selection; do not focus
    // the source editor because the graphical control must remain immediately editable.
    if (ed.source && typeof ed.source.select === 'function') {
      ed.source.select(range.start, range.end);
      return true;
    }
    return false;
  }

  /** Keep Diagram only active when the user selects an entry inside a graphical table. */
  function preserveDiagramOnlyForTableTarget(ed, target) {
    const textarea = ed && ed.els && ed.els.src;
    const doc = textarea && textarea.ownerDocument;
    return !!(
      doc && doc.body && doc.body.classList &&
      doc.body.classList.contains('editor-layout-diagram-only') &&
      target && typeof target.closest === 'function' && target.closest('table')
    );
  }

  /** A single pointer click highlights source while allowing the input/select to receive focus. */
  function navigateFromPointer(ed, activeElement, event, target) {
    if (!target || typeof target.closest !== 'function') return false;
    if (target.closest('button, [data-decl-action]')) return false;
    const range = sourceRangeForTarget(target);
    if (!range) return false;
    return selectSourceRange(ed, range, {
      preserveDiagramOnly: preserveDiagramOnlyForTableTarget(ed, target),
    });
  }

  function install(ed) {
    const doc = ed.els.view.ownerDocument;
    const view = ed.els.view;
    const addKind = doc.getElementById('declKind');
    const addName = doc.getElementById('declName');
    const addButton = doc.getElementById('declAddType');
    const el = (tag, cls, text) => {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    function field(tag, cls, value, itemIndex, memberIndex, name, placeholder) {
      const control = el(tag, cls);
      if (tag === 'input') {
        control.type = 'text';
        control.spellcheck = false;
      }
      control.value = value == null ? '' : String(value);
      control.dataset.declField = name;
      control.dataset.itemIndex = String(itemIndex);
      if (memberIndex !== null && memberIndex !== undefined)
        control.dataset.memberIndex = String(memberIndex);
      if (placeholder) control.placeholder = placeholder;
      control.setAttribute('aria-label', name);
      return control;
    }

    function selectField(value, itemIndex, memberIndex, name, options, cls) {
      const control = field('select', cls || 'decl-field', value, itemIndex, memberIndex, name);
      options.forEach((option) => {
        const entry = el('option', '', option.label || option.value);
        entry.value = option.value;
        control.appendChild(entry);
      });
      control.value = value;
      if (control.value !== value) {
        const custom = el('option', '', value);
        custom.value = value;
        control.insertBefore(custom, control.firstChild);
        control.value = value;
      }
      return control;
    }

    function labelledField(label, control, className) {
      const wrapper = el('label', className || 'decl-field-label', label);
      wrapper.appendChild(control);
      return wrapper;
    }

    function numericField(value, itemIndex, memberIndex, name, step) {
      const control = field('input', 'decl-field', value, itemIndex, memberIndex, name);
      control.type = 'number';
      control.step = step || '1';
      return control;
    }

    function typeOptions(ast, includeArray) {
      const values = declarationFile.typeChoices(ast, false).filter((value) => value !== 'array');
      if (includeArray) values.push('array');
      // IEC type names are shown as they are written in the source: lowercase, string and wstring too
      return values.map((value) => ({ value, label: value }));
    }

    function arrayEditor(typeRef, itemIndex, memberIndex, ast, isMember) {
      const spec = declarationFile.describeTypeRef(typeRef);
      const group = el('div', 'decl-type-options decl-array-options');
      group.appendChild(labelledField('Element type', selectField(spec.elementType, itemIndex, memberIndex, isMember ? 'arrayElementType' : 'arrayElementType', typeOptions(ast, false))));
      group.appendChild(labelledField('Lower bound', numericField(spec.lower, itemIndex, memberIndex, 'arrayLower')));
      group.appendChild(labelledField('Upper bound', numericField(spec.upper, itemIndex, memberIndex, 'arrayUpper')));
      return group;
    }

    function memberTypeEditor(member, itemIndex, memberIndex, ast) {
      const spec = declarationFile.describeTypeRef(member.typeRef);
      const selected = spec.kind === 'array' ? 'array' : spec.kind === 'string' ? spec.type : spec.type;
      const group = el('div', 'decl-member-type-editor');
      group.appendChild(selectField(selected, itemIndex, memberIndex, 'memberType', typeOptions(ast, true)));
      if (spec.kind === 'string') {
        const size = numericField(spec.size, itemIndex, memberIndex, 'stringSize');
        size.min = '1';
        // The length box sits right beside the type pull-down and shares its row:
        //   label | string | 40
        size.placeholder = 'max';
        size.classList.add('decl-compact-field');
        size.title = 'Maximum length (blank = target default)';
        size.setAttribute('aria-label', 'Maximum string length (blank = target default)');
        group.classList.add('decl-member-type-editor--inline');
        group.appendChild(size);
      } else if (spec.kind === 'array') {
        // Everything shares the type pull-down's row, like the string length:
        //   label | array | <lower bound> | <upper bound> | <element type>
        const lower = numericField(spec.lower, itemIndex, memberIndex, 'arrayLower');
        lower.placeholder = 'low';
        lower.title = 'Lower bound';
        lower.setAttribute('aria-label', 'Array lower bound');
        const upper = numericField(spec.upper, itemIndex, memberIndex, 'arrayUpper');
        upper.placeholder = 'high';
        upper.title = 'Upper bound';
        upper.setAttribute('aria-label', 'Array upper bound');
        const element = selectField(spec.elementType, itemIndex, memberIndex, 'arrayElementType', typeOptions(ast, false));
        element.title = 'Element type';
        element.setAttribute('aria-label', 'Array element type');
        [lower, upper].forEach((c) => c.classList.add('decl-compact-field'));
        group.classList.add('decl-member-type-editor--array');
        group.appendChild(lower);
        group.appendChild(upper);
        group.appendChild(element);
      }
      return group;
    }

    function action(label, actionName, itemIndex, memberIndex) {
      const isDelete = actionName === 'remove-type';
      const button = el('button', isDelete ? 'decl-action decl-trash' : 'decl-action', isDelete ? '\u{1F5D1}' : label);
      if (isDelete) {
        button.title = label;
        button.setAttribute('aria-label', label);
      }
      button.type = 'button';
      button.dataset.declAction = actionName;
      if (itemIndex !== undefined) button.dataset.itemIndex = String(itemIndex);
      if (memberIndex !== undefined) button.dataset.memberIndex = String(memberIndex);
      return button;
    }

    function selectSource(node) {
      const first = Math.max(1, Number(node.line) || 1);
      const last = Math.max(first, Number(node.endLine) || first);
      try {
        ed.els.src.focus({ preventScroll: true });
      } catch (_) {
        ed.els.src.focus();
      }
      if (ed.source && typeof ed.source.select === 'function') {
        ed.source.select(first, last);
      } else {
        const lines = [];
        for (let line = first; line <= last; line++) lines.push(line);
        const offsets = sourceOffsetsForRange(ed.els.src.value, { start: first, end: last });
        if (offsets) ed.els.src.setSelectionRange(offsets.start, offsets.start);
        if (ed.selection && typeof ed.selection.markText === 'function') ed.selection.markText(lines);
      }
      selectLine(first, false);
    }

    function commit(fn) {
      const result = declarationFile.tryChange(ed.els.src.value, IL, fn);
      if (result.error) {
        ed.note(result.error);
        return false;
      }
      ed.els.src.value = result.text;
      ed.programmaticWrite = true;
      ed.update();
      return result.result;
    }

    function makeStructCard(node, itemIndex, ast) {
      const card = el('article', 'decl-card decl-struct-card');
      card.dataset.declItemIndex = String(itemIndex);
      card.dataset.declStartLine = String(node.line || 0);
      card.dataset.declEndLine = String(node.endLine || node.line || 0);
      const head = el('div', 'decl-card-head');
      const title = el('div', 'decl-card-title');
      title.appendChild(el('span', 'decl-kind', 'STRUCT'));
      title.appendChild(field('input', 'decl-type-name', node.name, itemIndex, null, 'name'));
      head.appendChild(title);
      head.appendChild(action('Delete type', 'remove-type', itemIndex));
      card.appendChild(head);

      const table = el('table', 'decl-member-table');
      const thead = el('thead');
      const header = el('tr');
      ['Member', 'Type', 'Initial value', ''].forEach((label) => header.appendChild(el('th', '', label)));
      thead.appendChild(header);
      table.appendChild(thead);
      const body = el('tbody');
      if (!node.vars.length) {
        const empty = el('tr', 'decl-empty-row');
        const cell = el('td', '', 'This structure has no members yet.');
        cell.colSpan = 4;
        empty.appendChild(cell);
        body.appendChild(empty);
      }
      node.vars.forEach((member, memberIndex) => {
        const row = el('tr', 'decl-member-row');
        row.dataset.declMemberIndex = String(memberIndex);
        row.dataset.declStartLine = String(member.line || 0);
        row.dataset.declEndLine = String(member.endLine || member.line || 0);
        const nameCell = el('td');
        nameCell.appendChild(field('input', 'decl-field', member.name, itemIndex, memberIndex, 'name'));
        row.appendChild(nameCell);
        const typeCell = el('td');
        typeCell.appendChild(memberTypeEditor(member, itemIndex, memberIndex, ast));
        row.appendChild(typeCell);
        const initCell = el('td');
        initCell.appendChild(field('input', 'decl-field', member.init, itemIndex, memberIndex, 'init', 'optional'));
        row.appendChild(initCell);
        const actions = el('td', 'decl-member-actions');
        actions.appendChild(action('×', 'remove-member', itemIndex, memberIndex));
        row.appendChild(actions);
        body.appendChild(row);
      });
      table.appendChild(body);
      card.appendChild(table);
      const footer = el('div', 'decl-card-footer');
      footer.appendChild(action('+ Add member', 'add-member', itemIndex));
      footer.appendChild(el('span', 'decl-card-hint', `${node.vars.length} ${node.vars.length === 1 ? 'member' : 'members'}`));
      card.appendChild(footer);
      return card;
    }

    function makeEnumCard(node, itemIndex) {
      const card = el('article', 'decl-card');
      card.dataset.declItemIndex = String(itemIndex);
      card.dataset.declStartLine = String(node.line || 0);
      card.dataset.declEndLine = String(node.endLine || node.line || 0);
      const head = el('div', 'decl-card-head');
      const title = el('div', 'decl-card-title');
      title.appendChild(el('span', 'decl-kind', 'ENUM'));
      title.appendChild(field('input', 'decl-type-name', node.name, itemIndex, null, 'name'));
      head.appendChild(title);
      head.appendChild(action('Delete type', 'remove-type', itemIndex));
      card.appendChild(head);
      const values = el('div', 'decl-enum-values');
      node.values.forEach((value, valueIndex) => {
        const row = el('div', 'decl-enum-value-row');
        const valueLine = node.enumValueLines && node.enumValueLines[valueIndex];
        if (valueLine) {
          row.dataset.declStartLine = String(valueLine);
          row.dataset.declEndLine = String(valueLine);
        }
        row.appendChild(field('input', 'decl-field', value, itemIndex, valueIndex, 'enumValue'));
        row.appendChild(action('×', 'remove-enum-value', itemIndex, valueIndex));
        values.appendChild(row);
      });
      const footer = el('div', 'decl-card-footer');
      footer.appendChild(action('+ Add value', 'add-enum-value', itemIndex));
      footer.appendChild(el('span', 'decl-card-hint', `${node.values.length} ${node.values.length === 1 ? 'value' : 'values'}`));
      card.appendChild(values);
      card.appendChild(footer);
      const initial = labelledField('Default value', selectField(node.init || '', itemIndex, null, 'init', [{ value: '', label: 'No default' }].concat(node.values.map((value) => ({ value })))));
      initial.classList.add('decl-enum-default');
      if (node.enumDefaultLine) {
        initial.dataset.declStartLine = String(node.enumDefaultLine);
        initial.dataset.declEndLine = String(node.enumDefaultLine);
      }
      card.appendChild(initial);
      return card;
    }

    function makeDerivedCard(node, itemIndex, ast) {
      const card = el('article', 'decl-card');
      card.dataset.declItemIndex = String(itemIndex);
      card.dataset.declStartLine = String(node.line || 0);
      card.dataset.declEndLine = String(node.endLine || node.line || 0);
      const head = el('div', 'decl-card-head');
      const title = el('div', 'decl-card-title');
      const kind = node.kind === 'array' ? 'ARRAY' : node.kind === 'subrange' ? 'SUBRANGE' : 'ALIAS';
      title.appendChild(el('span', 'decl-kind', kind));
      title.appendChild(field('input', 'decl-type-name', node.name, itemIndex, null, 'name'));
      head.appendChild(title);
      head.appendChild(action('Delete type', 'remove-type', itemIndex));
      card.appendChild(head);
      const spec = declarationFile.describeTypeRef(node.typeRef);
      const grid = el('div', 'decl-derived-editor');
      if (node.kind === 'array' || spec.kind === 'array') {
        grid.appendChild(arrayEditor(node.typeRef, itemIndex, null, ast, false));
      } else if (node.kind === 'subrange' || spec.kind === 'subrange') {
        const fields = el('div', 'decl-type-options decl-subrange-options');
        fields.appendChild(labelledField('Numeric type', selectField(spec.type, itemIndex, null, 'subrangeType', declarationFile.NUMERIC_TYPES.map((value) => ({ value })) )));
        fields.appendChild(labelledField('Lower bound', numericField(spec.lower, itemIndex, null, 'subrangeLower', 'any')));
        fields.appendChild(labelledField('Upper bound', numericField(spec.upper, itemIndex, null, 'subrangeUpper', 'any')));
        grid.appendChild(fields);
      } else {
        grid.appendChild(labelledField('Base type', selectField(spec.type, itemIndex, null, 'aliasType', typeOptions(ast, false))));
      }
      grid.appendChild(labelledField('Default value', field('input', 'decl-field', node.init || '', itemIndex, null, 'init', 'optional')));
      card.appendChild(grid);
      return card;
    }

    function makeFunctionBlockCard(node, itemIndex) {
      const card = el('article', 'decl-card decl-fb-card');
      card.dataset.declItemIndex = String(itemIndex);
      card.dataset.declStartLine = String(node.line || 0);
      card.dataset.declEndLine = String(node.endLine || node.line || 0);
      const head = el('div', 'decl-card-head');
      const title = el('div', 'decl-card-title');
      title.appendChild(el('span', 'decl-kind', 'FUNCTION_BLOCK'));
      title.appendChild(el('strong', 'decl-fb-name', node.name));
      head.appendChild(title);
      card.appendChild(head);
      const list = el('div', 'decl-fb-sections');
      node.blocks.forEach((section, blockIndex) => {
        const group = el('div', 'decl-fb-section');
        group.dataset.declBlockIndex = String(blockIndex);
        group.dataset.declStartLine = String(section.line || 0);
        group.dataset.declEndLine = String(section.endLine || section.line || 0);
        group.appendChild(el('strong', '', section.kind));
        if (section.vars.length) {
          section.vars.forEach((variable) => {
            const entry = el('span', 'decl-fb-variable', `${variable.name} : ${variable.typeRef}`);
            entry.dataset.declStartLine = String(variable.line || 0);
            entry.dataset.declEndLine = String(variable.endLine || variable.line || 0);
            group.appendChild(entry);
          });
        } else group.appendChild(el('span', '', 'No declarations'));
        list.appendChild(group);
      });
      card.appendChild(list);
      card.appendChild(el('p', 'decl-card-hint', 'Function-block interface declarations are shown here; edit these in the source editor.'));
      return card;
    }

    function render(ast) {
      view.classList.add('declaration-view');
      view.textContent = '';
      const root = el('section', 'decl-editor');
      const heading = el('div', 'decl-page-heading');
      const title = el('div');
      title.appendChild(el('h2', '', 'Declaration File'));
      title.appendChild(el('p', '', 'Define reusable data types and global variables for the project.'));
      heading.appendChild(title);
      const totals = declarationFile.counts(ast);
      heading.appendChild(el('span', 'decl-summary', `${totals.types} ${totals.types === 1 ? 'type' : 'types'} · ${totals.globalVariables} global ${totals.globalVariables === 1 ? 'variable' : 'variables'}`));
      root.appendChild(heading);

      const dataTypes = el('div', 'decl-section-heading');
      dataTypes.appendChild(el('h3', '', 'Data types'));
      dataTypes.appendChild(el('span', '', 'Structures, enumerations, aliases, arrays and subranges'));
      root.appendChild(dataTypes);

      const cards = el('div', 'decl-card-grid');
      const types = declarationFile.typeItems(ast);
      if (!types.length) {
        const empty = el('div', 'decl-empty');
        empty.appendChild(el('strong', '', 'No custom data types yet'));
        empty.appendChild(el('p', '', 'Use the Add type controls above to create a STRUCT, enumeration, alias, array or subrange.'));
        cards.appendChild(empty);
      }
      types.forEach(({ node, index }) => {
        if (node.type === 'StructType') cards.appendChild(makeStructCard(node, index, ast));
        else if (node.type === 'EnumType') cards.appendChild(makeEnumCard(node, index));
        else if (node.type === 'DerivedType') cards.appendChild(makeDerivedCard(node, index, ast));
        else if (node.type === 'FunctionBlockDecl') cards.appendChild(makeFunctionBlockCard(node, index));
      });
      root.appendChild(cards);

      const note = el('div', 'decl-guidance');
      note.appendChild(el('strong', '', 'Global variables'));
      note.appendChild(el('span', '', 'Use the Variables table above. In declaration files, new entries are created as VAR_GLOBAL.'));
      root.appendChild(note);
      view.appendChild(root);
    }

    function clearSourceSelection() {
      view.querySelectorAll('.decl-source-selected, .decl-line-selected').forEach((node) => {
        node.classList.remove('decl-source-selected', 'decl-line-selected');
      });
      const table = doc.getElementById('vartable');
      if (table) table.querySelectorAll('.decl-source-selected, .decl-line-selected').forEach((node) => {
        node.classList.remove('decl-source-selected', 'decl-line-selected');
      });
    }

    function revealTarget(target, container) {
      const pane = container || view;
      if (!target || !pane || !pane.getBoundingClientRect) return;
      const viewport = pane.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const topEdge = viewport.top + (pane.clientTop || 0);
      const leftEdge = viewport.left + (pane.clientLeft || 0);
      let top = pane.scrollTop;
      let left = pane.scrollLeft;
      if (rect.top < topEdge) top += rect.top - topEdge;
      else if (rect.bottom > topEdge + pane.clientHeight) top += rect.bottom - topEdge - pane.clientHeight;
      if (rect.left < leftEdge) left += rect.left - leftEdge;
      else if (rect.right > leftEdge + pane.clientWidth) left += rect.right - leftEdge - pane.clientWidth;
      if (top !== pane.scrollTop || left !== pane.scrollLeft) {
        if (typeof pane.scrollTo === 'function') {
          try { pane.scrollTo({ top: Math.max(0, top), left: Math.max(0, left), behavior: 'smooth' }); }
          catch (_) { pane.scrollTop = Math.max(0, top); pane.scrollLeft = Math.max(0, left); }
        } else { pane.scrollTop = Math.max(0, top); pane.scrollLeft = Math.max(0, left); }
      }
    }

    /** Highlights the declaration card or row that owns a source line. */
    function selectLine(line, scroll) {
      clearSourceSelection();
      const location = locateDeclarationAtLine(ed.tryParse(), line);
      if (!location) return false;
      let target = null;
      if (location.kind === 'global-variable' || location.kind === 'global-block') {
        const table = doc.getElementById('vartable');
        if (table) {
          if (ed.vars && !ed.vars.isOpen()) ed.vars.open(true);
          target = location.kind === 'global-variable'
            ? table.querySelector(`tr.vt-row[data-source-line="${Number(line)}"]`)
            : table.querySelector(`tr.vt-scope[data-source-start-line]`);
          if (target) target.classList.add('decl-source-selected');
        }
      } else {
        const card = view.querySelector(`.decl-card[data-decl-item-index="${location.itemIndex}"]`);
        if (!card) return false;
        card.classList.add('decl-source-selected');
        target = card;
        if (location.kind === 'enum-value') {
          const row = card.querySelectorAll('.decl-enum-value-row')[location.valueIndex];
          if (row) { row.classList.add('decl-line-selected'); target = row; }
        } else if (location.kind === 'enum-default') {
          const field = card.querySelector('.decl-enum-default');
          if (field) { field.classList.add('decl-line-selected'); target = field; }
        } else if (location.kind === 'struct-member') {
          const row = card.querySelector(`.decl-member-row[data-decl-member-index="${location.memberIndex}"]`);
          if (row) { row.classList.add('decl-line-selected'); target = row; }
        } else if (location.kind === 'function-block-variable') {
          const section = card.querySelector(`.decl-fb-section[data-decl-block-index="${location.blockIndex}"]`);
          const entry = section && Array.from(section.querySelectorAll('.decl-fb-variable')).find((node) =>
            Number(node.dataset.declStartLine) <= Number(line) && Number(node.dataset.declEndLine) >= Number(line));
          if (entry) { entry.classList.add('decl-line-selected'); target = entry; }
          else if (section) target = section;
        } else if (location.kind === 'function-block-section') {
          const section = card.querySelector(`.decl-fb-section[data-decl-block-index="${location.blockIndex}"]`);
          if (section) { section.classList.add('decl-line-selected'); target = section; }
        }
      }
      if (target && scroll) {
        if (location.kind === 'global-variable' || location.kind === 'global-block')
          revealTarget(target, doc.getElementById('vtPanel'));
        else revealTarget(target);
      }
      return !!target;
    }

    /** Synchronize the source range without changing focus (used by keyboard focus-in). */
    function selectGraphicalTarget(target) {
      const range = sourceRangeForTarget(target);
      if (!range || !selectSourceRange(ed, range, {
        preserveDiagramOnly: preserveDiagramOnlyForTableTarget(ed, target),
      })) return false;
      selectLine(range.start, false);
      return true;
    }

    function onAddType() {
      const kind = addKind && addKind.value;
      const name = addName && addName.value.trim();
      if (!name) {
        ed.note('Enter a name for the new type.');
        if (addName) addName.focus();
        return;
      }
      const result = commit((ast) => declarationFile.addType(ast, kind, name));
      if (result && addName) addName.value = '';
    }
    if (addButton) addButton.addEventListener('click', onAddType);
    if (addName) addName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') onAddType();
    });

    view.addEventListener('change', (event) => {
      const control = event.target;
      if (!control || !control.dataset || !control.dataset.declField) return;
      const itemIndex = Number(control.dataset.itemIndex);
      const memberIndex = control.dataset.memberIndex === undefined ? null : Number(control.dataset.memberIndex);
      const fieldName = control.dataset.declField;
      const value = control.value;
      commit((ast) => {
        if (fieldName === 'enumValue') return declarationFile.updateEnumValue(ast, itemIndex, memberIndex, value);
        return memberIndex === null
          ? declarationFile.updateType(ast, itemIndex, fieldName, value)
          : declarationFile.updateStructMember(ast, itemIndex, memberIndex, fieldName, value);
      });
    });

    // A pointer selection paints a source-line overlay but leaves focus on the graphical control,
    // so every field is editable on the first click. Focus-in also selects the corresponding
    // graphical row/card, keeping both views synchronized while the field is being edited.
    view.addEventListener('pointerdown', (event) =>
      navigateFromPointer(ed, doc.activeElement, event, event.target),
    );
    view.addEventListener('focusin', (event) => {
      const control = event.target.closest && event.target.closest('[data-decl-field]');
      if (control) selectGraphicalTarget(control);
    });
    view.addEventListener('click', (event) => {
      if (event.target.closest && event.target.closest('button, [data-decl-action]')) return;
      selectGraphicalTarget(event.target);
    });

    // Global variables are rendered in the shared Variables table above the declaration cards.
    // Both the row surface and editable cells select their source line without adding a
    // preliminary click; editable cells retain focus immediately.
    const variableTable = doc.getElementById('vartable');
    if (variableTable) {
      const selectVariable = (event) => {
        if (event.target.closest && event.target.closest('button')) return;
        selectGraphicalTarget(event.target);
      };
      variableTable.addEventListener('pointerdown', (event) =>
        navigateFromPointer(ed, doc.activeElement, event, event.target),
      );
      variableTable.addEventListener('focusin', selectVariable);
      variableTable.addEventListener('click', selectVariable);
    }

    view.addEventListener('click', (event) => {
      const button = event.target.closest && event.target.closest('button[data-decl-action]');
      if (!button) return;
      const actionName = button.dataset.declAction;
      const itemIndex = Number(button.dataset.itemIndex);
      const memberIndex = button.dataset.memberIndex === undefined ? null : Number(button.dataset.memberIndex);
      if (actionName === 'select') {
        const ast = ed.tryParse();
        const node = ast && ast.items[itemIndex];
        if (node) selectSource(node);
      } else if (actionName === 'remove-type') {
        commit((ast) => declarationFile.removeType(ast, itemIndex));
      } else if (actionName === 'add-member') {
        commit((ast) => declarationFile.addStructMember(ast, itemIndex));
      } else if (actionName === 'remove-member') {
        commit((ast) => declarationFile.removeStructMember(ast, itemIndex, memberIndex));
      } else if (actionName === 'add-enum-value') {
        commit((ast) => declarationFile.addEnumValue(ast, itemIndex));
      } else if (actionName === 'remove-enum-value') {
        commit((ast) => declarationFile.removeEnumValue(ast, itemIndex, memberIndex));
      }
    });

    function stale() {
      view.classList.add('declaration-stale');
      view.querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
    }

    return {
      update(ast) {
        const error = declarationFile.validate(ast);
        if (error) {
          stale();
          return { error };
        }
        view.classList.remove('declaration-stale');
        render(ast);
        return { counts: declarationFile.counts(ast) };
      },
      stale,
      render,
      selectLine,
      clearSourceSelection,
    };
  }

  return {
    install,
    locateDeclarationAtLine,
    sourceRangeForTarget,
    sourceOffsetsForRange,
    revealTextPane,
    sourceSelectionMatchesRange,
    selectSourceRange,
    navigateFromPointer,
  };
});
