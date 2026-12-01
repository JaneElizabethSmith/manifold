/*
 * The project file view (.iec): draws project.iec and edits it graphically.
 *
 *   text --PF.parse--> AST --renderProject--> SVG        (ed.proj.update, called by ed.update)
 *   click on the drawing / toolbar --edit AST--> PF.print --> text --> ed.update()
 *
 * Select an element by clicking it (or by putting the caret on its lines in the text). The toolbar then acts on it:
 *
 *   Add       a resource, task or program instance (IEC 61131), or a device, a resource of a device
 *             or an application (IEC 61499). New tasks and programs go into the selected resource;
 *             a program added while a task is selected runs in that task.
 *   Mapping   program instance -> task (or the background); a function block instance of the selected
 *             application (typed in the name field) -> resource. Selecting a mapped block and mapping
 *             again moves it.
 *   Selection rename, and change the second field: target, task parameters, program.
 *   Order     the program instances of a task run in the order drawn; Move earlier/later changes it.
 *   Delete    removes the element with whatever refers to it. Everything is one Undo step.
 *
 * Exposes on `ed.proj`: update, select, selection, syncToolbar.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../../project-file.js'), require('../../render/project.js'), require('../project-edit.js'), require('../modes.js'));
  else ((root.IEC.commands = root.IEC.commands || {}).project = factory(root.IEC.projectFile, root.IEC.projectRender, root.IEC.projectEdit, root.IEC.modes));
})(typeof self !== 'undefined' ? self : this, function (PF, R, E, modes) {
  'use strict';

  const KINDS = {
    configuration: [
      ['resource', 'Resource'],
      ['task', 'Task'],
      ['program', 'Program instance'],
    ],
    system: [
      ['device', 'Device'],
      ['dresource', 'Resource of the selected device'],
      ['application', 'Application'],
    ],
  };
  const ARG_HINT = {
    resource: 'target (ON ...), e.g. plc_cpu',
    task: 'interval := T#100ms, priority := 1',
    program: 'program (file name)',
    device: 'target (ON ...), e.g. plc_cpu',
    dresource: '(not used)',
    application: '(not used)',
  };
  const VALUE_HINT = {
    res: 'target (ON ...)',
    task: 'task parameters',
    prog: 'program (file name)',
    dev: 'required device target (ON ...)',
  };
  const NAMED = ['res', 'task', 'prog', 'dev', 'dres', 'app', 'map'];
  const ORDERED = NAMED;
  const HINT = {
    res: 'A resource holds tasks and the program instances that run in them.',
    task: 'Add a program instance now to make it run in this task.',
    link: 'The link between a task and a program instance. Delete it to run the program in the background.',
    prog: 'Instances of a task run in the order drawn (#1, #2, ...). Move earlier/later changes it.',
    glob: 'VAR_GLOBAL is edited in the text.',
    dev: 'Add a resource to it. Devices that run parts of one application are joined by a wire.',
    dres: 'Select an application, type a function block instance in the name field and map it here.',
    app: 'Type a function block instance in the name field, pick a resource and press Map.',
    map: 'A function block instance on a resource. Map again to move it, Unmap to remove it.',
  };

  const key = (path) => (path ? path.join('|') : '');
  const named = (name, list) => {
    let i = list.length + 1;
    while (list.indexOf(name + i) >= 0) i++;
    return name + i;
  };

  function install(ed) {
    const { els, source } = ed;
    const doc = els.src.ownerDocument;
    const view = els.view;
    const focusSource = () => {
      try {
        els.src.focus({ preventScroll: true });
      } catch (error) {
        els.src.focus();
      }
    };
    let ast = null; // the AST of the text as last drawn, or null when it did not parse
    let diagnostics = [];
    let path = null; // the selected element (see project-edit.js), or null
    let shownModel = null; // the model the Add list was built for

    const inMode = () => ed.mode.get() === 'proj';
    const context = () => (typeof ed.projectContext === 'function' ? ed.projectContext() || {} : {});
    const parseText = () => {
      try {
        return PF.parse(els.src.value);
      } catch (e) {
        return null;
      }
    };

    // ------------------------------------------------------------ drawing

    /** Project selections use the textarea's native single-line selection, not painted strips. */
    function clearTextMarks() {
      if (ed.selection && ed.selection.clearTextMarks) ed.selection.clearTextMarks();
    }

    /** Shows the selected element in the drawing (and in the text); `reveal` scrolls the drawing to it. */
    function highlight(reveal) {
      Array.from(view.querySelectorAll('.pj.sel')).forEach((g) => g.classList.remove('sel'));
      Array.from(view.querySelectorAll('.pj-resource-wrap.resource-selected')).forEach((g) => g.classList.remove('resource-selected'));
      Array.from(view.querySelectorAll('.pj-device-wrap.device-selected')).forEach((g) => g.classList.remove('device-selected'));
      Array.from(view.querySelectorAll('.pj-device-resource-wrap.device-resource-selected')).forEach((g) =>
        g.classList.remove('device-resource-selected'),
      );
      Array.from(view.querySelectorAll('.pj-app-wrap.app-selected')).forEach((g) => g.classList.remove('app-selected'));
      if (path) {
        const g = view.querySelector(`[data-pid="${key(path)}"]`);
        if (g) {
          g.classList.add('sel');
          // The RESOURCE name handle owns the selection, while its parent frame receives the
          // visible selection outline. The frame itself remains pointer-inert.
          if (path[0] === 'res' && g.parentElement && g.parentElement.classList.contains('pj-resource-wrap')) {
            g.parentElement.classList.add('resource-selected');
          }
          // IEC 61499 DEVICE and device RESOURCE frames are layout containers too. Their
          // name handles own selection; the containing frame only receives the visual outline.
          if (path[0] === 'dev' && g.parentElement && g.parentElement.classList.contains('pj-device-wrap')) {
            g.parentElement.classList.add('device-selected');
          }
          if (path[0] === 'dres' && g.parentElement && g.parentElement.classList.contains('pj-device-resource-wrap')) {
            g.parentElement.classList.add('device-resource-selected');
          }
          // Application selection belongs to its title handle; the surrounding chip frame is
          // highlighted visually without becoming a pointer target over its MAP children.
          if (path[0] === 'app' && g.parentElement && g.parentElement.classList.contains('pj-app-wrap')) {
            g.parentElement.classList.add('app-selected');
          }
          if (reveal && typeof g.scrollIntoView === 'function') g.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
      clearTextMarks();
    }

    /** Redraws the diagram and the status line from the text. */
    function update() {
      try {
        ast = PF.parse(els.src.value);
      } catch (e) {
        ast = null;
        if (ed.vars) ed.vars.stale();
        ed.note(e.name === 'ParseError' ? e.message : `Error: ${e.message}`);
        syncToolbar();
        return;
      }
      diagnostics = PF.validate(ast, context());
      view.innerHTML = R.renderProject(ast, { diagnostics }).svg;
      // The shared variable table is also the editor for IEC 61131 configuration globals.
      // It hides itself for IEC 61499 SYSTEM documents.
      const variablesOk = !ed.vars || ed.vars.render(ast) !== false;
      if (path && !E.resolve(ast, path)) path = null;
      // While the person types in the text, the element under the caret is the selected one.
      if (doc.activeElement === els.src && els.src.selectionStart === els.src.selectionEnd) {
        const here = E.pathAtLine(ast, source.lineAt(els.src.selectionStart));
        // A task-to-program link shares the program's source line. Moving the caret onto that
        // line must not turn the link into the program it points at.
        const keepLink = path && path[0] === 'link' && here && here[0] === 'prog' && here[1] === path[1] && here[2] === path[2];
        if (here && !keepLink) path = here;
      }
      highlight();
      syncToolbar();
      // Errors first. Otherwise the file's own first warning, then the summaries about the folder
      // (those have no element to point at), which are not counted as "more".
      const errors = diagnostics.filter((d) => d.severity === 'error');
      const own = diagnostics.filter((d) => !d.global);
      const summaries = diagnostics.filter((d) => d.global);
      const status = modes.statusText('proj', { project: PF.summary(ast) });
      if (errors.length) return ed.note(ed.describeDiagnostic(errors[0], own.length));
      if (!variablesOk) return;
      const parts = [status];
      if (own.length) parts.push(ed.describeDiagnostic(own[0], own.length));
      summaries.forEach((d) => parts.push(d.message));
      if (diagnostics.length) ed.note(parts.join('. '));
      else ed.info(status);
    }

    // ---------------------------------------------------------- selection

    function select(next, fromText) {
      path = next && ast && E.resolve(ast, next) ? next : null;
      highlight(fromText);
      syncToolbar();
      if (!fromText && path) {
        const node = E.resolve(ast, path);
        // A link shares the program's source line, so selecting it must not move the caret onto
        // that line (the textarea's own Delete would then remove the program). Its card is
        // highlighted instead; Delete removes the WITH through removeSelectedLink().
        if (node && node.line && path[0] !== 'link') {
          focusSource();
          source.select(node.line, node.line);
        }
      }
    }

    view.addEventListener('click', (ev) => {
      if (!inMode()) return;
      const g = ev.target.closest && ev.target.closest('g[data-pid]');
      select(g ? g.getAttribute('data-pid').split('|') : null);
    });

    // The caret in the text selects the element on that line.
    // `from` is the start of the selected text, so a drag over several lines selects the element it starts in.
    const follow = () => {
      if (!inMode() || !ast) return;
      const p = E.pathAtLine(ast, source.lineAt(els.src.selectionStart));
      // A selected task-to-program link shares the program's source line. Moving the caret onto
      // that line must not silently turn the link into the program (deleting would remove it).
      if (path && path[0] === 'link' && p && p[0] === 'prog' && p[1] === path[1] && p[2] === path[2]) return;
      if (key(p) !== key(path)) select(p, true);
    };
    // The IL selection (selection.js) also listens to these events, and it clears the highlight and the
    // Delete button. This runs after it, so the project file selection is drawn again.
    // Only those two are restored: the fields of the toolbar may hold what the user is typing.
    const redraw = () => {
      if (!inMode()) return;
      highlight(false);
      els.del.disabled = !(ast && path && E.resolve(ast, path));
    };
    els.src.addEventListener('click', () => {
      follow();
      redraw();
    });
    els.src.addEventListener('keyup', (ev) => {
      if (/^(Arrow|Home|End|Page)/.test(ev.key)) follow();
      redraw();
    });
    els.src.addEventListener('select', () => {
      // source.select() leaves only a caret in the textarea and paints the line overlay, but the
      // browser still fires an asynchronous `select` event for that collapsed caret. Redrawing
      // here would clear the overlay that was just painted (the "needs a second click" bug).
      if (els.src.selectionStart === els.src.selectionEnd) return;
      follow(); // a drag or Shift+arrows in the text
      redraw();
    });
    els.src.addEventListener('mouseup', () => {
      follow();
      redraw();
    });
    // A link has no line of its own: it lives on the program's `PROGRAM ... WITH ...` line, so the
    // textarea's own Delete would remove the whole program. While a link is selected, Delete and
    // Backspace remove just the WITH. Moving the caret elsewhere clears the link selection, so
    // ordinary text editing is unaffected.
    els.src.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Delete' && ev.key !== 'Backspace') return;
      if (!inMode() || !path || path[0] !== 'link') return;
      ev.preventDefault();
      ev.stopPropagation();
      apply((a) => E.remove(a, path));
    });

    // ------------------------------------------------------------ toolbar

    const optionList = (select, items, keepValue) => {
      const before = keepValue ? select.value : '';
      select.innerHTML = '';
      items.forEach(([value, label]) => {
        const o = doc.createElement('option');
        o.value = value;
        o.textContent = label;
        select.appendChild(o);
      });
      if (items.some(([v]) => v === before)) select.value = before;
    };

    function syncKinds() {
      const model = ast ? ast.model : null;
      if (model !== shownModel) {
        shownModel = model;
        optionList(els.projKind, model ? KINDS[model] : [], false);
      }
      const kind = els.projKind.value;
      els.projArg.placeholder = ARG_HINT[kind] || '';
      const ctx = context();
      const suggestions = kind === 'program' ? ctx.programs : kind === 'application' ? ctx.blocks : [];
      els.projArgs.innerHTML = (suggestions || []).map((n) => `<option value="${n}"></option>`).join('');
      els.projKind.disabled = els.projName.disabled = els.projArg.disabled = els.projAdd.disabled = !ast;
      els.projNewConfig.disabled = els.projNewSystem.disabled = false;
    }

    /** Targets for the Map button of the selected element, and the labels of Map and Unmap. */
    function mapOptions() {
      if (!ast || !path) return null;
      const [k, a] = path;
      if (k === 'prog') {
        const res = E.resolve(ast, ['res', a]);
        const node = E.resolve(ast, path);
        return {
          items: res.tasks.filter((t) => t.name !== node.task).map((t) => [t.name, t.name]),
          map: 'Run in task',
          unmap: 'Run in background',
          canUnmap: !!node.task,
        };
      }
      if (k === 'app' || k === 'map') {
        const current = k === 'map' ? E.resolve(ast, path) : null;
        const items = [];
        ast.devices.forEach((d) =>
          d.resources.forEach((r) => {
            if (!current || current.device !== d.name || current.resource !== r.name)
              items.push([`${d.name}.${r.name}`, `${d.name}.${r.name}`]);
          }),
        );
        return { items, map: k === 'map' ? 'Move to resource' : 'Map block to resource', unmap: 'Unmap block', canUnmap: k === 'map' };
      }
      return null;
    }

    function syncToolbar() {
      syncKinds();
      const node = ast && path ? E.resolve(ast, path) : null;
      const k = node ? path[0] : '';
      const rename = NAMED.indexOf(k) >= 0;
      const hasValue = !!VALUE_HINT[k];
      els.projRn.disabled = els.projRen.disabled = !rename;
      els.projRn.value = rename ? (k === 'map' ? node.block : node.name) : '';
      els.projVal.disabled = els.projSet.disabled = !hasValue;
      els.projVal.placeholder = VALUE_HINT[k] || '';
      els.projVal.value = !hasValue
        ? ''
        : k === 'res'
          ? node.target
          : k === 'task'
            ? E.paramsText(node)
            : k === 'prog'
              ? node.program
              : node.target || '';
      const mo = mapOptions();
      optionList(els.projMapTarget, mo ? mo.items : [], false);
      els.projMapTarget.disabled = !mo || !mo.items.length;
      els.projMap.disabled = !mo || !mo.items.length;
      els.projMap.textContent = mo ? mo.map : 'Map';
      els.projUnmap.textContent = mo ? mo.unmap : 'Unmap';
      els.projUnmap.disabled = !mo || !mo.canUnmap;
      const ordered = ORDERED.indexOf(k) >= 0;
      els.projEarlier.disabled = els.projLater.disabled = !ordered;
      els.del.disabled = !node;
      els.projHint.textContent = k ? HINT[k] || '' : '';
    }

    /** Escape: no element is selected any more (drawing, text overlay and toolbar). */
    /** Removes the selected link (the WITH) and nothing else. Returns true when it handled it. */
    function removeSelectedLink() {
      if (!inMode() || !path || path[0] !== 'link') return false;
      apply((a) => E.remove(a, path));
      return true;
    }

    function clearSelection() {
      if (!inMode() || !path) return;
      path = null;
      highlight(false);
      syncToolbar();
    }

    els.projKind.addEventListener('change', syncKinds);

    // ----------------------------------------------------------- commands

    /** Parses the text, runs `fn(ast)` (it returns { path } or { error }), prints and redraws. */
    function apply(fn) {
      const a = parseText();
      if (!a) {
        ed.note('Fix the text first: it does not parse.');
        return false;
      }
      const result = fn(a);
      if (!result || result.error) {
        ed.note(result && result.error ? result.error : 'Nothing was changed.');
        return false;
      }
      els.src.value = PF.print(a);
      ed.programmaticWrite = true;
      path = result.path || null;
      ed.update();
      if (path && ast && E.resolve(ast, path)) {
        const node = E.resolve(ast, path);
        if (node.line) {
          focusSource();
          source.select(node.line, node.line);
        }
      }
      return true;
    }

    const resourceOfSelection = (a) => {
      if (path && (path[0] === 'res' || path[0] === 'task' || path[0] === 'prog' || path[0] === 'link')) return path[1];
      return a.resources.length === 1 ? a.resources[0].name : null;
    };
    const deviceOfSelection = (a) => {
      if (path && (path[0] === 'dev' || path[0] === 'dres')) return path[1];
      if (path && path[0] === 'map') return (E.resolve(a, path) || {}).device || null;
      return a.devices.length === 1 ? a.devices[0].name : null;
    };

    function addElement() {
      const kind = els.projKind.value;
      const name = els.projName.value.trim();
      const arg = els.projArg.value.trim();
      const ok = apply((a) => {
        if (kind === 'resource') return E.addResource(a, name || named('resource', a.resources.map((r) => r.name)), arg || 'plc');
        if (kind === 'task' || kind === 'program') {
          const res = resourceOfSelection(a);
          if (!res) return { error: 'Select a resource first (or one of its tasks or program instances).' };
          const r = E.resolve(a, ['res', res]);
          const used = r.tasks.map((t) => t.name).concat(r.programs.map((p) => p.name));
          if (kind === 'task') return E.addTask(a, res, name || named('task', used), arg);
          if (!arg) return { error: 'Give the program in the second field: the file name without its extension.' };
          let task = null;
          if (path && path[0] === 'task') task = path[2];
          else if (path && path[0] === 'prog') task = (E.resolve(a, path) || {}).task || null;
          return E.addProgram(a, res, name || named('program', used), arg, task);
        }
        if (kind === 'device') return E.addDevice(a, name || named('device', a.devices.map((d) => d.name)), arg);
        if (kind === 'dresource') {
          const dev = deviceOfSelection(a);
          if (!dev) return { error: 'Select a device first.' };
          return E.addDeviceResource(a, dev, name || named('resource', E.resolve(a, ['dev', dev]).resources.map((r) => r.name)));
        }
        if (kind === 'application') return E.addApplication(a, name || named('application', a.applications.map((x) => x.name)));
        return { error: 'Choose what to add.' };
      });
      if (ok) els.projName.value = '';
    }

    function mapSelected() {
      const target = els.projMapTarget.value;
      if (!path || !target) return;
      const typedBlock = path[0] === 'app';
      const done = apply((a) => {
        if (path[0] === 'prog') return E.mapProgram(a, path[1], path[2], target);
        if (path[0] === 'app' || path[0] === 'map') {
          const [d, r] = target.split('.');
          let block = path[2];
          if (path[0] === 'app') {
            block = els.projName.value.trim();
            if (!block) return { error: 'Type the function block instance in the name field first.' };
          }
          return E.mapBlock(a, path[1], block, d, r);
        }
        return { error: 'Select a program instance or an application first.' };
      });
      if (done && typedBlock) els.projName.value = '';
    }

    function unmapSelected() {
      if (!path) return;
      apply((a) => {
        if (path[0] === 'prog') return E.mapProgram(a, path[1], path[2], '');
        if (path[0] === 'map') return E.unmapBlock(a, path[1], path[2]);
        return { error: 'Nothing to undo for this element.' };
      });
    }

    const act = (fn) => () => path && apply((a) => fn(a, path));
    els.projAdd.addEventListener('click', addElement);
    els.projMap.addEventListener('click', mapSelected);
    els.projUnmap.addEventListener('click', unmapSelected);
    els.projEarlier.addEventListener('click', act((a, p) => E.move(a, p, -1)));
    els.projLater.addEventListener('click', act((a, p) => E.move(a, p, 1)));
    els.projRen.addEventListener('click', act((a, p) => E.rename(a, p, els.projRn.value.trim())));
    els.projSet.addEventListener('click', act((a, p) => E.setValue(a, p, els.projVal.value)));
    els.del.addEventListener('click', () => {
      if (!inMode() || !path) return;
      apply((a) => E.remove(a, path));
    });
    const onEnter = (input, fn) =>
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          fn();
        }
      });
    onEnter(els.projName, addElement);
    onEnter(els.projArg, addElement);
    onEnter(els.projRn, () => els.projRen.click());
    onEnter(els.projVal, () => els.projSet.click());

    els.fmt.addEventListener('click', () => {
      if (!inMode()) return;
      const a = parseText();
      if (!a) return ed.update();
      els.src.value = PF.print(a);
      ed.programmaticWrite = true;
      ed.update();
    });

    function startNew(model) {
      const win = doc.defaultView;
      if (els.src.value.trim() && win && typeof win.confirm === 'function' && !win.confirm('Replace the text of this file by a new project file?')) return;
      els.src.value = PF.template(model, '');
      ed.programmaticWrite = true;
      path = null;
      ed.update();
    }
    els.projNewConfig.addEventListener('click', () => startNew('configuration'));
    els.projNewSystem.addEventListener('click', () => startNew('system'));

    return {
      parse: PF.parse,
      update,
      select,
      clearSelection,
      removeSelectedLink,
      syncToolbar,
      selection: () => (path ? path.slice() : null),
      /** Runs a pure project edit `fn(ast)` that returns { path } or { error } (used by the connect mode). */
      apply,
      editor: E,
      ast: () => ast,
      diagnostics: () => diagnostics.slice(),
    };
  }

  return { install, KINDS };
});
