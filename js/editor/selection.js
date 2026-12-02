/*
 * What is selected in the diagram, and how it is shown.
 *
 * The selection is kept as plain numbers (the source line of the element, the
 * line range of a branch path, the line of a rung) so it can be re-resolved
 * against a freshly parsed AST after every edit.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../il.js'), require('./ast-query.js'));
  else {
    const iec = (root.IEC = root.IEC || {});
    iec.selection = factory(root.IL, iec.astQuery);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, q) {
  'use strict';

  /** The text of the given source lines (1-based), joined by newlines, as copy puts it. */
  function textOfLines(value, lines) {
    const all = String(value).split('\n');
    return lines.map((n) => all[n - 1] || '').join('\n');
  }

  /**
   * How to remove the given source lines (1-based) from the text as ONE replacement: the span
   * [start, end) of the text is replaced by `replacement`, so the browser can record it as a
   * single undo step. The lines go together with their line breaks, and unselected lines
   * between the selected ones stay.
   */
  function planLineRemoval(value, lines) {
    const text = String(value);
    const all = text.split('\n');
    const marked = Array.from(new Set(lines))
      .filter((n) => n >= 1 && n <= all.length)
      .sort((x, y) => x - y);
    if (!marked.length) return null;
    const first = marked[0];
    const last = marked[marked.length - 1];
    const set = new Set(marked);
    const kept = [];
    for (let n = first; n <= last; n++) if (!set.has(n)) kept.push(all[n - 1]);
    let start = 0;
    for (let n = 1; n < first; n++) start += all[n - 1].length + 1;
    let end = start;
    for (let n = first; n <= last; n++) end += all[n - 1].length + (n < last ? 1 : 0);
    // Nothing is kept between the first and the last: take one line break with them, the one
    // after the span, or the one before it when the span ends the text.
    if (!kept.length) {
      if (last < all.length) end += 1;
      else if (start > 0) start -= 1;
    }
    return { start, end, replacement: kept.join('\n') };
  }

  /** The selection state. All fields are 0 / null when nothing is selected. */
  function createSelection() {
    return {
      line: 0, // selected element, step, statement, ... (source line)
      from: 0, // selected BRANCH path or fan side path: first source line
      to: 0, //                                          last source line
      rung: 0, // selected rung (source line of its RUNG keyword)
      pin: null, // selected FBD pin: { b: block, p: pin, d: 'i' | 'o' }
      rail: null, // selected SFC rail of alternative transitions: the source lines of all its transitions
      output: null, // selected FBD output stub (pin => variable): { pin, target }; its line is the call's
      input: null, // selected FBD input argument (pin := value): { pin, value }; its line is the call's
      clear() {
        this.line = this.from = this.to = this.rung = 0;
        this.rail = null;
        this.output = null;
        this.input = null;
      },
    };
  }

  /**
   * Scroll only the graphical pane to reveal an element. Calling SVGElement.scrollIntoView()
   * can also scroll the page and other ancestors, which makes the split editor appear to jump.
   * Keeping the scroll scoped to #view also lets selection follow the text smoothly.
   */
  function reveal(view, el) {
    if (
      !view ||
      !el ||
      typeof view.getBoundingClientRect !== 'function' ||
      typeof el.getBoundingClientRect !== 'function' ||
      (!view.clientHeight && !view.clientWidth)
    ) return;
    const viewport = view.getBoundingClientRect();
    const target = el.getBoundingClientRect();
    const topEdge = viewport.top + (view.clientTop || 0);
    const leftEdge = viewport.left + (view.clientLeft || 0);
    const bottomEdge = topEdge + view.clientHeight;
    const rightEdge = leftEdge + view.clientWidth;
    let top = view.scrollTop;
    let left = view.scrollLeft;

    if (target.top < topEdge) top += target.top - topEdge;
    else if (target.bottom > bottomEdge) top += target.bottom - bottomEdge;
    if (target.left < leftEdge) left += target.left - leftEdge;
    else if (target.right > rightEdge) left += target.right - rightEdge;

    top = Math.max(0, top);
    left = Math.max(0, left);
    if (top === view.scrollTop && left === view.scrollLeft) return;

    if (typeof view.scrollTo === 'function') {
      try {
        view.scrollTo({ top, left, behavior: 'smooth' });
        return;
      } catch (error) {
        // Fall back to direct scrolling in browsers without the options form of scrollTo().
      }
    }
    view.scrollTop = top;
    view.scrollLeft = left;
  }

  /** Scroll a source pane without allowing focus/selection to jump the containing page. */
  function scrollSource(textarea, top) {
    if (typeof textarea.scrollTo === 'function') {
      try {
        textarea.scrollTo({ top: Math.max(0, top), left: textarea.scrollLeft, behavior: 'smooth' });
        return;
      } catch (error) {
        // Older browsers may only support assigning scrollTop.
      }
    }
    textarea.scrollTop = Math.max(0, top);
  }

  /**
   * A source line containing an END_* token belongs to the block it closes. Resolve it to the
   * innermost AST node whose endLine is that line, so text navigation and diagram selection use
   * the same source identity as clicking the node's opening line. Checking the actual keyword
   * avoids confusing other end-line constructs (such as a selectable JOIN) with block closers.
   */
  function ownerLineForEndLine(ast, line, sourceText) {
    if (!ast || !line) return line;
    const sourceLine = String(sourceText || '').split('\n')[line - 1] || '';
    if (!/^\s*END_[A-Z0-9_]+\b/i.test(sourceLine)) return line;
    let owner = null;
    const seen = new Set();
    const visit = (value) => {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (
        typeof value.type === 'string' &&
        Number.isFinite(value.line) &&
        Number.isFinite(value.endLine) &&
        value.line < line &&
        value.endLine === line
      ) {
        owner = value;
      }
      Object.keys(value).forEach((key) => {
        if (['leading', 'trailing', 'dangling', 'endTrailing'].includes(key)) return;
        visit(value[key]);
      });
    };
    visit(ast);
    return owner ? owner.line : line;
  }

  /**
   * Wires up clicks in the diagram and in the text, and returns the functions other
   * modules use to select things:
   *   mark(line, scroll)  select the drawn element of that source line (0 = nothing)
   *   markRange(f, t)     select a branch path or fan side path
   *   markRung(line)      select a rung
   *   pick(line)          mark + select the line in the text
   *   pickRange(f, t)     markRange + select the lines in the text
   */

  function install(ed) {
    const { els, sel, source } = ed;
    const { view, del } = els;
    const doc = view && view.ownerDocument;
    let pendingReveal = null;
    let ownTextRange = null; // the text range this module selected for a clicked stub or input
    const requestReveal = (el) => {
      if (!pendingReveal && el) pendingReveal = el;
    };
    const focusSource = () => {
      try {
        els.src.focus({ preventScroll: true });
      } catch (error) {
        els.src.focus();
      }
    };

    /** The source lines of the CONNECTs that a collapsed adapter bundle wire stands for. */
    const bundleLines = (g) =>
      String(g.getAttribute('data-bundle-lines') || '')
        .split(' ')
        .filter(Boolean)
        .map(Number);

    /** A top-level BRANCH group is selected as one object; its paths remain individually selectable. */
    const branchGroupAtLine = (ast, line) =>
      ast && line
        ? q.flat(ast).find((node) => node.type === 'BranchGroup' && node.line === line) || null
        : null;

    /** The consecutive source lines occupied by all branches, excluding the following JOIN. */
    const branchGroupLines = (group) => {
      if (!group || !group.branches || !group.branches.length) return [];
      const first = group.branches[0].line;
      const last = group.branches[group.branches.length - 1].endLine;
      return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
    };

    /** Highlights the element drawn for `n`, and sets the selection numbers to match. */
    function highlight(n, scroll, preferred, branchGroup, fromText) {
      sel.line = n;
      sel.from = sel.to = 0;
      sel.rung = 0;
      sel.pin = null;
      sel.rail = null;
      sel.output = null;
      sel.input = null;
      del.disabled = true;
      view.querySelectorAll('g.sel').forEach((g) => g.classList.remove('sel'));
      // The BRANCH-group header shares its source line with the first path. Selecting that
      // top-level element means the whole parallel group, not just the first path. The path's
      // own dot still uses markRange(), so individual branches remain independently selectable.
      if (branchGroup) {
        const g = preferred || view.querySelector(`g[data-line="${n}"]`);
        if (g) {
          g.classList.add('sel');
          del.disabled = false;
          if (scroll) requestReveal(g);
        }
        return;
      }
      // A BRANCH or SPLIT path is selected on its own when it was not intercepted as the
      // top-level BRANCH-group header above. The first path shares the group's source line.
      // Only a path that has a line of its own (the SPLIT keyword) is selected here. The main
      // path of a fan (the elements after the SPLITs) and the coils before it are named after
      // their first element, so that line belongs to the element: the element is selected, and
      // the whole path stays selectable through the dot that starts it.
      const fm = view.querySelector(`g.fm[data-from="${n}"]:not([data-multi])`);
      if (fm) {
        fm.classList.add('sel');
        sel.from = +fm.getAttribute('data-from');
        sel.to = +fm.getAttribute('data-to');
        del.disabled = false;
        if (scroll) requestReveal(fm);
        return;
      }
      const drawn = view.querySelectorAll(`g[data-line="${n}"]`);
      if (!drawn.length) return;
      // An FBD call and its `pin => variable` output stub share one source line. The
      // stub is drawn after the block, so choosing the last group would highlight only
      // the output pin when the call line is selected in the text. Prefer the block
      // wrapper for text selection; clicking the stub in the diagram still selects it.
      const fbdNode = view.querySelector(`g.fbd-node[data-line="${n}"]`);
      // In ladder, a function-block invocation is wrapped by its own data-line group,
      // while clickable literal pin values (for example `PT := T#3s`) are nested groups
      // carrying that same line. A caret anywhere on the invocation line means the block;
      // only a direct diagram click on the literal label should select the individual pin.
      // SVG querySelectorAll returns ancestors before descendants, so the first group is
      // the enclosing ladder element. FBD keeps its explicit fbd-node preference above.
      const g = preferred || fbdNode || (fromText ? drawn[0] : drawn[drawn.length - 1]);
      // Several wires can share one CONNECT line (CONNECT FROM a TO (b, c)). Their selection is
      // handled by extend() and by clicking a wire, so the last one drawn must not also light up
      // here: that made a clicked wire look selected together with a neighbour.
      const isWire = g.matches && g.matches('.hd-wire-group');
      if (!isWire) g.classList.add('sel');
      del.disabled = false;
      if (scroll) requestReveal(g);
    }

    /**
     * Lights up more than the one drawn element that carries the line, for lines that stand for
     * a bigger or a hidden part of the drawing (see the cases below). Runs after highlight(), so
     * everything is cleared already for the line that was just selected.
     */
    function extend(n, scroll, preferred) {
      view.querySelectorAll('.bframe.sel, .forrow.sel, .scoperow.sel').forEach((el) => el.classList.remove('sel'));
      // A connection selected in the text is selected in the diagram, all its wires together. A
      // wire that was just clicked keeps its own, single selection.
      if (!n || !view.querySelector(`.hd-wire-group.selected[data-line="${n}"]`)) {
        view.querySelectorAll('.hd-wire-group.selected').forEach((g) => g.classList.remove('selected'));
        if (n) {
          view
            .querySelectorAll(`.hd-wire-group[data-line="${n}"]`)
            .forEach((g) => g.classList.add('selected'));
          // A CONNECT inside a collapsed adapter bundle has no wire of its own: the plug/socket
          // wire stands for it. (An expanded bundle draws the wire itself, found by its line.)
          view
            .querySelectorAll('.hd-bundle-wire[data-bundle-lines]')
            .forEach((g) => bundleLines(g).indexOf(n) >= 0 && g.classList.add('selected'));
        }
      }
      if (!n) return;
      const ast = ed.tryParse();
      if (!ast) return;
      const light = (nodes, first) => {
        nodes.forEach((el) => el.classList.add('sel'));
        if (scroll && nodes.length) requestReveal(first || nodes[0]);
      };

      // ECC action rows and the WITH lines of a BASIC block: several drawn parts share one line.
      view
        .querySelectorAll(`g[data-line="${n}"]`)
        .forEach((g) => g.querySelector && g.querySelector('.hd-ecc-action-hit') && g.classList.add('sel'));
      light(
        Array.from(view.querySelectorAll('g.hd-assoc[data-assoc-lines]')).filter(
          (g) => g.getAttribute('data-assoc-lines').split(' ').indexOf(String(n)) >= 0,
        ),
      );

      // A top-level keyword (RUNG, CHART, DIAGRAM, LOOP, BASIC, COMPOSITE, SERVICE), or the END_
      // line that closes it, selects the whole drawn block. A rung is also selected as a rung,
      // so it can be renamed and moved like after a click on it in the diagram.
      const top = ast.items.find((it) => it.line === n || (it.endLine && it.endLine === n));
      if (top) {
        const frame = view.querySelector(`.bframe[data-block-line="${top.line}"]`);
        if (frame) frame.classList.add('sel');
        if (top.type === 'Rung') {
          sel.rung = top.line;
          del.disabled = false;
          const g = view.querySelector(`g.rt[data-rung="${top.line}"]`);
          if (g) g.classList.add('sel');
        }
        return;
      }

      // SCOPE in a rung: the pin it drives or reads, and the logic inside it.
      const scope = q.flat(ast).find((e) => e.type === 'Scope' && (e.line === n || e.endLine === n));
      if (scope) {
        const pin = ed.fbd.showScope(scope);
        if (scroll && pin) requestReveal(pin);
        return;
      }

      // SFC: an ACTION lights every box drawn for it, a SCOPE the pin label of its box, and a
      // FOR line only its own row.
      const sfc = findSfcPart(ast, n);
      if (sfc) {
        const boxes = Array.from(
          view.querySelectorAll(`g[data-action-line="${sfc.action.line}"]`),
        );
        if (sfc.kind === 'action') {
          // A clicked qualifier box is one action box even when several SCOPE boxes share the
          // ACTION line; text navigation still lights every box of that action together.
          const clickedBox =
            preferred &&
            preferred.classList &&
            preferred.classList.contains('sfc-action-qualifier');
          light(clickedBox ? [preferred] : boxes, clickedBox ? preferred : boxes[0]);
        } else if (sfc.kind === 'scope') {
          const labels = Array.from(
            view.querySelectorAll(`.scoperow[data-scope-line="${sfc.scope.line}"]`),
          );
          // If the label is not drawn (actions hidden), fall back to the boxes of the action.
          light(labels.length ? labels : boxes, labels[0] || boxes[0]);
        } else {
          const rowGroups = Array.from(
            view.querySelectorAll(`.sfc-action-row[data-line="${sfc.forLine}"]`),
          );
          const row = view.querySelector(`.forrow[data-for-line="${sfc.forLine}"]`);
          // If the row is not drawn (e.g. actions are hidden), fall back to the boxes.
          if (rowGroups.length) light(rowGroups, rowGroups[0]);
          else if (row) light([row]);
          else light(boxes, boxes[0]);
        }
      }
    }

    /**
     * What an SFC line belongs to when it is not the line of a drawn element, as
     * { kind, action, scope, forLine }:
     *   'action'  the ACTION line or its END_ACTION (the whole action is meant)
     *   'scope'   the SCOPE line or its END_SCOPE (only the pin of that scope is meant)
     *   'for'     a FOR line, directly in the action or inside a SCOPE
     */
    function findSfcPart(ast, n) {
      const inside = (node) => node.line <= n && n <= (node.endLine || node.line);
      let found = null;
      q.chartsOf(ast).forEach((chart) =>
        chart.body.forEach((st) => {
          if (st.type !== 'Step') return;
          st.body.forEach((a) => {
            if (a.type !== 'Action' || !inside(a)) return;
            const forOf = (holder) => (holder.targets || []).find((t) => t.line === n);
            found = { kind: 'action', action: a };
            const own = forOf(a);
            if (own) found = { kind: 'for', action: a, forLine: own.line };
            (a.scopes || []).forEach((sc) => {
              if (!inside(sc)) return;
              const t = forOf(sc);
              found = t
                ? { kind: 'for', action: a, scope: sc, forLine: t.line }
                : { kind: 'scope', action: a, scope: sc };
            });
          });
        }),
      );
      return found;
    }

    /**
     * Text selection for lines that are selected together but are not next to each other. A
     * textarea has a single selection, so it cannot show them: each line is drawn as a strip
     * over the text that looks like a mouse selection (from the start of the line to the end of
     * its text, in the system selection colour). Needs a DOM; without one (tests with a bare
     * editor object) nothing is drawn.
     */
    const host = els.src.parentNode;
    const gutter = host && host.querySelector ? host.querySelector('#gut') : null;
    const layer =
      host && typeof document !== 'undefined' && host.appendChild
        ? Object.assign(document.createElement('div'), { id: 'srcmarks' })
        : null;
    // Line highlights have independent owners. A graphical selection, the event table and
    // other panes may all need to point at source lines at the same time; one feature must not
    // erase another feature's overlay merely because its own selection changed.
    const textMarkOwners = new Map();
    const PRIMARY_TEXT_MARK_OWNER = 'selection';
    if (layer) {
      layer.setAttribute('aria-hidden', 'true');
      host.appendChild(layer);
    }

    function linesForTextMarkOwner(owner) {
      const entry = textMarkOwners.get(owner || PRIMARY_TEXT_MARK_OWNER);
      return entry ? entry.lines : [];
    }

    function allTextMarkLines() {
      return Array.from(
        new Set(Array.from(textMarkOwners.values()).flatMap((entry) => entry.lines)),
      ).sort((a, b) => a - b);
    }

    /** Width of a text in columns, with tabs expanded to the textarea's tab size. */
    const columns = (text, tab) => {
      let col = 0;
      for (const ch of text) col += ch === '\t' ? tab - (col % tab) : 1;
      return col;
    };

    function drawTextMarks() {
      if (!layer) return;
      layer.textContent = '';
      const linesToDraw = allTextMarkLines();
      if (!linesToDraw.length) return;
      const style = getComputedStyle(els.src);
      const lineH = parseFloat(style.lineHeight) || 19.5;
      const tab = parseInt(style.tabSize, 10) || 4;
      const padTop = parseFloat(style.paddingTop) || 0;
      const padLeft = parseFloat(style.paddingLeft) || 0;
      layer.style.left = (gutter ? gutter.offsetWidth : 0) + 'px';
      const lines = els.src.value.split('\n');
      linesToDraw.forEach((n) => {
        const text = (lines[n - 1] || '').replace(/\s+$/, '');
        if (!text) return;
        const strip = document.createElement('div');
        strip.className = 'srcmark';
        strip.style.top = padTop + (n - 1) * lineH - els.src.scrollTop + 'px';
        strip.style.height = lineH + 'px';
        strip.style.left = padLeft - els.src.scrollLeft + 'px';
        strip.style.width = columns(text, tab) + 'ch';
        layer.appendChild(strip);
      });
    }

    /**
     * Highlights these source lines together. With { readonly: true } the text keeps behaving
     * as if nothing was grouped. { scroll: false } lets source.select() handle scrolling first.
     * { owner: 'events' } (or another stable name) gives a feature its own highlight channel;
     * clearing that channel leaves the ordinary graphical selection untouched.
     */
    function markText(lines, options) {
      const config = options || {};
      const owner =
        typeof config.owner === 'string' && config.owner ? config.owner : PRIMARY_TEXT_MARK_OWNER;
      const marked = Array.from(
        new Set(
          (Array.isArray(lines) ? lines : [])
            .map(Number)
            .filter((line) => Number.isInteger(line) && line > 0),
        ),
      ).sort((a, b) => a - b);

      if (marked.length) {
        // Remove any previous browser selection so app-generated line highlights are always
        // represented by the overlay, including read-only highlights from other panes.
        if (
          els.src.selectionStart !== els.src.selectionEnd &&
          typeof els.src.setSelectionRange === 'function'
        ) {
          const caret = els.src.selectionStart;
          els.src.setSelectionRange(caret, caret);
        }
        textMarkOwners.set(owner, { lines: marked, readonly: !!config.readonly });
      } else {
        textMarkOwners.delete(owner);
      }
      drawTextMarks();
      if (!marked.length || config.scroll === false) return;
      // Bring the first selected line into view.
      const lineH =
        (typeof getComputedStyle === 'function' && parseFloat(getComputedStyle(els.src).lineHeight)) || 19.5;
      const first = marked[0];
      const top = els.src.scrollTop;
      if ((first - 1) * lineH < top || first * lineH > top + els.src.clientHeight) {
        scrollSource(els.src, (first - 4) * lineH);
      }
    }

    function clearTextMarks(owner) {
      const key = owner || PRIMARY_TEXT_MARK_OWNER;
      if (!textMarkOwners.has(key)) return;
      textMarkOwners.delete(key);
      drawTextMarks();
    }

    function clearAllTextMarks() {
      if (!textMarkOwners.size) return;
      textMarkOwners.clear();
      drawTextMarks();
    }

    // All programmatic source-line navigation uses the same painted overlay. The textarea's
    // native selection remains available for deliberate character-level editing by the user.
    if (source && typeof source.setLineHighlighter === 'function')
      source.setLineHighlighter(markText);

    /** True while grouped lines are selected and no ordinary selection exists in the text. */
    const groupActive = () => {
      const entry = textMarkOwners.get(PRIMARY_TEXT_MARK_OWNER);
      return !!(
        entry &&
        entry.lines.length &&
        !entry.readonly &&
        els.src.selectionStart === els.src.selectionEnd
      );
    };

    /** Replaces text [start, end) in one step that the browser's own Ctrl+Z can undo. */
    function replaceRange(start, end, replacement) {
      focusSource();
      els.src.setSelectionRange(start, end);
      const doc = els.src.ownerDocument;
      let done = false;
      try {
        done =
          typeof doc.execCommand === 'function' &&
          (replacement === ''
            ? doc.execCommand('delete')
            : doc.execCommand('insertText', false, replacement));
      } catch (error) {
        done = false;
      }
      if (!done) {
        // No execCommand (older browsers): assign the text; Ctrl+Z in the field is lost, the
        // Undo button still works because the edit is recorded by the editor's own history.
        const value = els.src.value;
        els.src.value = value.slice(0, start) + replacement + value.slice(end);
        els.src.setSelectionRange(start, start);
        els.src.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    function removeGroup() {
      const selectedLines = linesForTextMarkOwner(PRIMARY_TEXT_MARK_OWNER);
      const plan = planLineRemoval(els.src.value, selectedLines);
      if (!plan) return;
      clearTextMarks();
      replaceRange(plan.start, plan.end, plan.replacement);
      mark(0);
    }

    /** Copy and cut put the grouped lines on the clipboard, one per line. */
    function copyGroup(ev) {
      const selectedLines = linesForTextMarkOwner(PRIMARY_TEXT_MARK_OWNER);
      if (!groupActive() || !ev.clipboardData) return false;
      ev.clipboardData.setData('text/plain', textOfLines(els.src.value, selectedLines));
      ev.preventDefault();
      return true;
    }
    els.src.addEventListener('copy', copyGroup);
    els.src.addEventListener('cut', (ev) => {
      if (copyGroup(ev)) removeGroup();
    });

    // Escape is the common "leave this selection" action across the editor. Clear each
    // feature's own selection state as well as the ordinary diagram/source-line selection.
    // Keep the key event bubbling so an active inline editor can also cancel its edit.
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener(
        'keydown',
        (ev) => {
          if (ev.key !== 'Escape' || ev.isComposing) return;
          // A native select uses Escape to close its option list; leave that browser behavior
          // alone rather than dismissing the editor selection underneath it.
          if (ev.target && ev.target.tagName === 'SELECT') return;
          if (
            ev.target === els.src &&
            els.src.selectionStart !== els.src.selectionEnd &&
            typeof els.src.setSelectionRange === 'function'
          ) {
            const caret = els.src.selectionEnd;
            els.src.setSelectionRange(caret, caret);
          }
          if (ed.vars && typeof ed.vars.clearSelection === 'function') ed.vars.clearSelection();
          if (ed.events && typeof ed.events.clearSelection === 'function') ed.events.clearSelection();
          if (ed.fbd && typeof ed.fbd.clearSelection === 'function') ed.fbd.clearSelection();
          // Holon wires/bundles and IEC 61131/61499 project elements keep their own selection.
          if (ed.hd && typeof ed.hd.clearSelection === 'function') ed.hd.clearSelection();
          if (ed.proj && typeof ed.proj.clearSelection === 'function') ed.proj.clearSelection();
          mark(0);
          ev.preventDefault();
        },
        true,
      );
    }
    els.src.addEventListener('keydown', (ev) => {
      if (!groupActive()) return;
      const modifier = ev.ctrlKey || ev.metaKey || ev.altKey;
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        removeGroup();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        mark(0);
      } else if (!modifier && (ev.key.length === 1 || ev.key === 'Enter' || ev.key === 'Tab')) {
        // Typing would land at a caret the person cannot see. It only ends the grouped selection.
        ev.preventDefault();
        mark(0);
      }
    });

    /**
     * A diverge or converge rail of alternative transitions: lights up the rail and every
     * transition it joins, in the diagram and in the text.
     */
    function selectRail(rail) {
      const lines = rail.getAttribute('data-rail').split(' ').map(Number);
      mark(0);
      // Delete removes every transition the rail joins.
      sel.rail = lines.filter((n) => n > 0);
      del.disabled = !sel.rail.length;
      rail.classList.add('sel');
      lines.forEach((n) => {
        const drawn = view.querySelectorAll(`g[data-line="${n}"]`);
        if (drawn.length) drawn[drawn.length - 1].classList.add('sel');
      });
      // Drop the old native text selection; the transitions' lines are shown selected instead.
      const caret = els.src.selectionStart;
      els.src.setSelectionRange(caret, caret);
      markText(lines);
    }

    /** The plug/socket wire of a collapsed adapter bundle that was clicked (its route handles too). */
    function bundleWireOf(target) {
      if (!target.closest) return null;
      const direct = target.closest('.hd-bundle-wire[data-bundle-lines]');
      if (direct) return direct;
      const handle = target.closest('.hd-route-handle');
      const key = handle && handle.getAttribute('data-wire');
      if (!key) return null;
      return (
        Array.from(view.querySelectorAll('.hd-bundle-wire[data-bundle-lines]')).find(
          (g) => g.getAttribute('data-wire') === key,
        ) || null
      );
    }

    /**
     * Selecting a collapsed bundle's wire selects the CONNECT lines it stands for, in the text.
     * They are shown as marked lines, wherever they are in the text (they are not always next to
     * each other), and only shown: deleting the wire ungroups the bundle, the lines stay.
     */
    function selectBundleWire(g) {
      mark(0);
      g.classList.add('selected');
      markText(bundleLines(g), { readonly: true });
    }

    function mark(n, scroll, preferred, options) {
      clearTextMarks();
      pendingReveal = null;
      if (!n && ed.mode && ed.mode.get() === 'decl' && ed.decl && ed.decl.clearSourceSelection)
        ed.decl.clearSourceSelection();
      // Keep the caret on the line the user clicked, but make the diagram and editing
      // commands target the AST element whose source range ends on that line.
      const ast = n ? ed.tryParse() : null;
      const selectedLine = ast ? ownerLineForEndLine(ast, n, els.src.value) : n;
      // A caret on the first BRANCH line of a group is on that first path: the group header only
      // shares the line. The whole group is selected by clicking it in the diagram.
      const fromText = !!(options && options.fromText);
      const branchGroup = fromText ? null : branchGroupAtLine(ast, selectedLine);
      highlight(selectedLine, scroll, preferred, branchGroup, fromText);
      extend(selectedLine, scroll, preferred);
      // The whole-group source overlay is a response to a graphical click, not merely to
      // placing the caret on the BRANCH keyword in the textarea. Text-originated navigation
      // may still select the corresponding graphical group, but must not paint that overlay.
      if (branchGroup && !(options && options.fromText))
        markText(branchGroupLines(branchGroup), { scroll: false });
      if (pendingReveal) reveal(view, pendingReveal);
      pendingReveal = null;
      ed.toolbar.sync();
      ed.fbd.markPin();
    }

    function markRange(f, t) {
      mark(0);
      sel.from = f;
      sel.to = t;
      del.disabled = false;
      const m = view.querySelector(`g.fm[data-from="${f}"][data-to="${t}"]`);
      if (m) m.classList.add('sel');
      ed.toolbar.sync();
    }

    function markRung(n) {
      mark(0);
      sel.rung = n;
      del.disabled = false;
      const g = view.querySelector(`g.rt[data-rung="${n}"]`);
      if (g) {
        g.classList.add('sel');
        reveal(view, g);
      }
      try {
        const r = q.rungsOf(IL.parse(els.src.value)).filter((it) => it.line === n)[0];
        // Only the `RUNG name` line is marked in the text, like the label that was clicked in
        // the diagram; the rung's body keeps its own lines for its own elements.
        if (r) source.select(r.line, r.line);
      } catch (e) {
        // The text does not parse; there is nothing to select in it.
      }
      ed.toolbar.sync();
    }

    function pick(n) {
      mark(n, true);
      source.select(n, n);
    }

    function pickRange(f, t) {
      markRange(f, t);
      source.select(f, t);
    }

    // Comments are attached to AST nodes, but their source position is usually before the
    // owner line. Keep the graphical owner selected while highlighting the comment's own lines.
    function selectCommentSource(comment) {
      const ownerLine = Number(comment.getAttribute('data-comment-owner-line'));
      if (!ownerLine) return false;
      const startLine = Number(comment.getAttribute('data-comment-start-line')) || ownerLine;
      const endLine = Number(comment.getAttribute('data-comment-end-line')) || startLine;
      mark(ownerLine, false);
      source.select(startLine, endLine);
      return true;
    }

    // A click in the diagram selects the element, and the matching lines in the text.
    view.addEventListener('click', (ev) => {
      const target = ev.target;
      const comment = target.closest && target.closest('.diagram-comment');
      if (comment) {
        selectCommentSource(comment);
        return;
      }
      // Variable-column move arrows are controls inside a draggable variable row;
      // clicking them must reorder the slot, not select the variable for pin wiring.
      if (target.closest && target.closest('.fbd-variable-move')) return;
      if (target.classList.contains('nethit')) {
        ed.fbd.selectNetwork(
          target.getAttribute('data-b'),
          target.getAttribute('data-p'),
          target.getAttribute('data-d'),
        );
        return;
      }
      const variableRow = target.closest && target.closest('.fbd-variable-row');
      if (variableRow) {
        ed.fbd.clickVariable(
          variableRow.getAttribute('data-variable'),
          variableRow.getAttribute('data-direction'),
          variableRow.getAttribute('data-diagram'),
        );
        return;
      }
      if (target.classList.contains('pin')) {
        if (ed.fbd.consumeVariablePin(
          target.getAttribute('data-b'),
          target.getAttribute('data-p'),
          target.getAttribute('data-d'),
        )) return;
        ed.fbd.clickPin(
          target.getAttribute('data-b'),
          target.getAttribute('data-p'),
          target.getAttribute('data-d'),
          target.hasAttribute('data-ld'),
        );
        return;
      }
      const rung = target.closest('g.rt');
      if (rung) {
        markRung(+rung.getAttribute('data-rung'));
        return;
      }
      const fanHit = target.classList.contains('fhit') ? target.closest('g.fm') : null;
      if (fanHit) {
        const f = +fanHit.getAttribute('data-from');
        const t = +fanHit.getAttribute('data-to');
        markRange(f, t);
        source.select(f, t);
        return;
      }
      const rail = target.closest('g[data-rail]');
      if (rail) {
        selectRail(rail);
        return;
      }
      const bundleWire = bundleWireOf(target);
      if (bundleWire) {
        selectBundleWire(bundleWire);
        return;
      }
      const g = target.closest('g[data-line]');
      if (!g) {
        // Clicking unused canvas space is the graphical equivalent of Escape: dismiss table
        // selections (and their variable/event usage overlays) as well as the ordinary diagram
        // and source-line selection. A real diagram object is handled by the branches above.
        if (ed.vars && typeof ed.vars.clearSelection === 'function') ed.vars.clearSelection();
        if (ed.events && typeof ed.events.clearSelection === 'function') ed.events.clearSelection();
        mark(0);
        return;
      }
      const n = +g.getAttribute('data-line');
      const outTarget = g.getAttribute('data-out-target');
      const inPin = g.getAttribute('data-in-pin');
      // Keep a direct click on an output stub or an input argument scoped to it. The block
      // preference applies to source-line selection, not to an explicitly clicked diagram element.
      const ast = ed.tryParse();
      const branchGroup = branchGroupAtLine(ast, ownerLineForEndLine(ast, n, els.src.value));
      // The clicked group is the element the person meant. Without it highlight() would take the
      // last group drawn for the line, which for a function block is a literal pin value
      // (`PT := T#3s`) nested inside the block's own group.
      mark(n, false, g);
      if (outTarget) sel.output = { pin: g.getAttribute('data-out-pin'), target: outTarget };
      if (inPin) sel.input = { pin: inPin, value: g.getAttribute('data-in-value') };
      if (branchGroup) {
        const lines = branchGroupLines(branchGroup);
        source.select(lines[0], lines[lines.length - 1]);
      } else source.select(n, n);
      // Selecting the line in the text fires the text's own select/keyup handlers. They must
      // not turn this precise selection back into a selection of the whole block.
      ownTextRange =
        outTarget || inPin ? { start: els.src.selectionStart, end: els.src.selectionEnd } : null;
    });

    // Double-clicking a rendered comment opens an in-place editor over that comment.
    view.addEventListener('dblclick', (ev) => {
      const comment = ev.target.closest && ev.target.closest('.diagram-comment');
      if (!comment || !ed.comments || typeof ed.comments.openEditor !== 'function') return;
      ev.preventDefault();
      ev.stopPropagation();
      selectCommentSource(comment);
      ed.comments.openEditor(ed, {
        ownerLine: comment.getAttribute('data-comment-owner-line'),
        slot: comment.getAttribute('data-comment-slot'),
        index: comment.getAttribute('data-comment-index'),
      }, comment);
    });

    // SVG comments are keyboard-editable: focus a comment and press Enter or Space.
    view.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const comment = ev.target.closest && ev.target.closest('.diagram-comment');
      if (!comment || !ed.comments || typeof ed.comments.openEditor !== 'function') return;
      ev.preventDefault();
      selectCommentSource(comment);
      ed.comments.openEditor(ed, {
        ownerLine: comment.getAttribute('data-comment-owner-line'),
        slot: comment.getAttribute('data-comment-slot'),
        index: comment.getAttribute('data-comment-index'),
      }, comment);
    });

    // Moving the caret in the text selects the element on that line.
    const follow = (event) => {
      // Escape clears a graphical selection on keydown. Its matching keyup must not
      // immediately restore the same item from the source caret.
      if (event && event.key === 'Escape') return;
      if (
        ownTextRange &&
        (sel.output || sel.input) &&
        els.src.selectionStart === ownTextRange.start &&
        els.src.selectionEnd === ownTextRange.end
      ) return;
      const from = source.lineAt(els.src.selectionStart);
      const to = source.lineAt(els.src.selectionEnd);
      // Lines that are exactly the lines of a branch path or fan path are that path (this is also
      // what selecting a path in the diagram does to the text, which comes back through here).
      // Otherwise the line of the caret selects its own element.
      if (ed.mode && ed.mode.get() === 'decl' && ed.decl && typeof ed.decl.selectLine === 'function') {
        clearTextMarks();
        ed.decl.selectLine(from, true);
        return;
      }
      if (to > from && view.querySelector(`g.fm[data-from="${from}"][data-to="${to}"]`)) {
        markRange(from, to);
        return;
      }
      mark(from, true, null, { fromText: true });
    };
    els.src.addEventListener('click', follow);
    els.src.addEventListener('keyup', follow);
    // The strips belong to the text as it was when they were drawn: an edit removes them, and
    // scrolling moves them with the text.
    els.src.addEventListener('input', () => {
      ownTextRange = null;
      // Source edits can invalidate line positions owned by any pane, not only the main diagram.
      clearAllTextMarks();
      if (ed.mode && ed.mode.get() === 'decl' && ed.decl && ed.decl.clearSourceSelection)
        ed.decl.clearSourceSelection();
    });
    els.src.addEventListener('scroll', drawTextMarks);
    // A mouse drag that highlights text does not reliably produce a click or keyup.
    // The textarea's select event fires when the selected text changes, keeping the
    // diagram in sync when the user highlights an ACTION header directly.
    els.src.addEventListener('select', () => {
      // Collapsing the selection (as selectRail does) is not a selection of a line.
      if (els.src.selectionStart !== els.src.selectionEnd) follow();
    });

    return {
      mark,
      markRange,
      markRung,
      pick,
      pickRange,
      markText,
      clearTextMarks,
      clearAllTextMarks,
      textMarkLines: (owner) => linesForTextMarkOwner(owner).slice(),
    };
  }

  return { createSelection, install, textOfLines, planLineRemoval };
});
