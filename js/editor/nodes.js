/*
 * Connection nodes of a ladder rung: small dots on the rung wire, between the elements, where
 * a new element can go. The renderer always draws them (js/render/ladder.js, `setNodes`); they
 * stay invisible until they are shown:
 *
 *   - the toggle icon in the view options shows or hides them
 *   - holding Ctrl shows them while it is held
 *   - dragging an element shows them as drop targets
 *
 * Clicking a node selects it. The add palette, the branch / split / nest tools then work at that
 * node (ed.nodes.take() hands the node to the ladder commands). Double-clicking a node opens
 * the quick menu with the most common elements. Dragging an existing element onto a node moves it.
 */
(function (root) {
  'use strict';

  const DRAG_DISTANCE = 6;

  /** The list and index of the element drawn at source line `line`, searching rungs, branches and bodies. */
  function findElement(ast, line) {
    let found = null;
    function visit(list) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];
        if (e.line === line) {
          found = { list, index: i, node: e };
          return;
        }
        if (e.type === 'BranchGroup') e.branches.forEach((b) => !found && visit(b.body));
        else if (e.body) visit(e.body);
      }
    }
    (ast.items || []).filter((it) => it.type === 'Rung').forEach((r) => !found && visit(r.body));
    return found;
  }

  /** Whether the element at `line` is the element `node` or somewhere inside it. */
  function contains(node, line) {
    if (node.line === line) return true;
    if (node.type === 'BranchGroup') return node.branches.some((b) => b.body.some((e) => contains(e, line)));
    return !!node.body && node.body.some((e) => contains(e, line));
  }

  /**
   * Moves the element at `from` to the node { after } or { before } (a source line). Returns an
   * error message, or null when the AST was changed.
   */
  function moveToNode(ast, from, node) {
    const source = findElement(ast, from);
    const anchorLine = node.after || node.before;
    const anchor = findElement(ast, anchorLine);
    if (!source || !anchor) return 'That element is not part of a rung';
    if (['Split', 'Scope'].includes(source.node.type)) return 'Output paths and scopes cannot be moved this way';
    if (contains(source.node, anchorLine)) return 'An element cannot be moved into itself';
    if (anchor.node === source.node) return null;
    if (source.list.length === 1 && !(ast.items || []).some((it) => it.type === 'Rung' && it.body === source.list))
      return 'A parallel path needs at least one element';
    source.list.splice(source.index, 1);
    const at = anchor.list.indexOf(anchor.node);
    anchor.list.splice(node.after ? at + 1 : at, 0, source.node);
    return null;
  }

  function install(doc, ed) {
    const view = ed.els.view;
    const state = { visible: false, held: false, dragging: false, current: null };

    const ldMode = () => ed.mode.get() === 'ld';
    const nodeOf = (el) => {
      const g = el && el.closest && el.closest('.ld-node');
      if (!g) return null;
      return {
        el: g,
        after: Number(g.getAttribute('data-node-after')) || 0,
        before: Number(g.getAttribute('data-node-before')) || 0,
      };
    };

    function showClasses() {
      view.classList.toggle('nodes-visible', state.visible);
      view.classList.toggle('nodes-held', state.held || state.dragging);
    }

    function setCurrent(node) {
      view.querySelectorAll('.ld-node.sel').forEach((n) => n.classList.remove('sel'));
      state.current = node ? { after: node.after, before: node.before } : null;
      if (node) node.el.classList.add('sel');
    }

    // Selecting a node replaces the selection of any element; any other click drops the node.
    view.addEventListener(
      'click',
      (ev) => {
        if (state.swallow) {
          state.swallow = false;
          ev.stopPropagation();
          return;
        }
        const node = nodeOf(ev.target);
        if (!node || !ldMode()) return;
        ev.stopPropagation();
        ev.preventDefault();
        ed.selection.mark(0);
        ed.sel.clear();
        setCurrent(node);
        ed.toolbar.sync();
      },
      true,
    );
    view.addEventListener('click', (ev) => {
      if (!nodeOf(ev.target)) state.current = null;
    });

    view.addEventListener('dblclick', (ev) => {
      const node = nodeOf(ev.target);
      if (!node || !ldMode()) return;
      ev.stopPropagation();
      ev.preventDefault();
      if (!state.current) setCurrent(node);
      // Double-clicking a node opens the add-element palette; the node stays selected so the
      // element is inserted right there.
      if (ed.floating && ed.floating.openPalette) ed.floating.openPalette();
    }, true);

    doc.addEventListener('keydown', (ev) => {
      if (ev.key === 'Control' && !state.held) {
        state.held = true;
        showClasses();
      } else if (ev.key === 'Escape') {
        state.current = null;
        view.querySelectorAll('.ld-node.sel').forEach((n) => n.classList.remove('sel'));
      }
    });
    const release = () => {
      state.held = false;
      showClasses();
    };
    doc.addEventListener('keyup', (ev) => ev.key === 'Control' && release());
    doc.defaultView.addEventListener('blur', release);

    // ---------------------------------------------------------- dragging an element onto a node

    let drag = null;
    view.addEventListener('pointerdown', (ev) => {
      if (!ldMode() || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
      if (nodeOf(ev.target) || (ev.target.closest && ev.target.closest('.diagram-comment, [data-rung]'))) return;
      const g = ev.target.closest && ev.target.closest('g[data-line]');
      if (!g) return;
      drag = { el: g, line: Number(g.getAttribute('data-line')), x: ev.clientX, y: ev.clientY, active: false, target: null };
    });
    doc.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < DRAG_DISTANCE) return;
        // Only plain elements start a move; a block label of the reorder module is not one.
        if (view.querySelector(`rect.bframe[data-block-line="${drag.line}"]`)) {
          drag = null;
          return;
        }
        drag.active = true;
        state.dragging = true;
        drag.el.classList.add('node-source');
        showClasses();
      }
      ev.preventDefault();
      view.querySelectorAll('.ld-node.node-target').forEach((n) => n.classList.remove('node-target'));
      const under = doc.elementFromPoint(ev.clientX, ev.clientY);
      const node = nodeOf(under);
      drag.target = node;
      if (node) node.el.classList.add('node-target');
    });
    const finish = (commit) => {
      if (!drag) return;
      const done = drag;
      drag = null;
      if (!done.active) return;
      state.dragging = false;
      state.swallow = true;
      setTimeout(() => (state.swallow = false), 0);
      done.el.classList.remove('node-source');
      view.querySelectorAll('.ld-node.node-target').forEach((n) => n.classList.remove('node-target'));
      showClasses();
      if (!commit || !done.target) return;
      const target = { after: done.target.after, before: done.target.before };
      let message = null;
      ed.rewrite((ast) => {
        message = moveToNode(ast, done.line, target);
        if (message) return false;
        try {
          root.IL.parse(root.IL.print(ast));
        } catch (e) {
          message = 'That move would make the rung invalid';
          return false;
        }
        return true;
      });
      if (message) ed.note(message);
    };
    doc.addEventListener('pointerup', () => finish(true));
    doc.addEventListener('pointercancel', () => finish(false));
    doc.addEventListener('keydown', (ev) => ev.key === 'Escape' && drag && finish(false));

    // After every redraw a selected node is gone with the old drawing.
    const baseUpdate = ed.update;
    ed.update = function () {
      state.current = null;
      const result = baseUpdate.apply(this, arguments);
      // The dots go to the end of the drawing so that no neighbouring hit area covers them.
      view.querySelectorAll('svg .ld-node').forEach((n) => {
        const svg = n.ownerSVGElement;
        if (svg && n.parentNode !== svg) svg.appendChild(n);
      });
      view.querySelectorAll('svg > .ld-node').forEach((n) => n.parentNode.appendChild(n));
      showClasses();
      return result;
    };

    ed.nodes = {
      /** The selected node { after, before } or null; it stays selected. */
      current: () => (state.current ? Object.assign({}, state.current) : null),
      /** The selected node, which is then deselected. */
      take() {
        const node = state.current;
        state.current = null;
        view.querySelectorAll('.ld-node.sel').forEach((n) => n.classList.remove('sel'));
        return node;
      },
      isVisible: () => state.visible,
      toggle() {
        state.visible = !state.visible;
        showClasses();
        return state.visible;
      },
    };
    return ed.nodes;
  }

  const api = { install, findElement, moveToNode, contains };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).nodes = api;
})(typeof self !== 'undefined' ? self : this);
