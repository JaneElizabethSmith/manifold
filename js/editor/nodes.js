/*
 * Connection nodes of a ladder rung: small dots on the rung wire, in the middle of each stretch
 * of wire between two neighbours (power rail, symbol, block pin, bar where paths split or join),
 * where a new element can go. A node is named by the element next to it: `after` / `before` is
 * the source line of that element, `rung` the line of a rung that has no element yet.
 * The renderer always draws them (js/render/ladder.js, `setNodes`); they
 * stay invisible until they are shown:
 *
 *   - the toggle icon in the view options shows or hides them
 *   - holding Ctrl shows them while it is held
 *   - dragging an element shows them as drop targets
 *
 * Clicking a node selects it. The add palette, the branch / split / nest tools then work at that
 * node (ed.nodes.take() hands the node to the ladder commands). Double-clicking a node opens
 * the quick menu with the most common elements. Dragging an existing element onto a node moves it.
 * Dragging the frame of a BRANCH or SPLIT path onto a sibling swaps the two paths. Shift-dragging
 * one instruction onto another swaps their source positions; on a BRANCH group's own frame it
 * swaps the complete parallel block with one instruction. Without Shift a group is only placed
 * on a connection node.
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
   * The owner of a ladder body list: the BRANCH path, SPLIT or SCOPE whose `.body` is `body`.
   * Returns `{ kind, node, parentList, index }` (a branch also carries `group` and `branch`),
   * or null when `body` is a rung's own list.
   */
  function findBodyOwner(ast, body) {
    let found = null;
    function visit(list) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];
        if (e.type === 'BranchGroup') {
          for (const branch of e.branches) {
            if (branch.body === body) {
              found = {
                kind: 'branch',
                group: e,
                branch,
                node: branch,
                parentList: list,
                index: i,
              };
              return;
            }
            visit(branch.body);
            if (found) return;
          }
        } else if (e.body) {
          if (e.body === body) {
            found = {
              kind: e.type === 'Split' ? 'split' : e.type === 'Scope' ? 'scope' : 'node',
              node: e,
              parentList: list,
              index: i,
            };
            return;
          }
          visit(e.body);
          if (found) return;
        }
      }
    }
    (ast.items || []).filter((it) => it.type === 'Rung').some((rung) => {
      visit(rung.body);
      return !!found;
    });
    return found;
  }

  /** Removes a branch or split that just became empty; a one-branch group is inlined. */
  function removeEmptyPath(owner) {
    if (!owner) return;
    if (owner.kind === 'branch') {
      const { group, branch, parentList, index } = owner;
      const at = group.branches.indexOf(branch);
      if (at >= 0) group.branches.splice(at, 1);
      if (group.branches.length) {
        group.line = group.branches[0].line;
        group.endLine = group.branches[group.branches.length - 1].endLine;
      }
      if (!group.branches.length) {
        const groupAt = parentList.indexOf(group);
        if (groupAt >= 0) parentList.splice(groupAt, 1);
      } else if (group.branches.length === 1) {
        // A single remaining parallel path is no longer a branch: inline its body so the
        // drawing collapses onto the main rung line.
        const only = group.branches[0];
        const groupAt = parentList.indexOf(group);
        if (groupAt >= 0) parentList.splice(groupAt, 1, ...only.body);
      }
      return;
    }
    if (owner.kind === 'split') {
      const at = owner.parentList.indexOf(owner.node);
      if (at >= 0) owner.parentList.splice(at, 1);
    }
  }

  /**
   * Moves the element at `from` to the node { after } or { before } (a source line). Returns an
   * error message, or null when the AST was changed.
   */
  function moveToNode(ast, from, node, allowAcross) {
    const sourceRung = rungAt(ast, from);
    const targetRung = node.rung
      ? (ast.items || []).find((it) => it.type === 'Rung' && it.line === node.rung)
      : rungAt(ast, node.after || node.before);
    if (!allowAcross && sourceRung && targetRung && sourceRung !== targetRung)
      return 'Turn on Allow cross-dragging of elements to move between rungs';
    const source = findElement(ast, from);
    if (source && node.rung) {
      // A rung without elements: the element becomes its first.
      const rung = (ast.items || []).find((it) => it.type === 'Rung' && it.line === node.rung);
      if (!rung || rung.body.length) return 'That rung is not empty';
      if (['Split', 'Scope'].includes(source.node.type)) return 'Output paths and scopes cannot be moved this way';
      if (source.list.length === 1 && !(ast.items || []).some((it) => it.type === 'Rung' && it.body === source.list))
        return 'A parallel path needs at least one element';
      source.list.splice(source.index, 1);
      rung.body.push(source.node);
      return null;
    }
    const anchorLine = node.after || node.before;
    const anchor = findElement(ast, anchorLine);
    if (!source || !anchor) return 'That element is not part of a rung';
    if (['Split', 'Scope'].includes(source.node.type)) return 'Output paths and scopes cannot be moved this way';
    if (contains(source.node, anchorLine)) return 'An element cannot be moved into itself';
    if (anchor.node === source.node) return null;
    const owner = findBodyOwner(ast, source.list);
    if (source.list.length === 1 && owner && (owner.kind === 'branch' || owner.kind === 'split')) {
      // Removing the only element empties that path: drop it, and inline the remaining branch
      // when a parallel group is left with just one path.
      source.list.splice(source.index, 1);
      removeEmptyPath(owner);
    } else {
      source.list.splice(source.index, 1);
    }
    // Locate the anchor again: removing a branch may have inlined the list that held it.
    const after = findElement(ast, anchorLine);
    if (!after) return 'That connection node is gone';
    if (after.node.type === 'Scope') {
      // A node on a SCOPE line means inside that SCOPE body, not beside the SCOPE in the rung.
      if (!after.node.body) after.node.body = [];
      after.node.body.splice(node.after ? after.node.body.length : 0, 0, source.node);
      return null;
    }
    const at = after.list.indexOf(after.node);
    after.list.splice(node.after ? at + 1 : at, 0, source.node);
    return null;
  }

  // ---------------------------------------------------------------- swapping by drag

  const isBlock = (e) =>
    !!e && (e.type === 'FbCall' || e.type === 'FunCall' || (e.instance !== undefined && e.op !== undefined));

  const blockName = (e) => (e.type === 'FbCall' ? e.name : e.instance);

  /** A node that can trade places with another instruction: not a path or a SCOPE wrapper. */
  const isSwappable = (e) =>
    !!e && !['BranchGroup', 'Branch', 'Split', 'Scope'].includes(e.type);

  /** The list and index of the instruction drawn at source line `line`. */
  function findInstruction(ast, line) {
    let found = null;
    function visit(list) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];
        if (e.line === line) {
          found = { list, index: i, node: e };
          return;
        }
        if (e.type === 'BranchGroup') {
          for (const branch of e.branches) {
            visit(branch.body);
            if (found) return;
          }
        } else if (e.body) visit(e.body);
      }
    }
    (ast.items || []).filter((it) => it.type === 'Rung').some((rung) => {
      visit(rung.body);
      return !!found;
    });
    return found;
  }

  /** The rung whose body contains the source line `line`. */
  function rungAt(ast, line) {
    let found = false;
    const visit = (list) => {
      for (const e of list) {
        if (e.line === line) {
          found = true;
          return;
        }
        if (e.type === 'BranchGroup') {
          for (const branch of e.branches) {
            visit(branch.body);
            if (found) return;
          }
        } else if (e.body) visit(e.body);
        if (found) return;
      }
    };
    for (const item of ast.items || []) {
      if (item.type !== 'Rung') continue;
      visit(item.body);
      if (found) return item;
    }
    return null;
  }

  /**
   * The unit that moves with the instruction at `line`: a function block carries the SCOPE
   * rows that belong to it. Returns null when the line is a branch, split or scope wrapper.
   */
  function swapUnit(ast, line, allowGroup) {
    const hit = findInstruction(ast, line);
    if (!hit || ((!isSwappable(hit.node)) && !(allowGroup && hit.node.type === 'BranchGroup')))
      return null;
    let end = hit.index + 1;
    if (isBlock(hit.node)) {
      const name = blockName(hit.node);
      while (
        end < hit.list.length &&
        hit.list[end].type === 'Scope' &&
        hit.list[end].instance === name
      )
        end++;
    }
    return { list: hit.list, start: hit.index, end, node: hit.node };
  }

  /** Trades the ranges of two units in place, keeping their source order stable. */
  function swapUnitPositions(a, b) {
    if (a.list === b.list && !(a.end <= b.start || b.end <= a.start)) return false;
    let first = a;
    let second = b;
    if (first.list === second.list && first.start > second.start) {
      first = b;
      second = a;
    }
    const firstNodes = first.list.slice(first.start, first.end);
    const secondNodes = second.list.slice(second.start, second.end);
    if (first.list === second.list) {
      second.list.splice(second.start, secondNodes.length, ...firstNodes);
      first.list.splice(first.start, firstNodes.length, ...secondNodes);
    } else {
      first.list.splice(first.start, firstNodes.length, ...secondNodes);
      second.list.splice(second.start, secondNodes.length, ...firstNodes);
    }
    return true;
  }

  /**
   * Swaps the instructions at two source lines. Function blocks take their attached SCOPE
   * rows along. Both instructions must be in the same rung (or path); their units must not
   * overlap.
   */
  function swapElements(ast, lineA, lineB, allowAcross) {
    if (!allowAcross && (!rungAt(ast, lineA) || rungAt(ast, lineA) !== rungAt(ast, lineB)))
      return false;
    const a = swapUnit(ast, lineA);
    const b = swapUnit(ast, lineB);
    if (!a || !b || a.node === b.node) return false;
    return swapUnitPositions(a, b);
  }

  /**
   * Swaps a whole BRANCH group with one instruction in the same list, so the parallel block
   * moves as a unit into that contact/coil position.
   */
  function swapGroupWithElement(ast, groupLine, elementLine) {
    if (!rungAt(ast, groupLine) || rungAt(ast, groupLine) !== rungAt(ast, elementLine))
      return false;
    const group = swapUnit(ast, groupLine, true);
    const element = swapUnit(ast, elementLine);
    if (!group || !element || group.node.type !== 'BranchGroup') return false;
    if (group.list !== element.list || group.node === element.node) return false;
    return swapUnitPositions(group, element);
  }

  /** The BRANCH path that starts on `line`, with its group and index. */
  function findBranchPath(ast, line) {
    let found = null;
    function visit(list) {
      for (const e of list) {
        if (e.type === 'BranchGroup') {
          e.branches.forEach((branch, index) => {
            if (branch.line === line) found = { group: e, branch, index };
          });
          if (found) return;
          for (const branch of e.branches) {
            visit(branch.body);
            if (found) return;
          }
        } else if (e.body) visit(e.body);
      }
    }
    (ast.items || []).filter((it) => it.type === 'Rung').some((rung) => {
      visit(rung.body);
      return !!found;
    });
    return found;
  }

  /** Swaps two parallel BRANCH paths of the same group. */
  function swapBranches(ast, lineA, lineB) {
    const a = findBranchPath(ast, lineA);
    const b = findBranchPath(ast, lineB);
    if (!a || !b || a.group !== b.group || a.index === b.index) return false;
    a.group.branches[a.index] = b.branch;
    b.group.branches[b.index] = a.branch;
    a.group.line = a.group.branches[0].line;
    a.group.endLine = a.group.branches[a.group.branches.length - 1].endLine;
    return true;
  }

  /** The SPLIT path that starts on `line`. */
  function findSplitPath(ast, line) {
    let found = null;
    function visit(list) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];
        if (e.type === 'Split') {
          if (e.line === line) {
            found = { list, index: i, node: e };
            return;
          }
          visit(e.body);
        } else if (e.body) visit(e.body);
      }
    }
    (ast.items || []).filter((it) => it.type === 'Rung').some((rung) => {
      visit(rung.body);
      return !!found;
    });
    return found;
  }

  /** Swaps two SPLIT paths of the same fan, leaving the main/tail path alone. */
  function swapSplits(ast, lineA, lineB) {
    const a = findSplitPath(ast, lineA);
    const b = findSplitPath(ast, lineB);
    if (!a || !b || a.list !== b.list || a.node === b.node) return false;
    const lo = Math.min(a.index, b.index);
    const hi = Math.max(a.index, b.index);
    for (let i = lo; i <= hi; i++) if (a.list[i].type !== 'Split') return false;
    a.list[a.index] = b.node;
    b.list[b.index] = a.node;
    return true;
  }

  /**
   * The fan that draws the path starting on `line`: its consecutive SPLIT blocks and the main
   * tail after them. A path is either `{ kind: 'split', split }` or `{ kind: 'tail' }`.
   */
  function findFanPath(ast, line) {
    let found = null;
    function visit(list) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];
        if (e.type === 'BranchGroup') {
          for (const branch of e.branches) {
            visit(branch.body);
            if (found) return;
          }
          continue;
        }
        if (e.type === 'Split') {
          let j = i;
          while (j < list.length && list[j].type === 'Split') j++;
          const splits = list.slice(i, j);
          const tail = list.slice(j);
          for (const split of splits) {
            if (split.line === line) {
              found = { list, start: i, splitEnd: j, splits, tail, kind: 'split', split };
              break;
            }
          }
          if (!found && tail.length && tail[0].line === line)
            found = { list, start: i, splitEnd: j, splits, tail, kind: 'tail' };
          if (found) return;
          for (const split of splits) {
            visit(split.body);
            if (found) return;
          }
          i = j - 1;
          continue;
        }
        if (e.body) visit(e.body);
      }
    }
    for (const item of ast.items || []) {
      if (item.type !== 'Rung') continue;
      visit(item.body);
      if (found) return found;
    }
    return null;
  }

  /**
   * Swaps two paths of one fan, including the main tail path that has no SPLIT keyword of its
   * own. Moving a SPLIT onto the tail exchanges their bodies, so the chosen output returns on
   * the main wire and the old main path drops into a SPLIT.
   */
  function swapFanPaths(ast, lineA, lineB) {
    const a = findFanPath(ast, lineA);
    const b = findFanPath(ast, lineB);
    if (!a || !b || a.list !== b.list || a.start !== b.start) return false;
    if (a.kind === 'split' && b.kind === 'split') {
      const atA = a.list.indexOf(a.split);
      const atB = b.list.indexOf(b.split);
      if (atA < 0 || atB < 0 || atA === atB) return false;
      a.list[atA] = b.split;
      a.list[atB] = a.split;
      return true;
    }
    const splitInfo = a.kind === 'split' ? a : b.kind === 'split' ? b : null;
    const tailInfo = a.kind === 'tail' ? a : b.kind === 'tail' ? b : null;
    if (!splitInfo || !tailInfo) return false;
    const split = splitInfo.split;
    const tail = splitInfo.list.slice(splitInfo.splitEnd);
    if (!tail.length) return false;
    const body = split.body;
    split.body = tail;
    splitInfo.list.splice(splitInfo.splitEnd, tail.length, ...body);
    return true;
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
        rung: Number(g.getAttribute('data-node-rung')) || 0,
      };
    };

    function showClasses() {
      view.classList.toggle('nodes-visible', state.visible);
      view.classList.toggle('nodes-held', state.held || state.dragging);
    }

    function setCurrent(node) {
      view.querySelectorAll('.ld-node.sel').forEach((n) => n.classList.remove('sel'));
      state.current = node ? { after: node.after, before: node.before, rung: node.rung } : null;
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
        if (swapDrag) finishSwap(false);
      }
    });
    const release = () => {
      state.held = false;
      showClasses();
    };
    doc.addEventListener('keyup', (ev) => ev.key === 'Control' && release());
    doc.defaultView.addEventListener('blur', release);

    // ---------------------------------------------------------- dragging an element onto a node

    /** The BRANCH or SPLIT path under the pointer, if any. */
    const pathOf = (el) =>
      el &&
      el.closest &&
      el.closest('[data-ld-kind="branch"], [data-ld-kind="split"], [data-ld-kind="tail"]');

    /** The instruction group at the pointer, unless the pointer is on the path frame itself. */
    const leafIn = (target, path) => {
      const g = target.closest && target.closest('g[data-line]');
      if (!g) return null;
      if (path && (!path.contains(g) || g === path)) return null;
      return g;
    };

    const centerOf = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
    };

    const clearPathSwap = () => {
      view.querySelectorAll('.ld-path-target, .ld-path-shifting').forEach((el) => {
        el.classList.remove('ld-path-target', 'ld-path-shifting');
        el.style.transform = '';
      });
    };
    const clearElementSwap = () => {
      view.querySelectorAll('.ld-element-target, .ld-element-shifting').forEach((el) => {
        el.classList.remove('ld-element-target', 'ld-element-shifting');
        el.style.transform = '';
      });
    };
    const resetSwap = (d) => {
      if (!d) return;
      d.sourceEl.classList.remove(
        'ld-path-dragging',
        'ld-path-shifting',
        'ld-path-settling',
        'ld-element-dragging',
        'ld-element-shifting',
        'ld-element-settling',
      );
      d.sourceEl.style.transform = '';
      d.sourceEl.style.pointerEvents = '';
      clearPathSwap();
      clearElementSwap();
    };

    let swapDrag = null;
    let drag = null;

    function startPathSwap(ev, pathEl) {
      const kind = pathEl.getAttribute('data-ld-kind');
      if (!['branch', 'split', 'tail'].includes(kind)) return false;
      const from = Number(pathEl.getAttribute('data-ld-from'));
      const to = Number(pathEl.getAttribute('data-ld-to'));
      if (!from) return false;
      const parent = pathEl.parentNode;
      const group = pathEl.getAttribute('data-ld-group') || '';
      const peers = Array.from(
        view.querySelectorAll(
          kind === 'branch'
            ? '[data-ld-kind="branch"]'
            : '[data-ld-kind="split"], [data-ld-kind="tail"]',
        ),
      ).filter((el) => {
        if (el === pathEl) return false;
        if (kind === 'branch') return (el.getAttribute('data-ld-group') || '') === group;
        return el.parentNode === parent;
      });
      if (!peers.length) return false;
      const rect = pathEl.getBoundingClientRect();
      const viewRect = view.getBoundingClientRect();
      ev.preventDefault();
      swapDrag = {
        mode: 'path',
        sourceEl: pathEl,
        sourceKind: kind,
        sourceLine: from,
        sourceTo: to,
        startX: ev.clientX,
        startY: ev.clientY,
        active: false,
        target: null,
        centers: new Map(peers.map((el) => [el, centerOf(el)])),
        sourceCenter: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        minDy: viewRect.top - rect.top + 6,
        maxDy: viewRect.bottom - rect.bottom - 6,
      };
      if (swapDrag.maxDy < swapDrag.minDy) swapDrag.minDy = swapDrag.maxDy = 0;
      return true;
    }

    function startElementSwap(ev, el, options) {
      const asGroup = !!(options && options.group);
      const line = Number(el.getAttribute('data-line'));
      const ast = ed.tryParse();
      const rung = ast && rungAt(ast, line);
      const sourceUnit = ast && swapUnit(ast, line, asGroup);
      if (
        !line ||
        !rung ||
        !ast ||
        !sourceUnit ||
        (asGroup && sourceUnit.node.type !== 'BranchGroup')
      )
        return false;
      // Every instruction that can trade places with this one. A whole branch group only swaps
      // with elements in the same list, so it stays a series element of that rung/path. The
      // cross-drag toggle lifts the same-rung limit for individual instructions.
      const cross = !!ed.crossDragEnabled;
      const candidates = new Map();
      view.querySelectorAll('g[data-line]').forEach((g) => {
        const n = Number(g.getAttribute('data-line'));
        if (!n || n === line || candidates.has(n)) return;
        if (!cross && rungAt(ast, n) !== rung) return;
        const unit = swapUnit(ast, n);
        if (!unit) return;
        if (asGroup && unit.list !== sourceUnit.list) return;
        candidates.set(n, g);
      });
      if (!candidates.size) return false;
      const rect = el.getBoundingClientRect();
      const viewRect = view.getBoundingClientRect();
      ev.preventDefault();
      swapDrag = {
        mode: asGroup ? 'group' : 'element',
        sourceEl: el,
        sourceLine: line,
        ast,
        candidates,
        startX: ev.clientX,
        startY: ev.clientY,
        active: false,
        target: null,
        targetEl: null,
        centers: new Map(Array.from(candidates.values()).map((g) => [g, centerOf(g)])),
        sourceCenter: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        minDx: viewRect.left - rect.left + 6,
        maxDx: viewRect.right - rect.right - 6,
        minDy: viewRect.top - rect.top + 6,
        maxDy: viewRect.bottom - rect.bottom - 6,
      };
      if (swapDrag.maxDx < swapDrag.minDx) swapDrag.minDx = swapDrag.maxDx = 0;
      if (swapDrag.maxDy < swapDrag.minDy) swapDrag.minDy = swapDrag.maxDy = 0;
      return true;
    }

    function pathTargetAt(ev) {
      for (const [el, center] of swapDrag.centers) {
        const r = center.rect;
        // Sibling paths are stacked vertically; only the row under the pointer matters.
        // Ignoring X keeps narrower sibling paths reachable while the drag is axis-locked.
        if (ev.clientY >= r.top && ev.clientY <= r.bottom) return el;
      }
      return null;
    }

    function elementTargetAt(ev) {
      const under = doc.elementFromPoint ? doc.elementFromPoint(ev.clientX, ev.clientY) : null;
      const g = under && under.closest && under.closest('g[data-line]');
      if (g) {
        const line = Number(g.getAttribute('data-line'));
        if (swapDrag.candidates.has(line)) return swapDrag.candidates.get(line);
      }
      // A small snap to the nearest instruction makes labels and wires easy to hit.
      let best = null;
      let nearest = 60;
      for (const [el, center] of swapDrag.centers) {
        const d = Math.hypot(center.x - ev.clientX, center.y - ev.clientY);
        if (d < nearest) {
          nearest = d;
          best = el;
        }
      }
      return best;
    }

    function onSwapMove(ev) {
      const d = swapDrag;
      if (!d) return;
      const pathMode = d.mode === 'path';
      const dx = pathMode
        ? 0
        : Math.max(d.minDx, Math.min(d.maxDx, ev.clientX - d.startX));
      const dy = Math.max(d.minDy, Math.min(d.maxDy, ev.clientY - d.startY));
      if (!d.active) {
        if (pathMode ? Math.abs(dy) < DRAG_DISTANCE : Math.hypot(dx, dy) < DRAG_DISTANCE)
          return;
        d.active = true;
        ev.preventDefault();
        d.sourceEl.classList.add(pathMode ? 'ld-path-dragging' : 'ld-element-dragging');
        if (d.mode === 'element') d.sourceEl.style.pointerEvents = 'none';
      }
      ev.preventDefault();
      d.sourceEl.style.transform = pathMode
        ? `translateY(${dy}px)`
        : `translate(${dx}px, ${dy}px)`;
      const targetEl = pathMode ? pathTargetAt(ev) : elementTargetAt(ev);
      if (targetEl !== d.targetEl) {
        if (pathMode) clearPathSwap();
        else clearElementSwap();
        d.targetEl = targetEl;
        d.target = targetEl ? centerOf(targetEl) : null;
        if (targetEl) {
          const shiftClass = pathMode ? 'ld-path-shifting' : 'ld-element-shifting';
          targetEl.classList.add(
            pathMode ? 'ld-path-target' : 'ld-element-target',
            shiftClass,
          );
          targetEl.style.transform = pathMode
            ? `translateY(${d.sourceCenter.y - d.target.y}px)`
            : `translate(${d.sourceCenter.x - d.target.x}px, ${d.sourceCenter.y - d.target.y}px)`;
        }
      }
    }

    /** Animates freshly redrawn elements from their old on-screen places to their new ones. */
    function flipSwappedElements(records) {
      const win = doc.defaultView;
      const nextFrame =
        win && win.requestAnimationFrame
          ? win.requestAnimationFrame.bind(win)
          : (fn) => setTimeout(fn, 16);
      records.forEach(({ line, rect }) => {
        if (!line || !rect) return;
        // The outermost group with this source line is the instruction's own drawing.
        const el = view.querySelector(`g[data-line="${line}"]`);
        if (!el) return;
        const now = el.getBoundingClientRect();
        const dx = rect.left - now.left;
        const dy = rect.top - now.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
        el.classList.add('ld-element-flip');
        el.style.transform = `translate(${dx}px, ${dy}px)`;
        el.getBoundingClientRect(); // commit the starting transform before transitioning away
        nextFrame(() => {
          el.style.transform = '';
        });
        setTimeout(() => {
          el.classList.remove('ld-element-flip');
          el.style.transform = '';
        }, 300);
      });
    }

    function finishSwap(commit) {
      const d = swapDrag;
      swapDrag = null;
      if (!d) return;
      doc.removeEventListener('pointermove', onSwapMove);
      doc.removeEventListener('pointerup', onSwapUp);
      doc.removeEventListener('pointercancel', onSwapCancel);
      if (!d.active) {
        resetSwap(d);
        return;
      }
      state.swallow = true;
      setTimeout(() => (state.swallow = false), 350);
      const finishCommit = (targetLine) => {
        return ed.rewrite((ast) => {
          const ok =
            d.mode === 'element'
              ? swapElements(ast, d.sourceLine, targetLine, !!ed.crossDragEnabled)
              : d.mode === 'group'
                ? swapGroupWithElement(ast, d.sourceLine, targetLine)
                : d.sourceKind === 'branch'
                  ? swapBranches(ast, d.sourceLine, targetLine)
                  : swapFanPaths(ast, d.sourceLine, targetLine);
          if (!ok) return false;
          try {
            root.IL.parse(root.IL.print(ast));
          } catch (e) {
            ed.note('That swap would make the rung invalid');
            return false;
          }
          return true;
        });
      };
      if (commit && d.target) {
        const targetLine = Number(
          d.targetEl.getAttribute(
            d.mode === 'path' ? 'data-ld-from' : 'data-line',
          ),
        );
        if (d.mode !== 'path') {
          // Instructions and whole groups first settle into the sibling's slot with the old
          // wires, then the source is swapped. The freshly redrawn drawings start at those
          // on-screen positions and glide to their new place (FLIP), so a block and a coil
          // with different widths no longer jump when the layout is recomputed.
          d.sourceEl.classList.remove('ld-element-dragging');
          d.sourceEl.classList.add('ld-element-settling');
          d.sourceEl.style.transform = `translate(${d.target.x - d.sourceCenter.x}px, ${
            d.target.y - d.sourceCenter.y
          }px)`;
          setTimeout(() => {
            const records = [
              { line: d.sourceLine, rect: d.sourceEl.getBoundingClientRect() },
              { line: targetLine, rect: d.targetEl.getBoundingClientRect() },
            ];
            if (finishCommit(targetLine)) flipSwappedElements(records);
            else resetSwap(d);
          }, 110);
          return;
        }
        // The sibling already stands in the source slot. Only the dragged path has to settle
        // the last few pixels before the source order is swapped.
        d.sourceEl.classList.remove('ld-path-dragging');
        d.sourceEl.classList.add('ld-path-settling');
        d.sourceEl.style.transform = `translateY(${d.target.y - d.sourceCenter.y}px)`;
        setTimeout(() => {
          if (!targetLine || !finishCommit(targetLine)) resetSwap(d);
        }, 110);
        return;
      }
      d.sourceEl.classList.remove(
        d.mode === 'path' ? 'ld-path-dragging' : 'ld-element-dragging',
      );
      d.sourceEl.classList.add(
        d.mode === 'path' ? 'ld-path-shifting' : 'ld-element-shifting',
      );
      d.sourceEl.style.transform = '';
      setTimeout(() => resetSwap(d), 110);
    }

    function onSwapUp() {
      finishSwap(true);
    }
    function onSwapCancel() {
      finishSwap(false);
    }

    view.addEventListener('pointerdown', (ev) => {
      if (!ldMode() || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const path = pathOf(ev.target);
      const leaf = leafIn(ev.target, path);
      if (ev.shiftKey) {
        if (!leaf) {
          // Shift on a branch path frame also picks up the whole parallel block: the frame is
          // the most visible handle, but swapping the group needs the Shift modifier.
          if (path && path.getAttribute('data-ld-kind') === 'branch') {
            const groupLine = path.getAttribute('data-ld-group');
            const groupEl = groupLine
              ? view.querySelector(`g[data-line="${groupLine}"]`)
              : null;
            if (groupEl && startElementSwap(ev, groupEl, { group: true })) {
              doc.addEventListener('pointermove', onSwapMove);
              doc.addEventListener('pointerup', onSwapUp);
              doc.addEventListener('pointercancel', onSwapCancel);
              return;
            }
          }
          return;
        }
        // Shift swaps individual elements; on the group's own frame it swaps the entire
        // parallel block with one instruction. Without Shift the group is only placed on a
        // connection node, like any other element.
        const ast = ed.tryParse();
        const hit = ast && findInstruction(ast, Number(leaf.getAttribute('data-line')));
        const asGroup = !!(hit && hit.node.type === 'BranchGroup');
        if (!startElementSwap(ev, leaf, asGroup ? { group: true } : undefined)) return;
        doc.addEventListener('pointermove', onSwapMove);
        doc.addEventListener('pointerup', onSwapUp);
        doc.addEventListener('pointercancel', onSwapCancel);
        return;
      }
      if (path && !leaf) {
        if (!startPathSwap(ev, path)) return;
        doc.addEventListener('pointermove', onSwapMove);
        doc.addEventListener('pointerup', onSwapUp);
        doc.addEventListener('pointercancel', onSwapCancel);
        return;
      }
      if (nodeOf(ev.target) || (ev.target.closest && ev.target.closest('.diagram-comment, [data-rung]'))) return;
      const g = leaf || (ev.target.closest && ev.target.closest('g[data-line]'));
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
      const target = { after: done.target.after, before: done.target.before, rung: done.target.rung };
      let message = null;
      ed.rewrite((ast) => {
        message = moveToNode(ast, done.line, target, !!ed.crossDragEnabled);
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

  const api = {
    install,
    findElement,
    moveToNode,
    contains,
    findInstruction,
    swapElements,
    swapGroupWithElement,
    findBranchPath,
    swapBranches,
    findSplitPath,
    swapSplits,
    findFanPath,
    swapFanPaths,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).nodes = api;
})(typeof self !== 'undefined' ? self : this);
