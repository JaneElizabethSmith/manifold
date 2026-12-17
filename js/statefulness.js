/*
 * Statefulness inspection shared by the lowering compiler and the FBD renderer.
 *
 * A block is known to keep state when it is a built-in timer/counter/trigger/
 * bistable, or when it is an inspectable FUNCTION_BLOCK whose body declares an
 * internal VAR (persistent per instance) or calls another stateful block.
 * Interface-only .decl blocks are opaque and cannot prove a feedback loop safe.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).statefulness = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STATEFUL_BUILTINS = new Set([
    'ton', 'tof', 'tp', 'rto', 'tonr', 'tofr', 'rtor',
    'ctu', 'ctd', 'ctud', 'r_trig', 'f_trig', 'sr', 'rs',
  ]);

  const TYPE_SUFFIX = /_(?:sint|usint|int|uint|dint|udint|lint|ulint|real|lreal)$/;

  function baseType(typeRef) {
    return String(typeRef || '').trim().replace(TYPE_SUFFIX, '').toLowerCase();
  }

  function resolveType(name, options) {
    if (!name || !options) return null;
    const resolve = options.resolveType || options.resolveFunction || options.resolvePou;
    return typeof resolve === 'function' ? resolve(String(name).trim()) : null;
  }

  function isInspectableFunctionBlock(decl) {
    return !!(
      decl &&
      decl.type === 'FunctionBlockDecl' &&
      Array.isArray(decl.body)
    );
  }

  function declaredInstanceTypes(body) {
    const types = new Map();
    (body || []).forEach((item) => {
      if (!item || item.type !== 'VarBlock' || !Array.isArray(item.vars)) return;
      item.vars.forEach((v) => types.set(v.name, v.typeRef));
    });
    return types;
  }

  function rungHasStatefulElement(elements, instanceTypes, options, seen) {
    let stateful = false;
    const visit = (list) => {
      (list || []).forEach((el) => {
        if (stateful || !el) return;
        if (['Timer', 'Counter', 'Trigger', 'Bistable', 'Edge'].includes(el.type)) {
          stateful = true;
          return;
        }
        if (el.type === 'Contact' && (el.op === 'XIP' || el.op === 'XIN')) {
          stateful = true;
          return;
        }
        if (el.type === 'Coil' && ['OTL', 'OTU', 'OTP', 'OTN'].includes(el.op)) {
          stateful = true;
          return;
        }
        if (el.type === 'FunCall' || el.type === 'FbCall') {
          const name = el.type === 'FunCall' ? el.instance : el.name;
          if (name === 'copy') return;
          if (instanceTypes.has(name)) {
            if (isStatefulType(instanceTypes.get(name), options, seen)) stateful = true;
            return;
          }
          if (isStatefulType(name, options, seen)) stateful = true;
        }
        if (el.body) visit(el.body);
        if (el.branches) el.branches.forEach((branch) => visit(branch.body));
      });
    };
    visit(elements);
    return stateful;
  }

  function bodyHasStatefulCall(body, instanceTypes, options, seen) {
    let stateful = false;
    const checkCall = (call) => {
      if (!call || call.type !== 'FbCall') return;
      if (call.name === 'copy') return;
      if (instanceTypes.has(call.name)) {
        if (isStatefulType(instanceTypes.get(call.name), options, seen)) stateful = true;
        return;
      }
      if (isStatefulType(call.name, options, seen)) stateful = true;
    };
    (body || []).forEach((item) => {
      if (stateful || !item) return;
      if (item.type === 'Rung') {
        if (rungHasStatefulElement(item.body, instanceTypes, options, seen)) stateful = true;
      } else if (item.type === 'Diagram') {
        (item.body || []).forEach(checkCall);
      }
    });
    return stateful;
  }

  function isStatefulFunctionBlock(decl, options, seen) {
    if (!isInspectableFunctionBlock(decl)) return false;
    const key = String(decl.name || '').trim().toLowerCase();
    const nextSeen = new Set(seen || []);
    if (key && nextSeen.has(key)) return false;
    if (key) nextSeen.add(key);
    const body = decl.body || [];
    const hasInternalVar = body.some(
      (item) =>
        item &&
        item.type === 'VarBlock' &&
        item.kind === 'VAR' &&
        Array.isArray(item.vars) &&
        item.vars.length > 0,
    );
    if (hasInternalVar) return true;
    return bodyHasStatefulCall(body, declaredInstanceTypes(body), options, nextSeen);
  }

  function isStatefulType(typeRef, options, seen) {
    if (!typeRef) return false;
    const raw = String(typeRef).trim();
    if (STATEFUL_BUILTINS.has(baseType(raw))) return true;
    const decl = resolveType(raw, options);
    if (decl && decl.type === 'FunctionBlockDecl')
      return isStatefulFunctionBlock(decl, options, seen);
    return false;
  }

  function isOpaqueType(typeRef, options) {
    const decl = resolveType(String(typeRef || '').trim(), options);
    return !!(decl && decl.type === 'FunctionBlockDecl' && !Array.isArray(decl.body));
  }

  return {
    STATEFUL_BUILTINS,
    baseType,
    isInspectableFunctionBlock,
    isStatefulFunctionBlock,
    isStatefulType,
    isOpaqueType,
  };
});
