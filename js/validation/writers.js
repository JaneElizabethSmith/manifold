/*
 * Central multiple-writer analysis shared by LD, FBD and SFC validation.
 *
 * Parsers and language-specific analyses describe writes in a common form:
 *   { id, operationId, target, language, operation, ownerId, ownerKind,
 *     unitId, containerId, line, column, file }
 *
 * `operationId` groups several lower-level references that are one logical
 * operation (for example, repeated occurrences in one LD rung). The optional
 * `mutuallyExclusivePairs` input is proof supplied by control-flow analysis;
 * this module deliberately does not guess that two operations cannot overlap.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).writers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function operationFor(language, operation) {
    const op = String(operation || '').toUpperCase();
    if (language === 'SFC') {
      if (op === 'SET' || op === 'RST') return op;
    }
    if (language === 'LD') {
      if (op === 'OTL' || op === 'SET') return 'SET';
      if (op === 'OTU' || op === 'RST') return 'RST';
    }
    return 'WRITE';
  }

  function pairKey(a, b) {
    return [String(a), String(b)].sort().join('\u0000');
  }

  function makePairSet(pairs) {
    const result = new Set();
    (Array.isArray(pairs) ? pairs : []).forEach((pair) => {
      if (Array.isArray(pair) && pair.length === 2 && pair[0] != null && pair[1] != null) {
        result.add(pairKey(pair[0], pair[1]));
      }
    });
    return result;
  }

  function normalizeWriters(writers) {
    const groups = new Map();
    (Array.isArray(writers) ? writers : []).forEach((writer, index) => {
      if (!writer || typeof writer.target !== 'string' || !writer.target.trim()) return;
      const target = writer.target.trim(); // IEC names are case-sensitive.
      const language = String(writer.language || 'UNKNOWN').toUpperCase();
      const id = String(writer.id || `writer-${index + 1}`);
      const operationId = String(writer.operationId || id);
      const key = `${target}\u0000${operationId}`;
      const operation = operationFor(language, writer.operation);
      const location = {
        file: writer.file || null,
        line: Number.isInteger(writer.line) && writer.line > 0 ? writer.line : null,
        column: Number.isInteger(writer.column) && writer.column > 0 ? writer.column : null,
        language,
        owner: writer.ownerName || writer.ownerId || null,
        ownerKind: writer.ownerKind || null,
      };
      if (!groups.has(key)) {
        groups.set(key, {
          id,
          operationId,
          target,
          language,
          operation,
          ownerId: writer.ownerId == null ? null : String(writer.ownerId),
          ownerKind: writer.ownerKind || null,
          unitId: writer.unitId == null ? null : String(writer.unitId),
          containerId: writer.containerId == null ? null : String(writer.containerId),
          locations: [location],
        });
      } else {
        const existing = groups.get(key);
        // One logical chain/rung is one writer. If its constituent nodes have
        // different effects, it cannot qualify as a clean SET/RST operation.
        if (existing.operation !== operation) existing.operation = 'WRITE';
        existing.locations.push(location);
      }
    });
    return Array.from(groups.values());
  }

  function isAllowedSetResetPair(a, b, exclusivePairs) {
    const supported = ['SET', 'RST'];
    if (a.operation === b.operation || !supported.includes(a.operation) ||
        !supported.includes(b.operation)) return false;
    if (a.language !== b.language || !['LD', 'SFC'].includes(a.language)) return false;

    const expectedOwner = a.language === 'SFC' ? 'step' : 'rung';
    if (a.ownerKind !== expectedOwner || b.ownerKind !== expectedOwner) return false;
    if (!a.ownerId || !b.ownerId || a.ownerId === b.ownerId) return false;
    if (!a.unitId || a.unitId !== b.unitId || !a.containerId ||
        a.containerId !== b.containerId) return false;

    return exclusivePairs.has(pairKey(a.id, b.id));
  }

  /** Return zero or one MULTIPLE_WRITERS warning for each target. */
  function analyzeWriters(writers, options) {
    const opts = options || {};
    const exclusivePairs = makePairSet(opts.mutuallyExclusivePairs);
    const byTarget = new Map();
    normalizeWriters(writers).forEach((writer) => {
      if (!byTarget.has(writer.target)) byTarget.set(writer.target, []);
      byTarget.get(writer.target).push(writer);
    });

    const diagnostics = [];
    byTarget.forEach((targetWriters, target) => {
      if (targetWriters.length < 2) return;
      if (
        targetWriters.length === 2 &&
        isAllowedSetResetPair(targetWriters[0], targetWriters[1], exclusivePairs)
      ) return;

      const locations = targetWriters.reduce((all, writer) => all.concat(writer.locations), []);
      const first = locations.find((location) => location.line != null) || locations[0] || {};
      diagnostics.push({
        code: 'MULTIPLE_WRITERS',
        severity: 'warning',
        message: `Multiple operations can write to '${target}'; review their execution order and possible overlap.`,
        target,
        line: first.line,
        column: first.column,
        file: first.file,
        locations,
      });
    });
    return diagnostics;
  }

  function collectWriters(program, options) {
    const opts = options || {};
    const unitId = String(opts.unitId || opts.file || 'program');
    const result = [];
    let sequence = 0;

    function add(record) {
      sequence++;
      const id =
        record.id ||
        `${unitId}:${record.language}:${record.ownerId}:${record.operationId}:${record.target}`;
      result.push(
        Object.assign({ id, unitId, containerId: unitId, file: opts.file || null }, record),
      );
    }

    function visitRungElement(node, rung, groups) {
      if (!node) return;
      if (node.type === 'Coil') {
        const target = String(node.operand || '').trim();
        if (!target) return;
        if (!groups.has(target)) groups.set(target, { operations: new Set(), lines: [] });
        const group = groups.get(target);
        group.operations.add(node.op);
        group.lines.push(node.line || null);
        return;
      }
      if (node.type === 'Scope') {
        const target = `${node.instance}.${node.pin}`;
        if (!groups.has(target)) groups.set(target, { operations: new Set(), lines: [] });
        groups.get(target).operations.add('WRITE');
        groups.get(target).lines.push(node.line || null);
        (node.body || []).forEach((child) => visitRungElement(child, rung, groups));
        return;
      }
      if (['Timer', 'Counter', 'Trigger', 'Bistable', 'Select', 'FbCall', 'FunCall'].includes(node.type)) {
        const instance = node.instance || node.name;
        let defaultPin = null;
        if (node.type === 'Timer') defaultPin = 'IN';
        else if (node.type === 'Counter') defaultPin = node.op === 'CTD' ? 'CD' : 'CU';
        else if (node.type === 'Trigger') defaultPin = 'CLK';
        else if (node.type === 'Bistable') defaultPin = node.op === 'RS' ? 'S' : 'S1';
        else if (node.type === 'Select') defaultPin = 'g';
        else defaultPin = 'in';

        const pins = [defaultPin].concat((node.args || []).map((arg) => arg.name));
        pins.forEach((pin) => {
          const target = `${instance}.${pin}`;
          if (!groups.has(target)) groups.set(target, { operations: new Set(), lines: [] });
          groups.get(target).operations.add('WRITE');
          groups.get(target).lines.push(node.line || null);
        });
        // A direct output assignment writes the target variable just like an
        // OTE in a SCOPE, but remains tied to this block-call operation.
        (node.outputs || []).forEach((output) => {
          const target = output.target;
          if (!target) return;
          if (!groups.has(target)) groups.set(target, { operations: new Set(), lines: [] });
          groups.get(target).operations.add('WRITE');
          groups.get(target).lines.push(node.line || null);
        });
      }
      if (node.type === 'BranchGroup') {
        (node.branches || []).forEach((branch) =>
          (branch.body || []).forEach((child) => visitRungElement(child, rung, groups)),
        );
      } else if (node.type === 'Split') {
        (node.body || []).forEach((child) => visitRungElement(child, rung, groups));
      }
    }

    // Step names are local to a chart, so owners are identified by chart and step.
    const stepKey = (chart, step) => `${chart.name}:${step.name}`;

    function visitAction(action, step, chart) {
      const operation =
        action.qual === 'SET' || action.qual === 'RST' ? action.qual : 'WRITE';
      const actionId = `sfc:${stepKey(chart, step)}:action:${sequence + 1}`;
      const ownerId = `${unitId}:chart:${chart.name}:step:${step.name}`;
      const writeTargets = (holder) =>
        (holder.targets || []).forEach((item) => {
          const target = typeof item === 'string' ? item : item && item.target;
          if (!target) return;
          add({
            language: 'SFC',
            operation,
            target,
            operationId: `${actionId}:${target}`,
            ownerId,
            ownerName: step.name,
            ownerKind: 'step',
            line: holder.line || step.line || null,
          });
        });
      writeTargets(action);
      // Each SCOPE drives one function block pin, and its FOR targets are written as well.
      (action.scopes || []).forEach((scope) => {
        const pin = `${scope.instance}.${scope.pin}`;
        add({
          language: 'SFC',
          operation: 'WRITE',
          target: pin,
          operationId: `sfc:${stepKey(chart, step)}:scope:${sequence + 1}:${pin}`,
          ownerId,
          ownerName: step.name,
          ownerKind: 'step',
          line: scope.line || step.line || null,
        });
        writeTargets(scope);
      });
    }

    function visitStepNode(node, step, chart) {
      if (node && node.type === 'Action') visitAction(node, step, chart);
    }

    ((program && program.items) || []).forEach((item) => {
      if (item.type === 'Rung') {
        const groups = new Map();
        (item.body || []).forEach((node) => visitRungElement(node, item, groups));
        groups.forEach((group, target) => {
          const ops = Array.from(group.operations);
          add({
            language: 'LD',
            operation: ops.length === 1 ? ops[0] : 'WRITE',
            target,
            operationId: `ld:rung:${item.name}:${target}`,
            ownerId: `${unitId}:rung:${item.name}`,
            ownerName: item.name,
            ownerKind: 'rung',
            line: group.lines.find((line) => line != null) || item.line || null,
          });
        });
      } else if (item.type === 'Diagram') {
        (item.body || []).forEach((node) => {
          if (node.type === 'FbCall') {
            const callId = `fbd:${item.name}:call:${sequence + 1}`;
            (node.args || []).forEach((arg) => {
              const target = `${node.name}.${arg.name}`;
              add({
                language: 'FBD',
                operation: 'WRITE',
                target,
                operationId: `${callId}:${target}`,
                ownerId: `${unitId}:diagram:${item.name}`,
                ownerName: item.name,
                ownerKind: 'diagram',
                line: node.line || item.line || null,
              });
            });
            // `pin => variable` writes the variable.
            (node.outputs || []).forEach((output) => {
              add({
                language: 'FBD',
                operation: 'WRITE',
                target: output.target,
                operationId: `fbd:${item.name}:assign:${sequence + 1}:${output.target}`,
                ownerId: `${unitId}:diagram:${item.name}`,
                ownerName: item.name,
                ownerKind: 'diagram',
                line: node.line || item.line || null,
              });
            });
          }
        });
      } else if (item.type === 'Chart') {
        (item.body || []).forEach((step) => {
          if (step.type === 'Step')
            (step.body || []).forEach((node) => visitStepNode(node, step, item));
        });
      }
    });

    return result;
  }

  return { analyzeWriters, collectWriters };
});
