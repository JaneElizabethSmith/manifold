/*
 * Connect mode of the project file view. The connection points of the drawing (js/render/project.js,
 * `.pj-port`) are always visible; with the Connect tool switched on, two points are joined by
 * clicking them one after the other (or by dragging from one to the other):
 *
 *   task or BACKGROUND  <->  program instance   the program runs in that task (or in the background)
 *   mapped block        <->  resource           the application block is mapped to that resource
 *   application         <->  resource           a new function block instance of the application is mapped there
 *                                               (its name is asked for)
 *
 * Esc drops a half-made connection, and then leaves the mode. Connections are edits of the text,
 * made through ed.proj.apply like every other edit of a project file.
 */
(function (root) {
  'use strict';

  const DRAG_DISTANCE = 6;

  /** The edit that joins two connection keys ('kind|a|b'), or an error message. */
  function connectionOf(keyA, keyB) {
    const a = String(keyA).split('|');
    const b = String(keyB).split('|');
    const kinds = (x, y) => (a[0] === x && b[0] === y ? [a, b] : b[0] === x && a[0] === y ? [b, a] : null);
    let pair = kinds('task', 'prog') || kinds('bg', 'prog');
    if (pair) {
      const [source, prog] = pair;
      if (source[1] !== prog[1]) return { error: 'A program can only run in a task of its own resource.' };
      return { kind: 'program', resource: prog[1], program: prog[2], task: source[0] === 'task' ? source[2] : '' };
    }
    pair = kinds('app', 'dres');
    if (pair) {
      const [app, res] = pair;
      return { kind: 'newblock', app: app[1], device: res[1], resource: res[2] };
    }
    pair = kinds('map', 'dres');
    if (pair) {
      const [map, res] = pair;
      return { kind: 'block', app: map[1], block: map[2], device: res[1], resource: res[2] };
    }
    return { error: 'These two points cannot be connected.' };
  }

  /**
   * The connection key of a project element, from its pid. A task, program instance and device
   * resource each own a point; an application owns one too (its resource is chosen on the drop).
   * A device has no point, so it returns null.
   */
  function portKeyForPid(pid) {
    const p = String(pid).split('|');
    if (p[0] === 'task' || p[0] === 'prog' || p[0] === 'dres') return p.join('|');
    if (p[0] === 'app') return 'app|' + p[1] + '|';
    return null;
  }

  /** Whether a point of kind `kind` (resource `r` for tasks and programs) may be the partner of `key`. */
  function compatible(key, other) {
    return !connectionOf(key, other).error;
  }

  function install(doc, ed) {
    const view = ed.els.view;
    const state = { active: false, pending: null, swallow: false };
    const keyOf = (el) => {
      const g = el && el.closest && el.closest('.pj-port');
      return g ? { el: g, key: g.getAttribute('data-port') } : null;
    };
    /**
     * The connection point under `el`: the port dot itself, or the box of a project element that
     * has one (its task / program / resource / application). This lets the person click the box.
     */
    const portFor = (el) => {
      const direct = keyOf(el);
      if (direct) return direct;
      if (!el || !el.closest) return null;
      const bg = el.closest('.pj-background-card');
      if (bg) {
        const res = bg.getAttribute('data-bg-resource');
        return res ? { el: bg, key: 'bg|' + res + '|' } : null;
      }
      const g = el.closest('g[data-pid]');
      if (!g) return null;
      const key = portKeyForPid(g.getAttribute('data-pid'));
      if (!key) return null;
      return view.querySelector('.pj-port[data-port="' + key + '"]') ? { el: g, key } : null;
    };
    const ports = () => Array.from(view.querySelectorAll('.pj-port'));

    function paint() {
      view.classList.toggle('connecting', state.active);
      ports().forEach((p) => {
        const key = p.getAttribute('data-port');
        p.classList.toggle('pending', !!state.pending && key === state.pending);
        p.classList.toggle('can-connect', !!state.pending && key !== state.pending && compatible(state.pending, key));
      });
    }

    function setActive(on) {
      const wasActive = state.active;
      state.active = !!on && ed.mode.get() === 'proj';
      state.pending = null;
      paint();
      if (ed.floating) ed.floating.refresh();
      if (state.active) ed.info('Connect element: click a task (or BACKGROUND) and a program instance, or a mapped block and a resource. Esc stops.');
      else if (wasActive && ed.restoreStatus) ed.restoreStatus();
    }

    function join(keyA, keyB, at) {
      const c = connectionOf(keyA, keyB);
      state.pending = null;
      if (c.error) {
        paint();
        return ed.note(c.error);
      }
      const E = ed.proj.editor;
      if (c.kind === 'newblock') {
        const where = at || { x: 200, y: 200 };
        if (!ed.floating || !ed.floating.ask) return ed.note('Select the application and use Add > Map instead.');
        return ed.floating.ask(where.x, where.y, `Function block instance of ${c.app} to map to ${c.device}.${c.resource}`, (name) =>
          ed.proj.apply((ast) => E.mapBlock(ast, c.app, name, c.device, c.resource)),
        );
      }
      ed.proj.apply((ast) =>
        c.kind === 'program'
          ? E.mapProgram(ast, c.resource, c.program, c.task)
          : E.mapBlock(ast, c.app, c.block, c.device, c.resource),
      );
    }

    function choose(port, at) {
      if (!state.pending) {
        state.pending = port.key;
        paint();
      } else if (state.pending === port.key) {
        state.pending = null;
        paint();
      } else join(state.pending, port.key, at);
    }

    view.addEventListener(
      'click',
      (ev) => {
        if (state.swallow) {
          state.swallow = false;
          ev.stopPropagation();
          ev.preventDefault();
          return;
        }
        if (!state.active) {
          const dot = keyOf(ev.target);
          if (!dot) return;
          ev.stopPropagation();
          ev.preventDefault();
          return ed.info('Switch on the Connect tool to join connection points.');
        }
        const port = portFor(ev.target);
        if (!port) return;
        ev.stopPropagation();
        ev.preventDefault();
        choose(port, { x: ev.clientX, y: ev.clientY });
      },
      true,
    );

    // Dragging from one point and releasing on another joins them as well.
    let drag = null;
    view.addEventListener('pointerdown', (ev) => {
      const port = state.active && ev.button === 0 ? portFor(ev.target) : null;
      if (port) drag = { port, x: ev.clientX, y: ev.clientY, moved: false };
    });
    doc.addEventListener('pointermove', (ev) => {
      if (drag && !drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) >= DRAG_DISTANCE) {
        drag.moved = true;
        state.pending = drag.port.key;
        paint();
      }
    });
    doc.addEventListener('pointerup', (ev) => {
      if (!drag) return;
      const done = drag;
      drag = null;
      if (!done.moved) return;
      state.swallow = true;
      setTimeout(() => (state.swallow = false), 0);
      const target = portFor(doc.elementFromPoint(ev.clientX, ev.clientY));
      if (target && target.key !== done.port.key) join(done.port.key, target.key, { x: ev.clientX, y: ev.clientY });
      else {
        state.pending = null;
        paint();
      }
    });

    doc.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !state.active) return;
      if (state.pending) {
        state.pending = null;
        paint();
      } else setActive(false);
    });

    const baseUpdate = ed.update;
    ed.update = function () {
      const result = baseUpdate.apply(this, arguments);
      // The half-made connection must survive the redraw that selecting a point causes;
      // only leaving the mode drops it.
      if (state.active && ed.mode.get() !== 'proj') {
        state.active = false;
        state.pending = null;
      }
      paint();
      return result;
    };

    ed.connect = {
      isActive: () => state.active,
      toggle: () => setActive(!state.active),
      stop: () => setActive(false),
    };
    return ed.connect;
  }

  const api = { install, connectionOf, compatible, portKeyForPid };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).connect = api;
})(typeof self !== 'undefined' ? self : this);
