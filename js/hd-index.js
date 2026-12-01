/*
 * An index of the holon blocks (.hd files) of a project: block name -> parsed block.
 * It lets the renderer and the validator look up the type of an instance in a COMPOSITE.
 *
 *   const index = createIndex(IL.parse);
 *   index.update('lib/motor.hd', text);   // after a file is read, saved or edited
 *   index.resolve('motor')                // the parsed block, or null
 *
 * Rules:
 *  - A file that does not parse keeps its last good block, so one typo while editing does not
 *    make every composite that uses the block lose its pins.
 *  - A file that parses but holds no BASIC, COMPOSITE or SERVICE block is removed from the index.
 *  - Two files with the same block name are reported by duplicates(); the first path in
 *    alphabetical order wins, so the result does not depend on the order files were read.
 *
 * Pure: no DOM and no file access, the caller reads the files.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).hdIndex = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BLOCKS = ['BasicBlock', 'CompositeBlock', 'ServiceBlock'];

  function createIndex(parse) {
    const byPath = new Map(); // path -> { name, node }
    let version = 0;

    function parseBlock(text) {
      const ast = parse(text);
      return ast.items.find((i) => BLOCKS.indexOf(i.type) >= 0) || null;
    }

    /** Reads one file. Returns { ok, name, error } and never throws. */
    function update(path, text) {
      let node;
      try {
        node = parseBlock(text);
      } catch (e) {
        return { ok: false, name: (byPath.get(path) || {}).name || null, error: e.message };
      }
      if (!node) {
        if (byPath.delete(path)) version++;
        return { ok: true, name: null, error: null };
      }
      const old = byPath.get(path);
      byPath.set(path, { name: node.name, node });
      if (!old || old.node !== node) version++;
      return { ok: true, name: node.name, error: null };
    }

    function remove(path) {
      if (byPath.delete(path)) version++;
    }

    /**
     * Rebuilds the index from a folder scan: `files` is [{ path, text }]. Paths that are not in
     * the list are dropped; a listed file that does not parse keeps its last good block.
     */
    function replaceAll(files) {
      const keep = new Set(files.map((f) => f.path));
      Array.from(byPath.keys()).forEach((p) => {
        if (!keep.has(p)) remove(p);
      });
      const errors = {};
      files.forEach((f) => {
        const r = update(f.path, f.text);
        if (!r.ok) errors[f.path] = r.error;
      });
      return errors;
    }

    const sortedPaths = () => Array.from(byPath.keys()).sort();

    function resolve(name) {
      const path = sortedPaths().find((p) => byPath.get(p).name === name);
      return path === undefined ? null : byPath.get(path).node;
    }

    function pathOf(name) {
      const path = sortedPaths().find((p) => byPath.get(p).name === name);
      return path === undefined ? null : path;
    }

    function names() {
      return Array.from(new Set(sortedPaths().map((p) => byPath.get(p).name))).sort();
    }

    function duplicates() {
      const groups = {};
      sortedPaths().forEach((p) => (groups[byPath.get(p).name] = (groups[byPath.get(p).name] || []).concat(p)));
      return Object.keys(groups)
        .filter((n) => groups[n].length > 1)
        .sort()
        .map((n) => ({ name: n, paths: groups[n] }));
    }

    return { update, remove, replaceAll, resolve, pathOf, names, duplicates, get version() { return version; } };
  }

  return { createIndex };
});
