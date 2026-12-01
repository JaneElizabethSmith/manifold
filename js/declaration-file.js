/*
 * Pure model and edits for IEC declaration files (.decl).
 * A declaration file contains user types, function-block interfaces and VAR_GLOBAL blocks only.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).declarationFile = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPE_KINDS = ['StructType', 'EnumType', 'DerivedType'];
  const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const NUMERIC_TYPES = ['sint', 'int', 'dint', 'lint', 'usint', 'uint', 'udint', 'ulint', 'real', 'lreal'];
  const INTEGER_TYPES = NUMERIC_TYPES.filter((type) => type !== 'real' && type !== 'lreal');
  const ELEMENTARY_TYPES = [
    'bool', 'sint', 'int', 'dint', 'lint', 'usint', 'uint', 'udint', 'ulint',
    'byte', 'word', 'dword', 'lword', 'real', 'lreal', 'time', 'date', 'tod', 'dt',
    'string', 'wstring',
  ];
  const isType = (item) => !!item && TYPE_KINDS.includes(item.type);
  const isDeclarationType = (item) => isType(item) || (item && item.type === 'FunctionBlockDecl');
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function describeTypeRef(typeRef) {
    const text = String(typeRef || '').trim();
    let match = /^array\s*\[\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*\]\s*of\s+(.+)$/i.exec(text);
    if (match) return { kind: 'array', lower: match[1], upper: match[2], elementType: match[3].trim() };
    match = /^(w?string)(?:\s*\[\s*(\d+)\s*\])?$/i.exec(text);
    if (match) return { kind: 'string', type: match[1].toLowerCase(), size: match[2] || '' };
    match = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*\)$/i.exec(text);
    if (match) return { kind: 'subrange', type: match[1].toLowerCase(), lower: match[2], upper: match[3] };
    return { kind: 'simple', type: text.toLowerCase() };
  }

  function typeChoices(ast, numericOnly) {
    const custom = (ast && ast.items ? ast.items : [])
      .filter((item) => isDeclarationType(item))
      .map((item) => item.name);
    const choices = numericOnly ? NUMERIC_TYPES : ELEMENTARY_TYPES.concat(custom);
    return Array.from(new Set(choices));
  }

  function makeTypeRef(type, details) {
    const name = String(type || '').trim().toLowerCase();
    const spec = details || {};
    if (name === 'array') {
      return `array[${String(spec.lower == null || spec.lower === '' ? '1' : spec.lower)}..${String(spec.upper == null || spec.upper === '' ? '10' : spec.upper)}] of ${String(spec.elementType || 'real').trim().toLowerCase()}`;
    }
    if (name === 'string' || name === 'wstring') {
      const size = String(spec.size == null ? '' : spec.size).trim();
      return size ? `${name}[${size}]` : name;
    }
    if (spec.kind === 'subrange')
      return `${name} (${String(spec.lower == null || spec.lower === '' ? '0' : spec.lower)}..${String(spec.upper == null || spec.upper === '' ? '100' : spec.upper)})`;
    return name;
  }

  function typeItems(ast) {
    return (ast && ast.items ? ast.items : [])
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => isDeclarationType(node));
  }

  function globalVariables(ast) {
    return (ast && ast.items ? ast.items : [])
      .filter((item) => item.type === 'VarBlock' && item.kind === 'VAR_GLOBAL')
      .reduce((total, block) => total + block.vars.length, 0);
  }

  function counts(ast) {
    const items = typeItems(ast);
    return {
      types: items.length,
      globalVariables: globalVariables(ast),
      structs: items.filter(({ node }) => node.type === 'StructType').length,
      enumerations: items.filter(({ node }) => node.type === 'EnumType').length,
      aliases: items.filter(({ node }) => node.type === 'DerivedType').length,
    };
  }

  /** Reject program/executable constructs and ordinary local VAR blocks in a .decl file. */
  function validate(ast) {
    for (const item of ast && ast.items ? ast.items : []) {
      if (isDeclarationType(item)) continue;
      if (item.type === 'VarBlock') {
        if (item.kind !== 'VAR_GLOBAL')
          return `Declaration files use VAR_GLOBAL for global variables; found ${item.kind}.`;
        continue;
      }
      return `Declaration files may contain TYPE, FUNCTION_BLOCK and VAR_GLOBAL declarations; found ${item.type}.`;
    }
    return null;
  }

  function uniqueName(ast, candidate, exceptIndex) {
    const wanted = String(candidate).toLowerCase();
    return !(ast.items || []).some((item, index) =>
      index !== exceptIndex && isDeclarationType(item) && item.name.toLowerCase() === wanted,
    );
  }

  function addType(ast, kind, name) {
    const typeName = String(name || '').trim();
    if (!TYPE_NAME.test(typeName)) return 'A type name must start with a letter or _, followed by letters, digits or _.';
    if (!uniqueName(ast, typeName, -1)) return `${typeName} is already declared.`;

    let node;
    if (kind === 'struct') node = { type: 'StructType', name: typeName, vars: [] };
    else if (kind === 'enum') node = { type: 'EnumType', name: typeName, values: ['value_1'], init: null };
    else if (kind === 'alias') node = { type: 'DerivedType', name: typeName, kind: 'alias', typeRef: 'int', init: null };
    else if (kind === 'array') node = { type: 'DerivedType', name: typeName, kind: 'array', typeRef: 'array[1..10] of real', init: null };
    else if (kind === 'subrange') node = { type: 'DerivedType', name: typeName, kind: 'subrange', typeRef: 'int (0..100)', init: null };
    else return 'Choose a supported type kind.';

    const firstVar = ast.items.findIndex((item) => item.type === 'VarBlock');
    ast.items.splice(firstVar < 0 ? ast.items.length : firstVar, 0, node);
    return { index: ast.items.indexOf(node) };
  }

  function replaceTypeReferences(ast, oldName, newName) {
    const re = new RegExp('(^|[^A-Za-z0-9_])' + escapeRe(oldName) + '(?=$|[^A-Za-z0-9_])', 'gi');
    const replace = (value) => (typeof value === 'string' ? value.replace(re, (m, lead) => lead + newName) : value);
    const visitVar = (v) => {
      v.typeRef = replace(v.typeRef);
      if (v.init !== null && v.init !== undefined) v.init = replace(v.init);
    };
    (ast.items || []).forEach((item) => {
      if (item.type === 'VarBlock') item.vars.forEach(visitVar);
      else if (item.type === 'StructType') item.vars.forEach(visitVar);
      else if (item.type === 'FunctionBlockDecl') item.blocks.forEach((block) => block.vars.forEach(visitVar));
      else if (item.type === 'DerivedType') item.typeRef = replace(item.typeRef);
    });
  }

  function renameType(ast, itemIndex, value) {
    const node = ast.items[itemIndex];
    if (!isType(node)) return 'That type is no longer there.';
    const name = String(value || '').trim();
    if (!TYPE_NAME.test(name)) return 'A type name must start with a letter or _, followed by letters, digits or _.';
    if (!uniqueName(ast, name, itemIndex)) return `${name} is already declared.`;
    const oldName = node.name;
    if (oldName !== name) {
      node.name = name;
      replaceTypeReferences(ast, oldName, name);
    }
    return { index: itemIndex };
  }

  function removeType(ast, itemIndex) {
    const node = ast.items[itemIndex];
    if (!isType(node)) return 'That type is no longer there.';
    ast.items.splice(itemIndex, 1);
    return { index: null };
  }

  function addStructMember(ast, itemIndex) {
    const node = ast.items[itemIndex];
    if (!node || node.type !== 'StructType') return 'That structure is no longer there.';
    let n = 1;
    const used = new Set(node.vars.map((v) => v.name.toLowerCase()));
    while (used.has('member_' + n)) n++;
    node.vars.push({ type: 'VarDecl', name: 'member_' + n, address: null, typeRef: 'bool', init: null });
    return { index: node.vars.length - 1 };
  }

  function updateStructMember(ast, itemIndex, memberIndex, field, value) {
    const node = ast.items[itemIndex];
    const member = node && node.type === 'StructType' && node.vars[memberIndex];
    if (!member) return 'That structure member is no longer there.';
    const text = String(value == null ? '' : value).trim();
    if (field === 'name') {
      if (!TYPE_NAME.test(text)) return 'A member name must start with a letter or _, followed by letters, digits or _.';
      if (node.vars.some((v, i) => i !== memberIndex && v.name.toLowerCase() === text.toLowerCase()))
        return `${text} is already a member of ${node.name}.`;
      member.name = text;
    } else if (field === 'typeRef') {
      if (!text) return 'A structure member needs a type.';
      member.typeRef = text.toLowerCase();
    } else if (field === 'memberType') {
      if (!text) return 'A structure member needs a type.';
      if (text === 'array') member.typeRef = makeTypeRef('array', { lower: 1, upper: 10, elementType: 'real' });
      else member.typeRef = makeTypeRef(text, {});
    } else if (field === 'stringSize' || field === 'arrayLower' || field === 'arrayUpper' || field === 'arrayElementType') {
      const spec = describeTypeRef(member.typeRef);
      if (field === 'stringSize' && spec.kind === 'string') {
        if (text && (!/^\d+$/.test(text) || Number(text) < 1)) return 'String size must be a positive whole number, or blank for the default size.';
        spec.size = text;
        member.typeRef = makeTypeRef(spec.type, spec);
      } else if (['arrayLower', 'arrayUpper', 'arrayElementType'].includes(field) && spec.kind === 'array') {
        if (field === 'arrayLower') spec.lower = text;
        if (field === 'arrayUpper') spec.upper = text;
        if (field === 'arrayElementType') spec.elementType = text;
        if (field === 'arrayElementType' && !text) return 'Choose an array element type.';
        if ((field === 'arrayLower' || field === 'arrayUpper') && !/^-?\d+$/.test(text)) return 'Array bounds must be whole numbers.';
        if (Number(spec.lower) > Number(spec.upper)) return 'The lower array bound must not exceed the upper bound.';
        member.typeRef = makeTypeRef('array', spec);
      } else return 'That type does not use this setting.';
    } else if (field === 'init') member.init = text || null;
    else return 'Unknown structure member field.';
    return { index: memberIndex };
  }

  function removeStructMember(ast, itemIndex, memberIndex) {
    const node = ast.items[itemIndex];
    if (!node || node.type !== 'StructType' || !node.vars[memberIndex])
      return 'That structure member is no longer there.';
    node.vars.splice(memberIndex, 1);
    return { index: null };
  }

  function addEnumValue(ast, itemIndex) {
    const node = ast.items[itemIndex];
    if (!node || node.type !== 'EnumType') return 'That enumeration is no longer there.';
    let n = 1;
    const used = new Set(node.values.map((value) => value.toLowerCase()));
    while (used.has('value_' + n)) n++;
    node.values.push('value_' + n);
    return { index: node.values.length - 1 };
  }

  function updateEnumValue(ast, itemIndex, valueIndex, value) {
    const node = ast.items[itemIndex];
    if (!node || node.type !== 'EnumType' || !node.values[valueIndex]) return 'That enumeration entry is no longer there.';
    const text = String(value || '').trim();
    if (!TYPE_NAME.test(text)) return 'Enumeration values must be valid identifiers.';
    if (node.values.some((entry, index) => index !== valueIndex && entry.toLowerCase() === text.toLowerCase()))
      return `${text} is already an enumeration value.`;
    const oldValue = node.values[valueIndex];
    node.values[valueIndex] = text;
    if (node.init === oldValue) node.init = text;
    return { index: valueIndex };
  }

  function removeEnumValue(ast, itemIndex, valueIndex) {
    const node = ast.items[itemIndex];
    if (!node || node.type !== 'EnumType' || !node.values[valueIndex]) return 'That enumeration entry is no longer there.';
    if (node.values.length <= 1) return 'An enumeration must contain at least one value.';
    const removed = node.values.splice(valueIndex, 1)[0];
    if (node.init === removed) node.init = null;
    return { index: null };
  }

  function updateType(ast, itemIndex, field, value) {
    const node = ast.items[itemIndex];
    if (!isType(node)) return 'That type is no longer there.';
    const text = String(value == null ? '' : value).trim();
    if (field === 'name') return renameType(ast, itemIndex, text);
    if (node.type === 'EnumType') {
      if (field === 'values') {
        const values = text.split(',').map((v) => v.trim()).filter(Boolean);
        if (!values.length) return 'An enumeration must contain at least one value.';
        if (values.some((v) => !TYPE_NAME.test(v))) return 'Enumeration values must be valid identifiers.';
        if (new Set(values.map((v) => v.toLowerCase())).size !== values.length)
          return 'Enumeration values must be unique.';
        node.values = values;
        if (node.init && !values.includes(node.init)) node.init = null;
      } else if (field === 'init') {
        if (text && !node.values.includes(text)) return 'The default must be one of the enumeration values.';
        node.init = text || null;
      } else return 'Unknown enumeration field.';
    } else if (node.type === 'DerivedType') {
      if (field === 'typeRef') {
        if (!text) return 'A type definition needs a base type.';
        node.typeRef = text.toLowerCase();
        node.kind = /^array\b/i.test(text) ? 'array' : /\([^)]*\.\.[^)]*\)/.test(text) ? 'subrange' : 'alias';
      } else if (field === 'arrayElementType' || field === 'arrayLower' || field === 'arrayUpper') {
        const spec = describeTypeRef(node.typeRef);
        if (spec.kind !== 'array') return 'That definition is not an array.';
        if (field === 'arrayElementType') {
          if (!text) return 'Choose an array element type.';
          spec.elementType = text;
        } else {
          if (!/^-?\d+$/.test(text)) return 'Array bounds must be whole numbers.';
          spec[field === 'arrayLower' ? 'lower' : 'upper'] = text;
        }
        if (Number(spec.lower) > Number(spec.upper)) return 'The lower array bound must not exceed the upper bound.';
        node.typeRef = makeTypeRef('array', spec);
      } else if (field === 'subrangeType' || field === 'subrangeLower' || field === 'subrangeUpper') {
        const spec = describeTypeRef(node.typeRef);
        if (spec.kind !== 'subrange') return 'That definition is not a subrange.';
        if (field === 'subrangeType') {
          if (!NUMERIC_TYPES.includes(text)) return 'Choose a numeric subrange type.';
          spec.type = text;
        } else {
          const numericPattern = INTEGER_TYPES.includes(spec.type) ? /^-?\d+$/ : /^-?\d+(?:\.\d+)?$/;
          if (!numericPattern.test(text)) return INTEGER_TYPES.includes(spec.type) ? 'Integer subrange bounds must be whole numbers.' : 'Subrange bounds must be numeric.';
          spec[field === 'subrangeLower' ? 'lower' : 'upper'] = text;
        }
        if (INTEGER_TYPES.includes(spec.type) && (!/^-?\d+$/.test(spec.lower) || !/^-?\d+$/.test(spec.upper)))
          return 'Integer subrange bounds must be whole numbers.';
        if (Number(spec.lower) > Number(spec.upper)) return 'The lower subrange bound must not exceed the upper bound.';
        node.typeRef = makeTypeRef(spec.type, Object.assign({}, spec, { kind: 'subrange' }));
      } else if (field === 'aliasType') {
        if (!text) return 'Choose an alias type.';
        node.typeRef = makeTypeRef(text, {});
        node.kind = 'alias';
      } else if (field === 'init') node.init = text || null;
      else return 'Unknown derived type field.';
    } else return 'Structure fields are edited in the member table.';
    return { index: itemIndex };
  }

  /** Runs an edit, prints it, and confirms that the normal IEC parser accepts the result. */
  function tryChange(text, IL, fn) {
    let ast;
    try {
      ast = IL.parse(text);
    } catch (error) {
      return { error: error.message };
    }
    const result = fn(ast);
    if (typeof result === 'string') return { error: result };
    try {
      const output = IL.print(ast);
      const check = IL.parse(output);
      const issue = validate(check);
      if (issue) return { error: issue };
      return { text: output, result };
    } catch (error) {
      return { error: error.message };
    }
  }

  return {
    TYPE_KINDS,
    NUMERIC_TYPES,
    INTEGER_TYPES,
    ELEMENTARY_TYPES,
    describeTypeRef,
    typeChoices,
    makeTypeRef,
    isType,
    isDeclarationType,
    typeItems,
    globalVariables,
    counts,
    validate,
    addType,
    renameType,
    removeType,
    addStructMember,
    updateStructMember,
    removeStructMember,
    addEnumValue,
    updateEnumValue,
    removeEnumValue,
    updateType,
    tryChange,
  };
});
