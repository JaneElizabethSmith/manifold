/*
 * Drag to reorder, in the diagram pane:
 *   - top-level blocks (RUNG, CHART, DIAGRAM, LOOP, BASIC/COMPOSITE/SERVICE): drag the label
 *   - Declaration File type cards: drag the card header
 *   - project file elements (tasks, programs, resources, devices, applications, maps): drag the
 *     name handle onto a sibling; it is the same as pressing Move earlier / Move later
 * A drop indicator follows the pointer. The change is written through the text like every edit.
 */
(function (root) {
  'use strict';

  const DRAG_DISTANCE = 6;
  const FIELD = 'input, select, textarea, button, .diagram-comment';
  const DECORATION = '.ft-lockicon, .ft-jumpicon, .reorder-ghost, .reorder-line';
  const PROJECT_ORDERED = ['res', 'task', 'prog', 'dev', 'dres', 'app', 'map'];

  /** Index at which to insert a dragged element, given where the pointer is among the frames. */
  function insertionIndex(mids, pointer) {
    let i = 0;
    while (i < mids.length && mids[i] < pointer) i++;
    return i;
  }

  /** Moves `list[from]` so that it sits before the element currently at `before` (or at the end). */
  function moveBefore(list, from, before) {
    const [item] = list.splice(from, 1);
    const at = before === null ? list.length : before > from ? before - 1 : before;
    list.splice(at, 0, item);
    return at;
  }

  /**
   * Moves `list[from]` to index `to`, the dragged element's final position: the elements
   * between the two slide one place to make room. This is the arrangement the visual
   * displacement() shows, for a drag in either direction.
   */
  function moveTo(list, from, to) {
    if (from === to) return to;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    return to;
  }

  /**
   * The AST edit for a block drag: the block whose keyword is on `draggedLine` takes the slot
   * of the block on `targetLine`. Both are top-level items, so their source lines identify
   * them; the elements in between keep their order.
   */
  function planBlockMove(ast, draggedLine, targetLine) {
    const item = ast.items.find((it) => it.line === draggedLine);
    const targetItem = ast.items.find((it) => it.line === targetLine);
    if (!item || !targetItem || item === targetItem) return false;
    moveTo(ast.items, ast.items.indexOf(item), ast.items.indexOf(targetItem));
    return true;
  }

  /** A map of key -> rectangle for a set of drawn elements. */
  function rectMapOf(nodes, keyFn) {
    const map = new Map();
    nodes.forEach((n) => {
      const k = keyFn(n);
      if (k != null) map.set(k, n.getBoundingClientRect());
    });
    return map;
  }

  /** Animates every element from its old rectangle (matched by key) to its new one. */
  function playFlipKeyed(nodes, before, keyFn, duration) {
    nodes.forEach((n) => {
      const b = before.get(keyFn(n));
      if (!b || typeof n.animate !== 'function') return;
      const a = n.getBoundingClientRect();
      const dx = b.left - a.left;
      const dy = b.top - a.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      try {
        n.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
          { duration: duration || 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        );
      } catch (e) {
        // Animation is a nicety; the reorder itself has already happened.
      }
    });
  }

  /** The index of the block whose vertical centre is nearest `y`. */
  function nearestCenterY(rects, y) {
    let target = 0;
    let best = Infinity;
    rects.forEach((r, i) => {
      const d = Math.abs(y - (r.top + r.height / 2));
      if (d < best) {
        best = d;
        target = i;
      }
    });
    return target;
  }

  /** The index of the card whose centre is nearest the pointer (x, y). */
  function nearestCenter(rects, x, y) {
    let target = 0;
    let best = Infinity;
    rects.forEach((r, i) => {
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (d < best) {
        best = d;
        target = i;
      }
    });
    return target;
  }

  /**
   * The shift of every card while the card at `from` is dragged to `target`: the cards between
   * the two slide one place to open a gap. `dragged` marks the card that follows the pointer.
   */
  function displacement(rects, from, target) {
    return rects.map((r, i) => {
      if (i === from) return { dx: 0, dy: 0, dragged: true };
      if (target > from && i > from && i <= target)
        return { dx: rects[i - 1].left - r.left, dy: rects[i - 1].top - r.top };
      if (target < from && i >= target && i < from)
        return { dx: rects[i + 1].left - r.left, dy: rects[i + 1].top - r.top };
      return { dx: 0, dy: 0 };
    });
  }

  /** The key two project elements share when they are siblings of one list. */
  function siblingKey(pid) {
    const parts = String(pid).split('|');
    return ['res', 'dev', 'app'].includes(parts[0]) ? parts[0] : parts[0] + '|' + parts[1];
  }

  function install(doc, ed) {
    const view = ed.els.view;
    const pane = doc.getElementById('viewpane');
    const mode = () => ed.mode.get();
    let drag = null;

    const indicator = doc.createElement('div');
    indicator.className = 'reorder-line';
    indicator.hidden = true;
    pane.appendChild(indicator);

    function handleAt(target) {
      if (!target || !target.closest || target.closest(FIELD)) return null;
      const m = mode();
      if (m === 'decl') {
        const head = target.closest('.decl-card-head');
        const card = head && head.closest('.decl-card');
        return card ? { kind: 'card', el: card } : null;
      }
      if (m === 'proj') {
        let g = target.closest('g[data-pid]');
        if (!g) {
          // An application chip's body, header text or eyebrow drags the application itself.
          const wrap = target.closest('.pj-app-wrap');
          const title = wrap && wrap.querySelector('g[data-pid^="app|"]');
          if (title) g = title;
        }
        if (!g) return null;
        const pid = g.getAttribute('data-pid');
        if (!PROJECT_ORDERED.includes(pid.split('|')[0])) return null;
        // Tasks and programs are separate entries: each can be dragged on its own.
        return { kind: 'project', el: g, pid, owner: g };
      }
      const g = target.closest('g[data-rung], g[data-line]');
      if (!g || !g.parentNode || g.parentNode.nodeName.toLowerCase() !== 'svg') return null;
      const line = g.getAttribute('data-rung') || g.getAttribute('data-line');
      const frame = g.parentNode.querySelector(`rect.bframe[data-block-line="${line}"]`);
      return frame ? { kind: 'block', el: g, line: Number(line), frame } : null;
    }

    /**
     * A floating copy of drawn SVG parts that follows the pointer while a block or element is
     * dragged. `view` is the local box of the parts, `client` their box on the screen.
     */
    function makeGhost(parts, local, client) {
      const NS = 'http://www.w3.org/2000/svg';
      const ghost = doc.createElementNS(NS, 'svg');
      ghost.setAttribute('class', 'reorder-ghost');
      ghost.setAttribute('viewBox', `${local.x} ${local.y} ${local.width} ${local.height}`);
      ghost.style.left = client.left + 'px';
      ghost.style.top = client.top + 'px';
      ghost.style.width = client.width + 'px';
      ghost.style.height = client.height + 'px';
      ghost.style.pointerEvents = 'none';
      parts.forEach((part) => {
        part.classList.add('reorder-dim');
        const clone = part.cloneNode(true);
        // The clone must never capture the pointer, or elementFromPoint returns the ghost
        // (which follows the pointer) instead of the real drop target underneath.
        clone.style.pointerEvents = 'none';
        if (clone.querySelectorAll) clone.querySelectorAll('*').forEach((n) => (n.style.pointerEvents = 'none'));
        ghost.appendChild(clone);
      });
      view.appendChild(ghost);
      return ghost;
    }

    /** The drawn parts of a top-level block: its frame and what follows until the next frame. */
    function blockParts(frame) {
      const parts = [];
      let n = frame.nextElementSibling;
      while (n && !n.matches('rect.bframe')) {
        if (!n.matches(DECORATION)) parts.push(n);
        n = n.nextElementSibling;
      }
      return parts;
    }

    function blockFrames() {
      return Array.from(view.querySelectorAll('svg > rect.bframe[data-block-line]'));
    }

    /** The name of a top-level block, read from the label drawn next to its frame. */
    function blockKey(frame) {
      const svg = frame.parentNode;
      const line = frame.getAttribute('data-block-line');
      let label = svg.querySelector(`:scope > g[data-line="${line}"]`) || svg.querySelector(`:scope > g.rt[data-rung="${line}"]`);
      if (!label) {
        let n = frame.nextElementSibling;
        while (n && n.nodeName.toLowerCase() !== 'g') n = n.nextElementSibling;
        label = n;
      }
      return label ? label.textContent.trim() : 'line:' + line;
    }

    const NS = 'http://www.w3.org/2000/svg';
    /**
     * Wraps every top-level block (its frame, comments, label and drawing) in one `<g>`, so the
     * whole block can slide as a unit. The original next sibling is remembered so the wrapper can
     * be undone in place.
     */
    function wrapBlocksList() {
      return blockFrames().map((frame) => {
        const key = blockKey(frame);
        const parts = blockParts(frame);
        const group = doc.createElementNS(NS, 'g');
        group.setAttribute('class', 'reorder-block');
        frame.parentNode.insertBefore(group, frame);
        group.appendChild(frame);
        parts.forEach((p) => group.appendChild(p));
        group.__home = group.nextElementSibling;
        return { frame, group, key };
      });
    }
    function unwrapBlock(group) {
      const parent = group.parentNode;
      if (!parent) return;
      const anchor = group.__home && group.__home.parentNode === parent ? group.__home : null;
      while (group.firstChild) parent.insertBefore(group.firstChild, anchor);
      parent.removeChild(group);
    }
    function clearBlockWraps() {
      view.querySelectorAll('svg > g.reorder-block').forEach((g) => {
        g.style.transform = '';
        g.style.transition = '';
        g.classList.remove('reorder-block-dragging');
        unwrapBlock(g);
      });
      doc.body.classList.remove('reordering');
    }

    function placeLine(x, y, w, h) {
      const rect = pane.getBoundingClientRect();
      indicator.hidden = false;
      indicator.style.left = x - rect.left + 'px';
      indicator.style.top = y - rect.top + 'px';
      indicator.style.width = w + 'px';
      indicator.style.height = h + 'px';
    }

    /** The frame the pointer is over, by bounding box (innermost first). */
    function frameAt(ev) {
      const frames = Array.from(view.querySelectorAll('.pj-app-wrap, .pj-device-resource-wrap, .pj-device-wrap'));
      for (let i = frames.length - 1; i >= 0; i--) {
        const f = frames[i];
        if (drag.handle.el && f.contains && f.contains(drag.handle.el)) continue;
        const r = f.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) return f;
      }
      return null;
    }

    /** Distance from a point to a rectangle (0 when the point is inside it). */
    function distanceTo(rect, x, y) {
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top - y, 0, y - rect.bottom);
      return Math.hypot(dx, dy);
    }

    /** The RESOURCE frame of a device that is nearest the pointer (the whole device is a target). */
    function nearestResourceOf(devWrap, ev) {
      if (!devWrap) return null;
      let best = null;
      let bestD = Infinity;
      devWrap.querySelectorAll('.pj-device-resource-wrap').forEach((f) => {
        const d = distanceTo(f.getBoundingClientRect(), ev.clientX, ev.clientY);
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      });
      return best && best.querySelector('g[data-pid^="dres|"]');
    }

    function projectTarget(ev) {
      const under = doc.elementFromPoint(ev.clientX, ev.clientY);
      let g = under && under.closest && under.closest('g[data-pid]');
      if (!g) {
        // The DEVICE / RESOURCE / APPLICATION frames are pointer-inert wrappers, so fall back to
        // the frame under the pointer and use the name handle inside it.
        const wrap =
          (under && under.closest && under.closest('.pj-device-wrap, .pj-device-resource-wrap, .pj-app-wrap')) ||
          frameAt(ev);
        g = wrap && wrap.querySelector('g[data-pid]');
      }
      if (!g) return null;
      if (g === drag.handle.el || g === drag.handle.owner) return null;
      const from = drag.handle.pid.split('|')[0];
      let to = g.getAttribute('data-pid').split('|')[0];
      // Dropping an application or a mapped block on a whole DEVICE means its nearest resource.
      if (to === 'dev' && (from === 'app' || from === 'map')) {
        const dres = nearestResourceOf(g.closest('.pj-device-wrap'), ev);
        if (!dres) return null;
        g = dres;
        to = 'dres';
      }
      // A whole application can be dropped on a resource, another application or a map (its resource).
      if (from === 'app' && (to === 'dres' || to === 'app' || to === 'map')) return g;
      if (from === 'dres' && to === 'dev') return g;
      // A mapped block can be dropped on a resource, an application or another map (its resource).
      if (from === 'map' && (to === 'dres' || to === 'app' || to === 'map')) return g;
      // A program can be dropped on a task or on another program (it changes task).
      if (from === 'prog' && (to === 'prog' || to === 'task')) return g;
      return siblingKey(g.getAttribute('data-pid')) === siblingKey(drag.handle.pid) ? g : null;
    }

    /** The device and resource a target handle lives in (a DEVICE RESOURCE frame around it). */
    function resourceOfTarget(g) {
      const wrap = g.closest && g.closest('.pj-device-resource-wrap');
      const title = wrap && wrap.querySelector('g[data-pid^="dres|"]');
      if (!title) return null;
      const p = title.getAttribute('data-pid').split('|');
      return { device: p[1], resource: p[2] };
    }

    function clearMarks() {
      indicator.hidden = true;
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      view.querySelectorAll('.reorder-dim').forEach((n) => n.classList.remove('reorder-dim'));
      view.querySelectorAll('.reorder-source, .reorder-target').forEach((n) => n.classList.remove('reorder-source', 'reorder-target'));
      drag.handle.el.style.transform = '';
      drag.handle.el.style.pointerEvents = '';
      doc.body.classList.remove('reordering');
      view.classList.remove('reorder-project');
    }

    function onDown(ev) {
      if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
      const handle = handleAt(ev.target);
      if (!handle) return;
      drag = { handle, x: ev.clientX, y: ev.clientY, active: false, drop: null };
      if (handle.kind === 'block') {
        // The list and the vertical extent of every top-level block, for the displacement.
        const frames = blockFrames();
        const from = frames.findIndex((f) => Number(f.getAttribute('data-block-line')) === handle.line);
        if (from < 0 || frames.length < 2) {
          drag = null;
          return;
        }
        drag.frames = frames;
        drag.from = from;
        drag.rects = frames.map((f) => f.getBoundingClientRect());
        drag.target = from;
      }
      if (handle.kind === 'card') {
        // Remember every card's place so the others can slide aside while this one is dragged.
        const cards = Array.from(view.querySelectorAll('.decl-card'));
        const from = cards.indexOf(handle.el);
        if (from < 0 || cards.length < 2) {
          drag = null;
          return;
        }
        drag.cards = cards;
        drag.from = from;
        drag.rects = cards.map((c) => c.getBoundingClientRect());
        drag.target = from;
      }
    }

    /** Clears every transform the card drag applied. */
    function clearCardTransforms() {
      view.querySelectorAll('.decl-card').forEach((c) => {
        c.style.transform = '';
        c.style.transition = '';
        c.style.pointerEvents = '';
        c.classList.remove('reorder-card-dragging');
      });
      doc.body.classList.remove('reordering');
    }

    function onMove(ev) {
      if (!drag) return;
      const dx = ev.clientX - drag.x;
      const dy = ev.clientY - drag.y;
      if (!drag.active) {
        if (Math.hypot(dx, dy) < DRAG_DISTANCE) return;
        drag.active = true;
        doc.body.classList.add('reordering');
        if (drag.handle.kind === 'project') {
          (drag.handle.owner || drag.handle.el).classList.add('reorder-source');
          // The DEVICE / RESOURCE / APPLICATION frames become drop targets while dragging.
          view.classList.add('reorder-project');
        }
        try {
          if (drag.handle.kind === 'project') {
            // An application drags as its whole chip; the others as the handle itself.
            const el = drag.handle.owner || drag.handle.el;
            const node = drag.handle.pid.split('|')[0] === 'app' ? el.closest('.pj-app-wrap') || el : el;
            const b = node.getBBox();
            drag.ghost = makeGhost([node], { x: b.x, y: b.y, width: b.width, height: b.height }, node.getBoundingClientRect());
          }
        } catch (e) {
          drag.ghost = null; // the drop marker still works without the copy
        }
      }
      ev.preventDefault();
      const h = drag.handle;
      if (drag.ghost) drag.ghost.style.transform = `translate(${dx}px, ${dy}px)`;
      drag.drop = null;
      view.querySelectorAll('.reorder-target').forEach((n) => n.classList.remove('reorder-target'));
      if (h.kind === 'block') {
        if (!drag.blocks) {
          drag.blocks = wrapBlocksList();
          // Raise the dragged block so it is drawn over the ones it passes.
          const dragged = drag.blocks[drag.from];
          if (dragged && dragged.group.parentNode) dragged.group.parentNode.appendChild(dragged.group);
        }
        const from = drag.from;
        const target = nearestCenterY(drag.rects, ev.clientY);
        drag.target = target;
        drag.drop = { from, target };
        const shifts = displacement(drag.rects, from, target);
        drag.blocks.forEach((b, i) => {
          const sh = shifts[i];
          if (sh.dragged) {
            b.group.classList.add('reorder-block-dragging');
            b.group.style.transform = `translateY(${dy}px)`;
          } else {
            b.group.style.transform = sh.dy ? `translateY(${sh.dy}px)` : '';
          }
        });
        indicator.hidden = true;
      } else if (h.kind === 'card') {
        const from = drag.from;
        const target = nearestCenter(drag.rects, ev.clientX, ev.clientY);
        drag.target = target;
        drag.drop = { from, target };
        const shifts = displacement(drag.rects, from, target);
        drag.cards.forEach((c, i) => {
          const s = shifts[i];
          if (s.dragged) {
            c.classList.add('reorder-card-dragging');
            c.style.transform = `translate(${dx}px, ${dy}px)`;
          } else {
            c.style.transform = s.dx || s.dy ? `translate(${s.dx}px, ${s.dy}px)` : '';
          }
        });
        indicator.hidden = true;
      } else {
        const g = projectTarget(ev);
        if (g) {
          const wrap = g.closest && g.closest('.pj-device-wrap, .pj-device-resource-wrap, .pj-app-wrap');
          (wrap || g).classList.add('reorder-target');
          drag.drop = { g };
        }
      }
    }

    /** Moves the dragged block to the target slot and redraws. */
    function commitBlockMove(blocks, from, target) {
      if (from === target) return;
      const lines = blocks.map((b) => Number(b.frame.getAttribute('data-block-line')));
      const draggedLine = lines[from];
      if (draggedLine === undefined) return;
      ed.rewrite((ast) => planBlockMove(ast, draggedLine, lines[target]));
    }

    /** Moves the dragged TYPE item to the target card's slot and redraws. */
    function commitCardMove(cards, from, target) {
      if (from === target) return;
      const itemIndex = (c) => {
        const n = c.querySelector('[data-item-index]');
        return n ? Number(n.getAttribute('data-item-index')) : -1;
      };
      const fromItem = itemIndex(cards[from]);
      const targetItem = itemIndex(cards[target]);
      if (fromItem < 0 || targetItem < 0 || fromItem === targetItem) return;
      const declarationFile = root.IEC && root.IEC.declarationFile;
      const result = declarationFile.tryChange(ed.els.src.value, root.IL, (ast) => {
        moveTo(ast.items, fromItem, targetItem);
      });
      if (result.error) return ed.note(result.error);
      ed.els.src.value = result.text;
      ed.programmaticWrite = true;
      ed.update();
    }

    const els_view = () => view;

    function commitProject() {
      const { g } = drag.drop;
      const dp = drag.handle.pid.split('|');
      const tp = g.getAttribute('data-pid').split('|');
      const pidKey = (n) => n.getAttribute('data-pid');
      const before = rectMapOf(Array.from(view.querySelectorAll('g[data-pid]')), pidKey);
      if (dp[0] === 'prog' && (tp[0] === 'prog' || tp[0] === 'task') && ed.proj && ed.proj.apply && ed.proj.editor) {
        const ast = ed.proj.ast();
        const res = ast.resources.find((r) => r.name === dp[1]);
        const prog = res && res.programs.find((p) => p.name === dp[2]);
        const targetTask = tp[0] === 'task' ? tp[2] : (() => {
          const tr = ast.resources.find((r) => r.name === tp[1]);
          const other = tr && tr.programs.find((p) => p.name === tp[2]);
          return other ? other.task : null;
        })();
        if (prog && (prog.task || null) !== (targetTask || null)) {
          ed.proj.apply((a) => ed.proj.editor.mapProgram(a, dp[1], dp[2], targetTask || ''));
          playFlipKeyed(Array.from(view.querySelectorAll('g[data-pid]')), before, pidKey);
          return;
        }
      }
      if (dp[0] === 'app' && (tp[0] === 'dres' || tp[0] === 'app' || tp[0] === 'map') && ed.proj && ed.proj.apply && ed.proj.editor) {
        const loc = tp[0] === 'dres' ? { device: tp[1], resource: tp[2] } : resourceOfTarget(g);
        if (loc) {
          const ast = ed.proj.ast();
          const a = ast.applications.find((x) => x.name === dp[1]);
          if (a && a.maps.length && a.maps.some((m) => m.device !== loc.device || m.resource !== loc.resource)) {
            ed.proj.apply((next) => ed.proj.editor.moveApplication(next, dp[1], loc.device, loc.resource));
            playFlipKeyed(Array.from(view.querySelectorAll('g[data-pid]')), before, pidKey);
            ed.info(`Moved application ${dp[1]} to ${loc.device}.${loc.resource}`);
            return;
          }
          ed.info(`Application ${dp[1]} is already on ${loc.device}.${loc.resource}`);
          return;
        }
        ed.info(`Could not find a resource for drop target ${g.getAttribute('data-pid')}`);
      }
      if (dp[0] === 'dres' && tp[0] === 'dev' && ed.proj && ed.proj.apply && ed.proj.editor) {
        ed.proj.apply((ast) => ed.proj.editor.moveDeviceResource(ast, dp[1], dp[2], tp[1]));
        playFlipKeyed(Array.from(view.querySelectorAll('g[data-pid]')), before, pidKey);
        return;
      }
      if (dp[0] === 'map' && (tp[0] === 'dres' || tp[0] === 'app' || tp[0] === 'map') && ed.proj && ed.proj.apply && ed.proj.editor) {
        const loc = tp[0] === 'dres' ? { device: tp[1], resource: tp[2] } : resourceOfTarget(g);
        if (loc) {
          const ast = ed.proj.ast();
          const app = ast.applications.find((a) => a.name === dp[1]);
          const cur = app && app.maps.find((m) => m.block === dp[2]);
          if (cur && (cur.device !== loc.device || cur.resource !== loc.resource)) {
            ed.proj.apply((a) => ed.proj.editor.mapBlock(a, dp[1], dp[2], loc.device, loc.resource));
            playFlipKeyed(Array.from(view.querySelectorAll('g[data-pid]')), before, pidKey);
            ed.info(`Moved ${dp[2]} to ${loc.device}.${loc.resource}`);
            return;
          }
          ed.info(`${dp[2]} is already on ${loc.device}.${loc.resource}`);
          return;
        }
        ed.info(`Could not find a resource for drop target ${g.getAttribute('data-pid')}`);
      }
      const same = Array.from(view.querySelectorAll('g[data-pid]')).filter(
        (n) => siblingKey(n.getAttribute('data-pid')) === siblingKey(drag.handle.pid),
      );
      const owner = drag.handle.owner || drag.handle.el;
      const delta = same.indexOf(g) - same.indexOf(owner);
      if (!delta) return;
      owner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const press = doc.getElementById(delta < 0 ? 'projEarlier' : 'projLater');
      for (let i = 0; i < Math.abs(delta) && !press.disabled; i++) press.click();
      playFlipKeyed(Array.from(view.querySelectorAll('g[data-pid]')), before, pidKey);
    }

    function onUp() {
      if (!drag) return;
      const finished = drag;
      if (finished.active && finished.handle.kind === 'block') {
        drag = null;
        const swallow = (e) => {
          e.stopPropagation();
          e.preventDefault();
        };
        view.addEventListener('click', swallow, true);
        setTimeout(() => view.removeEventListener('click', swallow, true), 0);
        const from = finished.from;
        const target = finished.target;
        if (!finished.blocks || from === target) {
          clearBlockWraps();
          return;
        }
        const dragged = finished.blocks[from];
        dragged.group.style.transition = 'transform 90ms ease-out';
        dragged.group.style.transform = `translateY(${finished.rects[target].top - finished.rects[from].top}px)`;
        setTimeout(() => {
          clearBlockWraps();
          try {
            commitBlockMove(finished.blocks, from, target);
          } catch (e) {
            ed.update();
          }
        }, 100);
        return;
      }
      if (finished.active && finished.handle.kind === 'card') {
        drag = null;
        const swallow = (e) => {
          e.stopPropagation();
          e.preventDefault();
        };
        view.addEventListener('click', swallow, true);
        setTimeout(() => view.removeEventListener('click', swallow, true), 0);
        const from = finished.from;
        const target = finished.target;
        if (from === target) {
          clearCardTransforms();
          return;
        }
        // Settle the dragged card into its slot, then commit once it has arrived.
        const dragged = finished.cards[from];
        dragged.style.transition = 'transform 90ms ease-out';
        dragged.style.transform = `translate(${finished.rects[target].left - finished.rects[from].left}px, ${
          finished.rects[target].top - finished.rects[from].top
        }px)`;
        setTimeout(() => {
          clearCardTransforms();
          try {
            commitCardMove(finished.cards, from, target);
          } catch (e) {
            ed.update();
          }
        }, 100);
        return;
      }
      if (finished.active) {
        const swallow = (e) => {
          e.stopPropagation();
          e.preventDefault();
        };
        view.addEventListener('click', swallow, true);
        setTimeout(() => view.removeEventListener('click', swallow, true), 0);
        clearMarks();
        if (finished.drop) {
          try {
            commitProject();
          } catch (e) {
            ed.update();
          }
        }
      }
      drag = null;
    }

    function cancel() {
      if (!drag) return;
      if (drag.active) {
        clearMarks();
        clearCardTransforms();
        clearBlockWraps();
      }
      drag = null;
    }

    view.addEventListener('pointerdown', onDown);
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', onUp);
    doc.addEventListener('pointercancel', cancel);
    doc.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') cancel();
    });
    // A dragged label must not start a native drag or text selection.
    view.addEventListener('dragstart', (ev) => drag && ev.preventDefault());
    return { moveBefore, insertionIndex, siblingKey };
  }

  const api = { install, moveBefore, moveTo, planBlockMove, insertionIndex, siblingKey, nearestCenter, nearestCenterY, displacement };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).reorder = api;
})(typeof self !== 'undefined' ? self : this);
