/*
 * Adapter bundles: a purely visual way to draw several connections between two block instances
 * of a COMPOSITE as one plug/socket connection (the adapter concept of IEC 61499).
 *
 * Nothing here changes the source. The CONNECT lines stay exactly as they are; a bundle only says
 * "draw these wires between instance `a` and instance `b` as one orange wire". It is stored in the
 * layout sidecar (see render/hd-layout.js):
 *
 *   { a: 'plug_owner', b: 'socket_owner', wires: ['a.EO1->b.EI1', ...], expanded: false }
 *
 * A collapsed bundle hides the pins that only its wires use and shows a plug on `a` and a socket
 * on `b`; an expanded bundle shows every pin and wire again.
 *
 * Pure: no DOM, no editor state. Works in node and in a browser (global IEC.hdBundles).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).hdBundles = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ownerOf = (ref) => String(ref).split('.')[0];
  /** The key of one wire, as the layout and the renderer name it. */
  const wireKey = (from, to) => `${from}->${to}`;
  const bundleKey = (b) => `${b.a}.adapter->${b.b}.adapter`;

  /** Every wire of a COMPOSITE as { key, from, to, line }. */
  function wiresOf(block) {
    const out = [];
    ((block && block.body) || []).forEach((item) => {
      if (item.type === 'Connect')
        item.to.forEach((t) =>
          out.push({ key: wireKey(item.from, t), from: item.from, to: t, line: item.line }),
        );
    });
    return out;
  }

  const instancesOf = (block) => {
    const names = new Set();
    ((block && block.body) || []).forEach((item) => {
      if (item.type === 'VarBlock' && item.kind === 'VAR')
        item.vars.forEach((v) => names.add(v.name));
    });
    return names;
  };

  /** The wires that run between the instances a and b, in either direction. */
  function between(block, a, b) {
    const inst = instancesOf(block);
    return wiresOf(block).filter((w) => {
      const o = [ownerOf(w.from), ownerOf(w.to)];
      return (
        inst.has(o[0]) &&
        inst.has(o[1]) &&
        ((o[0] === a && o[1] === b) || (o[0] === b && o[1] === a))
      );
    });
  }

  /**
   * The bundles of a layout that still have wires in the block: each as
   * { index, a, b, expanded, wires: [wire], key }. Wires that no longer exist are left out, and a
   * bundle without wires is not listed, so editing the source never leaves a dangling plug.
   */
  function live(layout, block) {
    const all = new Map(wiresOf(block).map((w) => [w.key, w]));
    const inst = instancesOf(block);
    const out = [];
    ((layout && layout.bundles) || []).forEach((b, index) => {
      if (!inst.has(b.a) || !inst.has(b.b)) return;
      const wires = b.wires.map((k) => all.get(k)).filter(Boolean);
      if (wires.length)
        out.push({ index, a: b.a, b: b.b, expanded: !!b.expanded, wires, key: bundleKey(b) });
    });
    return out;
  }

  /**
   * Bundles the wires between the instances a and b that are not in a bundle yet (a is the plug
   * side). Wires between the same two blocks join the existing bundle. Returns { layout, count,
   * total } or { error }.
   */
  function create(layout, block, a, b) {
    if (!block || block.type !== 'CompositeBlock')
      return { error: 'Connections are bundled in a COMPOSITE block' };
    const inst = instancesOf(block);
    if (!a || !b || a === b)
      return { error: 'Pick two different blocks to bundle their connections' };
    if (!inst.has(a) || !inst.has(b))
      return { error: 'Pick two block instances of this COMPOSITE' };
    const next = JSON.parse(JSON.stringify(layout));
    next.bundles = next.bundles || [];
    const taken = new Set();
    next.bundles.forEach((x) => x.wires.forEach((k) => taken.add(k)));
    const free = between(block, a, b).filter((w) => !taken.has(w.key));
    if (!free.length) {
      const any = between(block, a, b).length;
      return {
        error: any
          ? `The connections between ${a} and ${b} are already bundled`
          : `There is no connection between ${a} and ${b} to bundle`,
      };
    }
    let target = next.bundles.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (!target) next.bundles.push((target = { a, b, wires: [], expanded: false }));
    free.forEach((w) => target.wires.push(w.key));
    return { layout: next, count: free.length, total: target.wires.length };
  }

  /**
   * Bundles exactly the wires named by `keys` (the wires the person selected). They must all run
   * between the same two instances, and none may be in a bundle already. The plug goes to the block drawn further
   * left (opts.xOf(name) gives a block's x), else to the owner of the first wire's source. Returns { layout, count, total } or { error }.
   */
  function createFromWires(layout, block, keys, opts) {
    if (!block || block.type !== 'CompositeBlock')
      return { error: 'Connections are bundled in a COMPOSITE block' };
    const wanted = Array.from(new Set(keys || []));
    if (wanted.length < 2) return { error: 'Select at least two wires (Ctrl+click) to bundle them' };
    const inst = instancesOf(block);
    const all = new Map(wiresOf(block).map((w) => [w.key, w]));
    const wires = wanted.map((k) => all.get(k));
    if (wires.some((w) => !w)) return { error: 'A selected wire no longer exists' };
    let a = ownerOf(wires[0].from);
    let b = ownerOf(wires[0].to);
    // A plug is drawn on the right edge of its block and a socket on the left edge, so the plug
    // belongs to the block that is drawn further left: the bundle wire then runs left to right
    // instead of looping back, whichever way the first selected wire pointed.
    const xOf = opts && typeof opts.xOf === 'function' ? opts.xOf : null;
    if (xOf && Number.isFinite(xOf(a)) && Number.isFinite(xOf(b)) && xOf(b) < xOf(a)) [a, b] = [b, a];
    if (a === b || !inst.has(a) || !inst.has(b))
      return { error: 'Only wires between two block instances can be bundled' };
    const samePair = wires.every((w) => {
      const o = [ownerOf(w.from), ownerOf(w.to)];
      return (o[0] === a && o[1] === b) || (o[0] === b && o[1] === a);
    });
    if (!samePair) return { error: 'The selected wires must all run between the same two blocks' };
    const next = JSON.parse(JSON.stringify(layout));
    next.bundles = next.bundles || [];
    const taken = new Set();
    next.bundles.forEach((x) => x.wires.forEach((k) => taken.add(k)));
    const free = wires.filter((w) => !taken.has(w.key));
    if (!free.length) return { error: 'The selected wires are already bundled' };
    let target = next.bundles.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (!target) next.bundles.push((target = { a, b, wires: [], expanded: false }));
    free.forEach((w) => target.wires.push(w.key));
    return { layout: next, count: free.length, total: target.wires.length };
  }

  /** Removes bundle number `index` (its wires are drawn one by one again). */
  function remove(layout, index) {
    const next = JSON.parse(JSON.stringify(layout));
    if (!next.bundles || !next.bundles[index]) return { error: 'There is no such adapter bundle' };
    const [gone] = next.bundles.splice(index, 1);
    delete next.wires[bundleKey(gone)];
    return { layout: next };
  }

  /** Expands or collapses bundle number `index`. */
  function setExpanded(layout, index, on) {
    const next = JSON.parse(JSON.stringify(layout));
    if (!next.bundles || !next.bundles[index]) return { error: 'There is no such adapter bundle' };
    next.bundles[index].expanded = !!on;
    return { layout: next };
  }

  /** The index of the bundle that holds the wire `key`, or -1. */
  const bundleOfWire = (layout, key) =>
    ((layout && layout.bundles) || []).findIndex((b) => b.wires.indexOf(key) >= 0);

  return { wireKey, bundleKey, wiresOf, between, live, create, createFromWires, remove, setExpanded, bundleOfWire };
});
