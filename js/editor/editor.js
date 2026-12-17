/*
 * The editor: builds the shared context `ed` and connects the modules.
 *
 *   text (textarea)  --parse-->  AST  --renderProgram-->  diagram (SVG)
 *   toolbar command  --edit AST--> print --> text --> update()
 *
 * Every edit follows that loop: parse the text, change the AST, print it back into the
 * textarea, call update(). The text is the only state; the AST is rebuilt each time.
 *
 * `ed` holds what the modules share:
 *   ed.els        the DOM elements, by id
 *   ed.sel        the selection (see selection.js)
 *   ed.history    undo/redo history
 *   ed.source     textarea helpers
 *   ed.selection  diagram selection and owner-scoped source-line overlays (markText / clearTextMarks)
 *   ed.toolbar    sync()
 *   ed.mode       get / set / setForFile: which toolbar controls are shown (modes.js)
 *   ed.fbd, ed.sfc  helpers that the FBD and SFC commands expose to the rest
 *   ed.proj       the project file (.iec) view and its commands (commands/project.js)
 * and the helpers defined below (update, note, parse, commit, rewrite, edit).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../il.js'),
      require('../render/program.js'),
      require('./validation.js'),
      require('./ast-query.js'),
      require('./history.js'),
      require('./source.js'),
      require('./highlight.js'),
      require('./selection.js'),
      require('./toolbar-state.js'),
      require('./modes.js'),
      {
        document: require('./commands/document.js'),
        ladder: require('./commands/ladder.js'),
        fbd: require('./commands/fbd.js'),
        hd: require('./commands/hd.js'),
        project: require('./commands/project.js'),
        sfc: require('./commands/sfc.js'),
        vars: require('./commands/vars.js'),
        declaration: require('./commands/declaration.js'),
        events: require('./commands/events.js'),
        comments: require('./commands/comments.js'),
        rename: require('./commands/rename.js'),
        move: require('./commands/move.js'),
        remove: require('./commands/delete.js'),
      },
      require('../validation/holon.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    iec.editor = factory(
      root.IL,
      iec.program,
      iec.validation,
      iec.astQuery,
      iec.history,
      iec.source,
      iec.highlight,
      iec.selection,
      iec.toolbarState,
      iec.modes,
      iec.commands,
      iec.holonValidation,
    );
  }
})(
  typeof self !== 'undefined' ? self : this,
  function (
    IL,
    program,
    validation,
    q,
    historyModule,
    sourceModule,
    highlightModule,
    selectionModule,
    toolbarState,
    modes,
    commands,
    holonValidation,
  ) {
    'use strict';

    const ELEMENT_IDS = [
      // header and source
      'src',
      'view',
      'status',
      'gut',
      'del',
      'undo',
      'redo',
      'acts',
      'sfcReturn',
      'hdKind',
      'hdName',
      'hdType',
      'hdTypes',
      'hdAdd',
      'hdEventBlockType',
      'hdEventBlockName',
      'hdEventBlockAdd',
      'hdEventBlockDescription',
      'hdConnect',
      'hdConnectVarToAlg',
      'hdConnectAlgToVar',
      'hdConnectVarToPort',
      'hdConnectPortToVar',
      'hdResetLayout',
      'hdRouteReset',
      'hdBundleCreate',
      'hdBundleUngroup',
      'hdAdapterExpandAll',
      'hdAdapterExpandOne',
      'hdAdapterHint',
      'eccStepName',
      'eccInitial',
      'eccAddStep',
      'eccMakeInitial',
      'eccUpdateStep',
      'eccTarget',
      'eccCondition',
      'eccAddTransition',
      'eccUpdateTransition',
      'eccAlgorithm',
      'eccEvents',
      'eccAddAction',
      'eccUpdateAction',
      'projKind',
      'projName',
      'projArg',
      'projArgs',
      'projAdd',
      'projMapTarget',
      'projMap',
      'projUnmap',
      'projEarlier',
      'projLater',
      'projRn',
      'projRen',
      'projVal',
      'projSet',
      'projHint',
      'projNewConfig',
      'projNewSystem',
      'fmt',
      'mode',
      // shared and ladder
      'nm',
      'lop',
      'bar',
      'rn',
      'ren',
      'flip',
      'pr',
      'setpr',
      'rup',
      'rdown',
      'ldBranch',
      'ldNestBranch',
      'ldOutput',
      'ldJoinBranch',
      'ldJoinOp',
      'ldSetJoin',
      'ldMathOp',
      'ldCompareOp',
      'ldFbType',
      'ldFbAdd',
      'mvp',
      'mvn',
      // function block diagram
      'bt',
      'bty',
      'pv',
      'pinType',
      'pset',
      'pclr',
      'pnet',
      'pasg',
      'fbadd',
      'fbdAddDiagram',
      'fbdJumps',
      'fbdLayoutMode',
      'fbdAutoArrange',
      'fbdRouteReset',
      // sequential function chart
      'sc',
      'sq',
      'sfcActionValue',
      'sfcActionTargets',
      'sfcForkTargets',
      'sfcAddFork',
      'sfcJoinSources',
      'sfcJoinTargets',
      'sfcAddJoin',
      'sfcUpdateJoin',
      'sto',
      'asb',
      'sfcAddChart',
      'sinit',
      'atr',
      'utr',
      'aact',
      'uact',
    ];

    function elementsOf(doc) {
      const els = {};
      ELEMENT_IDS.forEach((id) => {
        els[id] = doc.getElementById(id);
      });
      return els;
    }

    const HISTORY_LIMIT = 100;
    const TYPING_DELAY_MS = 150;

    /** Builds the editor on the page `doc`. Call `ed.update()` once to draw the first diagram. */
    function createEditor(doc) {
      const els = elementsOf(doc);
      const sel = selectionModule.createSelection();
      const history = historyModule.createHistory(HISTORY_LIMIT);
      const source = sourceModule.createSource(els.src, els.gut);
      const ed = {
        els,
        sel,
        history,
        source,
        showActions: true,
        sfcReturnStyle: 'loop',
        fbdWireJumps: true,
        wireJumpOverrides: {}, // diagram or block name -> its own line-jump setting
        crossDragEnabled: true, // allow FBD moves and Shift-drag swaps across rungs, charts and diagrams
        typingDelay: TYPING_DELAY_MS,
      };

      // ---------- status line ----------

      /** Shows an error or a hint in the status line. */
      ed.note = (msg) => {
        els.status.className = 'err';
        els.status.textContent = msg;
      };

      /** Shows a neutral message in the status line. */
      ed.info = (msg) => {
        els.status.className = '';
        els.status.textContent = msg;
      };

      // ---------- text <-> AST ----------

      /** Shows the status line for a parsed program: the first error, or the counts of the mode. */
      ed.statusFor = (ast) => {
        if (typeof ed.validateSource === 'function') {
          const issue = ed.validateSource(ast);
          if (issue) {
            ed.note(issue);
            return;
          }
        }
        const holonDiagnostics = ed.holonDiagnostics(ast);
        const firstError = holonDiagnostics.find((d) => d.severity === 'error');
        if (firstError) {
          ed.note(ed.describeDiagnostic(firstError, holonDiagnostics.length));
          return;
        }
        const statusText = modes.statusText(ed.mode.get(), {
          rungs: q.rungsOf(ast).length,
          diagrams: q.diagramsOf(ast).length,
          charts: q.chartsOf(ast).length,
          steps: q.stepsOf(ast).length,
          loops: q.loopsOf(ast).length,
          blocks: q.holonBlocksOf(ast).length,
        });
        if (holonDiagnostics.length) ed.note(statusText + '. ' + ed.describeDiagnostic(holonDiagnostics[0], holonDiagnostics.length));
        else ed.info(statusText);
      };

      /** Puts the usual status text back, e.g. after a mode's hint (such as the Connect one) ends. */
      ed.restoreStatus = () => {
        const m = ed.mode.get();
        if (m === 'text') return ed.info('Plain text file');
        if (m === 'proj' && ed.proj) return ed.proj.update();
        if (m === 'decl') return;
        const ast = ed.tryParse();
        if (ast) ed.statusFor(ast);
        else ed.note(validation.MESSAGES.fixText);
      };


      /** The AST of the text, or null when it does not parse. */
      ed.tryParse = () => {
        try {
          if (ed.mode && ed.mode.get() === 'proj' && ed.vars && ed.vars.parseSource)
            return ed.vars.parseSource(els.src.value);
          return IL.parse(els.src.value);
        } catch (e) {
          return null;
        }
      };

      /** Like tryParse, but tells the user when the text does not parse. */
      ed.parseOrNote = () => {
        const ast = ed.tryParse();
        if (!ast) ed.note(validation.MESSAGES.fixText);
        return ast;
      };

      /** Prints `ast` back into the textarea. */
      ed.write = (ast) => {
        els.src.value = IL.print(ast);
        ed.programmaticWrite = true;
      };

      /** write + update. The selection stays where it is. */
      ed.commit = (ast) => {
        ed.write(ast);
        ed.update();
      };

      /**
       * Applies `fn(ast)` to the parsed text, prints the result and clears the selection.
       * `fn` returns false to abandon the change. Returns true when the text was changed.
       */
      ed.rewrite = (fn) => {
        const ast = ed.parseOrNote();
        if (!ast) return false;
        if (fn(ast) === false) return false;
        ed.write(ast);
        sel.pin = null;
        sel.clear();
        ed.update();
        return true;
      };

      /**
       * Applies `fn(element, ast)` to the selected ladder element, then re-selects the same
       * element (by its position in the program) after the text was reprinted.
       */
      ed.edit = (fn) => {
        const ast = ed.parseOrNote();
        if (!ast) return;
        const list = q.flat(ast);
        const el = list.filter((x) => x.line === sel.line).pop();
        if (!el || fn(el, ast) === false) return;
        const idx = list.indexOf(el);
        ed.commit(ast);
        const again = q.flat(IL.parse(els.src.value))[idx];
        if (again) ed.selection.pick(again.line);
      };

      // ---------- the update loop ----------

      /** Redraws everything and records a combined source + graphical-layout history state. */
      /**
       * Checks of the holon blocks in a .hd file (event types, directions, names, the ECC). A
       * COMPOSITE is checked against the blocks that `ed.resolveBlock` finds, when it is set.
       */
      ed.holonDiagnostics = (ast) => {
        if (ed.mode.get() !== 'hd' || !holonValidation) return [];
        const out = [];
        q.holonBlocksOf(ast).forEach((b) =>
          out.push(...holonValidation.validateHolon(b, ed.resolveBlock ? { resolve: ed.resolveBlock } : {})),
        );
        return out.sort((a, b) => (a.severity === b.severity ? a.line - b.line : a.severity === 'error' ? -1 : 1));
      };
      ed.describeDiagnostic = (d, total) =>
        `${d.severity === 'error' ? 'Error' : 'Warning'} on line ${d.line}: ${d.message}` +
        (total > 1 ? ` (${total - 1} more)` : '');

      /** The layout state of the open file for Undo/Redo: the holon layout in a .hd file, else the FBD one. */
      ed.layoutHistorySnapshot = () => {
        const currentMode = ed.mode && ed.mode.get();
        if (currentMode === 'decl') return null;
        const owner = currentMode === 'hd' ? ed.hd : ed.fbd;
        return owner && typeof owner.getLayoutHistorySnapshot === 'function' ? owner.getLayoutHistorySnapshot() : null;
      };

      ed.update = (options) => {
        source.syncGutter();
        if (ed.highlight) ed.highlight.refresh();
        if (!options || options.recordHistory !== false)
          history.pushState(els.src.value, ed.layoutHistorySnapshot());
        if (typeof ed.onSourceUpdate === 'function') ed.onSourceUpdate();
        els.undo.disabled = !history.canUndo();
        els.redo.disabled = !history.canRedo();
        const plainText = ed.mode.get() === 'text';
        doc.body.classList.toggle('plain-text-mode', plainText);
        if (ed.mode.get() !== 'decl')
          els.view.classList.remove('declaration-view', 'declaration-stale');
        if (plainText) {
          els.view.innerHTML = '';
          ed.info('Plain text file');
          return;
        }
        // Project and declaration files have their own graphical editors.
        if (ed.mode.get() === 'proj' && ed.proj) {
          ed.proj.update();
          return;
        }
        if (ed.mode.get() === 'decl' && ed.decl) {
          try {
            const ast = IL.parse(els.src.value);
            const result = ed.decl.update(ast);
            if (result.error) {
              if (ed.vars) ed.vars.stale();
              ed.note(result.error);
              return;
            }
            if (ed.vars) ed.vars.render(ast);
            ed.info(modes.statusText('decl', result.counts));
          } catch (e) {
            if (ed.decl) ed.decl.stale();
            if (ed.vars) ed.vars.stale();
            ed.note(e.name === 'ParseError' ? e.message : `Error: ${e.message}`);
          }
          return;
        }
        try {
          const ast = IL.parse(els.src.value);
          els.view.innerHTML = program.renderProgram(ast, {
            actions: ed.showActions,
            returnTransitions: ed.sfcReturnStyle,
            wireJumps: ed.fbdWireJumps,
            wireJumpOverrides: ed.wireJumpOverrides,
            nodes: true,
            varBars: true,
            layoutDocument: ed.fbd ? ed.fbd.getLayoutDocument() : null,
            hdLayoutDocument: ed.hd ? ed.hd.getLayoutDocument() : null,
            resolveBlock: ed.resolveBlock || null,
            resolveProgram: ed.resolveProgram || null,
            resolveType: ed.resolveType || null,
          });
          ed.sfc.fillSteps(ast);
          if (ed.vars) ed.vars.render(ast);
          if (ed.events) ed.events.render(ast);
          if (ed.fbd && ed.fbd.updateLayoutButton) ed.fbd.updateLayoutButton(ast);
          if (typeof ed.onLayoutUpdate === 'function') ed.onLayoutUpdate();
          ed.selection.mark(sel.line, false);
          ed.statusFor(ast);
        } catch (e) {
          if (ed.vars) ed.vars.stale();
          if (ed.events) ed.events.stale();
          ed.note(e.name === 'ParseError' ? e.message : `Error: ${e.message}`);
        }
      };

      // ---------- connect the modules ----------

      ed.toolbar = { sync: () => toolbarState.sync(ed) };
      modes.install(ed);
      ed.selection = selectionModule.install(ed);
      ed.highlight = highlightModule.install(ed);
      ed.fbd = commands.fbd.install(ed);
      ed.hd = commands.hd.install(ed);
      ed.proj = commands.project.install(ed);
      ed.sfc = commands.sfc.install(ed);
      ed.vars = commands.vars.install(ed);
      ed.decl = commands.declaration.install(ed);
      ed.events = commands.events.install(ed);
      ed.comments = commands.comments;
      commands.document.install(ed);
      commands.ladder.install(ed);
      commands.rename.install(ed);
      commands.move.install(ed);
      commands.remove.install(ed);

      // Start with an empty program; examples remain available as files in the workspace.
      els.src.value = '';
      ed.programmaticWrite = true;
      return ed;
    }

    return { createEditor };
  },
);
