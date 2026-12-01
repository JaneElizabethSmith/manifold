/*
 * An index of Structured Text program interfaces used by BASIC block algorithms.
 *
 * A local variable in a BASIC block is an algorithm instance when its type resolves to a
 * PROGRAM file (.st). The renderer uses the parsed VAR sections of that program to draw its
 * ports below the ECC. This index is deliberately separate from hd-index: ST programs provide
 * algorithm interfaces, not IEC 61499 event/data block interfaces.
 *
 * Pure: no DOM and no file access. The workspace reads files and supplies their unwrapped text.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).stIndex = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createIndex(parse) {
    const byPath = new Map();
    let version = 0;

    function update(path, text, name) {
      let node;
      try {
        const ast = parse(text);
        node = {
          type: 'STProgram',
          name: String(name || path.split('/').pop().replace(/\.[^.]+$/, '')),
          body: ast.items.filter((item) => item.type === 'VarBlock' || item.type === 'Loop'),
        };
      } catch (error) {
        return { ok: false, name: (byPath.get(path) || {}).name || null, error: error.message };
      }
      if (!node.body.some((item) => item.type === 'VarBlock')) {
        if (byPath.delete(path)) version++;
        return { ok: true, name: null, error: null };
      }
      const old = byPath.get(path);
      byPath.set(path, { name: node.name, node });
      if (!old || old.node !== node || old.name !== node.name) version++;
      return { ok: true, name: node.name, error: null };
    }

    function remove(path) {
      if (byPath.delete(path)) version++;
    }

    function replaceAll(files) {
      const keep = new Set(files.map((file) => file.path));
      Array.from(byPath.keys()).forEach((path) => {
        if (!keep.has(path)) remove(path);
      });
      const errors = {};
      files.forEach((file) => {
        const result = update(file.path, file.text, file.name);
        if (!result.ok) errors[file.path] = result.error;
      });
      return errors;
    }

    const sortedPaths = () => Array.from(byPath.keys()).sort();
    const resolve = (name) => {
      const path = sortedPaths().find((candidate) => byPath.get(candidate).name === name);
      return path === undefined ? null : byPath.get(path).node;
    };
    const pathOf = (name) => {
      const path = sortedPaths().find((candidate) => byPath.get(candidate).name === name);
      return path === undefined ? null : path;
    };
    const names = () => Array.from(new Set(sortedPaths().map((path) => byPath.get(path).name))).sort();
    const duplicates = () => {
      const groups = {};
      sortedPaths().forEach((path) => {
        const name = byPath.get(path).name;
        groups[name] = (groups[name] || []).concat(path);
      });
      return Object.keys(groups)
        .filter((name) => groups[name].length > 1)
        .sort()
        .map((name) => ({ name, paths: groups[name] }));
    };

    return { update, remove, replaceAll, resolve, pathOf, names, duplicates, get version() { return version; } };
  }

  return { createIndex };
});
