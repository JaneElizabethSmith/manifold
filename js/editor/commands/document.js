/*
 * Whole-document controls: typing in the text, format, undo/redo, and the
 * show/hide actions toggle.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../../il.js'), require('../../program-file.js'));
  else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).document = factory(root.IL, iec.programFile);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, programFile) {
  'use strict';

  /** Returns the leading tabs/spaces on the line containing `position`. */
  function indentationAt(text, position) {
    const value = String(text == null ? '' : text);
    const offset = Math.max(0, Math.min(value.length, Number(position) || 0));
    const lineStart = value.lastIndexOf('\n', offset - 1) + 1;
    const lineEndIndex = value.indexOf('\n', lineStart);
    const lineEnd = lineEndIndex < 0 ? value.length : lineEndIndex;
    const line = value.slice(lineStart, lineEnd);
    return /^[\t ]*/.exec(line)[0];
  }

  /** Inserts a newline and repeats the current line's indentation. */
  function insertIndentedNewline(textarea) {
    const value = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const replacement = '\n' + indentationAt(value, start);
    const doc = textarea.ownerDocument;

    // Use the browser editing command when available so the insertion joins native undo.
    let inserted = false;
    try {
      textarea.setSelectionRange(start, end);
      inserted =
        typeof doc.execCommand === 'function' &&
        doc.execCommand('insertText', false, replacement);
    } catch (error) {
      inserted = false;
    }
    if (inserted) return;

    // Fallback for browsers without execCommand. The editor's input listeners still run.
    textarea.value = value.slice(0, start) + replacement + value.slice(end);
    const caret = start + replacement.length;
    textarea.setSelectionRange(caret, caret);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const INDENT = '\t';

  /** Removes one indent level (a tab, or up to four spaces) from the start of `line`. */
  function outdentLine(line) {
    if (line.charAt(0) === '\t') return line.slice(1);
    const m = /^ {1,4}/.exec(line);
    return m ? line.slice(m[0].length) : line;
  }

  /**
   * The text change for Tab (`outdent` false) or Shift+Tab (`outdent` true).
   * Returns { from, to, text, start, end }: replace value[from, to) by `text`, then select [start, end).
   * A caret or a selection inside one line: Tab inserts an indent at the caret (replacing the
   * selection); a selection over several lines indents or outdents every line it touches.
   */
  function indentEdit(value, selStart, selEnd, outdent) {
    const text = String(value == null ? '' : value);
    const start = Math.max(0, Math.min(text.length, selStart));
    const end = Math.max(start, Math.min(text.length, selEnd));
    const multiline = text.slice(start, end).indexOf('\n') >= 0;

    if (!outdent && !multiline) {
      return { from: start, to: end, text: INDENT, start: start + INDENT.length, end: start + INDENT.length };
    }

    // Lines touched by the selection; a selection ending at the start of a line leaves that line alone.
    const from = text.lastIndexOf('\n', start - 1) + 1;
    const lastChar = end > start && text.charAt(end - 1) === '\n' ? end - 1 : end;
    const toIndex = text.indexOf('\n', lastChar);
    const to = toIndex < 0 ? text.length : toIndex;
    const lines = text.slice(from, to).split('\n');
    const changed = lines.map((line) => (outdent ? outdentLine(line) : line.length ? INDENT + line : line));
    const result = changed.join('\n');

    // Keep the selection on the same text: the first line's change moves the start only up to its own start.
    const firstDelta = changed[0].length - lines[0].length;
    const totalDelta = result.length - (to - from);
    const newStart = start === from ? from : Math.max(from, start + firstDelta);
    let newEnd = end + totalDelta;
    if (start === end) newEnd = newStart;
    return { from, to, text: result, start: newStart, end: Math.max(newStart, newEnd) };
  }

  /** Applies an indentEdit to the textarea so that the change joins the browser's undo. */
  function applyEdit(textarea, edit) {
    const doc = textarea.ownerDocument;
    let done = false;
    try {
      textarea.setSelectionRange(edit.from, edit.to);
      done =
        typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, edit.text);
    } catch (error) {
      done = false;
    }
    if (!done) {
      const value = textarea.value;
      textarea.value = value.slice(0, edit.from) + edit.text + value.slice(edit.to);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    textarea.setSelectionRange(edit.start, edit.end);
  }

  function install(ed) {
    const { els, sel, history, source } = ed;

    els.src.addEventListener('scroll', () => source.scrollGutter());
    els.src.addEventListener('input', () => source.syncGutter());
    els.src.addEventListener('keydown', (event) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Enter' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      ) return;
      event.preventDefault();
      insertIndentedNewline(els.src);
    });

    // Tab indents and Shift+Tab outdents, like an IDE; over several lines it works on every line.
    els.src.addEventListener('keydown', (event) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Tab' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      ) return;
      event.preventDefault();
      const edit = indentEdit(els.src.value, els.src.selectionStart, els.src.selectionEnd, event.shiftKey);
      if (edit.text === els.src.value.slice(edit.from, edit.to)) return; // nothing to outdent
      applyEdit(els.src, edit);
    });

    // Load a supported source file when it is dropped onto the editor.
    const supportedExtensions = new Set(['il', 'fbd', 'ld', 'st', 'sfc', 'hd', 'iec']);
    const dropTarget = els.view.closest('main') || els.view;
    let dragDepth = 0;

    const hasFiles = (event) =>
      Array.from((event.dataTransfer && event.dataTransfer.types) || []).includes('Files');

    dropTarget.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth++;
      dropTarget.classList.add('file-drop-active');
    });

    dropTarget.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });

    dropTarget.addEventListener('dragleave', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropTarget.classList.remove('file-drop-active');
    });

    dropTarget.addEventListener('drop', async (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      dropTarget.classList.remove('file-drop-active');

      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (files.length !== 1) {
        ed.note(files.length ? 'Drop one program file at a time.' : 'No file was dropped.');
        return;
      }

      const file = files[0];
      const match = /\.([^.]+)$/.exec(file.name || '');
      const extension = match ? match[1].toLowerCase() : '';
      if (!supportedExtensions.has(extension)) {
        ed.note('Unsupported file type. Drop an .il, .fbd, .ld, .st, .sfc, .hd or .iec file.');
        return;
      }

      try {
        const fileText = await file.text();
        // Hidden wrapper is the default view; the application toggle can show the stored
        // PROGRAM / FUNCTION_BLOCK / FUNCTION wrapper around the same body instead.
        const showWrapper =
          !!(ed.workspace && typeof ed.workspace.isPouWrapperShown === 'function' &&
            ed.workspace.isPouWrapperShown());
        let text = fileText;
        let sourceMeta = null;
        if (programFile && programFile.appliesTo(file.name)) {
          const unwrapped = programFile.unwrap(fileText);
          if (unwrapped.wrapped && !unwrapped.error) {
            sourceMeta = {
              kind: unwrapped.kind,
              name: unwrapped.name,
              returnType: unwrapped.returnType || null,
            };
            text = showWrapper
              ? programFile.wrap(unwrapped.kind, unwrapped.name, unwrapped.body)
              : unwrapped.body;
          } else if (!unwrapped.error) {
            sourceMeta = { kind: 'PROGRAM', name: programFile.defaultName(file.name) };
            text = showWrapper
              ? programFile.wrap('PROGRAM', programFile.defaultName(file.name), unwrapped.body)
              : unwrapped.body;
          }
        }
        // The extension decides the mode, and with it which toolbar controls are shown.
        ed.mode.setForFile(file.name);
        // Parse after selecting the language mode so the status and preview match the file.
        let parseError = null;
        let sourceIssue = null;
        try {
          if (ed.mode.get() === 'proj' && ed.proj) ed.proj.parse(text); // a project file has its own grammar
          else {
            const parsed = IL.parse(text);
            if (sourceMeta && programFile && programFile.validateSource)
              sourceIssue = programFile.validateSource(parsed, sourceMeta);
          }
        } catch (error) {
          parseError = error;
        }

        els.src.value = text;
        ed.programmaticWrite = true;
        sel.clear();
        ed.update();
        if (parseError) {
          ed.note(`Loaded ${file.name}; it could not be parsed: ${parseError.message}`);
        } else if (sourceIssue) {
          ed.note(sourceIssue);
        } else {
          ed.info(`Loaded ${file.name}`);
        }
        els.src.focus();
      } catch (error) {
        ed.note(`Could not read ${file.name}: ${error.message}`);
      }
    });

    // Typing redraws after a short pause.
    let timer = null;
    els.src.addEventListener('input', () => {
      ed.programmaticWrite = false;
      clearTimeout(timer);
      timer = setTimeout(ed.update, ed.typingDelay);
    });

    // The checkbox is phrased as the action the user wants to apply. When checked,
    // hide action boxes; when unchecked, keep them visible (the default).
    els.acts.addEventListener('change', () => {
      ed.showActions = !els.acts.checked;
      ed.update();
    });

    els.sfcReturn.addEventListener('change', () => {
      ed.sfcReturnStyle = els.sfcReturn.value === 'compact' ? 'compact' : 'loop';
      ed.update();
    });

    els.fbdJumps.addEventListener('change', () => {
      ed.fbdWireJumps = els.fbdJumps.checked;
      ed.update();
    });

    els.fmt.addEventListener('click', () => {
      if (ed.mode.get() === 'proj') return; // the project commands format a project file
      try {
        els.src.value = IL.print(IL.parse(els.src.value), { sortConnects: true });
        ed.programmaticWrite = true;
        ed.update();
      } catch (e) {
        ed.update();
      }
    });

    const go = (delta) => {
      const state = typeof history.goState === 'function'
        ? history.goState(delta)
        : (() => {
            const text = history.go(delta);
            return text === null ? null : { text };
          })();
      if (!state) return;
      els.src.value = state.text;
      ed.programmaticWrite = true;
      const layoutOwner = ed.mode.get() === 'hd' ? ed.hd : ed.fbd;
      if (Object.prototype.hasOwnProperty.call(state, 'layout') && layoutOwner &&
          typeof layoutOwner.restoreLayoutHistorySnapshot === 'function') {
        layoutOwner.restoreLayoutHistorySnapshot(state.layout);
      }
      sel.clear();
      ed.update();
    };
    els.undo.addEventListener('click', () => go(-1));
    els.redo.addEventListener('click', () => go(1));

    // Ctrl/Cmd+Z outside the text fields; the text fields keep the browser's own undo.
    els.src.ownerDocument.addEventListener('keydown', (ev) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      const key = String(ev.key).toLowerCase();
      const undo = key === 'z' && !ev.shiftKey;
      const redo = key === 'y' || (key === 'z' && ev.shiftKey);
      if (!undo && !redo) return;
      const inField = /^(TEXTAREA|INPUT)$/.test((ev.target && ev.target.tagName) || '');
      // The textarea keeps the browser's own undo for typing. After a graphical or toolbar edit
      // the browser's undo stack does not know about the change, so the editor's history handles
      // it (the flag is cleared as soon as the person types again).
      if (inField && !ed.programmaticWrite) return;
      ev.preventDefault();
      go(redo ? 1 : -1);
    });
  }

  return { install, indentationAt, indentEdit };
});
