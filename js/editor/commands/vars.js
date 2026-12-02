/*
 * The variable table: a pull-down drawer above the diagram that lists every variable of the
 * open file the way PLC IDEs do (name, class, type, address, initial value, retain, persistent, comment)
 * and edits them in place.
 *
 * Two parts:
 *   - pure functions (no DOM, unit tested): `scopesOf` finds the variable blocks of a file,
 *     `setField`, `addVar` and `removeVar` change an AST, `tryChange` runs such a change on
 *     source text and checks that the printed result still parses.
 *   - `install(ed)` draws the drawer (#vartable) and turns edits in the cells into source
 *     changes. The table is a projection of the text, like the diagram: it is redrawn from
 *     the parsed text after every update, so undo/redo and typing in the text just work. The
 *     same table edits VAR_GLOBAL declarations in IEC 61131 CONFIGURATION project files.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../../il.js'), require('../../project-file.js'));
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).vars = factory(root.IL, iec.projectFile);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, PF) {
  'use strict';

  const KINDS = [
    'VAR',
    'VAR_INPUT',
    'VAR_OUTPUT',
    'VAR_IN_OUT',
    'VAR_GLOBAL',
    'VAR_EXTERNAL',
    'VAR_CONST',
  ];
  // VAR_INPUT and VAR_OUTPUT may carry RETAIN/PERSISTENT qualifiers; VAR_IN_OUT may not.
  const NO_RETENTION_KINDS = ['VAR_IN_OUT'];
  const allowsRetention = (kind) => NO_RETENTION_KINDS.indexOf(kind) < 0;
  // One shared rule drives both checkbox availability and the edit guard, so an in-out
  // declaration cannot appear editable in the table while being rejected by the source model.
  const retentionControlDisabled = (row, field) =>
    !!(
      !row ||
      row.isMember ||
      !allowsRetention(row.kind) ||
      (field === 'retain' ? row.persistent : row.retain)
    );
  // VAR_IN_OUT qualifiers are not merely read-only: they are inapplicable, like the
  // address/initializer cells of a COMPOSITE block instance. Use the table's existing
  // unavailable-field affordance so hover shows the same not-allowed cursor.
  const retentionControlUnavailable = (row) =>
    !!(row && !row.isMember && !allowsRetention(row.kind));
  // A BASIC, COMPOSITE or SERVICE block only knows these.
  const HOLON_KINDS = ['VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT'];
  const HOLON_TYPES = { BasicBlock: 'BASIC', CompositeBlock: 'COMPOSITE', ServiceBlock: 'SERVICE' };
  const TYPE_SUGGESTIONS = [
    'BOOL',
    'BYTE',
    'WORD',
    'DWORD',
    'LWORD',
    'SINT',
    'INT',
    'DINT',
    'LINT',
    'USINT',
    'UINT',
    'UDINT',
    'ULINT',
    'REAL',
    'LREAL',
    'TIME',
    'DATE',
    'TIME_OF_DAY',
    'DATE_AND_TIME',
    'STRING',
    'WSTRING',
  ];
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

  const normalizeTypeReference = (value) =>
    String(value === undefined || value === null ? '' : value).trim().toLowerCase();

  // ------------------------------------------------------------------ pure model

  /**
   * The places that hold variables, in source order. A scope is { label, type, node, kinds }:
   * the program level (every top-level VAR block, shown even when there is none, except in a
   * .hd file where only blocks hold variables), each FUNCTION_BLOCK, each holon block.
   */
  function scopesOf(ast, opts) {
    const hd = !!(opts && opts.hd);
    const decl = !!(opts && opts.decl);
    const scopes = [];
    const topBlocks = ast.items.filter((i) => i.type === 'VarBlock');
    if (!hd || topBlocks.length || decl)
      scopes.push({
        type: 'program',
        label: decl ? 'VAR_GLOBAL' : 'Program',
        node: ast,
        kinds: decl ? ['VAR_GLOBAL'] : KINDS,
      });
    ast.items.forEach((item) => {
      if (!decl && item.type === 'FunctionBlockDecl')
        scopes.push({ type: 'fb', label: 'FUNCTION_BLOCK ' + item.name, node: item, kinds: KINDS });
      else if (!decl && HOLON_TYPES[item.type])
        scopes.push({
          type: item.type,
          label: HOLON_TYPES[item.type] + ' ' + item.name,
          node: item,
          kinds: HOLON_KINDS,
        });
    });
    return scopes;
  }

  /** The array of the scope that holds its VAR blocks (among other things for some scopes). */
  const containerOf = (scope) =>
    scope.type === 'program'
      ? scope.node.items
      : scope.type === 'fb'
        ? scope.node.blocks
        : scope.node.body;
  const blocksOf = (scope) => containerOf(scope).filter((n) => n.type === 'VarBlock');

  /** Every variable of the scope as { si, bi, vi, block, v }. `si` is filled in by the caller. */
  function rowsOf(scope, si) {
    const rows = [];
    blocksOf(scope).forEach((block, bi) =>
      block.vars.forEach((v, vi) => rows.push({ si, bi, vi, block, v })),
    );
    return rows;
  }

  function locate(scopes, ref) {
    const scope = scopes[ref.si];
    const block = scope && blocksOf(scope)[ref.bi];
    const v = block && block.vars[ref.vi];
    return v ? { scope, block, v } : null;
  }

  /** The place for a new VAR block of the scope: after the last declaration, else first. */
  function insertBlock(scope, block) {
    const list = containerOf(scope);
    if (scope.type === 'fb') return void list.push(block);
    let at = 0;
    list.forEach((n, i) => {
      if (n.type === 'VarBlock' || (scope.type !== 'program' && n.type === 'EventBlock'))
        at = i + 1;
    });
    list.splice(at, 0, block);
  }

  /** The retention qualifier of a block, or the empty string for an ordinary block. */
  const retentionOf = (block) =>
    block.persistent ? 'PERSISTENT' : block.retain ? 'RETAIN' : '';

  /** The VAR block of that class and retention mode: the last match, or a new one. */
  function blockFor(scope, kind, retention) {
    const found = blocksOf(scope)
      .filter((b) => b.kind === kind && retentionOf(b) === retention)
      .pop();
    if (found) return found;
    const block = {
      type: 'VarBlock',
      kind,
      retain: retention === 'RETAIN',
      persistent: retention === 'PERSISTENT',
      vars: [],
    };
    insertBlock(scope, block);
    return block;
  }

  /** Drops a VAR block that lost its last variable, unless it carries comments of its own. */
  function dropIfEmpty(scope, block) {
    if (block.vars.length || block.leading || block.dangling || block.trailing || block.endTrailing)
      return;
    const list = containerOf(scope);
    list.splice(list.indexOf(block), 1);
  }

  const BLOCK_BEFORE_KEYS = ['leading', 'trailing', 'blankBefore'];
  const BLOCK_AFTER_KEYS = ['dangling', 'endTrailing'];

  function blockMeta(block, keys) {
    const meta = {};
    keys.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(block, key)) meta[key] = block[key];
    });
    return meta;
  }

  function applyBlockMeta(target, meta) {
    Object.keys(meta || {}).forEach((key) => {
      target[key] = Array.isArray(meta[key]) ? meta[key].slice() : meta[key];
    });
  }

  /**
   * Rebuilds the declaration blocks from an ordered variable list. IEC retention qualifiers and
   * variable classes belong to a whole VAR block, so preserving an arbitrary row order requires
   * splitting blocks whenever adjacent rows have different qualifiers. Block-level comments are
   * kept with the first/last variable of the block they originally annotated.
   */
  function rebuildVarBlocks(scope, orderedRows) {
    const list = containerOf(scope);
    const oldBlocks = blocksOf(scope).filter((block) => block.vars.length);
    if (!oldBlocks.length) return;

    const beforeByVariable = new Map();
    const afterByVariable = new Map();
    oldBlocks.forEach((block) => {
      const first = block.vars[0];
      const last = block.vars[block.vars.length - 1];
      const before = blockMeta(block, BLOCK_BEFORE_KEYS);
      const after = blockMeta(block, BLOCK_AFTER_KEYS);
      if (Object.keys(before).length) beforeByVariable.set(first, before);
      if (Object.keys(after).length) afterByVariable.set(last, after);
    });

    const rebuilt = [];
    let current = null;
    let currentKey = '';
    (orderedRows || []).forEach((row) => {
      const key = `${row.kind}|${row.retain ? '1' : '0'}|${row.persistent ? '1' : '0'}`;
      const before = beforeByVariable.get(row.v) || null;
      const after = afterByVariable.get(row.v) || null;
      if (!current || currentKey !== key || before) {
        current = {
          type: 'VarBlock',
          kind: row.kind,
          retain: !!row.retain,
          persistent: !!row.persistent,
          vars: [],
        };
        if (before) applyBlockMeta(current, before);
        rebuilt.push(current);
        currentKey = key;
      }
      current.vars.push(row.v);
      if (after) {
        applyBlockMeta(current, after);
        current = null;
        currentKey = '';
      }
    });

    // Keep non-variable items (for example EVENT_BLOCK declarations) in their original order.
    // Place the rebuilt declaration sequence at the first non-empty VAR block's position.
    const firstBlockIndex = list.findIndex((node) => node.type === 'VarBlock' && node.vars.length);
    const insertionIndex = list
      .slice(0, firstBlockIndex)
      .filter((node) => !(node.type === 'VarBlock' && node.vars.length)).length;
    const remaining = list.filter((node) => !(node.type === 'VarBlock' && node.vars.length));
    remaining.splice(insertionIndex, 0, ...rebuilt);
    list.splice(0, list.length, ...remaining);
  }

  function declarationRows(scope, si) {
    return rowsOf(scope, si).map((row) => ({
      v: row.v,
      kind: row.block.kind,
      retain: !!row.block.retain,
      persistent: !!row.block.persistent,
    }));
  }

  /** `ref` of the variable `v` after a change: where the table finds it again. */
  function refOf(scopes, v) {
    for (let si = 0; si < scopes.length; si++) {
      const blocks = blocksOf(scopes[si]);
      for (let bi = 0; bi < blocks.length; bi++) {
        const vi = blocks[bi].vars.indexOf(v);
        if (vi >= 0) return { si, bi, vi };
      }
    }
    return null;
  }

  /**
   * The fields that do not apply to a variable. The VAR entries of a COMPOSITE are block
   * instances: they are placed and wired, not located at an address or given an initial value.
   * Returns the field names, for the table to disable (and setField to refuse).
   */
  function unusedFields(scopeType, kind) {
    return scopeType === 'CompositeBlock' && kind === 'VAR' ? ['address', 'init'] : [];
  }

  /**
   * Sets one field of a variable: name, type, address, init, comment, kind, retain or persistent.
   * Returns an error message (string), or { ref } with the variable's place after the change.
   */
  /**
   * The VAR entries of a COMPOSITE are block instances: their type is a BASIC, COMPOSITE or
   * SERVICE block, never a data type (elementary, ARRAY, STRING, STRUCT, enum or alias).
   * Returns { error } or { type }, where `type` is the name as the block is spelled (block
   * names are case sensitive for the viewers, so the lowercasing of data types is not applied).
   * A name that is no known block and no data type is kept: its block may not be indexed yet,
   * and the holon validation reports it as an unknown block type.
   */
  function blockInstanceType(ast, scope, text, opts) {
    const name = String(text || '').trim();
    const wording = 'The type of a block instance in a COMPOSITE must be a BASIC, COMPOSITE or SERVICE block';
    if (!name) return { error: 'A variable needs a type.' };
    if (!IDENT.test(name)) return { error: `${wording}; ${name} is not a block name.` };
    if (scope.node && String(scope.node.name).toLowerCase() === name.toLowerCase())
      return { error: 'A block cannot contain an instance of itself.' };
    const lower = name.toLowerCase();
    const known = ((opts && typeof opts.blockNames === 'function' && opts.blockNames()) || []).find(
      (n) => String(n).toLowerCase() === lower,
    );
    if (known) return { type: known };
    const dataType =
      IL.SIMPLE_TYPES.indexOf(lower) >= 0 ||
      /^(array|string|wstring)\b/i.test(name) ||
      !!(ast && ast.items && ast.items.some((item) =>
        ['StructType', 'EnumType', 'DerivedType', 'FunctionBlockDecl'].indexOf(item.type) >= 0 &&
        String(item.name).toLowerCase() === lower)) ||
      !!(opts && typeof opts.resolveType === 'function' && (opts.resolveType(name) || opts.resolveType(lower)));
    if (dataType) return { error: `${wording}; ${name} is a data type.` };
    return { type: name };
  }

  const isBlockInstanceRow = (scope, block) => scope.type === 'CompositeBlock' && block.kind === 'VAR';

  function setField(ast, scopes, ref, field, value, opts) {
    const at = locate(scopes, ref);
    if (!at) return 'That variable is no longer there.';
    const { scope, block, v } = at;
    const text = String(value === undefined || value === null ? '' : value).trim();

    if (unusedFields(scope.type, block.kind).indexOf(field) >= 0)
      return `A block instance in a COMPOSITE has no ${field === 'init' ? 'initial value' : field}.`;
    if (field === 'init' && structTypeOf(ast, v.typeRef, opts && opts.resolveType))
      return 'A STRUCT variable is initialized through its members.';

    if (field === 'name') {
      if (!IDENT.test(text))
        return 'A variable name is letters, digits and _, and does not start with a digit.';
      const clash = rowsOf(scope, ref.si).some(
        (r) => r.v !== v && r.v.name.toLowerCase() === text.toLowerCase(),
      );
      if (clash) return `${text} is already declared in ${scope.label}.`;
      v.name = text;
    } else if (field === 'type') {
      if (!text) return 'A variable needs a type.';
      if (isBlockInstanceRow(scope, block)) {
        const checked = blockInstanceType(ast, scope, text, opts);
        if (checked.error) return checked.error;
        v.typeRef = checked.type;
      } else
        // Suggestions intentionally remain uppercase in the picker, while type references
        // written back to IEC source use the editor's lowercase convention.
        v.typeRef = normalizeTypeReference(text);
    } else if (field === 'address') {
      v.address = text || null;
    } else if (field === 'init') {
      v.init = text || null;
    } else if (field === 'comment') {
      if (text) v.trailing = text;
      else delete v.trailing;
    } else if (field === 'kind' || field === 'retain' || field === 'persistent') {
      const kind = field === 'kind' ? text : block.kind;
      let retention = retentionOf(block);
      if (field === 'retain')
        retention = value ? 'RETAIN' : retention === 'RETAIN' ? '' : retention;
      if (field === 'persistent')
        retention = value ? 'PERSISTENT' : retention === 'PERSISTENT' ? '' : retention;
      if (scope.kinds.indexOf(kind) < 0) return `${scope.label} cannot have ${kind} variables.`;
      // a data-typed pin cannot become a block instance
      if (field === 'kind' && scope.type === 'CompositeBlock' && kind === 'VAR' && block.kind !== 'VAR') {
        const checked = blockInstanceType(ast, scope, v.typeRef, opts);
        if (checked.error) return checked.error;
        v.typeRef = checked.type;
      }
      if (!allowsRetention(kind)) {
        // Changing the class to VAR_IN_OUT drops RETAIN/PERSISTENT; inputs and outputs keep it.
        if ((field === 'retain' || field === 'persistent') && value)
          return `${kind} variables cannot be RETAIN or PERSISTENT.`;
        retention = '';
      }
      if (kind !== block.kind || retention !== retentionOf(block)) {
        const ordered = declarationRows(scope, ref.si);
        const row = ordered.find((item) => item.v === v);
        if (row) {
          row.kind = kind;
          row.retain = retention === 'RETAIN';
          row.persistent = retention === 'PERSISTENT';
          rebuildVarBlocks(scope, ordered);
        }
      }
    } else return 'Unknown field ' + field + '.';

    return { ref: refOf(scopes, v) };
  }

  /** Moves one declaration before or after another row in the same variable scope. */
  function reorderVar(ast, scopes, fromRef, toRef, after) {
    if (!fromRef || !toRef || fromRef.si !== toRef.si)
      return 'Variables can only be reordered within the same scope.';
    const scope = scopes[fromRef.si];
    if (!scope) return 'That variable scope no longer exists.';
    const rows = declarationRows(scope, fromRef.si);
    const fromIndex = rows.findIndex((row) => {
      const ref = refOf(scopes, row.v);
      return ref && ref.si === fromRef.si && ref.bi === fromRef.bi && ref.vi === fromRef.vi;
    });
    const toVariable = locate(scopes, toRef);
    if (fromIndex < 0 || !toVariable) return 'That variable is no longer there.';
    const dragged = rows[fromIndex];
    if (dragged.v === toVariable.v) return { ref: fromRef, moved: false };
    rows.splice(fromIndex, 1);
    const targetIndex = rows.findIndex((row) => row.v === toVariable.v);
    if (targetIndex < 0) return 'The drop target is no longer there.';
    rows.splice(targetIndex + (after ? 1 : 0), 0, dragged);
    const beforeOrder = declarationRows(scope, fromRef.si).map((row) => row.v);
    if (rows.every((row, index) => row.v === beforeOrder[index]))
      return { ref: refOf(scopes, dragged.v), moved: false };
    rebuildVarBlocks(scope, rows);
    return { ref: refOf(scopes, dragged.v), moved: true };
  }

  /** A name nobody uses in the scope: var1, var2, ... */
  function freshName(scope) {
    const prefix = scope.kinds.length === 1 && scope.kinds[0] === 'VAR_GLOBAL' ? 'GLOBAL_VAR_' : 'var';
    const used = new Set(rowsOf(scope, 0).map((r) => r.v.name.toLowerCase()));
    let n = 1;
    while (used.has((prefix + n).toLowerCase())) n++;
    return prefix + n;
  }

  /** Adds a variable of class `kind` to the scope `si`. Returns { ref } or an error message. */
  function addVar(ast, scopes, si, kind) {
    const scope = scopes[si];
    if (!scope) return 'There is nowhere to put a variable.';
    const fallbackKind = scope.kinds.indexOf('VAR_GLOBAL') >= 0 ? 'VAR_GLOBAL' : 'VAR';
    const k = kind && scope.kinds.indexOf(kind) >= 0 ? kind : fallbackKind;
    // a COMPOSITE holds block instances only, so a data type would not parse there
    const typeRef = scope.type === 'CompositeBlock' && k === 'VAR' ? 'block_type' : 'bool';
    const v = { type: 'VarDecl', name: freshName(scope), address: null, typeRef, init: null };
    blockFor(scope, k, '').vars.push(v);
    return { ref: refOf(scopes, v) };
  }

  /** Removes a variable (and its VAR block when that was the last one). */
  function removeVar(ast, scopes, ref) {
    const at = locate(scopes, ref);
    if (!at) return 'That variable is no longer there.';
    at.block.vars.splice(ref.vi, 1);
    dropIfEmpty(at.scope, at.block);
    return { ref: null };
  }

  /** Removes several variables from one parsed AST without invalidating sibling row references. */
  function removeVars(ast, scopes, refs) {
    const blocks = new Map();
    (refs || []).forEach((ref) => {
      const at = locate(scopes, ref);
      if (!at) return;
      const key = `${ref.si}:${ref.bi}`;
      if (!blocks.has(key)) blocks.set(key, { scope: at.scope, block: at.block, indices: new Set() });
      blocks.get(key).indices.add(ref.vi);
    });
    if (!blocks.size) return 'The selected variables are no longer there.';

    let removed = 0;
    blocks.forEach(({ scope, block, indices }) => {
      Array.from(indices)
        .sort((a, b) => b - a)
        .forEach((index) => {
          if (block.vars[index]) {
            block.vars.splice(index, 1);
            removed++;
          }
        });
      dropIfEmpty(scope, block);
    });
    return { removed };
  }

  /**
   * Runs `fn(ast, scopes)` on the text. `fn` returns an error message or an object; either the
   * error comes back as { error } or the printed text as { text, result }. The printed text is
   * parsed again, so a change that the grammar does not accept (a bad type, a bad address, a
   * data type inside a COMPOSITE) is refused with the parser's message instead of written.
   */
  function tryChange(text, opts, fn) {
    let ast;
    try {
      ast = IL.parse(text);
    } catch (e) {
      return { error: e.message };
    }
    const result = fn(ast, scopesOf(ast, opts));
    if (typeof result === 'string') return { error: result };
    try {
      const out = IL.print(ast);
      IL.parse(out);
      return { text: out, result };
    } catch (e) {
      return { error: e.message };
    }
  }

  /**
   * Adapts the VAR_GLOBAL declarations in an IEC 61131 CONFIGURATION to the same AST shape
   * consumed by the shared variable table. Project files have their own grammar, so the whole
   * .iec source must never be passed to the ordinary IL parser.
   */
  function projectVariableAst(projectAst) {
    if (!projectAst || projectAst.model !== 'configuration')
      throw new Error('Global variables are available only in IEC 61131 CONFIGURATION files.');
    const items = [];
    (projectAst.globals || []).forEach((global) => {
      const qualifier = global.kind ? ' ' + global.kind : '';
      const body = global.bodySource !== undefined
        ? String(global.bodySource)
        : '\n' + (Array.isArray(global.body) ? global.body.join('\n') : String(global.body || '')) + '\n';
      const parsed = IL.parse(`VAR_GLOBAL${qualifier}${body}END_VAR;`);
      const block = parsed.items.find((item) => item.type === 'VarBlock');
      if (!block) throw new Error('Could not read a VAR_GLOBAL declaration.');
      const lineOffset = Math.max(0, Number(global.line) || 1) - 1;
      const shiftLines = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Number.isFinite(node.line)) node.line += lineOffset;
        if (Number.isFinite(node.endLine)) node.endLine += lineOffset;
        Object.keys(node).forEach((key) => {
          const value = node[key];
          if (Array.isArray(value)) value.forEach(shiftLines);
          else if (value && typeof value === 'object') shiftLines(value);
        });
      };
      shiftLines(block);
      // Project-file comments live immediately before VAR_GLOBAL. Keep them on the parsed
      // declaration block so the table's existing block-rebuild logic can preserve them.
      if (global.comments && global.comments.length) {
        block.leading = global.comments.map((comment) =>
          comment && comment.kind === 'block'
            ? { kind: 'block', text: comment.text }
            : comment && typeof comment.text === 'string'
              ? comment.text
              : String(comment),
        );
      }
      items.push(block);
    });
    return { type: 'Program', model: 'configuration', _projectVariableTableAst: true, items };
  }

  /**
   * Runs the usual variable-table edit against a CONFIGURATION's global declarations, then
   * writes the changed VAR_GLOBAL blocks back through the project-file printer and reparses it.
   * This keeps all edits in the original .iec document, so normal undo/redo and text sync apply.
   */
  function tryProjectChange(text, opts, fn) {
    let projectAst;
    let variableAst;
    try {
      projectAst = PF.parse(text);
      if (projectAst.model !== 'configuration')
        return { error: 'The variable table is available only in IEC 61131 CONFIGURATION files.' };
      variableAst = projectVariableAst(projectAst);
    } catch (e) {
      return { error: e.message };
    }

    const result = fn(variableAst, scopesOf(variableAst, Object.assign({}, opts, { decl: true })));
    if (typeof result === 'string') return { error: result };

    try {
      const globals = variableAst.items
        .filter((item) => item.type === 'VarBlock' && item.kind === 'VAR_GLOBAL')
        .map((block) => {
          const comments = (block.leading || []).map((comment) =>
            comment && comment.kind === 'block'
              ? { kind: 'block', text: comment.text }
              : { kind: 'line', text: String(comment).replace(/^\/\/\s?/, '') },
          );
          const printable = Object.assign({}, block);
          delete printable.leading;
          const lines = IL.print({ type: 'Program', items: [printable] }).split('\n');
          const body = lines.slice(1, -2).map((line) => line.trim()).filter(Boolean);
          return {
            kind: block.persistent ? 'PERSISTENT' : block.retain ? 'RETAIN' : '',
            headerTrailing: block.trailing || '',
            body,
            line: block.line || 0,
            endLine: block.endLine || block.line || 0,
            comments,
          };
        });
      projectAst.globals = globals;
      const out = PF.print(projectAst);
      PF.parse(out);
      // Parse the adapted declarations too; the project parser intentionally preserves their
      // source as text and therefore cannot validate individual variable declarations itself.
      projectVariableAst(PF.parse(out));
      return { text: out, result };
    } catch (e) {
      return { error: e.message };
    }
  }

  /**
   * The enum definition for a scalar enum variable, including its effective default.
   * A type-level initializer wins; otherwise IEC enumeration order makes the first member
   * the default. Type names are identifiers, so resolve them without case sensitivity.
   */
  function enumTypeOf(ast, typeRef, resolveType) {
    const name = String(typeRef || '').trim();
    if (!IDENT.test(name)) return null;
    const lower = name.toLowerCase();
    let definition =
      ast && ast.items
        ? ast.items.find(
            (item) => item.type === 'EnumType' && String(item.name).toLowerCase() === lower,
          )
        : null;
    if (!definition && typeof resolveType === 'function') {
      try {
        definition = resolveType(name) || resolveType(lower);
      } catch (_) {
        definition = null;
      }
    }
    if (
      !definition ||
      definition.type !== 'EnumType' ||
      !Array.isArray(definition.values)
    )
      return null;
    const values = definition.values.map(String);
    if (!values.length) return null;
    const declaredDefault = values.find(
      (value) => definition.init && value.toLowerCase() === String(definition.init).toLowerCase(),
    );
    return {
      name: definition.name || name,
      values,
      defaultValue: declaredDefault || values[0],
    };
  }

  /** Resolve a currently written enum initializer to a canonical dropdown option value. */
  function enumInitializerValue(initializer, enumType) {
    const value = String(initializer || '').trim();
    if (!value) return '';
    const match = /^([A-Za-z_][A-Za-z0-9_]*)#([A-Za-z_][A-Za-z0-9_]*)$/.exec(value);
    let member = value;
    if (match) {
      if (match[1].toLowerCase() !== enumType.name.toLowerCase()) return null;
      member = match[2];
    }
    const canonical = enumType.values.find(
      (candidate) => candidate.toLowerCase() === member.toLowerCase(),
    );
    return canonical ? `${enumType.name}#${canonical}` : null;
  }

  /** Resolve a STRUCT datatype, following simple named aliases in the workspace. */
  function structTypeOf(ast, typeRef, resolveType, seen) {
    const name = String(typeRef || '').trim();
    if (!IDENT.test(name)) return null;
    const lower = name.toLowerCase();
    const visited = seen || new Set();
    if (visited.has(lower)) return null;
    visited.add(lower);
    let definition =
      ast && ast.items
        ? ast.items.find(
            (item) =>
              ['StructType', 'DerivedType'].includes(item.type) &&
              String(item.name).toLowerCase() === lower,
          )
        : null;
    if (!definition && typeof resolveType === 'function') {
      try {
        definition = resolveType(name) || resolveType(lower);
      } catch (_) {
        definition = null;
      }
    }
    if (!definition) return null;
    if (definition.type === 'StructType' && Array.isArray(definition.vars)) return definition;
    if (definition.type === 'DerivedType' && definition.kind === 'alias')
      return structTypeOf(ast, definition.typeRef, resolveType, visited);
    return null;
  }

  /** Parse the initializer subset into a small tree so individual STRUCT members can be edited. */
  function parseInitializerTree(source) {
    const tokens = IL.tokenize(String(source || ''));
    let p = 0;
    const peek = () => tokens[p] || tokens[tokens.length - 1];
    const take = () => tokens[p++];
    const is = (text) => peek().type === 'sym' && peek().text === text;
    function value() {
      if (is('[')) {
        take();
        const items = [];
        if (!is(']')) {
          items.push(value());
          while (is(',')) {
            take();
            items.push(value());
          }
        }
        if (!is(']')) throw new Error('expected ] in array initializer');
        take();
        return { kind: 'array', items };
      }
      if (is('(')) {
        take();
        const entries = [];
        if (!is(')')) {
          for (;;) {
            if (peek().type !== 'ident') throw new Error('expected a STRUCT member name');
            const name = take().text;
            if (!is(':=')) throw new Error('expected := after STRUCT member name');
            take();
            entries.push({ name, value: value() });
            if (!is(',')) break;
            take();
          }
        }
        if (!is(')')) throw new Error('expected ) in STRUCT initializer');
        take();
        return { kind: 'struct', entries };
      }
      const token = peek();
      if (['num', 'time', 'string'].includes(token.type)) {
        take();
        return { kind: 'scalar', text: token.text };
      }
      if (token.type === 'ident') {
        let text = take().text;
        if (is('#')) {
          take();
          if (peek().type !== 'ident') throw new Error('expected an enum value after #');
          text += '#' + take().text;
        }
        return { kind: 'scalar', text };
      }
      throw new Error('expected an initializer value');
    }
    const result = value();
    if (peek().type !== 'eof') throw new Error('unexpected text after initializer');
    return result;
  }

  function formatInitializerTree(node) {
    if (!node) return '';
    if (node.kind === 'scalar') return node.text;
    if (node.kind === 'array')
      return '[' + node.items.map(formatInitializerTree).join(', ') + ']';
    if (node.kind === 'struct')
      return '(' +
        node.entries
          .map((entry) => entry.name + ' := ' + formatInitializerTree(entry.value))
          .join(', ') +
        ')';
    throw new Error('unknown initializer node');
  }

  function structEntry(node, name) {
    if (!node || node.kind !== 'struct') return null;
    const lower = String(name).toLowerCase();
    return node.entries.find((entry) => entry.name.toLowerCase() === lower) || null;
  }

  function structMemberRows(ast, structType, opts, overrides, defaults, path, root) {
    if (!structType || !Array.isArray(structType.vars)) return [];
    const resolveType = opts && opts.resolveType;
    const ancestry = (root && root.ancestry) || new Set();
    const typeKey = String(structType.name || '').toLowerCase();
    if (ancestry.has(typeKey)) return [];
    const nextAncestry = new Set(ancestry);
    nextAncestry.add(typeKey);

    return structType.vars.map((member) => {
      const memberPath = (path || []).concat(member.name);
      const explicitEntry = structEntry(overrides, member.name);
      const defaultEntry = structEntry(defaults, member.name);
      const explicitValue = explicitEntry ? explicitEntry.value : null;
      let declaredDefault = defaultEntry ? defaultEntry.value : null;
      if (!declaredDefault && member.init) {
        try {
          declaredDefault = parseInitializerTree(member.init);
        } catch (_) {
          declaredDefault = { kind: 'scalar', text: member.init };
        }
      }
      const memberStruct = structTypeOf(ast, member.typeRef, resolveType);
      const nestedOverride = explicitValue && explicitValue.kind === 'struct' ? explicitValue : null;
      const nestedDefault = declaredDefault && declaredDefault.kind === 'struct' ? declaredDefault : null;
      const initializerError =
        !!(root && root.structInitializerError) ||
        !!(memberStruct && explicitValue && explicitValue.kind !== 'struct');
      const nestedAncestry = new Set(nextAncestry);
      const children = memberStruct
        ? structMemberRows(
            ast,
            memberStruct,
            opts,
            nestedOverride,
            nestedDefault,
            memberPath,
            Object.assign({}, root || {}, {
              ancestry: nestedAncestry,
              structInitializerError: initializerError,
            }),
          )
        : [];
      const enumType = enumTypeOf(ast, member.typeRef, resolveType);
      const defaultText = declaredDefault ? formatInitializerTree(declaredDefault) : '';
      return {
        isMember: true,
        ref: root && root.ref,
        name: member.name,
        rootName: root && root.rootName,
        memberPath,
        depth: memberPath.length,
        kind: '',
        retain: !!(root && root.retain),
        persistent: !!(root && root.persistent),
        type: String(member.typeRef || '').toLowerCase(),
        address: '',
        // Only the variable-specific override is stored in the input. A blank value means
        // inherit the member/type default, which is shown as a placeholder or dropdown label.
        init: explicitValue ? formatInitializerTree(explicitValue) : '',
        memberDefault: defaultText,
        enumType,
        enumDefaultLabel: defaultText
          ? `Use member default (${defaultText})`
          : enumType
            ? `Use type default (${enumType.defaultValue})`
            : 'Use member default',
        structType: memberStruct,
        structInitializerError: initializerError,
        children,
        // Every STRUCT member inherits RETAIN/PERSISTENT from the containing variable.
        // A nested STRUCT also has no initializer of its own; edit its children instead.
        unused: memberStruct
          ? ['kind', 'address', 'init', 'retain', 'persistent']
          : ['kind', 'address', 'retain', 'persistent'],
        comment: typeof member.trailing === 'string' ? member.trailing : '',
      };
    });
  }

  /** Set/remove one nested STRUCT member override in the variable's aggregate initializer. */
  function setStructMemberInitializer(ast, scopes, ref, path, value, opts) {
    const at = locate(scopes, ref);
    if (!at) return 'That variable is no longer there.';
    const memberPath = Array.isArray(path) ? path.map(String) : String(path || '').split('.');
    if (!memberPath.length || memberPath.some((part) => !IDENT.test(part)))
      return 'That STRUCT member path is invalid.';
    let definition = structTypeOf(ast, at.v.typeRef, opts && opts.resolveType);
    if (!definition) return 'That variable is not a STRUCT.';
    for (let i = 0; i < memberPath.length; i++) {
      const member = definition.vars.find(
        (item) => item.name.toLowerCase() === memberPath[i].toLowerCase(),
      );
      if (!member) return `STRUCT member ${memberPath[i]} does not exist.`;
      if (i < memberPath.length - 1) {
        definition = structTypeOf(ast, member.typeRef, opts && opts.resolveType);
        if (!definition) return `${memberPath[i]} is not a nested STRUCT.`;
      }
    }

    let tree;
    try {
      tree = at.v.init ? parseInitializerTree(at.v.init) : { kind: 'struct', entries: [] };
    } catch (_) {
      return 'The existing STRUCT initializer cannot be edited safely.';
    }
    if (tree.kind !== 'struct') return 'The existing STRUCT initializer is not a named member list.';

    const nextValue = String(value === undefined || value === null ? '' : value).trim();
    let parsedValue = null;
    if (nextValue) {
      try {
        parsedValue = parseInitializerTree(nextValue);
      } catch (error) {
        return 'Invalid member initial value: ' + error.message;
      }
    }

    function update(node, depth) {
      if (!node || node.kind !== 'struct') return 'The parent member is not a STRUCT initializer.';
      const name = memberPath[depth];
      let entry = structEntry(node, name);
      if (depth === memberPath.length - 1) {
        if (!nextValue) {
          if (entry) node.entries.splice(node.entries.indexOf(entry), 1);
        } else if (entry) entry.value = parsedValue;
        else node.entries.push({ name, value: parsedValue });
        return null;
      }
      if (!entry) {
        entry = { name, value: { kind: 'struct', entries: [] } };
        node.entries.push(entry);
      }
      const error = update(entry.value, depth + 1);
      if (error) return error;
      if (entry.value.kind === 'struct' && entry.value.entries.length === 0)
        node.entries.splice(node.entries.indexOf(entry), 1);
      return null;
    }
    const error = update(tree, 0);
    if (error) return error;
    at.v.init = tree.entries.length ? formatInitializerTree(tree) : null;
    return { ref };
  }

  /** The table as plain data: [{ label, type, kinds, rows: [{ref, name, ...}] }], for drawing. */
  function tableOf(ast, opts) {
    return scopesOf(ast, opts).map((scope, si) => ({
      si,
      label: scope.label,
      type: scope.type,
      kinds: scope.kinds,
      sourceStartLine: blocksOf(scope)[0] && blocksOf(scope)[0].line,
      sourceEndLine: blocksOf(scope)[0] && blocksOf(scope)[0].endLine,
      rows: rowsOf(scope, si).map((r) => {
        const ref = { si: r.si, bi: r.bi, vi: r.vi };
        const structType = structTypeOf(ast, r.v.typeRef, opts && opts.resolveType);
        let initializer = null;
        let initializerError = false;
        if (structType && r.v.init) {
          try {
            initializer = parseInitializerTree(r.v.init);
            if (initializer.kind !== 'struct') initializerError = true;
          } catch (_) {
            initializerError = true;
          }
        }
        const unused = unusedFields(scope.type, r.block.kind);
        if (structType && unused.indexOf('init') < 0) unused.push('init');
        return {
          ref,
          name: r.v.name,
          kind: r.block.kind,
          retain: !!r.block.retain,
          persistent: !!r.block.persistent,
          // The table always presents IEC datatype references in lowercase, even when an
          // older source file still contains an uppercase spelling.
          // (a block instance keeps its block's own spelling: E_SPLIT is not e_split)
          type: isBlockInstanceRow(scope, r.block)
            ? String(r.v.typeRef || '')
            : String(r.v.typeRef || '').toLowerCase(),
          blockInstance: isBlockInstanceRow(scope, r.block),
          address: r.v.address || '',
          init: r.v.init === null || r.v.init === undefined ? '' : r.v.init,
          enumType: enumTypeOf(ast, r.v.typeRef, opts && opts.resolveType),
          structType,
          structInitializerError: initializerError,
          children: structType
            ? structMemberRows(
                ast,
                structType,
                opts,
                initializerError ? null : initializer,
                null,
                [],
                {
                  ref,
                  rootName: r.v.name,
                  retain: !!r.block.retain,
                  persistent: !!r.block.persistent,
                  structInitializerError: initializerError,
                },
              )
            : [],
          // fields that do not apply to this variable: drawn, but disabled
          unused,
          comment: typeof r.v.trailing === 'string' ? r.v.trailing : '',
          line: r.v.line,
          blockLine: r.block.line,
          blockEndLine: r.block.endLine,
        };
      }),
    }));
  }

  /** Uppercase labels offered by the picker, including user-declared datatype names. */
  function typeSuggestionsOf(ast) {
    const names = TYPE_SUGGESTIONS.slice();
    (ast && ast.items ? ast.items : []).forEach((item) => {
      if (
        ['StructType', 'EnumType', 'DerivedType', 'FunctionBlockDecl'].indexOf(item.type) >= 0 &&
        item.name
      )
        names.push(String(item.name).toUpperCase());
    });
    return Array.from(new Set(names));
  }

  // ------------------------------------------------------------------ where a variable is used

  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;

  /**
   * Does the code of `line` (comment cut off) use the variable `name`? A name after a dot is a
   * member or a pin of something else (`set_idle.run`), and a name in front of := or => inside
   * a call is the name of a pin (`limit(in := x)`), so neither counts. Names are not case sensitive.
   */
  function mentions(line, name) {
    const code = String(line).replace(/\/\/.*$/, '');
    const re = new RegExp('(^|[^A-Za-z0-9_.])' + escapeRe(name) + '(?![A-Za-z0-9_])', 'gi');
    let m;
    while ((m = re.exec(code))) {
      const start = m.index + m[1].length;
      const before = code.slice(0, start).trimEnd().slice(-1);
      const after = code.slice(start + name.length);
      if ((before === '(' || before === ',') && /^\s*(:=|=>)/.test(after)) continue;
      return true;
    }
    return false;
  }

  /** The scope that owns `line`: the innermost block around it, else the program level (-1: none). */
  function scopeAt(scopes, line) {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const n = scopes[i].node;
      if (scopes[i].type !== 'program' && n.line <= line && line <= (n.endLine || n.line)) return i;
    }
    return scopes.length && scopes[0].type === 'program' ? 0 : -1;
  }

  /**
   * Resolves the identifier under a text-editor caret to a variable-table row only when the
   * caret is on that variable's declaration inside its VAR block. References in rungs, SCOPE
   * blocks, calls or CONNECT statements do not select the table row. Comments, member/pin names
   * and named call arguments are excluded as well.
   */
  function variableAtCaret(text, ast, opts, selectionStart, selectionEnd) {
    if (!ast) return null;
    const source = String(text || '');
    let start = Math.max(0, Number(selectionStart) || 0);
    let end = Math.max(start, Number(selectionEnd) || start);
    if (end > start) {
      if (!WORD.test(source.slice(start, end))) return null;
    } else {
      while (start > 0 && /[A-Za-z0-9_]/.test(source[start - 1])) start--;
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end++;
      if (start === end) return null;
    }
    const name = source.slice(start, end);
    if (!WORD.test(name) || source[start - 1] === '.') return null;
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;
    const nextNewline = source.indexOf('\n', end);
    const lineEnd = nextNewline < 0 ? source.length : nextNewline;
    const before = source.slice(lineStart, start);
    const after = source.slice(end, lineEnd).replace(/\/\/.*$/, '');
    if (before.includes('//')) return null;
    const previousCodeChar = before.trimEnd().slice(-1);
    if ((previousCodeChar === '(' || previousCodeChar === ',') && /^\s*(?::=|=>)/.test(after))
      return null;

    const line = source.slice(0, start).split('\n').length;
    const scopes = scopesOf(ast, opts);
    const si = scopeAt(scopes, line);
    if (si < 0) return null;
    const row = rowsOf(scopes[si], si).find(
      (item) => item.v.line === line && item.v.name.toLowerCase() === name.toLowerCase(),
    );
    return row ? { name: row.v.name, si, bi: row.bi, vi: row.vi } : null;
  }

  /** Does `scope` declare a variable called `name`? */
  const declares = (scope, name) =>
    rowsOf(scope, 0).some((r) => r.v.name.toLowerCase() === String(name).toLowerCase());

  /**
   * The source lines on which the variable `name` of scope `si` is used, declaration included,
   * in order. The text of other scopes and the members of TYPE declarations do not count: a
   * variable of the same name there is another variable.
   */
  function usageLines(text, ast, scopes, si, name) {
    const scope = scopes[si];
    if (!scope || !WORD.test(String(name))) return [];
    const lines = String(text).split('\n');
    const range = (n) => [n.line, n.endLine || n.line];
    const outside = ast.items
      .filter((i) => ['StructType', 'EnumType', 'DerivedType'].indexOf(i.type) >= 0)
      .map(range);
    let from = 1;
    let to = lines.length;
    if (scope.type === 'program') {
      ast.items
        .filter((i) => i.type === 'FunctionBlockDecl' || HOLON_TYPES[i.type])
        .forEach((i) => outside.push(range(i)));
    } else [from, to] = range(scope.node);
    const out = [];
    for (let n = from; n <= to && n <= lines.length; n++) {
      if (outside.some((r) => n >= r[0] && n <= r[1])) continue;
      if (mentions(lines[n - 1], name)) out.push(n);
    }
    return out;
  }

  /**
   * The nodes of `ast` that contain the source line `n`, innermost first, without the top-level
   * RUNG, DIAGRAM, CHART and block items (those are too big to stand for one line) but with a LOOP.
   * Used when a line has no element of its own: a FOR line inside an ACTION is drawn as the action.
   */
  function enclosingNodes(ast, n) {
    const found = [];
    const top = new Set(ast.items.filter((i) => i.type !== 'Loop'));
    const seen = new Set();
    (function visit(node) {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) return node.forEach(visit);
      if (
        typeof node.line === 'number' &&
        node.line <= n &&
        n <= (node.endLine || node.line) &&
        !top.has(node)
      )
        found.push(node);
      Object.keys(node).forEach((key) => {
        if (key !== 'leading' && key !== 'trailing' && typeof node[key] === 'object')
          visit(node[key]);
      });
    })(ast.items);
    return found.sort((a, b) => b.line - a.line || (a.endLine || a.line) - (b.endLine || b.line));
  }

  /**
   * Renames the variable at `ref` and every use of it in its scope (the lines that `usageLines`
   * finds), so that no rung, chart or connection is left pointing at the old name. Returns
   * { text, result: { ref } } or { error }. A name after a dot (a member, a pin) is not touched,
   * nor is a comment.
   */
  function renameVar(text, opts, ref, newName) {
    let ast;
    try {
      ast = IL.parse(text);
    } catch (e) {
      return { error: e.message };
    }
    const scopes = scopesOf(ast, opts);
    const at = locate(scopes, ref);
    if (!at) return { error: 'That variable is no longer there.' };
    const oldName = at.v.name;
    const name = String(newName).trim();
    // the same checks as for any other name change, made on this tree and then thrown away
    const refused = setField(ast, scopes, ref, 'name', name);
    if (typeof refused === 'string') return { error: refused };
    if (name === oldName) return { text, result: { ref } };

    const lines = String(text).split('\n');
    const re = new RegExp('(^|[^A-Za-z0-9_.])' + escapeRe(oldName) + '(?![A-Za-z0-9_])', 'gi');
    const fresh = IL.parse(text); // the first tree was changed by the check above
    usageLines(text, fresh, scopesOf(fresh, opts), ref.si, oldName).forEach((n) => {
      const cut = lines[n - 1].search(/\/\/.*$/);
      const code = cut < 0 ? lines[n - 1] : lines[n - 1].slice(0, cut);
      const rest = cut < 0 ? '' : lines[n - 1].slice(cut);
      lines[n - 1] =
        code.replace(re, (match, lead, offset) => {
          const start = offset + lead.length;
          const before = code.slice(0, start).trimEnd().slice(-1);
          const after = code.slice(start + oldName.length);
          // the name of a pin in a call, as in limit(in := x), is not the variable
          if ((before === '(' || before === ',') && /^\s*(:=|=>)/.test(after)) return match;
          return lead + name;
        }) + rest;
    });
    return tryChange(lines.join('\n'), opts, (a, sc) => ({ ref: refOf(sc, locate(sc, ref).v) }));
  }

  // ------------------------------------------------------------------ the drawer

  const STORAGE_KEY = 'iec-editor-vartable-open';
  const COLUMNS = [
    ['name', 'Name'],
    ['kind', 'Class'],
    ['type', 'Type'],
    ['address', 'Address'],
    ['init', 'Initial value'],
    ['retain', 'Retain'],
    ['persistent', 'Persistent'],
    ['comment', 'Comment'],
  ];

  function install(ed) {
    const view = ed.els && ed.els.view;
    const doc = view && view.ownerDocument;
    const host = doc && doc.getElementById('vartable');
    const lid = doc && doc.getElementById('vtLid');
    const panel = doc && doc.getElementById('vtPanel');
    const count = doc && doc.getElementById('vtCount');
    if (!host || !lid || !panel) return { render() {}, stale() {}, open() {}, isOpen: () => false };

    const win = doc.defaultView;
    const el = (tag, cls, text) => {
      const e = doc.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    // `BASIC name`, `FUNCTION_BLOCK name`, `PROGRAM`: the keyword in an inline code box, then the name.
    const scopeName = (label) => {
      const name = el('span', 'vt-scope-name');
      const parts = /^([A-Z][A-Z_]*)(?: (.+))?$/.exec(label);
      if (!parts) {
        name.textContent = label;
        return name;
      }
      name.appendChild(el('code', 'vt-keyword', parts[1]));
      if (parts[2]) name.appendChild(el('span', 'vt-scope-id', ' ' + parts[2]));
      return name;
    };
    let projectConfigurationActive = false;
    // The BASIC, COMPOSITE and SERVICE blocks a COMPOSITE can instantiate: the project's .hd files
    // and the predefined event blocks (E_SPLIT, E_CYCLE, ...).
    const blockNames = () => {
      const names = new Set(typeof ed.holonNames === 'function' ? ed.holonNames() : []);
      const predefined = win && win.IEC && win.IEC.hdEventBlocks;
      if (predefined && typeof predefined.list === 'function') predefined.list().forEach((b) => names.add(b.name));
      return Array.from(names).sort();
    };
    const opts = () => ({
      hd: ed.mode && ed.mode.get() === 'hd',
      decl: (ed.mode && ed.mode.get() === 'decl') || projectConfigurationActive,
      resolveType: typeof ed.resolveType === 'function' ? ed.resolveType : null,
      blockNames,
    });

    let opened = false;
    try {
      opened = win.localStorage.getItem(STORAGE_KEY) === '1';
    } catch (_) {
      /* storage is optional */
    }

    // The suggestions for the Type column: the elementary types and the types of this file.
    // Picker entries are uppercase; the selected value is lowercased by setField().
    const types = el('datalist');
    types.id = 'vtTypes';
    panel.appendChild(types);
    // The Type column of a COMPOSITE's block instances offers blocks only, never data types.
    const blockTypes = el('datalist');
    blockTypes.id = 'vtBlockTypes';
    panel.appendChild(blockTypes);
    const selectionToolbar = el('div', 'vt-selection-toolbar');
    selectionToolbar.appendChild(el('span', 'vt-selection-hint', 'Drag ⠿ to reorder · Ctrl-click rows to select multiple · Esc clears selection'));
    /**
     * "Fill editor": the drawer normally stops at a maximum height and scrolls. This button makes
     * the open table take over the whole graphical pane so every row is in view; pressing it
     * again (or closing / switching drawers) gives the diagram its space back.
     */
    const fillToggle = el('button', 'vt-fill-toggle', 'Fill editor');
    fillToggle.type = 'button';
    fillToggle.title = 'Let the table fill the graphical editor so every row is in view';
    fillToggle.setAttribute('aria-pressed', 'false');
    function setFill(on) {
      const next = !!on;
      if (host.classList) host.classList.toggle('table-fill', next);
      if (host.parentElement && host.parentElement.classList) host.parentElement.classList.toggle('table-fill-pane', next);
      fillToggle.textContent = next ? 'Restore' : 'Fill editor';
      fillToggle.title = next
        ? 'Give the diagram its space back'
        : 'Let the table fill the graphical editor so every row is in view';
      fillToggle.setAttribute('aria-pressed', String(next));
    }
    fillToggle.addEventListener('click', () => setFill(!(host.classList && host.classList.contains('table-fill'))));
    const toolbarActions = el('div', 'vt-toolbar-actions');
    toolbarActions.appendChild(fillToggle);
    const deleteSelected = el('button', 'vt-delete-selected', 'Delete selected (0)');
    deleteSelected.type = 'button';
    deleteSelected.disabled = true;
    toolbarActions.appendChild(deleteSelected);
    selectionToolbar.appendChild(toolbarActions);
    panel.appendChild(selectionToolbar);
    const table = el('table', 'vt-table');
    panel.appendChild(table);
    const selectedRows = new Set();

    function updateSelectedRows() {
      const visible = new Set();
      table.querySelectorAll('tr[data-select-key]').forEach((row) => {
        const key = row.dataset.selectKey;
        const selected = selectedRows.has(key);
        if (selected) visible.add(key);
        row.classList.toggle('vt-row-multiselected', selected);
        row.setAttribute('aria-selected', String(selected));
      });
      selectedRows.forEach((key) => {
        if (!visible.has(key)) selectedRows.delete(key);
      });
      table.classList.toggle('has-multi-selection', selectedRows.size > 0);
      deleteSelected.disabled = selectedRows.size === 0;
      deleteSelected.textContent = `Delete selected (${selectedRows.size})`;
    }

    let lastShape = '';
    let ownEdit = false;
    let focusAfter = null;
    let previousMode = ed.mode ? ed.mode.get() : null;
    const expandedStructs = new Set();
    const structKey = (ref, path, rootName) =>
      `${ref.si}:${String(rootName || '').toLowerCase()}:${(path || [])
        .map((part) => String(part).toLowerCase())
        .join('.')}`;

    function setOpen(next) {
      if (!!next !== opened) setFill(false); // only a real open/close gives the diagram its space back
      opened = !!next;
      if (opened && ed.events && ed.events.isOpen()) ed.events.open(false);
      host.classList.toggle('open', opened);
      lid.setAttribute('aria-expanded', String(opened));
      panel.hidden = !opened;
      try {
        win.localStorage.setItem(STORAGE_KEY, opened ? '1' : '0');
      } catch (_) {
        /* storage is optional */
      }
    }
    lid.addEventListener('click', () => setOpen(!opened));

    // ---- usage: the variable that is selected, and where the diagram uses it

    // A text-caret match is one variable; a table-originated selection can contain several.
    let usage = null;
    let tableSelectionActive = false;
    // Escape dismisses a caret-derived highlight until the caret moves again.
    let caretSelectionSuppressed = false;
    let redrawing = false;
    const src = ed.els.src;

    /** The variable whose VAR declaration the caret (or selected word) stands on, or null. */
    function usageFromCaret(ast) {
      if (!ast || caretSelectionSuppressed) return null;
      // Use the same resolver that identifies the precise row for the visual highlight. This
      // avoids a table-selection state and a caret-selection state disagreeing about the row.
      const ref = variableAtCaret(
        src.value,
        ast,
        opts(),
        src.selectionStart,
        src.selectionEnd,
      );
      return ref ? { ...ref, origin: 'text' } : null;
    }

    /** The selected table variables, or the focused row when selection is keyboard-driven. */
    function usageFromTable() {
      let rows;
      if (tableSelectionActive) {
        rows = Array.from(table.querySelectorAll('tr[data-select-key]')).filter((row) =>
          selectedRows.has(row.dataset.selectKey),
        );
      } else {
        const active = doc.activeElement;
        const row = active && table.contains(active) && active.closest('tr.vt-row');
        rows = row ? [row] : [];
      }
      const usages = rows
        .map((row) => {
          const field = row.querySelector('[data-field="name"]');
          const name = field ? field.value.trim() : row.dataset.rootName;
          return name ? { name, si: +row.dataset.si, origin: 'table' } : null;
        })
        .filter(Boolean);
      return usages.length ? usages : null;
    }

    // The caret can move through a long VAR list while the table is scrolled elsewhere. Keep
    // the reveal confined to the variable drawer: scrollIntoView() would also move the page or
    // diagram pane in some browsers. A request token prevents an older animation frame from
    // scrolling to a row after the caret has already moved to another declaration.
    let lastCaretScrollRow = null;
    let caretScrollRequest = 0;
    function revealCaretRow(row) {
      const request = ++caretScrollRequest;
      const reveal = () => {
        if (request !== caretScrollRequest || panel.hidden || row.isConnected === false) return;
        const panelRect = panel.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        // The <thead> itself is not sticky; its bounding box can scroll out of view while
        // the individual <th> cells remain pinned at the top. Measure a sticky header cell
        // or the reveal calculation can mistake a row hidden underneath the header as visible.
        const stickyHeaderCell = table.querySelector('thead th');
        const headerRect = stickyHeaderCell && stickyHeaderCell.getBoundingClientRect();
        const visibleTop = Math.max(
          panelRect.top + panel.clientTop,
          headerRect ? headerRect.bottom : panelRect.top,
        ) + 6;
        const visibleBottom = panelRect.bottom - 6;
        let top = panel.scrollTop;
        // Keep the whole row inside the unobscured viewport, with a small visual margin.
        // If a row is taller than the viewport, align its top edge below the sticky header.
        const availableHeight = Math.max(0, visibleBottom - visibleTop);
        if (rowRect.height > availableHeight || rowRect.top < visibleTop) {
          top += rowRect.top - visibleTop;
        } else if (rowRect.bottom > visibleBottom) {
          top += rowRect.bottom - visibleBottom;
        }
        top = Math.max(0, Math.min(Math.max(0, panel.scrollHeight - panel.clientHeight), top));
        if (Math.abs(top - panel.scrollTop) < 1) return;
        try {
          if (typeof panel.scrollTo === 'function')
            panel.scrollTo({ top, left: panel.scrollLeft, behavior: 'smooth' });
          else panel.scrollTop = top;
        } catch (_) {
          panel.scrollTop = top;
        }
      };
      if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(reveal);
      else reveal();
    }

    /** Highlights and reveals the table row only while the caret is on its VAR declaration. */
    function syncCaretRow(ast) {
      table.querySelectorAll('.vt-row-caret-selected').forEach((row) =>
        row.classList.remove('vt-row-caret-selected'),
      );
      if (caretSelectionSuppressed || tableSelectionActive || table.contains(doc.activeElement)) {
        lastCaretScrollRow = null;
        caretScrollRequest++;
        return;
      }
      const ref = variableAtCaret(src.value, ast, opts(), src.selectionStart, src.selectionEnd);
      if (!ref) {
        lastCaretScrollRow = null;
        caretScrollRequest++;
        return;
      }
      const row = Array.from(table.querySelectorAll('tr.vt-row:not([data-member-path])')).find(
        (candidate) =>
          Number(candidate.dataset.si) === ref.si &&
          Number(candidate.dataset.bi) === ref.bi &&
          Number(candidate.dataset.vi) === ref.vi,
      );
      if (!row) {
        lastCaretScrollRow = null;
        caretScrollRequest++;
        return;
      }
      row.classList.add('vt-row-caret-selected');
      if (!opened) setOpen(true);
      // Avoid restarting the smooth scroll for every keyup/click while the caret remains on
      // the same identifier. A redraw creates a new row element and is revealed again.
      if (lastCaretScrollRow !== row) {
        lastCaretScrollRow = row;
        revealCaretRow(row);
      }
    }

    /** Lights up the union of all diagram elements that use the selected variable(s). */
    function applyUsage(ast) {
      syncCaretRow(ast);
      view.querySelectorAll('.usevar').forEach((g) => g.classList.remove('usevar'));
      const usages = Array.isArray(usage) ? usage : usage ? [usage] : [];
      if (!usages.length || !ast) return;
      const scopes = scopesOf(ast, opts());
      const drawn = (line) => Array.from(view.querySelectorAll(`g[data-line="${line}"]`));
      const rootOf = (ref) =>
        String(ref || '')
          .split('.')[0]
          .toLowerCase();
      usages.forEach((selected) => {
        if (!selected || !selected.name) return;
        const low = selected.name.toLowerCase();
        const lines = usageLines(src.value, ast, scopes, selected.si, selected.name);
        lines.forEach((n) => {
          let groups = drawn(n);
          // A line without an element of its own (a FOR line in an ACTION, a line in the body of an
          // ST loop) is drawn as the nearest enclosing node that has one.
          if (!groups.length) {
            const owner = enclosingNodes(ast, n).find((node) => drawn(node.line).length);
            if (owner) groups = drawn(owner.line);
          }
          groups.forEach((g) => {
            // one CONNECT line can draw several wires: only those that touch this variable
            if (
              g.classList.contains('hd-wire-group') &&
              rootOf(g.getAttribute('data-from')) !== low &&
              rootOf(g.getAttribute('data-to')) !== low
            )
              return;
            g.classList.add('usevar');
          });
        });
        // the variable slots of a function block diagram carry the name
        view.querySelectorAll('.fbd-variable-row[data-variable]').forEach((g) => {
          if (String(g.getAttribute('data-variable')).toLowerCase() === low)
            g.classList.add('usevar');
        });
      });
    }

    function setUsage(next) {
      usage = next;
      applyUsage(ed.tryParse());
    }

    /** Clear this table's selection and graphical usage highlight. */
    function clearSelection() {
      tableSelectionActive = false;
      selectedRows.clear();
      updateSelectedRows();
      caretSelectionSuppressed = true;
      usage = null;
      lastCaretScrollRow = null;
      caretScrollRequest++;
      table.querySelectorAll('.vt-row-caret-selected').forEach((row) =>
        row.classList.remove('vt-row-caret-selected'),
      );
      view.querySelectorAll('.usevar').forEach((group) => group.classList.remove('usevar'));
    }

    /** The caret or the selection in the text moved. */
    function onCaret(ev) {
      // Escape itself (and a select event caused by collapsing a native text range) must not
      // immediately recreate the very caret selection that Escape just dismissed.
      if (ev && (ev.key === 'Escape' || (caretSelectionSuppressed && ev.type === 'select'))) return;
      if (table.contains(doc.activeElement)) return;
      // A source-editor caret takes over from the last table click. Clear the stale table
      // multi-selection before resolving the declaration under the new caret position.
      caretSelectionSuppressed = false;
      if (tableSelectionActive || selectedRows.size) {
        tableSelectionActive = false;
        selectedRows.clear();
        updateSelectedRows();
      }
      lastCaretScrollRow = null;
      setUsage(usageFromCaret(ed.tryParse()));
    }
    ['click', 'keyup', 'select'].forEach((type) => src.addEventListener(type, onCaret));

    table.addEventListener('focusin', () => {
      const next = usageFromTable();
      if (next) setUsage(next);
    });
    table.addEventListener('focusout', (ev) => {
      if (redrawing || (ev.relatedTarget && table.contains(ev.relatedTarget))) return;
      tableSelectionActive = false;
      const tableOrigin = Array.isArray(usage)
        ? usage.some((item) => item.origin === 'table')
        : usage && usage.origin === 'table';
      if (tableOrigin) setUsage(null);
    });

    // ---- editing: every change goes through the text

    /** Writes the result of a change into the text, or shows why it was refused. */
    function commit(res, focusOf) {
      if (!res.error && res.result && res.result.moved === false) return res.result;
      if (res.error) {
        ed.note(res.error);
        lastShape = ''; // redraw from the text, which did not change: the cell shows the old value again
        render(ed.tryParse());
        setUsage(null);
        return false;
      }
      ownEdit = true;
      focusAfter = (focusOf && focusOf(res.result)) || null;
      ed.els.src.value = res.text;
      ed.programmaticWrite = true;
      ed.update();
      ownEdit = false;
      return res.result;
    }
    const change = (fn, focusOf) => {
      const projectMode = ed.mode && ed.mode.get() === 'proj';
      const result = projectMode
        ? tryProjectChange(ed.els.src.value, opts(), fn)
        : tryChange(ed.els.src.value, opts(), fn);
      return commit(result, focusOf);
    };

    function onCell(control) {
      const row = control.closest('tr[data-si]');
      if (!row) return;
      const ref = { si: +row.dataset.si, bi: +row.dataset.bi, vi: +row.dataset.vi };
      const field = control.dataset.field;
      const value = control.type === 'checkbox' ? control.checked : control.value;
      if (row.dataset.memberPath) {
        if (field !== 'init') return;
        let memberPath;
        try {
          memberPath = JSON.parse(row.dataset.memberPath);
        } catch (_) {
          ed.note('The STRUCT member path is invalid.');
          return;
        }
        change((ast, scopes) =>
          setStructMemberInitializer(ast, scopes, ref, memberPath, value, opts()),
        );
        return;
      }
      const structural = field === 'kind' || field === 'retain' || field === 'persistent';
      // a new name goes to every use of the variable too
      if (field === 'name') {
        if (ed.mode && ed.mode.get() === 'proj')
          return void change((ast, scopes) => setField(ast, scopes, ref, 'name', value, opts()));
        return void commit(renameVar(ed.els.src.value, opts(), ref, value));
      }
      const changed = change(
        (ast, scopes) => setField(ast, scopes, ref, field, value, opts()),
        // a variable that changes class moves to another block: follow it
        (result) => (structural && result.ref ? { ref: result.ref, field } : null),
      );
      // Simple cell edits deliberately avoid a full table redraw to preserve focus. Update the
      // active Type cell explicitly so an uppercase picker selection is shown lowercase at once.
      if (changed && field === 'type') control.value = normalizeTypeReference(value);
    }

    table.addEventListener('change', (ev) => {
      if (ev.target.dataset && ev.target.dataset.field) onCell(ev.target);
    });
    table.addEventListener('keydown', (ev) => {
      const grip = ev.target.closest && ev.target.closest('.vt-row-grip');
      if (grip && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
        const row = grip.closest('tr.vt-row[data-select-key]');
        if (!row) return;
        const siblings = Array.from(table.querySelectorAll('tr.vt-row[data-select-key]')).filter(
          (candidate) => Number(candidate.dataset.si) === Number(row.dataset.si),
        );
        const index = siblings.indexOf(row);
        const next = siblings[index + (ev.key === 'ArrowUp' ? -1 : 1)];
        if (!next) return;
        ev.preventDefault();
        const fromRef = { si: +row.dataset.si, bi: +row.dataset.bi, vi: +row.dataset.vi };
        const toRef = { si: +next.dataset.si, bi: +next.dataset.bi, vi: +next.dataset.vi };
        const after = ev.key === 'ArrowDown';
        change(
          (ast, scopes) => reorderVar(ast, scopes, fromRef, toRef, after),
          (result) => (result.ref ? { ref: result.ref, grip: true } : null),
        );
        return;
      }
      if (ev.key === 'Escape' && ev.target && ev.target.tagName === 'SELECT') return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        clearSelection();
        lastShape = '';
        render(ed.tryParse());
        if (table.contains(doc.activeElement) && typeof doc.activeElement.blur === 'function')
          doc.activeElement.blur();
        return;
      }
      const t = ev.target;
      if (!t.dataset || !t.dataset.field) return;
      if (ev.key === 'Enter') t.blur();
    });
    table.addEventListener('click', (ev) => {
      const button = ev.target.closest && ev.target.closest('button[data-act]');
      const row = !button && ev.target.closest && ev.target.closest('tr[data-select-key]');
      if (row) {
        const key = row.dataset.selectKey;
        tableSelectionActive = true;
        if (ev.ctrlKey) {
          if (selectedRows.has(key)) selectedRows.delete(key);
          else selectedRows.add(key);
        } else {
          selectedRows.clear();
          selectedRows.add(key);
        }
        updateSelectedRows();
        setUsage(usageFromTable());
      }
      if (!button) return;
      if (button.dataset.act === 'toggle-struct') {
        const row = button.closest('tr[data-si]');
        if (!row) return;
        const ref = { si: +row.dataset.si, bi: +row.dataset.bi, vi: +row.dataset.vi };
        let path = [];
        try {
          path = button.dataset.memberPath ? JSON.parse(button.dataset.memberPath) : [];
        } catch (_) {
          return;
        }
        const key = structKey(ref, path, row.dataset.rootName);
        if (expandedStructs.has(key)) expandedStructs.delete(key);
        else expandedStructs.add(key);
        focusAfter = { ref, memberPath: path, expand: true };
        render(ed.tryParse());
      } else if (button.dataset.act === 'add') {
        const si = +button.dataset.si;
        change(
          (ast, scopes) => addVar(ast, scopes, si, opts().decl ? 'VAR_GLOBAL' : 'VAR'),
          (result) => (result.ref ? { ref: result.ref, field: 'name', select: true } : null),
        );
      } else if (button.dataset.act === 'del') {
        const row = button.closest('tr[data-si]');
        const ref = { si: +row.dataset.si, bi: +row.dataset.bi, vi: +row.dataset.vi };
        change((ast, scopes) => removeVar(ast, scopes, ref));
      }
    });

    deleteSelected.addEventListener('click', () => {
      const refs = Array.from(table.querySelectorAll('tr[data-select-key]'))
        .filter((row) => selectedRows.has(row.dataset.selectKey))
        .map((row) => ({ si: +row.dataset.si, bi: +row.dataset.bi, vi: +row.dataset.vi }));
      if (!refs.length) return;
      const result = change((ast, scopes) => removeVars(ast, scopes, refs));
      if (result) selectedRows.clear();
      updateSelectedRows();
    });

    // ---- drag-and-drop row ordering
    //
    // Pointer-driven, like the variable columns of the FBD: the grabbed row follows the pointer
    // while the rows it passes slide aside one step to open a gap, so the drop position is
    // always visible and nothing jumps. A struct row moves together with its expanded members.

    let sorting = null;
    let swallowGripClick = false;

    /** The top-level rows of the scope `si` as groups: the row plus the member rows drawn under it. */
    function rowGroups(si) {
      const groups = [];
      let current = null;
      Array.from(table.querySelectorAll('tr.vt-row[data-si]')).forEach((tr) => {
        if (Number(tr.dataset.si) !== si) return;
        if (tr.dataset.memberPath !== undefined) {
          if (current) current.rows.push(tr);
          return;
        }
        if (!tr.dataset.selectKey) return;
        current = { rows: [tr] };
        groups.push(current);
      });
      groups.forEach((g) => {
        const first = g.rows[0].getBoundingClientRect();
        const last = g.rows[g.rows.length - 1].getBoundingClientRect();
        g.top = first.top;
        g.height = last.bottom - first.top;
        g.center = first.top + g.height / 2;
        g.cells = [];
        g.rows.forEach((tr) => Array.from(tr.children).forEach((td) => g.cells.push(td)));
      });
      return groups;
    }

    const setShift = (group, y) =>
      group.cells.forEach((td) => {
        if (y) td.style.transform = `translateY(${y}px)`;
        else td.style.removeProperty('transform');
      });

    function scrollerOf(node) {
      const win = doc.defaultView;
      for (let n = node.parentElement; n && win; n = n.parentElement) {
        const overflow = win.getComputedStyle(n).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && n.scrollHeight > n.clientHeight) return n;
      }
      return null;
    }

    function clearSorting() {
      if (!sorting) return;
      sorting.groups.forEach((g) => {
        setShift(g, 0);
        g.rows.forEach((tr) => tr.classList.remove('vt-row-dragging'));
      });
      table.classList.remove('vt-sorting');
      if (sorting.frame) cancelAnimationFrame(sorting.frame);
      doc.removeEventListener('pointermove', onSortMove);
      doc.removeEventListener('pointerup', onSortEnd);
      doc.removeEventListener('pointercancel', onSortCancel);
      doc.removeEventListener('keydown', onSortKey, true);
      sorting = null;
    }

    function placeSorting() {
      const s = sorting;
      const scrolled = s.scroller ? s.scroller.scrollTop - s.scrollStart : 0;
      const dy = s.pointerY - s.startY + scrolled;
      const dragged = s.groups[s.from];
      // the grabbed row is placed by its own centre, not by the pointer (which may sit near its edge)
      const centre = dragged.center + dy;
      let target = s.from;
      let best = Infinity;
      s.groups.forEach((g, i) => {
        const d = Math.abs(centre - g.center);
        if (d < best) {
          best = d;
          target = i;
        }
      });
      s.target = target;
      s.groups.forEach((g, i) => {
        if (i === s.from) return setShift(g, dy);
        let shift = 0;
        if (target > s.from && i > s.from && i <= target) shift = -dragged.height;
        else if (target < s.from && i >= target && i < s.from) shift = dragged.height;
        setShift(g, shift);
      });
    }

    function autoScroll() {
      const s = sorting;
      if (!s || !s.scroller) return;
      const rect = s.scroller.getBoundingClientRect();
      const edge = 28;
      let step = 0;
      if (s.pointerY < rect.top + edge) step = -Math.ceil((rect.top + edge - s.pointerY) / 3);
      else if (s.pointerY > rect.bottom - edge) step = Math.ceil((s.pointerY - (rect.bottom - edge)) / 3);
      if (step) {
        const before = s.scroller.scrollTop;
        s.scroller.scrollTop = before + Math.max(-18, Math.min(18, step));
        if (s.scroller.scrollTop !== before) placeSorting();
      }
      s.frame = requestAnimationFrame(autoScroll);
    }

    function onSortMove(ev) {
      const s = sorting;
      if (!s || ev.pointerId !== s.pointerId) return;
      s.pointerY = ev.clientY;
      if (!s.active) {
        if (Math.abs(ev.clientY - s.startY) < 4) return;
        s.active = true;
        table.classList.add('vt-sorting');
        s.groups[s.from].rows.forEach((tr) => tr.classList.add('vt-row-dragging'));
        if (s.scroller && typeof requestAnimationFrame === 'function') s.frame = requestAnimationFrame(autoScroll);
      }
      ev.preventDefault();
      placeSorting();
    }

    function onSortEnd(ev) {
      const s = sorting;
      if (!s || ev.pointerId !== s.pointerId) return;
      if (!s.active) return clearSorting();
      swallowGripClick = true;
      const from = s.from;
      const target = s.target;
      const moved = target !== from;
      if (!moved) return clearSorting();
      const fromRef = s.fromRef;
      const targetRow = s.groups[target].rows[0];
      const toRef = { si: +targetRow.dataset.si, bi: +targetRow.dataset.bi, vi: +targetRow.dataset.vi };
      const after = target > from;
      // settle the grabbed row into its slot, then commit: no snap when the table is redrawn
      const settle = s.groups[target].top - s.groups[from].top + (after ? s.groups[target].height - s.groups[from].height : 0);
      s.settling = true;
      setShift(s.groups[from], settle);
      s.groups[from].cells.forEach((td) => (td.style.transition = 'transform 90ms ease-out'));
      doc.removeEventListener('pointermove', onSortMove);
      doc.removeEventListener('pointerup', onSortEnd);
      doc.removeEventListener('pointercancel', onSortCancel);
      if (s.frame) cancelAnimationFrame(s.frame);
      const done = () => {
        s.groups.forEach((g) => g.cells.forEach((td) => td.style.removeProperty('transition')));
        clearSorting();
        change(
          (ast, scopes) => reorderVar(ast, scopes, fromRef, toRef, after),
          (result) => (result.ref ? { ref: result.ref, field: 'name' } : null),
        );
      };
      setTimeout(done, 100);
    }

    function onSortCancel(ev) {
      if (sorting && !sorting.settling && ev.pointerId === sorting.pointerId) clearSorting();
    }

    function onSortKey(ev) {
      if (ev.key !== 'Escape' || !sorting || sorting.settling) return;
      ev.preventDefault();
      ev.stopPropagation();
      swallowGripClick = true;
      clearSorting();
    }

    table.addEventListener('pointerdown', (ev) => {
      const grip = ev.target.closest && ev.target.closest('.vt-row-grip');
      if (!grip || ev.button > 0 || sorting) return;
      const row = grip.closest('tr.vt-row[data-select-key]');
      if (!row) return;
      const si = Number(row.dataset.si);
      const groups = rowGroups(si);
      const from = groups.findIndex((g) => g.rows[0] === row);
      if (from < 0 || groups.length < 2) return;
      const scroller = scrollerOf(table);
      sorting = {
        pointerId: ev.pointerId,
        startY: ev.clientY,
        pointerY: ev.clientY,
        scroller,
        scrollStart: scroller ? scroller.scrollTop : 0,
        groups,
        from,
        target: from,
        fromRef: { si, bi: +row.dataset.bi, vi: +row.dataset.vi },
        active: false,
      };
      doc.addEventListener('pointermove', onSortMove);
      doc.addEventListener('pointerup', onSortEnd);
      doc.addEventListener('pointercancel', onSortCancel);
      doc.addEventListener('keydown', onSortKey, true);
    });

    // The click that ends a drag must not select or toggle anything.
    table.addEventListener(
      'click',
      (ev) => {
        if (!swallowGripClick) return;
        swallowGripClick = false;
        ev.preventDefault();
        ev.stopPropagation();
      },
      true,
    );
    // Without a following click (the pointer left the grip) the flag must not linger.
    doc.addEventListener('pointerdown', () => (swallowGripClick = false), true);

    // ---- drawing

    function cell(row, field, kinds) {
      const td = el('td', 'vt-c-' + field);
      let control;
      if (!row.isMember && field === 'name' && row.structType) {
        const expand = el('button', 'vt-expand');
        expand.type = 'button';
        expand.dataset.act = 'toggle-struct';
        expand.dataset.memberPath = '[]';
        const key = structKey(row.ref, [], row.name);
        const isOpen = expandedStructs.has(key);
        expand.textContent = isOpen ? '▾' : '▸';
        expand.title = isOpen ? `Collapse ${row.name}` : `Expand ${row.name}`;
        expand.setAttribute('aria-label', expand.title);
        expand.setAttribute('aria-expanded', String(isOpen));
        td.appendChild(expand);
        // The arrow and the name field share one line, so the row is as high as the others.
        td.classList.add('vt-has-expand');
      }
      if (row.isMember) {
        if (field === 'name') {
          td.style.paddingLeft = `${6 + Math.max(0, row.depth - 1) * 13}px`;
          if (row.structType) {
            const expand = el('button', 'vt-expand');
            expand.type = 'button';
            expand.dataset.act = 'toggle-struct';
            expand.dataset.memberPath = JSON.stringify(row.memberPath);
            const key = structKey(row.ref, row.memberPath, row.rootName);
            const isOpen = expandedStructs.has(key);
            expand.textContent = isOpen ? '▾' : '▸';
            expand.title = isOpen ? `Collapse ${row.name}` : `Expand ${row.name}`;
            expand.setAttribute('aria-label', expand.title);
            expand.setAttribute('aria-expanded', String(isOpen));
            td.appendChild(expand);
          } else td.appendChild(el('span', 'vt-expand-spacer'));
          td.appendChild(el('span', 'vt-member-name', row.name));
          return td;
        }
        if (field === 'type' || field === 'comment') {
          td.appendChild(el('span', 'vt-member-static', row[field] || ''));
          return td;
        }
        if (field === 'kind' || field === 'address') {
          td.appendChild(el('span', 'vt-member-static', ''));
          return td;
        }
      }
      if (field === 'kind') {
        control = el('select');
        kinds.forEach((k) => {
          const o = el('option', '', k);
          o.value = k;
          control.appendChild(o);
        });
        control.value = row.kind;
      } else if (field === 'retain' || field === 'persistent') {
        control = el('input');
        control.type = 'checkbox';
        control.checked = row[field];
        control.disabled = retentionControlDisabled(row, field);
        if (retentionControlUnavailable(row)) control.dataset.unused = 'true';
        else if (control.disabled) control.dataset.managedDisabled = 'true';
        control.title =
          row.isMember
            ? `Inherited from ${row.rootName}: ${row.persistent ? 'PERSISTENT' : row.retain ? 'RETAIN' : 'standard initialization'}`
            : field === 'retain'
              ? 'RETAIN: keep the value over a warm restart'
              : 'PERSISTENT: keep the value over warm and cold starts';
        if (!allowsRetention(row.kind))
          control.title = `${row.kind} variables cannot be RETAIN or PERSISTENT`;
      } else if (field === 'init' && row.enumType && (row.unused || []).indexOf(field) < 0) {
        control = el('select', 'vt-enum-init');
        control.dataset.enumType = row.enumType.name;
        control.title = `Initial value for ${row.enumType.name}. Choose the inherited default or an explicit member.`;
        const inherited = el(
          'option',
          '',
          row.isMember ? row.enumDefaultLabel : `Use type default (${row.enumType.defaultValue})`,
        );
        inherited.value = '';
        control.appendChild(inherited);
        row.enumType.values.forEach((value) => {
          const option = el('option', '', value);
          option.value = `${row.enumType.name}#${value}`;
          control.appendChild(option);
        });
        const selected = enumInitializerValue(row.init, row.enumType);
        if (selected === null) {
          // Keep an existing but unrecognized initializer visible until the user chooses a
          // valid member; silently displaying the type default would conceal source information.
          const unknown = el('option', '', `Unrecognized: ${row.init}`);
          unknown.value = row.init;
          unknown.disabled = true;
          control.appendChild(unknown);
          control.value = row.init;
        } else control.value = selected;
      } else {
        control = el('input');
        control.type = 'text';
        control.spellcheck = false;
        control.value = row[field];
        if (field === 'type')
          control.setAttribute(
            'list',
            row.blockInstance ? 'vtBlockTypes' : 'vtTypes',
          );
        if (field === 'address') control.placeholder = '%IX0.0';
        if (field === 'init')
          control.placeholder = row.isMember && row.memberDefault
            ? `Default: ${row.memberDefault}`
            : '–';
        if ((row.unused || []).indexOf(field) >= 0) {
          // a block instance has neither: shown empty and disabled, and kept that way by render()
          control.disabled = true;
          control.dataset.unused = 'true';
          control.placeholder = '';
          control.title = row.structType && field === 'init'
            ? 'A STRUCT is initialized through its members.'
            : `Not applicable: a block instance has no ${field === 'init' ? 'initial value' : field}`;
          if (row.structInitializerError && field === 'init')
            control.title = 'The existing STRUCT initializer could not be read; edit it in the source editor.';
        }
      }
      control.dataset.field = field;
      if (row.isMember && field === 'init')
        control.dataset.memberPath = JSON.stringify(row.memberPath);
      if (row.isMember && row.structInitializerError && field === 'init') {
        control.disabled = true;
        control.dataset.unused = 'true';
        control.title = 'The existing STRUCT initializer could not be read; edit it in the source editor.';
      }
      control.setAttribute('aria-label', field);
      td.appendChild(control);
      return td;
    }

    function draw(data) {
      table.textContent = '';
      const head = el('thead').appendChild(el('tr'));
      head.appendChild(el('th', 'vt-c-n', '#'));
      COLUMNS.forEach(([field, label]) => head.appendChild(el('th', 'vt-h-' + field, label)));
      head.appendChild(el('th', 'vt-c-act'));
      table.appendChild(head.parentNode);

      const body = el('tbody');
      if (!data.length) {
        const tr = el('tr');
        const td = el(
          'td',
          'vt-empty',
          'Variables live in a block: add a BASIC, COMPOSITE or SERVICE block first.',
        );
        td.colSpan = COLUMNS.length + 2;
        tr.appendChild(td);
        body.appendChild(tr);
      }
      data.forEach((scope) => {
        const tr = el('tr', 'vt-scope');
        if (scope.sourceStartLine) tr.dataset.sourceStartLine = String(scope.sourceStartLine);
        if (scope.sourceEndLine) tr.dataset.sourceEndLine = String(scope.sourceEndLine);
        const td = el('td');
        td.colSpan = COLUMNS.length + 2;
        td.appendChild(scopeName(scope.label === 'Program' ? 'PROGRAM' : scope.label));
        const add = el('button', 'vt-add', '+ Add variable');
        add.type = 'button';
        add.dataset.act = 'add';
        add.dataset.si = scope.si;
        td.appendChild(add);
        tr.appendChild(td);
        body.appendChild(tr);
        if (!scope.rows.length) {
          const empty = el('tr', 'vt-none');
          const etd = el('td', '', 'No variables');
          etd.colSpan = COLUMNS.length + 2;
          empty.appendChild(etd);
          body.appendChild(empty);
        }
        function drawRow(row, n) {
          const r = el('tr', 'vt-row');
          if (row.isMember) r.classList.add('vt-member-row');
          r.dataset.si = row.ref.si;
          r.dataset.bi = row.ref.bi;
          r.dataset.vi = row.ref.vi;
          r.dataset.rootName = row.isMember ? row.rootName : row.name;
          if (!row.isMember)
            r.dataset.selectKey = `${row.ref.si}:${String(row.name).toLowerCase()}`;
          if (row.isMember) r.dataset.memberPath = JSON.stringify(row.memberPath);
          if (row.line) r.dataset.sourceLine = String(row.line);
          if (row.blockLine) r.dataset.sourceBlockLine = String(row.blockLine);
          const numberCell = el('td', 'vt-c-n');
          if (!row.isMember) {
            const grip = el('button', 'vt-row-grip', '⠿');
            grip.type = 'button';
            grip.setAttribute('aria-label', `Drag to reorder ${row.name}; use arrow keys to move`);
            grip.title = `Drag to reorder ${row.name}`;
            numberCell.appendChild(grip);
            numberCell.appendChild(el('span', 'vt-row-number', String(n + 1)));
          }
          r.appendChild(numberCell);
          COLUMNS.forEach(([field]) => r.appendChild(cell(row, field, scope.kinds)));
          const act = el('td', 'vt-c-act');
          if (!row.isMember) {
            const del = el('button', 'vt-del', '×');
            del.type = 'button';
            del.dataset.act = 'del';
            del.title = 'Delete ' + row.name;
            del.setAttribute('aria-label', 'Delete ' + row.name);
            act.appendChild(del);
          }
          r.appendChild(act);
          body.appendChild(r);
          if (
            row.structType &&
            expandedStructs.has(
              structKey(row.ref, row.memberPath || [], row.isMember ? row.rootName : row.name),
            )
          )
            (row.children || []).forEach((child) => drawRow(child, n));
        }
        scope.rows.forEach((row, n) => {
          row.ref = row.ref || { si: scope.si, bi: 0, vi: n };
          drawRow(row, n);
        });
      });
      table.appendChild(body);
    }

    function restoreFocus() {
      const f = focusAfter;
      focusAfter = null;
      if (!f) return;
      if (f.expand) {
        const button = Array.from(table.querySelectorAll('button[data-act="toggle-struct"]')).find((candidate) => {
          const row = candidate.closest('tr[data-si]');
          if (!row) return false;
          let path = [];
          try {
            path = candidate.dataset.memberPath ? JSON.parse(candidate.dataset.memberPath) : [];
          } catch (_) {
            return false;
          }
          return +row.dataset.si === f.ref.si &&
            +row.dataset.bi === f.ref.bi &&
            +row.dataset.vi === f.ref.vi &&
            JSON.stringify(path) === JSON.stringify(f.memberPath || []);
        });
        if (button) button.focus();
        return;
      }
      const row = table.querySelector(
        `tr[data-si="${f.ref.si}"][data-bi="${f.ref.bi}"][data-vi="${f.ref.vi}"]`,
      );
      const targetRow = f.memberPath
        ? Array.from(table.querySelectorAll('tr[data-member-path]')).find((candidate) =>
            +candidate.dataset.si === f.ref.si &&
            +candidate.dataset.bi === f.ref.bi &&
            +candidate.dataset.vi === f.ref.vi &&
            candidate.dataset.memberPath === JSON.stringify(f.memberPath),
          )
        : row;
      if (f.grip) {
        const grip = targetRow && targetRow.querySelector('.vt-row-grip');
        if (grip) grip.focus();
        return;
      }
      const control = targetRow && targetRow.querySelector(`[data-field="${f.field}"]`);
      if (!control) return;
      control.focus();
      if (f.select && control.select) control.select();
    }

    /** Redraws the table from `ast`. A cell the person just edited is left alone: no flicker, no lost focus. */
    function render(ast) {
      if (!ast) return;
      const currentMode = ed.mode ? ed.mode.get() : null;
      let tableAst = ast;
      projectConfigurationActive = false;
      if (currentMode === 'proj') {
        if (ast._projectVariableTableAst) {
          tableAst = ast;
          projectConfigurationActive = true;
        } else if (ast.model === 'configuration') {
          try {
            tableAst = projectVariableAst(ast);
            projectConfigurationActive = true;
          } catch (error) {
            stale();
            ed.note(error.message);
            return;
          }
        } else {
          host.hidden = true;
          previousMode = 'proj:' + ast.model;
          return true;
        }
      }
      host.hidden = false;
      const tableModeKey = currentMode === 'proj' ? 'proj:' + ast.model : currentMode;
      if ((currentMode === 'decl' || (currentMode === 'proj' && projectConfigurationActive)) && previousMode !== tableModeKey)
        setOpen(true);
      previousMode = tableModeKey;
      host.classList.remove('stale');
      table
        .querySelectorAll(
          'input:not([data-unused]):not([data-managed-disabled]), select:not([data-managed-disabled]), button:not([data-managed-disabled])',
        )
        .forEach((c) => (c.disabled = false));
      const data = tableOf(tableAst, opts());
      const total = data.reduce((n, s) => n + s.rows.length, 0);
      if (count) count.textContent = String(total);

      // what the table looks like apart from the text in the cells
      const shape = JSON.stringify(
        data.map((s) => [
          s.label,
          s.rows.map((r) => {
            const structShape = (node) =>
              node && node.structType
                ? [
                    node.structType.name,
                    node.children.map((child) => [
                      child.name,
                      child.type,
                      child.memberDefault,
                      child.enumType && [
                        child.enumType.name,
                        child.enumType.values,
                        child.enumType.defaultValue,
                      ],
                      structShape(child),
                    ]),
                  ]
                : null;
            return [
              // Include each declaration's identity in source order. Without the name, moving
              // rows inside one VAR block leaves the visual shape unchanged (same block index,
              // type and qualifiers), so the own-edit fast path skips the redraw and the table
              // appears out of sync with the updated IEC source.
              r.name,
              r.ref.bi,
              r.kind,
              r.retain,
              r.persistent,
              r.type,
              r.enumType && [r.enumType.name, r.enumType.values, r.enumType.defaultValue],
              structShape(r),
            ];
          }),
        ]),
      );
      if (ownEdit && shape === lastShape) {
        focusAfter = null;
        syncUsage(tableAst);
        return;
      }
      lastShape = shape;

      const typeNames = typeSuggestionsOf(tableAst);
      types.textContent = '';
      typeNames.forEach((name) => types.appendChild(el('option')).setAttribute('value', name));
      blockTypes.textContent = '';
      const ownBlocks = new Set(
        (tableAst.items || [])
          .filter((item) => HOLON_TYPES[item.type] && item.name)
          .map((item) => String(item.name).toLowerCase()),
      );
      blockNames()
        .filter((name) => !ownBlocks.has(String(name).toLowerCase()))
        .forEach((name) => blockTypes.appendChild(el('option')).setAttribute('value', name));

      const active = doc.activeElement;
      const keep =
        !ownEdit && active && table.contains(active) ? active.closest('tr[data-si]') : null;
      const keepField = keep && active.dataset ? active.dataset.field : null;
      const keepRef = keep && { si: +keep.dataset.si, bi: +keep.dataset.bi, vi: +keep.dataset.vi };
      redrawing = true;
      draw(data);
      updateSelectedRows();
      if (keepRef && !focusAfter) focusAfter = { ref: keepRef, field: keepField };
      restoreFocus();
      redrawing = false;
      syncUsage(tableAst);
      return true;
    }

    /** After a redraw of the diagram or the table: the selected variable, as the caret or the focused row says. */
    function syncUsage(ast) {
      usage = tableSelectionActive || table.contains(doc.activeElement)
        ? usageFromTable()
        : usageFromCaret(ast);
      applyUsage(ast);
    }

    /** The text does not parse: the table shows the last good state, read only. */
    function stale() {
      host.classList.add('stale');
      table.querySelectorAll('input, select, button').forEach((c) => (c.disabled = true));
      deleteSelected.disabled = true;
    }

    setOpen(opened);
    function parseSource(text) {
      if (ed.mode && ed.mode.get() === 'proj') return projectVariableAst(PF.parse(text));
      return IL.parse(text);
    }
    return { render, stale, open: setOpen, isOpen: () => opened, clearSelection, parseSource };
  }

  return {
    KINDS,
    HOLON_KINDS,
    NO_RETENTION_KINDS,
    allowsRetention,
    retentionControlDisabled,
    retentionControlUnavailable,
    scopesOf,
    rowsOf,
    unusedFields,
    tableOf,
    typeSuggestionsOf,
    enumTypeOf,
    enumInitializerValue,
    structTypeOf,
    parseInitializerTree,
    formatInitializerTree,
    setStructMemberInitializer,
    normalizeTypeReference,
    setField,
    reorderVar,
    addVar,
    removeVar,
    removeVars,
    tryChange,
    projectVariableAst,
    tryProjectChange,
    mentions,
    scopeAt,
    variableAtCaret,
    declares,
    usageLines,
    enclosingNodes,
    renameVar,
    install,
  };
});
