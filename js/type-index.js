/*
 * Indexes user-declared data types from .decl files for diagrams that expand STRUCT members.
 * Pure: the workspace supplies parsed source text; this module keeps only named type nodes.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).typeIndex = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createIndex(parse) {
    const byPath = new Map();
    let version = 0;

    function update(path, text) {
      let types;
      try {
        const ast = parse(text);
        types = ast.items.filter((item) =>
          ['StructType', 'EnumType', 'DerivedType', 'FunctionBlockDecl'].includes(item.type),
        );
      } catch (error) {
        return { ok: false, error: error.message };
      }
      const old = byPath.get(path);
      if (types.length) byPath.set(path, types);
      else byPath.delete(path);
      if (old || types.length) version++;
      return { ok: true, names: types.map((type) => type.name) };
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
        const result = update(file.path, file.text);
        if (!result.ok) errors[file.path] = result.error;
      });
      return errors;
    }

    const sortedPaths = () => Array.from(byPath.keys()).sort();
    const resolve = (name) => {
      const wanted = String(name || '').toLowerCase();
      for (const path of sortedPaths()) {
        const found = byPath.get(path).find((type) => type.name.toLowerCase() === wanted);
        if (found) return found;
      }
      return null;
    };
    const names = () => Array.from(new Set(sortedPaths().flatMap((path) => byPath.get(path).map((type) => type.name)))).sort();

    return { update, remove, replaceAll, resolve, names, get version() { return version; } };
  }

  return { createIndex };
});
