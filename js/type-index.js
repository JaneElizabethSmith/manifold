/*
 * Indexes project-level declarations for diagrams and editors:
 *   - .decl files provide custom data types and interface-only FUNCTION_BLOCK declarations;
 *   - FUNCTION_BLOCK/FUNCTION source files provide their own reusable POU definition.
 *
 * Pure: the workspace supplies parsed source text and optional wrapper metadata; this module
 * keeps only named declaration/POU nodes and resolves them by name across the project.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).typeIndex = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPE_NODES = ['StructType', 'EnumType', 'DerivedType', 'FunctionBlockDecl'];

  function createIndex(parse) {
    const byPath = new Map();
    let version = 0;

    const interfaceBlocks = (ast) => (ast && Array.isArray(ast.items) ? ast.items : [])
      .filter((item) => item && item.type === 'VarBlock');

    function sourceDefinition(kind, name, ast, line, returnType) {
      if (kind === 'FUNCTION_BLOCK')
        return {
          type: 'FunctionBlockDecl',
          name,
          blocks: interfaceBlocks(ast),
          body: (ast && Array.isArray(ast.items) ? ast.items : []).slice(),
          line: line || (ast && ast.line),
        };
      if (kind === 'FUNCTION')
        return {
          type: 'FunctionDecl',
          name,
          returnType: returnType || null,
          blocks: interfaceBlocks(ast),
          body: (ast && Array.isArray(ast.items) ? ast.items : []).slice(),
          line: line || (ast && ast.line),
        };
      return null;
    }

    function update(path, text, meta) {
      let types;
      try {
        const ast = parse(text);
        const kind = meta && meta.kind;
        const name = meta && meta.name;
        if (kind) {
          const def = sourceDefinition(
            kind,
            name || ast.name || path.split('/').pop().replace(/\.[^.]+$/, ''),
            ast,
            null,
            meta && meta.returnType,
          );
          types = def ? [def] : [];
        } else if (ast.kind && ast.name) {
          const def = sourceDefinition(ast.kind, ast.name, ast, null, ast.returnType);
          // Declarations inside executable POU files are ignored (and flagged by validation).
          types = def ? [def] : [];
        } else {
          types = (ast.items || []).filter((item) => item && TYPE_NODES.includes(item.type));
        }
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
        const result = update(file.path, file.text, file.meta);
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
    const nodes = () => {
      const seen = new Set();
      const out = [];
      sortedPaths().forEach((path) => {
        byPath.get(path).forEach((node) => {
          const key = String(node.name).toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          out.push(node);
        });
      });
      return out;
    };
    const names = () => Array.from(new Set(nodes().map((node) => node.name))).sort();
    const duplicates = () => {
      const groups = {};
      sortedPaths().forEach((path) => {
        byPath.get(path).forEach((node) => {
          const key = String(node.name).toLowerCase();
          const group = groups[key] || (groups[key] = { name: node.name, paths: [] });
          if (!group.paths.includes(path)) group.paths.push(path);
        });
      });
      return Object.keys(groups)
        .filter((key) => groups[key].paths.length > 1)
        .sort()
        .map((key) => groups[key]);
    };

    return {
      update,
      remove,
      replaceAll,
      resolve,
      nodes,
      names,
      duplicates,
      get version() { return version; },
    };
  }

  return { createIndex };
});
