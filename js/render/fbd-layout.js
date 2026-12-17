/*
 * Presentation-only metadata for free-layout FBD diagrams.
 * The .fbd source remains authoritative; this sidecar stores coordinates,
 * variable-column order and optional orthogonal wire bendpoints.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).fbdLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 'iec-fbd-layout';
  const VERSION = 2;
  const finite = (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100000, value)) : fallback;
  // Wire waypoints are relative to the diagram origin and may legitimately sit
  // just outside it. Unlike block positions, they must not be clamped to zero.
  const finiteCoordinate = (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(-100000, Math.min(100000, value)) : fallback;
  const identifier = (value) => String(value || '').trim();
  const edgeKey = (from, fromPin, to, toPin) => `${from}.${fromPin}->${to}.${toPin}`;
  // Direct calls (copy, functions) have no source-level instance name. Keep the
  // visible name for names that occur once, and disambiguate repeated calls with
  // an internal `name#N` key so layout metadata and DOM interaction stay distinct.
  const CALL_KEY_SEP = '#';
  function diagramCallKeys(diagram) {
    const body = diagram && Array.isArray(diagram.body) ? diagram.body : [];
    const totals = new Map();
    body.forEach((statement) => {
      if (!statement || statement.type !== 'FbCall') return;
      totals.set(statement.name, (totals.get(statement.name) || 0) + 1);
    });
    const seen = new Map();
    return body.map((statement) => {
      if (!statement || statement.type !== 'FbCall') return null;
      if ((totals.get(statement.name) || 0) <= 1) return statement.name;
      const index = (seen.get(statement.name) || 0) + 1;
      seen.set(statement.name, index);
      return statement.name + CALL_KEY_SEP + index;
    });
  }
  const DEFAULT_VARIABLE_SLOTS = 20;
  const emptyDiagram = () => ({ layout: 'locked', blocks: {}, inputOrder: [], outputOrder: [], inputSlots: [], outputSlots: [], wires: {} });

  function normalizeDiagram(value) {
    const source = value && typeof value === 'object' ? value : {};
    const out = emptyDiagram();
    out.layout = source.layout === 'free' ? 'free' : 'locked';
    // The VAR_OUTPUT column's horizontal position is set only by dragging it (or
    // seeded once, the first time a free diagram is drawn). It is intentionally
    // absent until then so older sidecars and untouched diagrams stay unchanged.
    const columnX = finite(source.outputColumnX, null);
    if (columnX !== null) out.outputColumnX = Math.round(columnX);
    if (source.blocks && typeof source.blocks === 'object' && !Array.isArray(source.blocks)) {
      Object.keys(source.blocks).forEach((name) => {
        const pos = source.blocks[name];
        if (!pos || typeof pos !== 'object') return;
        out.blocks[name] = {
          x: finite(pos.x, null),
          y: finite(pos.y, null),
        };
        if (out.blocks[name].x === null || out.blocks[name].y === null) delete out.blocks[name];
      });
    }
    ['inputOrder', 'outputOrder'].forEach((key) => {
      if (Array.isArray(source[key])) {
        const seen = new Set();
        out[key] = source[key].map(identifier).filter((name) => {
          if (!name || seen.has(name)) return false;
          seen.add(name);
          return true;
        });
      }
    });
    ['inputSlots', 'outputSlots'].forEach((key) => {
      if (!Array.isArray(source[key])) return;
      const seen = new Set();
      out[key] = source[key].map((value) => {
        const name = identifier(value);
        if (!name || seen.has(name)) return null;
        seen.add(name);
        return name;
      });
    });
    if (source.wires && typeof source.wires === 'object' && !Array.isArray(source.wires)) {
      Object.keys(source.wires).forEach((key) => {
        const route = source.wires[key];
        if (!route || !Array.isArray(route.bends)) return;
        const bends = route.bends
          .map((point) => ({ x: finiteCoordinate(point && point.x, null), y: finiteCoordinate(point && point.y, null) }))
          .filter((point) => point.x !== null && point.y !== null);
        if (bends.length) out.wires[key] = { bends };
      });
    }
    return out;
  }

  /**
   * Arrange declared variables into a fixed-size slot list. Empty slots are null;
   * older compact inputOrder/outputOrder metadata is migrated into the first rows.
   */
  function arrangeVariableSlots(variables, order, savedSlots, minimum) {
    const list = Array.isArray(variables) ? variables : [];
    const live = new Set(list.map((item) => item.name));
    const slots = [];
    const used = new Set();
    const source = Array.isArray(savedSlots) && savedSlots.length
      ? savedSlots
      : (Array.isArray(order) ? order : []);
    source.forEach((value) => {
      const name = identifier(value);
      if (!name || !live.has(name) || used.has(name)) slots.push(null);
      else {
        slots.push(name);
        used.add(name);
      }
    });
    const targetLength = Math.max(
      Number.isInteger(minimum) && minimum > 0 ? minimum : DEFAULT_VARIABLE_SLOTS,
      slots.length,
      list.length,
    );
    while (slots.length < targetLength) slots.push(null);
    list.forEach((item) => {
      if (used.has(item.name)) return;
      let empty = slots.indexOf(null);
      if (empty < 0) {
        empty = slots.length;
        slots.push(null);
      }
      slots[empty] = item.name;
      used.add(item.name);
    });
    return slots;
  }

  /** Move a variable into another column slot, shifting intervening entries. */
  function moveVariableSlot(slots, fromIndex, toIndex, minimum) {
    if (!Array.isArray(slots) || !Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return null;
    if (fromIndex < 0 || fromIndex >= slots.length || toIndex < 0) return null;
    const next = slots.slice();
    const [name] = next.splice(fromIndex, 1);
    if (!name) return null;
    const target = Math.min(toIndex, next.length);
    next.splice(target, 0, name);
    const targetLength = Math.max(
      Number.isInteger(minimum) && minimum > 0 ? minimum : DEFAULT_VARIABLE_SLOTS,
      slots.length,
    );
    while (next.length < targetLength) next.push(null);
    return next;
  }

  function normalizeDocument(value) {
    const source = value && typeof value === 'object' ? value : {};
    const diagrams = {};
    if (source.diagrams && typeof source.diagrams === 'object' && !Array.isArray(source.diagrams)) {
      Object.keys(source.diagrams).forEach((name) => {
        diagrams[name] = normalizeDiagram(source.diagrams[name]);
      });
    }
    return { format: FORMAT, version: VERSION, diagrams };
  }

  function parse(text) {
    if (!text || !String(text).trim()) return normalizeDocument(null);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`Invalid FBD layout JSON: ${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Invalid FBD layout JSON: expected an object');
    return normalizeDocument(parsed);
  }

  function serialize(document) {
    return JSON.stringify(normalizeDocument(document), null, 2) + '\n';
  }

  /**
   * Keep only metadata that still refers to the current source. Missing entries are
   * intentionally tolerated; the renderer seeds them from its automatic layout.
   * Call this when saving, not on every keystroke, so hand-edited source stays fluid.
   */
  function syncWithAst(document, ast) {
    const out = normalizeDocument(document);
    const diagrams = (ast && ast.items ? ast.items : []).filter((item) => item.type === 'Diagram');
    const liveNames = new Set(diagrams.map((diagram) => diagram.name));
    Object.keys(out.diagrams).forEach((name) => {
      if (!liveNames.has(name)) delete out.diagrams[name];
    });
    diagrams.forEach((diagram) => {
      const meta = (out.diagrams[diagram.name] = normalizeDiagram(out.diagrams[diagram.name]));
      const blocks = new Set();
      const wires = new Set();
      const inputVariables = new Set();
      const outputVariables = new Set();
      (ast.items || []).filter((item) => item.type === 'VarBlock').forEach((item) => {
        (item.vars || []).forEach((variable) => {
          if (item.kind === 'VAR_INPUT' || item.kind === 'VAR_IN_OUT') inputVariables.add(variable.name);
          if (item.kind === 'VAR_OUTPUT' || item.kind === 'VAR_IN_OUT') outputVariables.add(variable.name);
        });
      });
      const callKeys = diagramCallKeys(diagram);
      const blockKeyAt = new Map();
      const sourceOf = (value) => {
        const match = /^([A-Za-z_]\w*)\.(\w+)$/.exec(String(value || ''));
        return match && blocks.has(match[1]) ? match : null;
      };
      diagram.body.forEach((statement, index) => {
        if (statement.type === 'FbCall') {
          const key = callKeys[index] || statement.name;
          blockKeyAt.set(statement, key);
          blocks.add(key);
        }
      });
      diagram.body.forEach((statement) => {
        if (statement.type === 'FbCall') {
          const targetKey = blockKeyAt.get(statement) || statement.name;
          (statement.args || []).forEach((argument) => {
            const match = sourceOf(argument.value);
            if (match) wires.add(edgeKey(match[1], match[2], targetKey, argument.name));
            else if (inputVariables.has(argument.value)) wires.add(edgeKey('@input', argument.value, targetKey, argument.name));
          });
          (statement.outputs || []).forEach((output) => {
            if (outputVariables.has(output.target))
              wires.add(edgeKey(targetKey, output.name, '@output', output.target));
          });
        }
      });
      Object.keys(meta.blocks).forEach((name) => {
        if (!blocks.has(name)) delete meta.blocks[name];
      });
      meta.inputOrder = meta.inputOrder.filter((name) => inputVariables.has(name));
      meta.outputOrder = meta.outputOrder.filter((name) => outputVariables.has(name));
      meta.inputSlots = meta.inputSlots.map((name) => name && inputVariables.has(name) ? name : null);
      meta.outputSlots = meta.outputSlots.map((name) => name && outputVariables.has(name) ? name : null);
      Object.keys(meta.wires).forEach((key) => {
        if (!wires.has(key)) delete meta.wires[key];
      });
    });
    return out;
  }

  function renameBlock(document, diagramName, oldName, newName) {
    const out = normalizeDocument(document);
    const meta = out.diagrams[diagramName];
    if (!meta) return out;
    if (meta.blocks[oldName]) {
      meta.blocks[newName] = meta.blocks[oldName];
      delete meta.blocks[oldName];
    }
    const renamed = {};
    Object.keys(meta.wires).forEach((key) => {
      const parts = key.split('->');
      if (parts[0].startsWith(oldName + '.')) parts[0] = newName + parts[0].slice(oldName.length);
      if (parts[1] && parts[1].startsWith(oldName + '.')) parts[1] = newName + parts[1].slice(oldName.length);
      renamed[parts.join('->')] = meta.wires[key];
    });
    meta.wires = renamed;
    return out;
  }

  /**
   * Build a Manhattan route whose first and last points are always the live pin
   * coordinates. Saved bendpoints are presentation anchors, not replacements for
   * the pins: if a block moves and a connector becomes diagonal, insert an elbow
   * instead of moving the endpoint away from its pin.
   */
  function orthogonalizeRoute(start, end, bends) {
    const raw = [start].concat(Array.isArray(bends) ? bends : [], [end]);
    const points = [];
    const append = (point) => {
      const next = { x: Number(point.x), y: Number(point.y) };
      if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) return;
      const previous = points[points.length - 1];
      if (previous && previous.x === next.x && previous.y === next.y) return;
      if (previous && previous.x !== next.x && previous.y !== next.y) {
        // Horizontal first is deterministic and keeps the route orthogonal.
        const elbow = { x: next.x, y: previous.y };
        if (previous.x !== elbow.x || previous.y !== elbow.y) points.push(elbow);
      }
      const last = points[points.length - 1];
      if (!last || last.x !== next.x || last.y !== next.y) points.push(next);
    };
    raw.forEach(append);
    // The start and end are authoritative even if malformed waypoints were skipped.
    if (!points.length) return [{ x: start.x, y: start.y }, { x: end.x, y: end.y }];
    points[0] = { x: start.x, y: start.y };
    const last = points[points.length - 1];
    if (last.x !== end.x || last.y !== end.y) {
      const tail = orthogonalizeRoute(points[points.length - 1], end, []);
      points.push(...tail.slice(1));
    }
    return points;
  }

  function isOrthogonalRoute(points) {
    if (!Array.isArray(points) || points.length < 2) return false;
    return points.every((point, index) => {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
      if (index === 0) return true;
      const previous = points[index - 1];
      return previous.x === point.x || previous.y === point.y;
    });
  }

  function segmentClearOfObstacles(a, b, obstacles, ignoreBlockClearance, endpointColumnKind) {
    return (obstacles || []).every((obstacle) => {
      // The first and last short leads are allowed to cross the clearance margin
      // of their own attached block, but never a fixed variable-column boundary.
      if (ignoreBlockClearance && obstacle.kind === 'block') return true;
      // A variable wire's first/last terminal stub starts or ends on the true
      // column edge. The obstacle includes an 8px routing-clearance envelope;
      // for that one attached terminal only, validate against the actual bar
      // boundary instead of treating the intentional stub as a collision.
      const endpointColumn = ignoreBlockClearance && obstacle.kind === endpointColumnKind;
      const leftEdge = endpointColumn && Number.isFinite(obstacle.routeLeft) ? obstacle.routeLeft : obstacle.left;
      const rightEdge = endpointColumn && Number.isFinite(obstacle.routeRight) ? obstacle.routeRight : obstacle.right;
      if (a.y === b.y) {
        const left = Math.min(a.x, b.x);
        const right = Math.max(a.x, b.x);
        return !(a.y > obstacle.top && a.y < obstacle.bottom &&
          right > leftEdge && left < rightEdge);
      }
      if (a.x === b.x) {
        const top = Math.min(a.y, b.y);
        const bottom = Math.max(a.y, b.y);
        return !(a.x > leftEdge && a.x < rightEdge &&
          bottom > obstacle.top && top < obstacle.bottom);
      }
      return false;
    });
  }

  function segmentLength(a, b) {
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  }

  function translatedSegment(points, segmentIndex, axis, delta) {
    const next = points.map((point) => ({ x: point.x, y: point.y }));
    const a = next[segmentIndex];
    const b = next[segmentIndex + 1];
    if (axis === 'x') {
      a.x += delta;
      b.x += delta;
    } else if (axis === 'y') {
      a.y += delta;
      b.y += delta;
    } else return null;
    return next;
  }

  function segmentsCross(a, b, c, d) {
    const firstHorizontal = a.y === b.y;
    const secondHorizontal = c.y === d.y;
    if (firstHorizontal && secondHorizontal) {
      if (a.y !== c.y) return false;
      return Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
        Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > 0.5;
    }
    if (!firstHorizontal && !secondHorizontal) {
      if (a.x !== c.x) return false;
      return Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
        Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) > 0.5;
    }
    const h1 = firstHorizontal ? [a, b] : [c, d];
    const v1 = firstHorizontal ? [c, d] : [a, b];
    const x = v1[0].x;
    const y = h1[0].y;
    return x > Math.min(h1[0].x, h1[1].x) + 0.5 &&
      x < Math.max(h1[0].x, h1[1].x) - 0.5 &&
      y > Math.min(v1[0].y, v1[1].y) + 0.5 &&
      y < Math.max(v1[0].y, v1[1].y) - 0.5;
  }

  function routeHasSelfCrossing(points) {
    for (let first = 0; first < points.length - 1; first++) {
      for (let second = first + 2; second < points.length - 1; second++) {
        if (segmentsCross(points[first], points[first + 1], points[second], points[second + 1])) return true;
      }
    }
    return false;
  }

  function validSegmentMove(points, segmentIndex, axis, delta, obstacles, endpointColumnKind) {
    const next = translatedSegment(points, segmentIndex, axis, delta);
    if (!next || !isOrthogonalRoute(next) || routeHasSelfCrossing(next)) return null;

    // Keep the two connector legs on either side of the moved segment alive.
    // Without this, a drag can collapse a leg to zero length. The resulting
    // duplicate/collinear points then make the saved segment index refer to a
    // different segment after the next render, which feels like a frozen handle.
    const previousStart = points[segmentIndex - 1];
    const previousEnd = points[segmentIndex];
    const nextStart = points[segmentIndex + 1];
    const nextEnd = points[segmentIndex + 2];
    const movedPreviousStart = next[segmentIndex - 1];
    const movedPreviousEnd = next[segmentIndex];
    const movedNextStart = next[segmentIndex + 1];
    const movedNextEnd = next[segmentIndex + 2];
    const previousLength = segmentLength(previousStart, previousEnd);
    const nextLength = segmentLength(nextStart, nextEnd);
    const minimumPrevious = Math.min(6, previousLength);
    const minimumNext = Math.min(6, nextLength);
    if (segmentLength(movedPreviousStart, movedPreviousEnd) < minimumPrevious - 0.01) return null;
    if (segmentLength(movedNextStart, movedNextEnd) < minimumNext - 0.01) return null;
    // Do not let the moved elbow pass the fixed end of either neighbouring
    // connector. Such a reversal creates a loop-back segment which is technically
    // orthogonal but looks disconnected and can change handle identity after save.
    const movementCoordinate = axis === 'x' ? 'x' : 'y';
    const previousDirection = Math.sign(previousEnd[movementCoordinate] - previousStart[movementCoordinate]);
    const nextDirection = Math.sign(nextEnd[movementCoordinate] - nextStart[movementCoordinate]);
    const movedPreviousDirection = Math.sign(movedPreviousEnd[movementCoordinate] - movedPreviousStart[movementCoordinate]);
    const movedNextDirection = Math.sign(movedNextEnd[movementCoordinate] - movedNextStart[movementCoordinate]);
    if (previousDirection && movedPreviousDirection !== previousDirection) return null;
    if (nextDirection && movedNextDirection !== nextDirection) return null;

    if (Array.isArray(obstacles) && obstacles.length) {
      const firstChanged = Math.max(0, segmentIndex - 1);
      const lastChanged = Math.min(next.length - 2, segmentIndex + 1);
      for (let index = firstChanged; index <= lastChanged; index++) {
        // The first and last pin leads intentionally traverse the clearance
        // margin of their attached block and the expanded margin of their own
        // variable column. The actual column edge remains a hard boundary.
        const endpointLead = index === 0 || index === next.length - 2;
        if (!segmentClearOfObstacles(next[index], next[index + 1], obstacles, endpointLead, endpointColumnKind)) return null;
      }
    }
    return next;
  }

  /**
   * Return how far an interior orthogonal segment can move in either direction
   * before one of its adjacent legs would collapse or hit an obstacle. A small
   * bounded probe keeps this cheap enough to use while selecting render handles.
   */
  function segmentMovementRange(points, segmentIndex, axis, obstacles, probeDistance, endpointColumnKind) {
    if (!Array.isArray(points) || segmentIndex < 1 || segmentIndex > points.length - 3) {
      return { negative: 0, positive: 0 };
    }
    const a = points[segmentIndex];
    const b = points[segmentIndex + 1];
    const horizontal = a.y === b.y && a.x !== b.x;
    const vertical = a.x === b.x && a.y !== b.y;
    if ((axis === 'y' && !horizontal) || (axis === 'x' && !vertical)) {
      return { negative: 0, positive: 0 };
    }
    if (!validSegmentMove(points, segmentIndex, axis, 0, obstacles, endpointColumnKind)) {
      return { negative: 0, positive: 0 };
    }

    const limit = Math.max(24, Math.min(10000, Number.isFinite(probeDistance) ? Math.abs(probeDistance) : 192));
    const maximumInDirection = (direction) => {
      let high = limit;
      if (validSegmentMove(points, segmentIndex, axis, direction * high, obstacles, endpointColumnKind)) return high;
      let low = 0;
      // The legal interval connected to the current route is contiguous for an
      // orthogonal segment: each adjacent leg grows/shrinks against fixed points.
      // Find its boundary rather than rejecting the whole drag at the first clash.
      for (let iteration = 0; iteration < 32; iteration++) {
        const middle = (low + high) / 2;
        if (validSegmentMove(points, segmentIndex, axis, direction * middle, obstacles, endpointColumnKind)) low = middle;
        else high = middle;
      }
      return low;
    };
    return {
      negative: maximumInDirection(-1),
      positive: maximumInDirection(1),
    };
  }

  /**
   * Move an editable interior segment without changing its endpoints or angles.
   * If the requested drag would hit an obstacle, clamp it to the nearest safe
   * position instead of rejecting the entire pointer movement. This avoids the
   * apparent "frozen handle" at narrow block/column clearances.
   */
  function moveOrthogonalSegment(points, segmentIndex, axis, delta, obstacles, endpointColumnKind) {
    if (!Array.isArray(points) || segmentIndex < 1 || segmentIndex > points.length - 3) return null;
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.01) return null;
    const range = segmentMovementRange(points, segmentIndex, axis, obstacles, Math.abs(delta), endpointColumnKind);
    const available = delta < 0 ? range.negative : range.positive;
    const applied = Math.sign(delta) * Math.min(Math.abs(delta), available);
    if (Math.abs(applied) < 0.25) return null;
    return validSegmentMove(points, segmentIndex, axis, applied, obstacles, endpointColumnKind);
  }

  /**
   * Insert an orthogonal three-segment jog into the closest segment. The returned
   * route remains attached to its original endpoints and works on short segments.
   */
  function insertOrthogonalBend(points, click, jog) {
    if (!Array.isArray(points) || points.length < 2 || !click) return null;
    const offset = Number.isFinite(jog) && jog > 0 ? jog : 24;
    let nearest = -1;
    let best = Infinity;
    for (let index = 0; index < points.length - 1; index++) {
      const a = points[index];
      const b = points[index + 1];
      const horizontal = a.y === b.y && a.x !== b.x;
      const vertical = a.x === b.x && a.y !== b.y;
      if (!horizontal && !vertical) continue;
      const distance = horizontal
        ? Math.abs(click.y - a.y) + Math.max(0, Math.min(a.x, b.x) - click.x, click.x - Math.max(a.x, b.x))
        : Math.abs(click.x - a.x) + Math.max(0, Math.min(a.y, b.y) - click.y, click.y - Math.max(a.y, b.y));
      if (distance < best) { best = distance; nearest = index; }
    }
    if (nearest < 0) return null;
    const a = points[nearest];
    const b = points[nearest + 1];
    const next = points.map((point) => ({ x: point.x, y: point.y }));
    const horizontal = a.y === b.y;
    if (horizontal) {
      const lo = Math.min(a.x, b.x);
      const hi = Math.max(a.x, b.x);
      const inset = Math.min(12, (hi - lo) / 2);
      const x = Math.max(lo + inset, Math.min(hi - inset, click.x));
      const direction = click.y < a.y ? 1 : -1;
      const y = a.y + direction * offset;
      next.splice(nearest + 1, 0,
        { x, y: a.y },
        { x, y },
        { x: b.x, y });
    } else {
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      const inset = Math.min(12, (hi - lo) / 2);
      const y = Math.max(lo + inset, Math.min(hi - inset, click.y));
      const direction = click.x < a.x ? 1 : -1;
      const x = a.x + direction * offset;
      next.splice(nearest + 1, 0,
        { x: a.x, y },
        { x, y },
        { x, y: b.y });
    }
    return isOrthogonalRoute(next) ? next : null;
  }

  function renameVariable(document, oldName, newName) {
    const out = normalizeDocument(document);
    Object.values(out.diagrams).forEach((meta) => {
      meta.inputOrder = meta.inputOrder.map((name) => name === oldName ? newName : name);
      meta.outputOrder = meta.outputOrder.map((name) => name === oldName ? newName : name);
      meta.inputSlots = meta.inputSlots.map((name) => name === oldName ? newName : name);
      meta.outputSlots = meta.outputSlots.map((name) => name === oldName ? newName : name);
      const renamed = {};
      Object.keys(meta.wires).forEach((key) => {
        let next = key;
        if (next.startsWith(`@input.${oldName}->`)) next = `@input.${newName}->` + next.slice(`@input.${oldName}->`.length);
        if (next.endsWith(`->@output.${oldName}`)) next = next.slice(0, -oldName.length) + newName;
        renamed[next] = meta.wires[key];
      });
      meta.wires = renamed;
    });
    return out;
  }

  return { FORMAT, VERSION, DEFAULT_VARIABLE_SLOTS, CALL_KEY_SEP, diagramCallKeys, edgeKey, emptyDiagram, normalizeDiagram, normalizeDocument, parse, serialize, syncWithAst, renameBlock, renameVariable, arrangeVariableSlots, moveVariableSlot, orthogonalizeRoute, isOrthogonalRoute, segmentMovementRange, moveOrthogonalSegment, insertOrthogonalBend };
});
