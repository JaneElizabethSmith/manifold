/*
 * Presentation-only layout of a holon block (.hd), stored beside the source file:
 * `motor.hd` is paired with `motor.json`. Nothing here changes the meaning of the block.
 *
 *   { format: 'iec-hd-layout', version: 2,
 *     outline: { w, h } | null,            // size of a COMPOSITE's outline; null = automatic
 *     blocks:  { <instance>: { x, y } },   // position inside the outline (relative to its corner)
 *     wires:   { '<from>-><to>': { bends: [{ x, y }, ...] } },  // local manual route waypoints
 *     bundles: [{ a, b, wires: ['<from>-><to>', ...], expanded }], // optional, see hd-bundles.js
 *     expandAdapters: true }               // optional: draw every bundle expanded
 *
 * Bundles draw several wires between two instances as one plug/socket wire. They are presentation
 * only and written only when present, so a layout without them keeps the file it always had.
 *
 * A .hd file holds one block, so unlike the FBD sidecar there is no per-diagram level.
 * Normalising is tolerant: unknown keys are ignored, bad entries are dropped, and a
 * malformed document gives a fresh layout plus a notice, never an exception.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).hdLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 'iec-hd-layout';
  const VERSION = 2;
  const MIN_OUTLINE = { w: 240, h: 160 };
  const finiteCoordinate = (v) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(-100000, Math.min(100000, v)) : null;

  const empty = () => ({
    format: FORMAT, version: VERSION, outline: null, blocks: {}, wires: {}, bundles: [], expandAdapters: false,
  });
  const num = (v) => typeof v === 'number' && Number.isFinite(v);

  /** The sidecar file name for a .hd file name. */
  const sidecarName = (name) => String(name || '').replace(/\.hd$/i, '.json');

  /** Returns { document, notice } for parsed JSON (or text); never throws. */
  function normalize(input) {
    let raw = input;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch (e) {
        return { document: empty(), notice: 'The layout file is not valid JSON; a fresh layout is used.' };
      }
    }
    if (raw === null || raw === undefined) return { document: empty(), notice: null };
    if (typeof raw !== 'object' || Array.isArray(raw) || raw.format !== FORMAT)
      return { document: empty(), notice: 'The layout file is not an ' + FORMAT + ' document; a fresh layout is used.' };
    if (!num(raw.version) || raw.version > VERSION)
      return { document: empty(), notice: 'The layout file has an unsupported version; a fresh layout is used.' };
    const doc = empty();
    if (raw.outline && num(raw.outline.w) && num(raw.outline.h))
      doc.outline = {
        w: Math.max(MIN_OUTLINE.w, Math.round(raw.outline.w)),
        h: Math.max(MIN_OUTLINE.h, Math.round(raw.outline.h)),
      };
    if (raw.blocks && typeof raw.blocks === 'object' && !Array.isArray(raw.blocks))
      Object.keys(raw.blocks).forEach((name) => {
        const b = raw.blocks[name];
        if (b && num(b.x) && num(b.y)) doc.blocks[name] = { x: Math.round(b.x), y: Math.round(b.y) };
      });
    if (raw.wires && typeof raw.wires === 'object' && !Array.isArray(raw.wires))
      Object.keys(raw.wires).forEach((key) => {
        const route = raw.wires[key];
        if (!route || !Array.isArray(route.bends)) return;
        const bends = route.bends
          .map((point) => ({ x: finiteCoordinate(point && point.x), y: finiteCoordinate(point && point.y) }))
          .filter((point) => point.x !== null && point.y !== null);
        if (bends.length) doc.wires[key] = { bends };
      });
    if (Array.isArray(raw.bundles))
      raw.bundles.forEach((b) => {
        if (!b || typeof b.a !== 'string' || typeof b.b !== 'string' || b.a === b.b || !Array.isArray(b.wires)) return;
        const wires = Array.from(new Set(b.wires.filter((k) => typeof k === 'string' && k.indexOf('->') > 0)));
        if (wires.length) doc.bundles.push({ a: b.a, b: b.b, wires, expanded: b.expanded === true });
      });
    doc.expandAdapters = raw.expandAdapters === true;
    return { document: doc, notice: null };
  }

  /** The JSON text written next to the source file. Keys are sorted so the file diffs well. */
  function serialize(doc) {
    const d = normalize(doc).document;
    const blocks = {};
    Object.keys(d.blocks)
      .sort()
      .forEach((k) => (blocks[k] = d.blocks[k]));
    const wires = {};
    Object.keys(d.wires)
      .sort()
      .forEach((k) => (wires[k] = d.wires[k]));
    const out = { format: FORMAT, version: VERSION, outline: d.outline, blocks, wires };
    if (d.bundles.length) out.bundles = d.bundles;
    if (d.expandAdapters) out.expandAdapters = true;
    return JSON.stringify(out, null, 2) + '\n';
  }

  /** Drops entries for instances that no longer exist (call when saving a valid source). */
  function prune(doc, instanceNames, wireKeys) {
    const d = normalize(doc).document;
    Object.keys(d.blocks).forEach((k) => {
      if (instanceNames.indexOf(k) < 0) delete d.blocks[k];
    });
    if (Array.isArray(wireKeys)) {
      const live = new Set(wireKeys);
      d.bundles.forEach((b) => (b.wires = b.wires.filter((k) => live.has(k))));
      d.bundles = d.bundles.filter((b) => b.wires.length && instanceNames.indexOf(b.a) >= 0 && instanceNames.indexOf(b.b) >= 0);
      // the route of a bundle's single wire is kept while the bundle exists
      d.bundles.forEach((b) => live.add(`${b.a}.adapter->${b.b}.adapter`));
      Object.keys(d.wires).forEach((key) => { if (!live.has(key)) delete d.wires[key]; });
    }
    return d;
  }

  /** Moves the layout and any route endpoint keys of a renamed instance. */
  function renameInstance(doc, from, to) {
    const d = normalize(doc).document;
    if (d.blocks[from] && !d.blocks[to]) {
      d.blocks[to] = d.blocks[from];
      delete d.blocks[from];
    }
    const renameRef = (ref) => ref.startsWith(from + '.') ? to + ref.slice(from.length) : ref;
    const wires = {};
    Object.keys(d.wires).forEach((key) => {
      const parts = key.split('->');
      if (parts.length === 2) {
        parts[0] = renameRef(parts[0]);
        parts[1] = renameRef(parts[1]);
      }
      wires[parts.join('->')] = d.wires[key];
    });
    d.wires = wires;
    d.bundles.forEach((b) => {
      if (b.a === from) b.a = to;
      if (b.b === from) b.b = to;
      b.wires = b.wires.map((key) => {
        const parts = key.split('->');
        return parts.length === 2 ? parts.map(renameRef).join('->') : key;
      });
    });
    return d;
  }

  return { FORMAT, VERSION, MIN_OUTLINE, empty, normalize, serialize, prune, renameInstance, sidecarName };
});
