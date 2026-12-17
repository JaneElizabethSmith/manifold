/*
 * Graphical editing of a holon block (.hd).
 *
 * Layout (never changes the source): drag an instance inside a COMPOSITE and drag the corner
 * handle to resize its outline. One drag is one Undo step. "Reset layout" forgets both.
 *
 * Source (through the helpers of hd-edit.js): the toolbar adds an event, a variable, an ordinary
 * instance or a predefined IEC 61499 event function-block instance; "Connect pins" joins any two
 * compatible pins, while the directed BASIC modes connect VAR variables to algorithm inputs or
 * algorithm outputs to VAR variables; Delete removes the selected declaration or wire together
 * with what refers to it; Rename renames it together with its references.
 *
 * Adapter bundles (visual only, the source never changes): click a block in a COMPOSITE, Shift+click a
 * second one and press "Bundle as adapter" to draw all connections between them as one orange
 * plug/socket wire. "Expand adapters" shows every bundle as its single wires, "Expand selected" does so
 * for one, "Ungroup" forgets a bundle. Bundles are kept in the layout sidecar (see hd-bundles.js).
 *
 * Exposes on `ed.hd`: getLayoutDocument, setLayoutDocument, getLayoutHistorySnapshot,
 * restoreLayoutHistorySnapshot, and the pure helpers clampPosition and clampOutline.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../render/hd-layout.js'), require('../../render/fbd-layout.js'), require('../hd-edit.js'), require('../../validation/holon.js'), require('../../il.js'), require('../../hd-event-blocks.js'), require('../../hd-bundles.js'));
  else (root.IEC.commands = root.IEC.commands || {}).hd = factory(root.IEC.hdLayout, root.IEC.fbdLayout, root.IEC.hdEdit, root.IEC.holonValidation, root.IL, root.IEC.hdEventBlocks, root.IEC.hdBundles);
})(typeof self !== 'undefined' ? self : this, function (hdLayout, fbdLayout, hdEdit, holonValidation, IL, eventBlocks, hdBundles) {
  'use strict';

  const GRID = 10;
  const EDGE = 8; // keep this much space between an instance and the outline
  const snap = (v) => Math.round(v / GRID) * GRID;

  /**
   * Keeps an instance inside the outline: its body, its stubs and the labels of the outline's
   * own pins. `box` has bw, bh (the body) and stubIn, stubOut; `area` has w, h, marginL, marginR.
   */
  function clampPosition(pos, box, area) {
    const minX = area.marginL + box.stubIn;
    const maxX = area.w - area.marginR - box.stubOut - box.bw;
    const minY = EDGE + 14; // room for the instance name above the block
    const maxY = area.h - EDGE - box.bh;
    return {
      x: Math.round(Math.min(Math.max(pos.x, minX), Math.max(minX, maxX))),
      y: Math.round(Math.min(Math.max(pos.y, minY), Math.max(minY, maxY))),
    };
  }

  /** The outline never gets smaller than its pins and instances need. */
  function clampOutline(size, min) {
    return {
      w: Math.round(Math.max(size.w, min.w, hdLayout.MIN_OUTLINE.w)),
      h: Math.round(Math.max(size.h, min.h, hdLayout.MIN_OUTLINE.h)),
    };
  }

  // Pins in the BASIC internal view carry their source owner and visual direction.
  // Local VAR and STRUCT-member pins are bidirectional; VAR_IN_OUT algorithm and block ports
  // are also usable in either direction.
  const isBasicVarPin = (pin) =>
    !!pin &&
    pin.context === 'algorithm' &&
    pin.owner === 'local' &&
    ['in', 'out', 'io'].includes(pin.side);
  const isBasicAlgorithmPort = (pin, direction) => {
    if (!pin || pin.context !== 'algorithm' || pin.owner !== 'inst') return false;
    return direction === 'input' ? pin.side === 'in' || pin.side === 'io' : pin.side === 'out' || pin.side === 'io';
  };
  const isBasicBlockPort = (pin, direction) => {
    if (!pin || pin.context !== 'algorithm' || pin.owner !== 'port') return false;
    return direction === 'input' ? pin.side === 'out' || pin.side === 'io' : pin.side === 'in' || pin.side === 'io';
  };

  const BASIC_CONNECT_MODES = [
    'var-to-algorithm',
    'algorithm-to-var',
    'var-to-port',
    'port-to-var',
  ];
  const isBasicConnectMode = (mode) => BASIC_CONNECT_MODES.includes(mode);

  function basicAlgorithmPinEligible(pin, mode) {
    if (mode === 'var-to-algorithm') return isBasicVarPin(pin) || isBasicAlgorithmPort(pin, 'input');
    if (mode === 'algorithm-to-var') return isBasicAlgorithmPort(pin, 'output') || isBasicVarPin(pin);
    if (mode === 'var-to-port') return isBasicVarPin(pin) || isBasicBlockPort(pin, 'output');
    if (mode === 'port-to-var') return isBasicBlockPort(pin, 'input') || isBasicVarPin(pin);
    return false;
  }

  /** Returns source and target references for a directed connection in the BASIC three-column view. */
  function basicAlgorithmConnection(a, b, mode) {
    let source;
    let target;
    const pairs = {
      'var-to-algorithm': [isBasicVarPin, (pin) => isBasicAlgorithmPort(pin, 'input'), 'Select one VAR-column value and one algorithm input port'],
      'algorithm-to-var': [(pin) => isBasicAlgorithmPort(pin, 'output'), isBasicVarPin, 'Select one algorithm output port and one VAR-column value'],
      'var-to-port': [isBasicVarPin, (pin) => isBasicBlockPort(pin, 'output'), 'Select one VAR-column value and one BASIC output port'],
      'port-to-var': [(pin) => isBasicBlockPort(pin, 'input'), isBasicVarPin, 'Select one BASIC input port and one VAR-column value'],
    };
    const pair = pairs[mode];
    if (!pair) return { error: 'Choose a VAR, algorithm or PORTS connection direction first' };
    if (pair[0](a) && pair[1](b)) {
      source = a;
      target = b;
    } else if (pair[0](b) && pair[1](a)) {
      source = b;
      target = a;
    } else return { error: pair[2] };

    const sourceType = String(source.type || '').trim().toLowerCase();
    const targetType = String(target.type || '').trim().toLowerCase();
    if (sourceType && targetType && sourceType !== targetType)
      return { error: `Type mismatch: ${source.type} cannot connect to ${target.type}` };
    return { from: source.ref, to: target.ref };
  }

  function basicAlgorithmAnyConnection(a, b) {
    for (const mode of BASIC_CONNECT_MODES) {
      const plan = basicAlgorithmConnection(a, b, mode);
      if (!plan.error) return plan;
    }
    return { error: 'Pins are not compatible' };
  }

  /**
   * Visual eligibility for a BASIC connect mode after one pin is pending:
   * only pins that form a valid (matching-role, matching-type) pair stay compatible.
   * The generic Connect mode uses any of the four directed BASIC rules, so algorithm
   * pins and port pins never connect directly to each other.
   */
  function basicAlgorithmPinHighlight(pin, mode, first) {
    if (!first) return null;
    if (mode === 'any') {
      if (!BASIC_CONNECT_MODES.some((candidateMode) => basicAlgorithmPinEligible(pin, candidateMode)))
        return 'dim';
      return basicAlgorithmAnyConnection(first, pin).error ? 'dim' : 'compat';
    }
    if (!isBasicConnectMode(mode) || !basicAlgorithmPinEligible(pin, mode)) return 'dim';
    return basicAlgorithmConnection(first, pin, mode).error ? 'dim' : 'compat';
  }

  function install(ed) {
    const { els } = ed;
    let layoutDocument = hdLayout.empty();
    let drag = null;
    const view = els.view;

    const setLayoutDocument = (document) => {
      layoutDocument = hdLayout.normalize(document).document;
      lastWire = null;
      wireSet = [];
    };
    const getLayoutDocument = () => layoutDocument;
    const getLayoutHistorySnapshot = () => hdLayout.serialize(layoutDocument);
    const restoreLayoutHistorySnapshot = (snapshot) => setLayoutDocument(snapshot || null);

    // pointer position in the SVG's own units, so zooming does not matter
    function toSvg(ev, svgEl) {
      const m = svgEl.getScreenCTM();
      if (!m) return { x: ev.clientX, y: ev.clientY };
      const p = svgEl.createSVGPoint();
      p.x = ev.clientX;
      p.y = ev.clientY;
      const r = p.matrixTransform(m.inverse());
      return { x: r.x, y: r.y };
    }
    const num = (el, name) => Number(el.getAttribute(name));

    function areaOf(composite) {
      return {
        w: num(composite, 'data-outline-w'),
        h: num(composite, 'data-outline-h'),
        marginL: num(composite, 'data-margin-l'),
        marginR: num(composite, 'data-margin-r'),
        minW: num(composite, 'data-min-w'),
        minH: num(composite, 'data-min-h'),
      };
    }

    function start(ev) {
      if (ed.mode.get() !== 'hd' || ev.button > 0 || connectOn) return;
      const target = ev.target && ev.target.closest ? ev.target : null;
      if (!target) return;
      const routeHandle = target.closest('.hd-route-handle');
      if (routeHandle && (ev.ctrlKey || ev.metaKey)) return; // Ctrl+click only selects
      if (routeHandle) {
        const handleGroup = routeHandle.closest('.hd-wire-handles');
        const wireGroups = handleGroup && view.querySelectorAll('.hd-wire-group[data-to]');
        const group = wireGroups && Array.from(wireGroups).find((item) => item.getAttribute('data-wire') === routeHandle.getAttribute('data-wire'));
        if (!group || !handleGroup) return;
        const line = Number(group.getAttribute('data-line'));
        lastWire = {
          line,
          to: group.getAttribute('data-to'),
          from: group.getAttribute('data-from'),
          key: group.getAttribute('data-wire'),
          bundle: group.getAttribute('data-bundle') === null ? undefined : Number(group.getAttribute('data-bundle')),
          bundleWire: group.classList.contains('hd-bundle-wire'),
        };
        if (ed.selection && ed.selection.mark) ed.selection.mark(line, false);
        wireSet = [{ key: lastWire.key, line, to: lastWire.to, from: lastWire.from }];
        view.querySelectorAll('.hd-wire-group.selected').forEach((item) => item.classList.remove('selected'));
        group.classList.add('selected');
        const svgEl = group.ownerSVGElement;
        let points = [];
        let obstacles = [];
        try { points = JSON.parse(handleGroup.getAttribute('data-points') || '[]'); } catch (_) { return; }
        try { obstacles = JSON.parse(handleGroup.getAttribute('data-obstacles') || '[]'); } catch (_) { obstacles = []; }
        if (points.length < 4) return;
        ev.preventDefault();
        drag = {
          kind: 'wire',
          svgEl,
          group,
          handleGroup,
          points,
          obstacles,
          index: Number(routeHandle.getAttribute('data-segment')),
          axis: routeHandle.getAttribute('data-axis'),
          start: toSvg(ev, svgEl),
          key: routeHandle.getAttribute('data-wire'),
          originX: Number(handleGroup.getAttribute('data-origin-x')) || 0,
          originY: Number(handleGroup.getAttribute('data-origin-y')) || 0,
          changed: false,
        };
        routeHandle.setPointerCapture && routeHandle.setPointerCapture(ev.pointerId);
      } else {
        const composite = target.closest('.hd-composite');
        if (!composite) return;
        const svgEl = composite.ownerSVGElement;
        const handle = target.closest('.hd-resize');
        const inst = target.closest('.hd-instance');
        if (!handle && !inst) return;
        ev.preventDefault();
        drag = {
          kind: handle ? 'resize' : 'move',
          svgEl,
          origin: toSvg(ev, svgEl),
          area: areaOf(composite),
          el: handle ? composite : inst,
          outlineBefore:
            handle && layoutDocument.outline
              ? { w: layoutDocument.outline.w, h: layoutDocument.outline.h }
              : null,
          name: inst ? inst.getAttribute('data-instance') : null,
          x: inst ? num(inst, 'data-x') : 0,
          y: inst ? num(inst, 'data-y') : 0,
          box: inst && {
            bw: num(inst, 'data-bw'),
            bh: num(inst, 'data-bh'),
            stubIn: num(inst, 'data-stub-in'),
            stubOut: num(inst, 'data-stub-out'),
          },
          result: null,
        };
      }
      els.view.ownerDocument.addEventListener('pointermove', move);
      els.view.ownerDocument.addEventListener('pointerup', end);
      els.view.ownerDocument.addEventListener('pointercancel', cancel);
    }

    function redrawWire(d) {
      const points = d.points;
      const text = points.map((point) => `${point.x},${point.y}`).join(' ');
      const encoded = JSON.stringify(points);
      d.group.querySelectorAll('.hd-wire-hit, .hd-editable-wire').forEach((path) => {
        path.setAttribute('points', text);
        path.setAttribute('data-points', encoded);
      });
      d.handleGroup.setAttribute('data-points', encoded);
      d.handleGroup.querySelectorAll('.hd-route-handle').forEach((handle) => {
        const index = Number(handle.getAttribute('data-segment'));
        const a = points[index];
        const b = points[index + 1];
        if (!a || !b) return;
        handle.setAttribute('cx', (a.x + b.x) / 2);
        handle.setAttribute('cy', (a.y + b.y) / 2);
        const axis = handle.getAttribute('data-axis');
        const movement = fbdLayout.segmentMovementRange(points, index, axis, d.obstacles, 160);
        const title = handle.querySelector('title');
        if (title) {
          title.textContent = axis === 'y'
            ? `Move wire segment up ${Math.round(movement.negative)}px or down ${Math.round(movement.positive)}px`
            : `Move wire segment left ${Math.round(movement.negative)}px or right ${Math.round(movement.positive)}px`;
        }
      });
    }

    function move(ev) {
      if (!drag) return;
      const p = toSvg(ev, drag.svgEl);
      if (drag.kind === 'wire') {
        const delta = drag.axis === 'x' ? p.x - drag.start.x : p.y - drag.start.y;
        drag.start = p;
        const moved = fbdLayout.moveOrthogonalSegment(drag.points, drag.index, drag.axis, delta, drag.obstacles);
        if (!moved) return;
        const changed = moved.some((point, index) => point.x !== drag.points[index].x || point.y !== drag.points[index].y);
        if (!changed) return;
        drag.points = moved;
        drag.changed = true;
        redrawWire(drag);
        return;
      }
      const dx = p.x - drag.origin.x;
      const dy = p.y - drag.origin.y;
      if (drag.kind === 'move') {
        const pos = clampPosition({ x: snap(drag.x + dx), y: snap(drag.y + dy) }, drag.box, drag.area);
        drag.result = pos;
        // a preview only: the wires are redrawn when the block is dropped
        drag.el.setAttribute('transform', `translate(${pos.x - drag.x} ${pos.y - drag.y})`);
      } else {
        const size = clampOutline(
          { w: snap(drag.area.w + dx), h: snap(drag.area.h + dy) },
          { w: drag.area.minW, h: drag.area.minH },
        );
        if (drag.result && drag.result.w === size.w && drag.result.h === size.h) return;
        drag.result = size;
        // Resize the drawn outline live; only the drop records one Undo step.
        const next = hdLayout.normalize(layoutDocument).document;
        next.outline = size;
        layoutDocument = next;
        ed.update({ recordHistory: false });
        drag.svgEl = view.querySelector('svg') || drag.svgEl;
      }
    }

    function finish() {
      els.view.ownerDocument.removeEventListener('pointermove', move);
      els.view.ownerDocument.removeEventListener('pointerup', end);
      els.view.ownerDocument.removeEventListener('pointercancel', cancel);
    }

    function end() {
      const d = drag;
      drag = null;
      finish();
      if (!d || (d.kind !== 'wire' && !d.result)) return;
      const next = hdLayout.normalize(layoutDocument).document;
      if (d.kind === 'wire') {
        if (!d.changed) return;
        next.wires[d.key] = {
          bends: d.points.slice(1, -1).map((point) => ({ x: point.x - d.originX, y: point.y - d.originY })),
        };
      } else if (d.kind === 'move') {
        if (d.result.x === d.x && d.result.y === d.y) return;
        next.blocks[d.name] = d.result;
      } else {
        if (d.result.w === d.area.w && d.result.h === d.area.h) return;
        next.outline = d.result;
      }
      layoutDocument = next;
      ed.update(); // redraws the wires and records one Undo step
    }

    function cancel() {
      const d = drag;
      drag = null;
      finish();
      if (d && d.kind === 'resize') {
        const next = hdLayout.normalize(layoutDocument).document;
        if (d.outlineBefore) next.outline = { w: d.outlineBefore.w, h: d.outlineBefore.h };
        else delete next.outline;
        layoutDocument = next;
      }
      ed.update();
    }


    // ------------------------------------------------------------ the toolbar

    const DATA_TYPES = [
      'bool', 'sint', 'int', 'dint', 'lint', 'usint', 'uint', 'udint', 'ulint',
      'real', 'lreal', 'time', 'byte', 'word', 'dword', 'lword', 'string',
    ];
    const KIND_LABELS = {
      eventIn: 'Event input', eventOut: 'Event output', varIn: 'Variable input', varOut: 'Variable output',
    };
    const DEFAULT_TYPE = { eventIn: 'manage', eventOut: 'manage', varIn: 'bool', varOut: 'bool', local: '' };
    const isHd = () => ed.mode.get() === 'hd';
    let kindsFor = null; // the block type the kind list was built for
    let connectOn = false;
    let connectMode = 'any';
    let pending = null;
    let lastWire = null;
    // Wires gathered with Ctrl/Cmd+click, as { key, line, to, from }; lastWire is the most recent one.
    let wireSet = [];
    const wireIsSet = (key) => wireSet.some((w) => w.key === key);
    function paintWireSet() {
      view.querySelectorAll('.hd-wire-group.selected').forEach((g) => g.classList.remove('selected'));
      wireSet.forEach((w) =>
        Array.from(view.querySelectorAll('.hd-wire-group')).forEach((g) => {
          if (g.getAttribute('data-wire') === w.key) g.classList.add('selected');
        }),
      );
    }

    const holonNames = () => (ed.holonNames ? ed.holonNames() : []);

    function syncEventBlockPalette() {
      if (!els.hdEventBlockType || !eventBlocks) return;
      const selected = els.hdEventBlockType.value;
      if (!els.hdEventBlockType.options.length) {
        els.hdEventBlockType.innerHTML = eventBlocks.list()
          .map((item) => `<option value="${item.name}" title="${item.description.replace(/&/g, '&amp;').replace(/\"/g, '&quot;')}">${item.name}</option>`)
          .join('');
      }
      if (selected && eventBlocks.get(selected)) els.hdEventBlockType.value = selected;
      const definition = eventBlocks.get(els.hdEventBlockType.value);
      if (els.hdEventBlockDescription) els.hdEventBlockDescription.textContent = definition ? definition.description : '';
    }

    function fillTypeList(block) {
      if (!els.hdTypes || !els.hdKind) return;
      const kind = els.hdKind.value;
      let list = DATA_TYPES;
      let hint = 'type';
      if (kind === 'eventIn' || kind === 'eventOut') {
        list = IL.EVENT_TYPES;
        hint = 'manage, call or respond';
      } else if (kind === 'local') {
        list = block && block.type === 'CompositeBlock' ? holonNames().filter((n) => n !== block.name) : [];
        hint = block && block.type === 'CompositeBlock' ? 'block type' : 'type or program';
      }
      els.hdTypes.innerHTML = list.map((t) => `<option value="${t}"></option>`).join('');
      els.hdType.placeholder = hint;
    }

    // ------------------------------------------------------------ adapter bundles

    let picked = []; // the blocks chosen for a bundle, at most two (the first gets the plug)

    /** Marks the picked blocks and the selected bundle in the drawing, and enables the buttons. */
    function syncBundleControls(block) {
      const composite = !!block && block.type === 'CompositeBlock';
      const names = new Set(Array.from(view.querySelectorAll('.hd-instance')).map((el) => el.getAttribute('data-instance')));
      picked = picked.filter((n) => names.has(n));
      view.querySelectorAll('.hd-instance').forEach((el) =>
        el.classList.toggle('hd-picked', picked.indexOf(el.getAttribute('data-instance')) >= 0),
      );
      if (lastWire && lastWire.bundle !== undefined) {
        const live = hdBundles.live(layoutDocument, block || { body: [] });
        if (!live.some((b) => b.index === lastWire.bundle)) lastWire = null;
      }
      if (lastWire && lastWire.bundleWire)
        view.querySelectorAll('.hd-wire-group.hd-bundle-wire').forEach((g) => g.classList.toggle('selected', g.getAttribute('data-wire') === lastWire.key));
      const sel = lastWire && lastWire.bundle !== undefined ? lastWire : null;
      wireSet = wireSet.filter((w) => hdBundles.wiresOf(block || { body: [] }).some((x) => x.key === w.key));
      if (wireSet.length > 1) paintWireSet();
      if (els.hdBundleCreate) els.hdBundleCreate.disabled = !composite || (picked.length !== 2 && wireSet.length < 2);
      if (els.hdBundleUngroup) els.hdBundleUngroup.disabled = !sel;
      if (els.hdAdapterExpandAll) {
        els.hdAdapterExpandAll.disabled = !composite;
        els.hdAdapterExpandAll.setAttribute('aria-pressed', layoutDocument.expandAdapters ? 'true' : 'false');
        els.hdAdapterExpandAll.classList.toggle('active', !!layoutDocument.expandAdapters);
      }
      if (els.hdAdapterExpandOne) {
        els.hdAdapterExpandOne.disabled = !sel;
        els.hdAdapterExpandOne.textContent = sel && !sel.bundleWire ? 'Collapse selected' : 'Expand selected';
      }
      // The floating toolbar mirrors these controls; refresh it so the bundle button lights up.
      // (refresh() does not call back into toolbar.sync, so this cannot recurse.)
      if (ed.floating && ed.floating.refresh) ed.floating.refresh();
      if (els.hdAdapterHint)
        els.hdAdapterHint.textContent = !composite
          ? ''
          : wireSet.length > 1
            ? wireSet.length + ' wires selected; Bundle as adapter groups them'
          : picked.length === 0
            ? 'Click a block, Shift+click a second one, or Ctrl+click several wires'
            : picked.length === 1
              ? picked[0] + ' picked; Shift+click a second block'
              : picked.join(' and ') + ' picked';
    }

    /** Click = pick one block; Shift/Ctrl/Cmd+click = pick a second one (a third replaces the oldest). */
    function pickInstance(ev, name) {
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        picked = picked.indexOf(name) >= 0 ? picked.filter((n) => n !== name) : picked.concat(name).slice(-2);
      } else picked = [name];
      const ast = ed.tryParse();
      syncBundleControls(ast ? hdEdit.blockOf(ast) : null);
    }

    function changeLayout(next, message) {
      layoutDocument = hdLayout.normalize(next).document;
      lastWire = null;
      wireSet = [];
      ed.update(); // records one Undo step; the source text is untouched
      if (message) ed.info(message);
    }

    function bundleSelected() {
      if (!isHd()) return;
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block) return;
      if (wireSet.length > 1) {
        const w = hdBundles.createFromWires(layoutDocument, block, wireSet.map((x) => x.key), {
          xOf: (name) => {
            const inst = Array.from(view.querySelectorAll('.hd-instance')).find((el) => el.getAttribute('data-instance') === name);
            return inst ? num(inst, 'data-x') : NaN;
          },
        });
        if (w.error) return ed.note(w.error);
        wireSet = [];
        return changeLayout(
          w.layout,
          `Bundled ${w.count} selected connection${w.count > 1 ? 's' : ''} as one adapter ` +
            '(Expand adapters shows them again; the source is unchanged)',
        );
      }
      const r = hdBundles.create(layoutDocument, block, picked[0], picked[1]);
      if (r.error) return ed.note(r.error);
      changeLayout(
        r.layout,
        `Bundled ${r.count} connection${r.count > 1 ? 's' : ''} between ${picked[0]} and ${picked[1]} as one adapter ` +
          '(Expand adapters shows them again; the source is unchanged)',
      );
    }

    function ungroupSelected() {
      if (!isHd() || !lastWire || lastWire.bundle === undefined) return;
      const r = hdBundles.remove(layoutDocument, lastWire.bundle);
      if (r.error) return ed.note(r.error);
      changeLayout(r.layout, 'Ungrouped the adapter; its connections are drawn one by one');
    }

    function toggleExpandSelected() {
      if (!isHd() || !lastWire || lastWire.bundle === undefined) return;
      const r = hdBundles.setExpanded(layoutDocument, lastWire.bundle, lastWire.bundleWire);
      if (r.error) return ed.note(r.error);
      const expanded = lastWire.bundleWire;
      layoutDocument = hdLayout.normalize(r.layout).document;
      // the selection follows the bundle: collapsed -> its single wire, expanded -> one of its wires
      lastWire = null;
      ed.update();
      ed.info(expanded ? 'Expanded the adapter' : 'Collapsed the adapter');
    }

    function toggleExpandAll() {
      if (!isHd()) return;
      const next = hdLayout.normalize(layoutDocument).document;
      next.expandAdapters = !next.expandAdapters;
      changeLayout(next);
    }

    /** Fills the "what to add" list for the block, and enables the holon controls. */
    function syncToolbar(ast) {
      const block = ast ? hdEdit.blockOf(ast) : null;
      const on = !!block && isHd();
      ['hdKind', 'hdName', 'hdType', 'hdAdd', 'hdConnect', 'hdResetLayout'].forEach((k) => {
        if (els[k]) els[k].disabled = !on;
      });
      const hasBasicVar =
        on &&
        block.type === 'BasicBlock' &&
        !!view.querySelector('.hd-algorithm-pin[data-pin-owner="local"]');
      const hasAlgorithmInput =
        hasBasicVar &&
        !!view.querySelector('.hd-algorithm-pin[data-pin-owner="inst"][data-pin-side="in"], .hd-algorithm-pin[data-pin-owner="inst"][data-pin-side="io"]');
      const hasAlgorithmOutput =
        hasBasicVar &&
        !!view.querySelector('.hd-algorithm-pin[data-pin-owner="inst"][data-pin-side="out"], .hd-algorithm-pin[data-pin-owner="inst"][data-pin-side="io"]');
      const hasBasicInputPort =
        hasBasicVar &&
        !!view.querySelector('.hd-algorithm-pin[data-pin-owner="port"][data-pin-side="out"], .hd-algorithm-pin[data-pin-owner="port"][data-pin-side="io"]');
      const hasBasicOutputPort =
        hasBasicVar &&
        !!view.querySelector('.hd-algorithm-pin[data-pin-owner="port"][data-pin-side="in"], .hd-algorithm-pin[data-pin-owner="port"][data-pin-side="io"]');
      if (els.hdConnectVarToAlg) els.hdConnectVarToAlg.disabled = !hasAlgorithmInput;
      if (els.hdConnectAlgToVar) els.hdConnectAlgToVar.disabled = !hasAlgorithmOutput;
      if (els.hdConnectVarToPort) els.hdConnectVarToPort.disabled = !hasBasicOutputPort;
      if (els.hdConnectPortToVar) els.hdConnectPortToVar.disabled = !hasBasicInputPort;
      if (
        connectOn &&
        ((connectMode === 'var-to-algorithm' && !hasAlgorithmInput) ||
          (connectMode === 'algorithm-to-var' && !hasAlgorithmOutput) ||
          (connectMode === 'var-to-port' && !hasBasicOutputPort) ||
          (connectMode === 'port-to-var' && !hasBasicInputPort))
      )
        setConnect(false);
      const canAddEventBlock = on && block.type === 'CompositeBlock';
      ['hdEventBlockType', 'hdEventBlockName', 'hdEventBlockAdd'].forEach((k) => {
        if (els[k]) els[k].disabled = !canAddEventBlock;
      });
      syncEventBlockPalette();
      ['eccStepName','eccInitial','eccAddStep'].forEach((k) => { if (els[k]) els[k].disabled = !on; });
      const selectedEcc = on && ed.sel.line ? hdEdit.findAt(block, ed.sel.line) : null;
      const kind = selectedEcc && selectedEcc.type === 'ecc' ? selectedEcc.kind : null;
      const stepSelected = kind === 'step';
      const transitionSelected = kind === 'transition';
      const actionSelected = kind === 'action';
      const steps = on ? hdEdit.eccSteps(hdEdit.eccChart(block)) : [];
      const target = els.eccTarget && els.eccTarget.value;
      if (els.eccTarget) {
        els.eccTarget.innerHTML = steps.map((step) => `<option value="${step.name}">${step.name}</option>`).join('');
        if (steps.some((step) => step.name === target)) els.eccTarget.value = target;
      }
      if (els.eccMakeInitial) els.eccMakeInitial.disabled = !stepSelected || !!selectedEcc.node.initial;
      if (els.eccUpdateStep) els.eccUpdateStep.disabled = !stepSelected;
      if (els.eccAddTransition) els.eccAddTransition.disabled = !stepSelected || !steps.length;
      if (els.eccUpdateTransition) els.eccUpdateTransition.disabled = !transitionSelected;
      if (els.eccAddAction) els.eccAddAction.disabled = !stepSelected;
      if (els.eccUpdateAction) els.eccUpdateAction.disabled = !actionSelected;
      ['eccTarget','eccCondition'].forEach((k) => { if (els[k]) els[k].disabled = !on; });
      ['eccAlgorithm','eccEvents'].forEach((k) => { if (els[k]) els[k].disabled = !on; });
      syncBundleControls(on ? block : null);
      if (els.hdRouteReset) {
        const routeKey = lastWire && ed.sel.line === lastWire.line ? lastWire.key : null;
        const route = routeKey && layoutDocument.wires[routeKey];
        els.hdRouteReset.disabled = !on || !route || !route.bends || !route.bends.length;
      }
      if (!els.hdKind) return;
      if (block && kindsFor !== block.type) {
        const previous = els.hdKind.value;
        els.hdKind.innerHTML = hdEdit
          .allowedKinds(block.type)
          .map((k) => `<option value="${k}">${k === 'local' ? hdEdit.localLabel(block.type) : KIND_LABELS[k]}</option>`)
          .join('');
        if (previous && hdEdit.allowedKinds(block.type).indexOf(previous) >= 0) els.hdKind.value = previous;
        kindsFor = block.type;
        els.hdType.value = DEFAULT_TYPE[els.hdKind.value];
      }
      fillTypeList(block);
      if (!on && connectOn) setConnect(false);
      refreshBasicConnectPins();
      // a selected declaration can be renamed, a selected declaration or wire deleted
      const found = on && ed.sel.line ? hdEdit.findAt(block, ed.sel.line) : null;
      // the BASIC, COMPOSITE or SERVICE keyword (its label in the diagram) renames the block itself
      if (on && !found && ed.sel.line && ed.sel.line === block.line) {
        els.rn.disabled = els.ren.disabled = false;
        els.rn.value = block.name;
      }
      if (found) {
        els.del.disabled = false;
        if (found.type === 'ecc') {
          const name = found.kind === 'step' ? found.node.name : '';
          els.rn.disabled = els.ren.disabled = !name;
          els.rn.value = name;
        }
        if (found.type === 'declaration') {
          els.rn.disabled = els.ren.disabled = false;
          els.rn.value = found.node.name;
        }
      }
    }


    function eccEdit(operation) {
      if (!isHd()) return;
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block || block.type !== 'BasicBlock') return ed.note('ECC editing is available in BASIC blocks');
      const line = ed.sel.line;
      let r;
      if (operation === 'addStep') r = hdEdit.addEccStep(block, els.eccStepName.value, els.eccInitial.checked);
      if (operation === 'addTransition') r = hdEdit.addEccTransition(block, line, els.eccTarget.value, els.eccCondition.value);
      if (operation === 'addAction') r = hdEdit.eccAction(block, line, els.eccAlgorithm.value, '');
      if (operation === 'updateStep' || operation === 'makeInitial') {
        const found = hdEdit.findAt(block, line);
        if (!found || found.type !== 'ecc' || found.kind !== 'step') return ed.note('Select an ECC state in the diagram');
        const makeInitial = operation === 'makeInitial' || els.eccInitial.checked;
        r = hdEdit.editEccStep(block, line, operation === 'makeInitial' ? found.node.name : els.eccStepName.value, makeInitial);
      }
      if (operation === 'updateTransition') r = hdEdit.editEccTransition(block, line, els.eccTarget.value, els.eccCondition.value);
      if (operation === 'updateAction') r = hdEdit.editEccAction(block, line, els.eccAlgorithm.value, els.eccEvents.value);
      if (r && r.error) return ed.note(r.error);
      ed.commit(ast);
      if (r && r.node && r.node.line) ed.selection.pick(r.node.line);
    }

    if (els.eccAddStep) els.eccAddStep.addEventListener('click', () => eccEdit('addStep'));
    if (els.eccMakeInitial) els.eccMakeInitial.addEventListener('click', () => eccEdit('makeInitial'));
    if (els.eccUpdateStep) els.eccUpdateStep.addEventListener('click', () => eccEdit('updateStep'));
    if (els.eccAddTransition) els.eccAddTransition.addEventListener('click', () => eccEdit('addTransition'));
    if (els.eccUpdateTransition) els.eccUpdateTransition.addEventListener('click', () => eccEdit('updateTransition'));
    if (els.eccAddAction) els.eccAddAction.addEventListener('click', () => eccEdit('addAction'));
    if (els.eccUpdateAction) els.eccUpdateAction.addEventListener('click', () => eccEdit('updateAction'));

    function selectDeclaration(name) {
      const again = hdEdit.blockOf(IL.parse(els.src.value));
      const d = again && hdEdit.declarations(again).find((x) => x.node.name === name);
      if (d) ed.selection.pick(d.node.line);
    }

    // Where the next added instance goes: set by a right-click on the canvas, used once.
    let placement = null;
    function setPlacement(clientX, clientY) {
      placement = null;
      if (clientX === null || clientX === undefined) return;
      const composite = view.querySelector('.hd-composite');
      const m = composite && composite.getScreenCTM && composite.getScreenCTM();
      if (!m || !composite.ownerSVGElement) return;
      const p = composite.ownerSVGElement.createSVGPoint();
      p.x = clientX;
      p.y = clientY;
      const local = p.matrixTransform(m.inverse());
      // the instances are drawn at (40, 28) inside the composite (see render/holon.js)
      placement = { x: Math.max(24, snap(local.x - 40)), y: Math.max(40, snap(local.y - 28)) };
    }
    function usePlacement(name) {
      if (!placement || !name) return;
      const next = hdLayout.normalize(layoutDocument).document;
      next.blocks[name] = placement;
      layoutDocument = next;
      placement = null;
    }

    /** The outline of the shown COMPOSITE: { w, h, minW, minH }, or null. */
    function outlineInfo() {
      const c = view.querySelector('.hd-composite');
      return c ? { w: num(c, 'data-outline-w'), h: num(c, 'data-outline-h'), minW: num(c, 'data-min-w'), minH: num(c, 'data-min-h') } : null;
    }
    /** Sets the outline to a size (never smaller than its content needs). */
    function setOutline(w, h, preview) {
      const info = outlineInfo();
      if (!info || !isHd()) return;
      const next = hdLayout.normalize(layoutDocument).document;
      next.outline = clampOutline({ w: snap(w), h: snap(h) }, { w: info.minW, h: info.minH });
      layoutDocument = next;
      // Dragging the size slider redraws live, but only the final size becomes an Undo step.
      ed.update(preview ? { recordHistory: false } : undefined);
    }

    function addFromToolbar() {
      if (!isHd()) return;
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block) return ed.note('There is no BASIC, COMPOSITE or SERVICE block to add to');
      const r = hdEdit.addDeclaration(block, { kind: els.hdKind.value, name: els.hdName.value, type: els.hdType.value }, { resolveType: ed.resolveType });
      if (r.error) return ed.note(r.error);
      if (els.hdKind.value === 'local' && block.type === 'CompositeBlock') usePlacement(r.name);
      ed.commit(ast);
      selectDeclaration(r.name);
      els.hdName.value = '';
      els.hdName.focus();
    }

    function addEventBlockFromToolbar() {
      if (!isHd()) return;
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block || block.type !== 'CompositeBlock')
        return ed.note('Predefined event function blocks can be added to a COMPOSITE block');
      const selectedType = els.hdEventBlockType && els.hdEventBlockType.value;
      const type = eventBlocks && eventBlocks.instanceType(selectedType);
      if (!type) return ed.note('Choose a predefined event function block');
      const r = hdEdit.addDeclaration(block, { kind: 'local', name: els.hdEventBlockName.value, type });
      if (r.error) return ed.note(r.error);
      usePlacement(r.name);
      ed.commit(ast);
      selectDeclaration(r.name);
      els.hdEventBlockName.value = '';
      els.hdEventBlockName.focus();
    }

    if (els.hdEventBlockType) els.hdEventBlockType.addEventListener('change', syncEventBlockPalette);
    if (els.hdEventBlockAdd) els.hdEventBlockAdd.addEventListener('click', addEventBlockFromToolbar);
    if (els.hdEventBlockName) els.hdEventBlockName.addEventListener('keydown', (event) => event.key === 'Enter' && addEventBlockFromToolbar());
    syncEventBlockPalette();

    function resetLayout() {
      if (!isHd()) return;
      layoutDocument = hdLayout.empty();
      lastWire = null;
      ed.update();
    }

    function resetSelectedRoute() {
      if (!isHd() || !lastWire) return;
      const next = hdLayout.normalize(layoutDocument).document;
      if (!next.wires[lastWire.key]) return;
      delete next.wires[lastWire.key];
      layoutDocument = next;
      ed.update();
    }

    function insertWireBend(event) {
      if (!isHd() || connectOn) return;
      // Ctrl/Cmd is the multi-select modifier: it must never add a bend by double-click.
      if (event.ctrlKey || event.metaKey) return;
      const target = event.target && event.target.closest && event.target.closest('.hd-wire-hit, .hd-editable-wire');
      const group = target && target.closest('.hd-wire-group');
      if (!group) return;
      let points = [];
      try { points = JSON.parse(target.getAttribute('data-points') || '[]'); } catch (_) { return; }
      const nextPoints = fbdLayout.insertOrthogonalBend(points, toSvg(event, group.ownerSVGElement), 24);
      if (!nextPoints) return;
      const next = hdLayout.normalize(layoutDocument).document;
      const originX = Number(group.getAttribute('data-origin-x')) || 0;
      const originY = Number(group.getAttribute('data-origin-y')) || 0;
      const key = group.getAttribute('data-wire');
      next.wires[key] = {
        bends: nextPoints.slice(1, -1).map((point) => ({ x: point.x - originX, y: point.y - originY })),
      };
      layoutDocument = next;
      event.preventDefault();
      event.stopPropagation();
      ed.update();
    }

    // ------------------------------------------------------------ connect mode

    const pinInfoOf = (row) => ({
      ref: row.getAttribute('data-pin'),
      side: row.getAttribute('data-pin-side'),
      kind: row.getAttribute('data-pin-kind'),
      context: row.getAttribute('data-pin-context'),
      owner: row.getAttribute('data-pin-owner'),
      type: row.getAttribute('data-pin-type'),
      el: row,
    });

    /** Highlights compatible BASIC algorithm/port pins once one pin is pending. */
    function refreshBasicConnectPins() {
      const rows = Array.from(view.querySelectorAll('.hd-algorithm-pin'));
      const active = connectOn && isHd() && (connectMode === 'any' || isBasicConnectMode(connectMode));
      rows.forEach((row) => {
        row.classList.remove('hd-pin-compat', 'hd-pin-dim');
        if (!active || !pending || row.classList.contains('hd-pin-pending')) return;
        const state = basicAlgorithmPinHighlight(pinInfoOf(row), connectMode, pending);
        row.classList.toggle('hd-pin-compat', state === 'compat');
        row.classList.toggle('hd-pin-dim', state === 'dim');
      });
    }

    function setConnect(on, mode) {
      const wasOn = connectOn;
      connectOn = on;
      connectMode = on ? (mode || 'any') : 'any';
      pending = null;
      view.querySelectorAll('.hd-pin-pending').forEach((el) => el.classList.remove('hd-pin-pending'));
      refreshBasicConnectPins();
      const body = ed.els.view.ownerDocument.body;
      body.classList.toggle('hd-connecting', on);
      body.classList.toggle('hd-connecting-var-to-algorithm', on && connectMode === 'var-to-algorithm');
      body.classList.toggle('hd-connecting-algorithm-to-var', on && connectMode === 'algorithm-to-var');
      body.classList.toggle('hd-connecting-var-to-port', on && connectMode === 'var-to-port');
      body.classList.toggle('hd-connecting-port-to-var', on && connectMode === 'port-to-var');
      const controls = [
        [els.hdConnect, 'any'],
        [els.hdConnectVarToAlg, 'var-to-algorithm'],
        [els.hdConnectAlgToVar, 'algorithm-to-var'],
        [els.hdConnectVarToPort, 'var-to-port'],
        [els.hdConnectPortToVar, 'port-to-var'],
      ];
      controls.forEach(([button, buttonMode]) => {
        if (!button) return;
        const active = on && connectMode === buttonMode;
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.classList.toggle('active', active);
      });
      if (on) {
        const messages = {
          any: 'Connect pins: click two compatible pins (Esc to stop)',
          'var-to-algorithm':
            'Connect VAR → algorithm: click a VAR block and an algorithm input port (either order; Esc cancels)',
          'algorithm-to-var':
            'Connect algorithm → VAR: click an algorithm output port and a VAR value or STRUCT member (either order; Esc cancels)',
          'var-to-port':
            'Connect VAR → PORTS: click a VAR value or STRUCT member and a BASIC output port (either order; Esc cancels)',
          'port-to-var':
            'Connect PORTS → VAR: click a BASIC input port and a VAR value or STRUCT member (either order; Esc cancels)',
        };
        ed.info(messages[connectMode]);
      } else if (wasOn && ed.restoreStatus) {
        ed.restoreStatus();
      }
      // Mirror the mode on the floating toolbar at once, so the button lights up as soon as it
      // is pressed (rather than on the next click in the diagram).
      if (ed.floating && ed.floating.refresh) ed.floating.refresh();
    }

    const diagnostics = (block) =>
      holonValidation.validateHolon(block, ed.resolveBlock ? { resolve: ed.resolveBlock } : {});
    const errorKey = (d) => d.code + '|' + d.message;

    /** Tries CONNECT FROM from TO to on a fresh copy; refuses it when it adds an error. */
    function attempt(from, to) {
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block) return { error: 'There is no block to connect in' };
      const known = new Set(diagnostics(block).filter((d) => d.severity === 'error').map(errorKey));
      const r = hdEdit.addConnection(block, from, to);
      if (r.error) return { error: r.error, code: 'DUPLICATE' };
      const added = diagnostics(block).filter((d) => d.severity === 'error' && !known.has(errorKey(d)));
      if (added.length) return { error: added[0].message, code: added[0].code };
      return { ok: true, ast, from, to };
    }

    function finishConnection(r) {
      if (!r.ok) return ed.note(r.error);
      ed.commit(r.ast);
      const suffix = connectMode === 'any' ? ' (click two more pins, or Esc to stop)' : ' (click another pair, or Esc to stop)';
      // The new line is placed with the other wires of its two blocks, not necessarily last.
      ed.info('Connected ' + (r.from && r.to ? r.from + ' to ' + r.to : 'the pins') + suffix);
    }

    function connect(a, b) {
      // Program VAR_IN_OUT pins are visually directional: data VARs feed algorithm inputs.
      // Normalize click order for these new BASIC diagram pins because unresolved algorithm
      // interfaces are intentionally not rejected by the existing holon validator.
      if ((a.context === 'algorithm' || b.context === 'algorithm') && a.side === 'in' && b.side === 'out') {
        const swap = a;
        a = b;
        b = swap;
      }
      let r = attempt(a.ref, b.ref);
      if (!r.ok) {
        const reverse = attempt(b.ref, a.ref);
        if (reverse.ok) r = reverse;
        else {
          // report the more telling of the two: a type or duplicate problem beats a direction problem
          const direction = ['WRONG_DIRECTION', 'BAD_EVENT_CONNECT'];
          r = direction.indexOf(r.code) >= 0 && direction.indexOf(reverse.code) < 0 ? reverse : r;
        }
      }
      finishConnection(r);
    }

    function connectBasicAlgorithm(a, b) {
      const plan = basicAlgorithmConnection(a, b, connectMode);
      if (plan.error) return ed.note(plan.error);
      finishConnection(attempt(plan.from, plan.to));
    }

    function onViewClick(ev) {
      const target = ev.target && ev.target.closest ? ev.target : null;
      if (!target || !isHd()) return;
      const routeHandle = target.closest('.hd-route-handle');
      let wire = target.closest('.hd-wire-group[data-to]');
      if (!wire && routeHandle) {
        wire = Array.from(view.querySelectorAll('.hd-wire-group[data-to]')).find((item) =>
          item.getAttribute('data-wire') === routeHandle.getAttribute('data-wire'),
        ) || null;
      }
      const additive = !!wire && !connectOn && (ev.ctrlKey || ev.metaKey) && !wire.classList.contains('hd-bundle-wire');
      if (additive) {
        // Ctrl/Cmd+click toggles this wire in the multi-selection; selection.js must not reset it
        ev.stopPropagation();
        ev.preventDefault();
        const key = wire.getAttribute('data-wire');
        if (wireIsSet(key)) wireSet = wireSet.filter((w) => w.key !== key);
        else
          wireSet.push({
            key, line: Number(wire.getAttribute('data-line')),
            to: wire.getAttribute('data-to'), from: wire.getAttribute('data-from'),
          });
        const lastItem = wireSet[wireSet.length - 1];
        const bAttr = lastItem && wire.getAttribute('data-bundle');
        lastWire = lastItem ? {
          line: lastItem.line, to: lastItem.to, from: lastItem.from, key: lastItem.key,
          bundle: bAttr === null || lastItem.key !== key ? undefined : Number(bAttr),
          bundleWire: false,
        } : null;
        paintWireSet();
        picked = [];
        syncBundleControls(hdEdit.blockOf(ed.tryParse() || { items: [] }));
        if (els.hdRouteReset) els.hdRouteReset.disabled = true;
        return;
      }
      view.querySelectorAll('.hd-wire-group.selected').forEach((item) => item.classList.remove('selected'));
      const bundleAttr = wire && wire.getAttribute('data-bundle');
      lastWire = wire ? {
        line: Number(wire.getAttribute('data-line')),
        to: wire.getAttribute('data-to'),
        from: wire.getAttribute('data-from'),
        key: wire.getAttribute('data-wire'),
        // a wire that belongs to a bundle, or the single wire of a collapsed one
        bundle: bundleAttr === null ? undefined : Number(bundleAttr),
        bundleWire: wire.classList.contains('hd-bundle-wire'),
      } : null;
      if (wire) wire.classList.add('selected');
      wireSet = lastWire && !lastWire.bundleWire
        ? [{ key: lastWire.key, line: lastWire.line, to: lastWire.to, from: lastWire.from }] : [];
      if (!connectOn) {
        const inst = target.closest('.hd-instance');
        if (inst) pickInstance(ev, inst.getAttribute('data-instance'));
        else if (!wire && !target.closest('[data-pin]')) {
          picked = [];
          syncBundleControls(hdEdit.blockOf(ed.tryParse() || { items: [] }));
        } else syncBundleControls(hdEdit.blockOf(ed.tryParse() || { items: [] }));
      }
      if (els.hdRouteReset) {
        const route = lastWire && layoutDocument.wires[lastWire.key];
        els.hdRouteReset.disabled = !route || !route.bends || !route.bends.length;
      }
      const lineEl = target.closest('[data-line]') || (routeHandle ? wire : null);
      if (lineEl && !connectOn) {
        const ast = ed.tryParse();
        const block = ast && hdEdit.blockOf(ast);
        const found = block && hdEdit.findAt(block, Number(lineEl.getAttribute('data-line')));
        if (found && found.type === 'ecc') {
          if (found.kind === 'step') {
            els.eccStepName.value = found.node.name;
            els.eccInitial.checked = !!found.node.initial;
          } else if (found.kind === 'transition') {
            els.eccTarget.value = found.node.to[0] || '';
            if (els.eccTarget.value && !Array.from(els.eccTarget.options || []).some((option) => option.value === els.eccTarget.value)) {
              const option = els.eccTarget.ownerDocument.createElement('option');
              option.value = els.eccTarget.value; option.textContent = els.eccTarget.value; els.eccTarget.appendChild(option);
            }
            els.eccCondition.value = found.node.cond || '';
          } else {
            els.eccAlgorithm.value = found.node.algorithm || '';
            els.eccEvents.value = (found.node.events || []).join(', ');
          }
        }
      }
      if (!connectOn) return;
      const row = target.closest('[data-pin]');
      if (!row) return;
      ev.stopPropagation();
      ev.preventDefault();
      const info = pinInfoOf(row);
      if (!pending) {
        if (connectMode !== 'any' && !basicAlgorithmPinEligible(info, connectMode)) {
          const prompts = {
            'var-to-algorithm': 'Select a VAR-column value or an algorithm input/in-out port',
            'algorithm-to-var': 'Select an algorithm output/in-out port or a VAR-column value',
            'var-to-port': 'Select a VAR-column value or a BASIC output/in-out port',
            'port-to-var': 'Select a BASIC input/in-out port or a VAR-column value',
          };
          return ed.info(prompts[connectMode] || 'Select a compatible pin');
        }
        pending = info;
        row.classList.add('hd-pin-pending');
        refreshBasicConnectPins();
        return ed.info('Selected ' + info.ref + '; now click its matching pin (Esc cancels)');
      }
      const first = pending;
      if (first.ref === info.ref) return ed.info('Select a different pin to complete the connection');
      if (connectMode !== 'any') {
        const plan = basicAlgorithmConnection(first, info, connectMode);
        if (plan.error) return ed.note(plan.error);
      }
      pending = null;
      view.querySelectorAll('.hd-pin-pending').forEach((el) => el.classList.remove('hd-pin-pending'));
      // An event followed by data pins is a WITH association: the event stays selected, so every
      // further data pin is stitched to it until Esc.
      const stitch = connectMode === 'any' && first.kind === 'event' && info.kind === 'data';
      if (connectMode === 'any') connect(first, info);
      else connectBasicAlgorithm(first, info);
      if (stitch) {
        pending = first;
        const again = Array.from(view.querySelectorAll('[data-pin]')).find(
          (n) => n.getAttribute('data-pin') === first.ref && n.getAttribute('data-pin-side') === first.side,
        );
        if (again) again.classList.add('hd-pin-pending');
        ed.info('Stitching ' + first.ref + ': click more data pins of the same side, Esc to stop');
      }
      refreshBasicConnectPins();
    }

    // ------------------------------------------------------------ delete and rename

    function deleteSelected() {
      if (!isHd()) return;
      // the single wire of a collapsed bundle is not a source line: deleting it ungroups the bundle
      if (lastWire && lastWire.bundleWire) return ungroupSelected();
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block) return;
      const line = ed.sel.line;
      const found = line ? hdEdit.findAt(block, line) : null;
      const wireTarget = lastWire && lastWire.line === line ? lastWire.to : undefined;
      const r = hdEdit.removeAt(block, line, wireTarget);
      if (r.error) return ed.note(r.error);
      if (found && found.type === 'declaration' && found.kind === 'local') {
        const next = hdLayout.normalize(layoutDocument).document;
        delete next.blocks[found.node.name];
        Object.keys(next.wires).forEach((key) => {
          if (key.split('->').some((ref) => ref.startsWith(found.node.name + '.'))) delete next.wires[key];
        });
        next.bundles = next.bundles.filter((b) => b.a !== found.node.name && b.b !== found.node.name);
        layoutDocument = next;
      }
      ed.sel.line = 0;
      ed.commit(ast);
    }

    /**
     * Renames the block itself (the name after BASIC, COMPOSITE or SERVICE). Nothing inside the
     * file refers to it by name; composites in other files that use this block by its old name
     * keep that name, so the status line reminds the user of them.
     */
    function renameBlock(ast, block) {
      const name = String(els.rn.value || '').trim();
      if (!hdEdit.IDENT.test(name))
        return ed.note('The name must start with a letter or underscore and contain only letters, digits and underscores');
      const old = block.name;
      if (name === old) return ed.note('The name is the same');
      const others = holonNames().filter((n) => n !== old);
      if (others.indexOf(name) >= 0) return ed.note(`A block named ${name} already exists in this project`);
      block.name = name;
      const line = block.line;
      ed.commit(ast);
      ed.selection.pick(line);
      ed.info(`Renamed ${old} to ${name}. Composites in other files that use ${old} must be updated`);
    }

    function renameSelected() {
      if (!isHd()) return;
      const ast = ed.parseOrNote();
      const block = ast && hdEdit.blockOf(ast);
      if (!block) return;
      const line = ed.sel.line;
      if (line && line === block.line) return renameBlock(ast, block);
      const found = line ? hdEdit.findAt(block, line) : null;
      if (found && found.type === 'ecc' && found.kind === 'step') {
        const r = hdEdit.editEccStep(block, line, els.rn.value, !!found.node.initial);
        if (r.error) return ed.note(r.error);
        ed.commit(ast);
        if (r.node && r.node.line) ed.selection.pick(r.node.line);
        return;
      }
      const r = hdEdit.renameDecl(block, line, els.rn.value);
      if (r.error) return ed.note(r.error);
      if (found && found.kind === 'local') layoutDocument = hdLayout.renameInstance(layoutDocument, r.old, r.name);
      ed.commit(ast);
      if (line) ed.selection.pick(line);
    }

    if (els.hdAdd) els.hdAdd.addEventListener('click', addFromToolbar);
    if (els.hdName) els.hdName.addEventListener('keydown', (e) => e.key === 'Enter' && addFromToolbar());
    if (els.hdType) els.hdType.addEventListener('keydown', (e) => e.key === 'Enter' && addFromToolbar());
    if (els.hdKind)
      els.hdKind.addEventListener('change', () => {
        els.hdType.value = DEFAULT_TYPE[els.hdKind.value];
        const ast = ed.tryParse();
        fillTypeList(ast && hdEdit.blockOf(ast));
      });
    if (els.hdConnect) els.hdConnect.addEventListener('click', () => setConnect(!(connectOn && connectMode === 'any'), 'any'));
    if (els.hdConnectVarToAlg) els.hdConnectVarToAlg.addEventListener('click', () =>
      setConnect(!(connectOn && connectMode === 'var-to-algorithm'), 'var-to-algorithm'));
    if (els.hdConnectAlgToVar) els.hdConnectAlgToVar.addEventListener('click', () =>
      setConnect(!(connectOn && connectMode === 'algorithm-to-var'), 'algorithm-to-var'));
    if (els.hdConnectVarToPort) els.hdConnectVarToPort.addEventListener('click', () =>
      setConnect(!(connectOn && connectMode === 'var-to-port'), 'var-to-port'));
    if (els.hdConnectPortToVar) els.hdConnectPortToVar.addEventListener('click', () =>
      setConnect(!(connectOn && connectMode === 'port-to-var'), 'port-to-var'));
    if (els.hdBundleCreate) els.hdBundleCreate.addEventListener('click', bundleSelected);
    if (els.hdBundleUngroup) els.hdBundleUngroup.addEventListener('click', ungroupSelected);
    if (els.hdAdapterExpandAll) els.hdAdapterExpandAll.addEventListener('click', toggleExpandAll);
    if (els.hdAdapterExpandOne) els.hdAdapterExpandOne.addEventListener('click', toggleExpandSelected);
    if (els.hdResetLayout) els.hdResetLayout.addEventListener('click', resetLayout);
    if (els.hdRouteReset) els.hdRouteReset.addEventListener('click', resetSelectedRoute);
    els.del.addEventListener('click', deleteSelected);
    els.ren.addEventListener('click', renameSelected);
    /** Escape: drops the selected wire / bundle and the blocks picked for a bundle. */
    function clearSelection() {
      if (ed.mode.get() !== 'hd') return;
      lastWire = null;
      wireSet = [];
      picked = [];
      view.querySelectorAll('.hd-wire-group.selected').forEach((item) => item.classList.remove('selected'));
      syncBundleControls(hdEdit.blockOf(ed.tryParse() || { items: [] }));
      if (els.hdRouteReset) els.hdRouteReset.disabled = true;
    }
    ed.els.view.ownerDocument.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && connectOn) setConnect(false);
    });
    view.addEventListener('click', onViewClick, true);
    view.addEventListener('dblclick', insertWireBend);

    els.view.addEventListener('pointerdown', start);

    return {
      getLayoutDocument,
      setLayoutDocument,
      getLayoutHistorySnapshot,
      restoreLayoutHistorySnapshot,
      syncToolbar,
      clearSelection,
      deleteSelected,
      renameSelected,
      clampPosition,
      clampOutline,
      setPlacement,
      outlineInfo,
      setOutline,
      /** The wire or adapter bundle selected in the drawing, or null. */
      selectedWire: () => (lastWire ? Object.assign({}, lastWire) : null),
    };
  }

  return { install, clampPosition, clampOutline, basicAlgorithmPinEligible, basicAlgorithmConnection, basicAlgorithmPinHighlight, GRID, EDGE };
});
