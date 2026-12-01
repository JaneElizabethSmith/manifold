/*
 * Edit source comments from their graphical representation.
 *
 * The diagram is a projection of the source, so this command edits the comment entry on its
 * owning AST node and then runs the normal print/update loop. It never changes SVG text alone.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../il.js'));
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).comments = factory(root.IL);
  }
})(typeof self !== 'undefined' ? self : this, function (IL) {
  'use strict';

  const isObject = (value) => value !== null && typeof value === 'object';

  /** Find an AST node by its source line and return its path from the program root. */
  function pathToLine(root, line, slot) {
    const seen = new Set();
    function visit(value, path) {
      if (!isObject(value) || seen.has(value)) return null;
      seen.add(value);
      if (
        !Array.isArray(value) &&
        value.line === line &&
        Object.prototype.hasOwnProperty.call(value, slot)
      ) return { node: value, path };
      const keys = Array.isArray(value) ? value.map((_, index) => index) : Object.keys(value);
      for (const key of keys) {
        const found = visit(value[key], path.concat(key));
        if (found) return found;
      }
      return null;
    }
    return visit(root, []);
  }

  function atPath(root, path) {
    return path.reduce((value, key) => (value == null ? value : value[key]), root);
  }

  function blockCommentText(value) {
    const text = String(value);
    const start = text.indexOf('(*');
    const end = text.lastIndexOf('*)');
    return start >= 0 && end >= start + 2 ? text : `(*${text}*)`;
  }

  function commentPromptValue(comment) {
    if (comment && comment.kind === 'block') {
      const text = comment.text;
      const start = text.indexOf('(*');
      const end = text.lastIndexOf('*)');
      return start >= 0 && end >= start + 2 ? text.slice(start + 2, end) : text;
    }
    return String(comment == null ? '' : comment);
  }

  /**
   * Changes one rendered comment entry. An empty value removes that comment. Block-comment
   * delimiters are retained (or added) so the graphical edit cannot accidentally turn one into
   * malformed IL syntax.
   */
  function setComment(ast, line, slot, index, value) {
    if (!['leading', 'trailing', 'dangling'].includes(slot)) return false;
    const located = pathToLine(ast, Number(line), slot);
    if (!located) return false;
    const node = located.node;
    // Only a truly empty editor removes the comment; whitespace can be intentional content.
    const isEmpty = value == null || String(value) === '';

    if (slot === 'trailing') {
      if (index !== 0) return false;
      if (isEmpty) delete node.trailing;
      else node.trailing = String(value).replace(/^\s*\/\/\s?/, '');
      return true;
    }

    const comments = node[slot];
    if (!Array.isArray(comments) || !Number.isInteger(Number(index))) return false;
    const at = Number(index);
    if (at < 0 || at >= comments.length) return false;
    const old = comments[at];
    if (isEmpty) {
      comments.splice(at, 1);
      if (!comments.length) delete node[slot];
    } else if (old && old.kind === 'block') {
      old.text = blockCommentText(value);
    } else {
      comments[at] = String(value).replace(/^\s*\/\/\s?/, '');
    }
    return true;
  }

  /** Apply a changed comment to source and redraw while keeping the owning block selected. */
  function commitComment(ed, ast, line, slot, index, located, value) {
    if (!setComment(ast, line, slot, index, value)) return false;
    let printed;
    let reparsed;
    try {
      printed = IL.print(ast);
      reparsed = IL.parse(printed);
    } catch (error) {
      ed.note(error.message);
      return false;
    }

    // The source line may move when a comment is added or removed. Reuse the AST path to
    // preserve the selection on the owning block after the document has been reprinted.
    const updatedOwner = atPath(reparsed, located.path);
    if (ed.sel) {
      ed.sel.line = updatedOwner && updatedOwner.line ? updatedOwner.line : 0;
      ed.sel.rung = 0;
      ed.sel.from = ed.sel.to = 0;
      ed.sel.pin = null;
      ed.sel.output = null;
      ed.sel.input = null;
    }
    ed.els.src.value = printed;
    ed.programmaticWrite = true;
    ed.update();
    return true;
  }

  /**
   * Open an in-place editor over the rendered comment. The edit is committed to the AST/source
   * (not just SVG text) when the user presses Save or Ctrl+Enter. Empty content removes the comment.
   */
  function openEditor(ed, details, target) {
    if (!ed || !details || !target || typeof target.getBoundingClientRect !== 'function') return false;
    const ast = ed.tryParse();
    if (!ast) {
      ed.note('Fix the source before editing a comment');
      return false;
    }
    const line = Number(details.ownerLine);
    const slot = String(details.slot || '');
    const index = Number(details.index);
    const located = pathToLine(ast, line, slot);
    if (!located) return false;
    const comment = slot === 'trailing' ? located.node.trailing : located.node[slot][index];
    if (comment === undefined) return false;

    const doc = ed.els && ed.els.src && ed.els.src.ownerDocument;
    const host = ed.els && ed.els.view && ed.els.view.parentNode;
    if (!doc || typeof doc.createElement !== 'function' || !host || typeof host.appendChild !== 'function')
      return false;

    if (ed.commentEditor && typeof ed.commentEditor.close === 'function') ed.commentEditor.close();

    const isBlock = !!(comment && comment.kind === 'block');
    const panel = doc.createElement('div');
    panel.className = 'diagram-comment-editor';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Edit diagram comment');

    const heading = doc.createElement('div');
    heading.className = 'diagram-comment-editor-title';
    heading.textContent = isBlock ? 'Edit block comment' : 'Edit line comment';

    const field = doc.createElement(isBlock ? 'textarea' : 'input');
    field.className = 'diagram-comment-editor-input';
    field.setAttribute('aria-label', isBlock ? 'Block comment contents' : 'Line comment contents');
    if (isBlock) field.rows = 4;
    else field.type = 'text';
    field.value = commentPromptValue(comment);

    const hint = doc.createElement('div');
    hint.className = 'diagram-comment-editor-hint';
    hint.textContent = isBlock
      ? 'Ctrl+Enter to save · Ctrl+Z to undo · Escape to cancel · Empty removes the comment'
      : 'Enter to save · Ctrl+Z to undo · Escape to cancel · Empty removes the comment';

    const actions = doc.createElement('div');
    actions.className = 'diagram-comment-editor-actions';
    const save = doc.createElement('button');
    save.type = 'button';
    save.textContent = 'Save';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    actions.appendChild(save);
    actions.appendChild(cancel);

    panel.appendChild(heading);
    panel.appendChild(field);
    panel.appendChild(hint);
    panel.appendChild(actions);

    const anchor = target.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect ? host.getBoundingClientRect() : { left: 0, top: 0 };
    const hostWidth = host.clientWidth || hostRect.width || 520;
    const hostHeight = host.clientHeight || hostRect.height || 400;
    const width = Math.min(520, Math.max(220, hostWidth - 16));
    const height = Math.min(isBlock ? 220 : 170, Math.max(150, hostHeight - 16));
    const rawLeft = anchor.left - hostRect.left;
    const left = Math.max(8, Math.min(rawLeft, Math.max(8, hostWidth - width - 8)));
    const below = anchor.bottom - hostRect.top + 6;
    const above = anchor.top - hostRect.top - height - 6;
    const preferredTop = below + height <= hostHeight - 8 ? below : above;
    const top = Math.max(8, Math.min(preferredTop, Math.max(8, hostHeight - height - 8)));
    panel.style.position = 'absolute';
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${width}px`;
    panel.style.height = `${height}px`;
    panel.style.zIndex = '20';

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      if (ed.commentEditor && ed.commentEditor.panel === panel) ed.commentEditor = null;
    };
    const commit = () => {
      if (closed) return false;
      if (!commitComment(ed, ast, line, slot, index, located, field.value)) return false;
      close();
      return true;
    };

    // Keep an independent undo stack for the popup draft. The browser's native text-field
    // undo is not consistent across the input/textarea variants, and our Tab handler edits
    // `.value` directly, outside the browser's native editing history.
    const undoStack = [];
    const redoStack = [];
    const captureFieldState = () => {
      const value = String(field.value == null ? '' : field.value);
      const start = Number.isInteger(field.selectionStart) ? field.selectionStart : value.length;
      const end = Number.isInteger(field.selectionEnd) ? field.selectionEnd : start;
      return { value, start, end };
    };
    let lastFieldState = null;
    const rememberFieldChange = (before) => {
      const next = captureFieldState();
      if (before && next.value !== before.value) {
        undoStack.push(before);
        if (undoStack.length > 100) undoStack.shift();
        redoStack.length = 0;
      }
      lastFieldState = next;
    };
    const restoreFieldState = (state) => {
      field.value = state.value;
      if (typeof field.setSelectionRange === 'function')
        field.setSelectionRange(state.start, state.end);
      lastFieldState = captureFieldState();
    };
    const moveFieldHistory = (undo) => {
      const from = undo ? undoStack : redoStack;
      const to = undo ? redoStack : undoStack;
      if (!from.length) return false;
      to.push(captureFieldState());
      restoreFieldState(from.pop());
      return true;
    };

    save.addEventListener('click', commit);
    cancel.addEventListener('click', close);
    field.addEventListener('input', () => {
      rememberFieldChange(lastFieldState);
    });
    field.addEventListener('keydown', (event) => {
      const key = String(event.key || '').toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault();
        moveFieldHistory(key === 'z' && !event.shiftKey);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const before = lastFieldState || captureFieldState();
        const value = String(field.value == null ? '' : field.value);
        const start = Number.isInteger(field.selectionStart) ? field.selectionStart : value.length;
        const end = Number.isInteger(field.selectionEnd) ? field.selectionEnd : start;
        field.value = value.slice(0, start) + '\t' + value.slice(end);
        const caret = start + 1;
        if (typeof field.setSelectionRange === 'function') field.setSelectionRange(caret, caret);
        rememberFieldChange(before);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'Enter' && (!isBlock || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commit();
      }
      event.stopPropagation();
    });
    panel.addEventListener('pointerdown', (event) => event.stopPropagation());
    panel.addEventListener('click', (event) => event.stopPropagation());
    host.appendChild(panel);
    ed.commentEditor = { panel, field, close, save: commit };
    if (typeof field.focus === 'function') field.focus();
    if (typeof field.setSelectionRange === 'function') {
      const end = String(field.value).length;
      field.setSelectionRange(end, end);
    }
    // Start the draft history after the initial caret is positioned at the end.
    lastFieldState = captureFieldState();
    return ed.commentEditor;
  }

  /** Legacy prompt entry point retained for callers that do not have a graphical anchor. */
  function edit(ed, details) {
    if (!ed || !details) return false;
    const ast = ed.tryParse();
    if (!ast) {
      ed.note('Fix the source before editing a comment');
      return false;
    }
    const line = Number(details.ownerLine);
    const slot = String(details.slot || '');
    const index = Number(details.index);
    const located = pathToLine(ast, line, slot);
    if (!located) return false;
    const comment = slot === 'trailing' ? located.node.trailing : located.node[slot][index];
    if (comment === undefined) return false;

    const view = ed.els && ed.els.src && ed.els.src.ownerDocument;
    const win = view && view.defaultView;
    if (!win || typeof win.prompt !== 'function') return false;
    const isBlock = !!(comment && comment.kind === 'block');
    const value = win.prompt(
      isBlock ? 'Edit block comment contents:' : 'Edit line comment (without //):',
      commentPromptValue(comment),
    );
    if (value === null) return false;
    return commitComment(ed, ast, line, slot, index, located, value);
  }

  return { pathToLine, setComment, commentPromptValue, edit, openEditor };
});
