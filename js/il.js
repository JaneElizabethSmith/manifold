/*
 * Readable IL: parser and printer for declarations, LD, FBD, SFC and named ST regions.
 *
 *   IL text  ->  parse()  ->  AST  ->  print()  ->  IL text
 *
 * print(parse(text)) gives the canonical form of the text. Parsing the
 * canonical form again gives the same AST. See specification/AST.md for the node types.
 *
 * Works in node (require) and in a browser (<script>, global "IL").
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class ParseError extends Error {
    constructor(message, line, col) {
      super('line ' + line + ':' + col + ': ' + message);
      this.name = 'ParseError';
      this.line = line;
      this.col = col;
    }
  }

  const VAR_KINDS = [
    'VAR',
    'VAR_INPUT',
    'VAR_OUTPUT',
    'VAR_IN_OUT',
    'VAR_GLOBAL',
    'VAR_EXTERNAL',
    'VAR_CONST',
  ];
  // IEC 61131-3 ladder contacts: normally open, normally closed, positive and
  // negative transition-sensing.
  const CONTACTS = ['XIC', 'XIO', 'XIP', 'XIN'];
  const EDGES = ['RISING', 'FALLING'];
  // IEC 61131-3 ladder coils: normal, negated, set (latch), reset (unlatch),
  // positive and negative transition-sensing.
  const COILS = ['OTE', 'OTD', 'OTL', 'OTU', 'OTP', 'OTN'];
  const TIMERS = ['TON', 'TOF', 'TP', 'RTO', 'TONR', 'TOFR', 'RTOR'];
  const COUNTERS = ['CTU', 'CTD', 'CTUD'];
  const TRIGGERS = ['R_TRIG', 'F_TRIG'];
  const BISTABLES = ['SR', 'RS'];
  const MATH = ['ADD', 'SUB', 'MUL', 'DIV'];
  const COMPARE = ['EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ'];
  // Words that open or close a block; a chart cannot be named after one of them.
  const CHART_RESERVED = ['INITIAL', 'STEP', 'END_STEP', 'TRANSITION', 'CHART', 'END_CHART'];
  const JOIN_OPS = ['OR', 'ADD', 'SUB', 'MUL', 'DIV'];
  // POU wrappers: a source file can name its enclosing program, function block or function.
  const POU_KINDS = ['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'];
  const POU_END = {
    PROGRAM: 'END_PROGRAM',
    FUNCTION_BLOCK: 'END_FUNCTION_BLOCK',
    FUNCTION: 'END_FUNCTION',
  };

  // IEC 61499 holon blocks (.hd files). Event types pair the standard's event pins:
  //   manage  = INIT / INITO     call = REQ / CNF     respond = IND / RSP
  // (IND is an output and RSP an input of a service block, as in the standard.)
  const EVENT_TYPES = ['manage', 'call', 'respond'];
  const HOLON_KINDS = { BASIC: 'BasicBlock', COMPOSITE: 'CompositeBlock', SERVICE: 'ServiceBlock' };
  // Data types that cannot be instantiated in a COMPOSITE: it only holds block instances.
  const SIMPLE_TYPES = [
    'bool', 'sint', 'int', 'dint', 'lint', 'usint', 'uint', 'udint', 'ulint',
    'byte', 'word', 'dword', 'lword', 'real', 'lreal', 'time', 'string', 'wstring',
  ];

  // Action qualifiers. `abbr` is the IEC 61131-3 letter code shown in the
  // graphical editor; `timed` qualifiers need a duration such as T#5s.
  const QUALIFIERS = [
    { qual: 'NOW', abbr: 'N', timed: false, name: 'Active (non-stored)' },
    { qual: 'SET', abbr: 'S', timed: false, name: 'Set (latched)' },
    { qual: 'RST', abbr: 'R', timed: false, name: 'Reset' },
    { qual: 'PUL', abbr: 'P', timed: false, name: 'Pulse' },
    { qual: 'LIM', abbr: 'L', timed: true, name: 'Time-limited' },
    { qual: 'DEL', abbr: 'D', timed: true, name: 'Time-delayed' },
    { qual: 'STO DEL', abbr: 'SD', timed: true, name: 'Stored and time delayed' },
    { qual: 'DEL STO', abbr: 'DS', timed: true, name: 'Time-delayed and stored' },
    { qual: 'STO LIM', abbr: 'SL', timed: true, name: 'Stored and time limited' },
    { qual: 'PUL RIS', abbr: 'P1', timed: false, name: 'Rising-edge pulse' },
    { qual: 'PUL FAL', abbr: 'P0', timed: false, name: 'Falling-edge pulse' },
  ];
  const QUAL_NAMES = QUALIFIERS.map((q) => q.qual);

  // ---------------------------------------------------------------- tokens
  // Line comments retain their established leading/trailing fields. Block
  // comments are carried as structured trivia on the next token, then moved
  // into the AST by the parser. They are always printed on their own lines.

  const RE_TIME = /T#(?:\d+(?:ms|s|m|h|d))+/y;
  const RE_IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;
  const RE_NUM = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const RE_ADDR = /%[IQMiqm](?:[XBWDLxbwdl]?\d+(?:\.\d+)*|\*)/y;

  function tokenize(src) {
    const toks = [];
    let i = 0;
    let line = 1;
    let lineStart = 0;
    let pending = [];
    let pendingRanges = [];
    let last = null;
    // Blank-line tracking. `blankSeen` is set when a whitespace-only line is passed while no
    // comment is waiting for its token; `leadBlank` remembers that state at the moment the
    // first leading comment arrived. A token's `blankBefore` says whether a blank line
    // separated it (or its first leading comment) from whatever came before.
    let lineHasContent = false;
    let blankSeen = false;
    let leadBlank = false;

    function push(type, text, col) {
      const t = {
        type,
        text,
        line,
        col,
        start: i,
        end: i + text.length,
        index: toks.length,
        leading: pending,
        trailing: null,
        blankBefore: pending.length ? leadBlank : blankSeen,
      };
      Object.defineProperty(t, 'leadingRanges', { value: pendingRanges });
      Object.defineProperty(t, 'trailingRange', { value: null, writable: true });
      pending = [];
      pendingRanges = [];
      blankSeen = false;
      leadBlank = false;
      lineHasContent = true;
      toks.push(t);
      last = t;
    }
    function match(re) {
      re.lastIndex = i;
      const m = re.exec(src);
      return m ? m[0] : null;
    }

    while (i < src.length) {
      const c = src[i];
      if (c === '\n') {
        if (!lineHasContent && pending.length === 0) blankSeen = true;
        lineHasContent = false;
        line++;
        i++;
        lineStart = i;
        continue;
      }
      if (c === ' ' || c === '\t' || c === '\r') {
        i++;
        continue;
      }
      const col = i - lineStart + 1;

      if (c === '/' && src[i + 1] === '/') {
        let j = i + 2;
        while (j < src.length && src[j] !== '\n') j++;
        // Preserve every character after the comment delimiter: spaces and tabs are
        // meaningful when comments contain aligned notes or tables.
        const text = src.slice(i + 2, j).replace(/\r$/, '');
        const range = { startLine: line, endLine: line };
        if (last && last.line === line) {
          last.trailing = text;
          last.trailingRange = range;
        } else {
          if (pending.length === 0) {
            leadBlank = blankSeen;
            blankSeen = false;
          }
          pending.push(text);
          pendingRanges.push(range);
        }
        lineHasContent = true;
        i = j;
        continue;
      }
      // IEC block comments are non-nesting. Preserve their exact spelling
      // and attach them to the next token so the parser can place them in the AST.
      if (c === '(' && src[i + 1] === '*') {
        const start = i;
        let j = i + 2;
        let close = -1;
        while (j < src.length) {
          if (src.startsWith('(*', j)) {
            const beforeNested = src.slice(start, j);
            const nestedLineOffset = (beforeNested.match(/\n/g) || []).length;
            const nestedLine = line + nestedLineOffset;
            const lastNewline = beforeNested.lastIndexOf('\n');
            const nestedCol = lastNewline < 0 ? col + (j - start) : j - start - lastNewline;
            throw new ParseError('nested block comments are not supported', nestedLine, nestedCol);
          }
          if (src.startsWith('*)', j)) {
            close = j + 2;
            break;
          }
          j++;
        }
        if (close < 0) throw new ParseError('unterminated block comment', line, col);
        const startLine = line;
        if (pending.length === 0) {
          leadBlank = blankSeen;
          blankSeen = false;
        }
        const comment = { kind: 'block', text: src.slice(start, close) };
        Object.defineProperty(comment, '_sourceRange', {
          value: { startLine, endLine: startLine + (comment.text.match(/\n/g) || []).length },
          enumerable: false,
        });
        pending.push(comment);
        pendingRanges.push(comment._sourceRange);
        lineHasContent = true;
        while (i < close) {
          if (src[i] === '\n') {
            line++;
            lineStart = i + 1;
          }
          i++;
        }
        continue;
      }

      let m;
      if ((m = match(RE_ADDR))) {
        push('addr', m, col);
        i += m.length;
        continue;
      }
      if ((m = match(RE_TIME))) {
        push('time', m, col);
        i += m.length;
        continue;
      }
      if (c === "'" || c === '"') {
        const quote = c;
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === quote) {
            // Keep the editor's earlier doubled-quote spelling, but do not
            // mistake the empty literal ('') for an escaped quote. IEC's
            // portable escape spelling ($' or $") is handled below too.
            if (src[j + 1] === quote && hasStringClose(src, j + 2, quote)) {
              j += 2;
              continue;
            }
            j++;
            break;
          }
          if (src[j] === '$') {
            const escape = src[j + 1];
            if (escape === undefined)
              throw new ParseError('unfinished string escape', line, col + j - i);
            if (escape === '$' || escape === "'" || escape === '"' || /[lLnNpPrRtT]/.test(escape)) {
              j += 2;
              continue;
            }
            // IEC character codes use two hex digits in STRING and four in
            // WSTRING. Their quote delimiters therefore determine the width.
            if (/[0-9a-fA-F]/.test(escape)) {
              const digitsLength = quote === "'" ? 2 : 4;
              const digits = src.slice(j + 1, j + 1 + digitsLength);
              if (digits.length !== digitsLength || !/^[0-9a-fA-F]+$/.test(digits))
                throw new ParseError('invalid hexadecimal string escape', line, col + j - i);
              j += 1 + digitsLength;
              continue;
            }
            throw new ParseError('invalid string escape', line, col + j - i);
          }
          if (src[j] === '\n')
            throw new ParseError('unterminated string literal', line, col);
          j++;
        }
        if (j > src.length || src[j - 1] !== quote)
          throw new ParseError('unterminated string literal', line, col);
        const text = src.slice(i, j);
        push('string', text, col);
        i = j;
        continue;
      }
      if ((m = match(RE_IDENT))) {
        push('ident', m, col);
        i += m.length;
        continue;
      }
      if ((m = match(RE_NUM))) {
        push('num', m, col);
        i += m.length;
        continue;
      }
      if (
        src.startsWith(':=', i) ||
        src.startsWith('=>', i) ||
        src.startsWith('..', i) ||
        src.startsWith('<>', i) ||
        src.startsWith('>=', i) ||
        src.startsWith('<=', i) ||
        src.startsWith('**', i)
      ) {
        push('sym', src.slice(i, i + 2), col);
        i += 2;
        continue;
      }
      // The additional punctuation is used by expressions in raw ST LOOP bodies.
      // It is tokenised here so the outer parser can still find END_LOOP reliably.
      if (',;:()[].<>=+-*/^%&|!#{}'.indexOf(c) >= 0) {
        push('sym', c, col);
        i++;
        continue;
      }
      throw new ParseError("unexpected character '" + c + "'", line, col);
    }
    push('eof', '', i - lineStart + 1);
    return toks;
  }

  // A quote doubled inside a string is treated as an escaped delimiter only
  // when another, unescaped closing delimiter follows it. This preserves the
  // useful `''` and `""` empty-string literals.
  function hasStringClose(src, from, quote) {
    for (let j = from; j < src.length; j++) {
      if (src[j] === '$') {
        j++;
        continue;
      }
      if (src[j] === quote) {
        if (src[j + 1] === quote) {
          j++;
          continue;
        }
        return true;
      }
      if (src[j] === '\n') return false;
    }
    return false;
  }

  // ---------------------------------------------------------------- parser

  function parse(src) {
    const toks = tokenize(src);
    let p = 0;

    const peek = () => toks[Math.min(p, toks.length - 1)];
    const isKw = (t, kw) => t.type === 'ident' && t.text === kw;
    const isSym = (t, s) => t.type === 'sym' && t.text === s;
    const fail = (msg, t) => {
      throw new ParseError(msg, (t || peek()).line, (t || peek()).col);
    };
    const describe = (t) => (t.type === 'eof' ? 'end of file' : "'" + t.text + "'");

    function next() {
      const t = peek();
      if (t.type !== 'eof') p++;
      return t;
    }
    function expectSym(s) {
      const t = peek();
      if (!isSym(t, s)) fail("expected '" + s + "' but found " + describe(t));
      return next();
    }
    function expectKw(kw) {
      const t = peek();
      if (!isKw(t, kw)) fail('expected ' + kw + ' but found ' + describe(t));
      return next();
    }
    function expectIdent(what) {
      const t = peek();
      if (t.type !== 'ident') fail('expected ' + (what || 'a name') + ' but found ' + describe(t));
      return next();
    }

    // Block comments are stored as structured entries in the same comment
    // lists as line comments. A comment inside an instruction is moved before
    // that instruction when printed, keeping it visible and attached to it.
    let claimedBlockComments = new WeakSet();
    function takeBlockComments(fromIndex, toIndex) {
      const comments = [];
      for (let i = fromIndex; i < toIndex; i++) {
        const token = toks[i];
        if (!token) continue;
        token.leading.forEach((comment) => {
          if (comment && typeof comment === 'object' && comment.kind === 'block' &&
              !claimedBlockComments.has(comment)) {
            claimedBlockComments.add(comment);
            comments.push(comment);
          }
        });
      }
      return comments;
    }
    function markComments(comments) {
      (comments || []).forEach((comment) => {
        if (comment && typeof comment === 'object' && comment.kind === 'block')
          claimedBlockComments.add(comment);
      });
    }
    const commentRange = (comment) =>
      comment && typeof comment === 'object' && comment._sourceRange ? comment._sourceRange : null;
    const leadingRangesOf = (token) =>
      (token.leading || []).map((comment, index) =>
        (token.leadingRanges && token.leadingRanges[index]) || commentRange(comment),
      );
    function saveCommentRanges(node, slot, ranges) {
      if (!ranges.some(Boolean)) return;
      if (!node._commentRanges) {
        Object.defineProperty(node, '_commentRanges', {
          value: {},
          configurable: true,
        });
      }
      node._commentRanges[slot] = ranges;
    }
    function trailingRangeOf(startTok, trailing) {
      if (trailing === null || trailing === undefined) return null;
      for (let i = Math.min(p - 1, toks.length - 1); i >= startTok.index; i--) {
        const token = toks[i];
        if (token.trailing === trailing && token.trailingRange) return token.trailingRange;
      }
      return null;
    }

    // Adds the comment fields and their source positions only when they are present.
    function meta(node, startTok, trailing, throughIndex) {
      node.line = startTok.line;
      const leading = (startTok.leading || []).slice();
      const leadingRanges = leadingRangesOf(startTok);
      markComments(leading);
      const interior = takeBlockComments(startTok.index + 1, throughIndex === undefined ? p : throughIndex);
      if (interior.length) {
        leading.push(...interior);
        leadingRanges.push(...interior.map(commentRange));
      }
      if (leading.length) {
        node.leading = leading;
        saveCommentRanges(node, 'leading', leadingRanges);
      }
      if (trailing !== null && trailing !== undefined) {
        node.trailing = trailing;
        const range = trailingRangeOf(startTok, trailing);
        if (range) saveCommentRanges(node, 'trailing', [range]);
      }
      return node;
    }
    function withEnd(node, tok) {
      node.endLine = tok.line;
      return node;
    }
    function closeBlock(node, endKw) {
      const endTok = expectKw(endKw);
      const dangling = (endTok.leading || []).slice();
      const danglingRanges = leadingRangesOf(endTok);
      markComments(dangling);
      const semi = expectSym(';');
      const interior = takeBlockComments(endTok.index + 1, p);
      dangling.push(...interior);
      danglingRanges.push(...interior.map(commentRange));
      if (dangling.length) {
        node.dangling = dangling;
        saveCommentRanges(node, 'dangling', danglingRanges);
      }
      if (semi.trailing !== null) node.endTrailing = semi.trailing;
      node.endLine = semi.line;
    }

    // operand = literal | name { "." name | "[" operand { "," operand } "]" }
    function parseOperand() {
      const t = peek();
      if (t.type === 'num' || t.type === 'time' || t.type === 'string') {
        next();
        return t.text;
      }
      if (t.type !== 'ident') fail('expected a variable or a value but found ' + describe(t));
      let text = next().text;
      // IEC enumerated literals may be qualified by their type name, e.g.
      // motor_state#Running. T# time literals are already a single token.
      if (isSym(peek(), '#')) {
        next();
        text += '#' + expectIdent('an enumeration value after "#"').text;
      }
      for (;;) {
        if (isSym(peek(), '.')) {
          next();
          text += '.' + expectIdent('a name after "."').text;
        } else if (isSym(peek(), '[')) {
          next();
          const indices = [parseOperand()];
          while (isSym(peek(), ',')) {
            next();
            indices.push(parseOperand());
          }
          text += '[' + indices.join(', ') + ']';
          expectSym(']');
        } else break;
      }
      return text;
    }

    // A declaration initializer is a scalar literal, an array aggregate, or
    // a named STRUCT aggregate. Keep its canonical text in the AST, just like
    // other operands. Nested aggregates support arrays of structs and nested
    // structs; dimension counts and member/type compatibility are semantic.
    function parseInitializer() {
      if (isSym(peek(), '[')) {
        const open = next();
        const values = [];
        if (isSym(peek(), ']')) fail('an array initial value cannot be empty', open);
        values.push(parseInitializer());
        while (isSym(peek(), ',')) {
          next();
          values.push(parseInitializer());
        }
        expectSym(']');
        return '[' + values.join(', ') + ']';
      }
      if (isSym(peek(), '(')) {
        const open = next();
        const values = [];
        if (isSym(peek(), ')')) fail('a structure initial value cannot be empty', open);
        for (;;) {
          const name = expectIdent('a structure member name').text;
          expectSym(':=');
          values.push(name + ' := ' + parseInitializer());
          if (!isSym(peek(), ',')) break;
          next();
        }
        expectSym(')');
        return '(' + values.join(', ') + ')';
      }
      const t = peek();
      if (t.type === 'num' || t.type === 'time' || t.type === 'string') return next().text;
      if (t.type === 'ident') {
        let value = next().text;
        if (isSym(peek(), '#')) {
          next();
          value += '#' + expectIdent('an enumeration value after "#"').text;
        }
        return value;
      }
      fail('expected a literal or an array initial value but found ' + describe(t));
    }

    // FBD and ladder function-block calls can wire output pins to variables inside the call:
    // `limit1(in := x, out => total)`. The pins read with `=>` are returned separately
    // from the input arguments.
    function parseArgs(allowOutputs) {
      expectSym('(');
      const args = [];
      const outputs = [];
      if (!isSym(peek(), ')')) {
        for (;;) {
          const name = expectIdent('a pin name').text;
          if (allowOutputs && isSym(peek(), '=>')) {
            next();
            outputs.push({ name, target: parseOperand() });
          } else {
            if (allowOutputs && !isSym(peek(), ':='))
              fail("expected ':=' (input) or '=>' (output) after the pin name but found " + describe(peek()));
            expectSym(':=');
            args.push({ name, value: parseOperand() });
          }
          if (isSym(peek(), ',')) next();
          else break;
        }
      }
      const close = expectSym(')');
      return { args, outputs, close };
    }

    // ---- declarations
    function parseTypeRef() {
      let text = '';
      for (;;) {
        const t = peek();
        if (t.type === 'eof') fail('unfinished declaration');
        if (isSym(t, ':=') || isSym(t, ';')) break;
        next();
        if (t.text.toLowerCase() === 'of') text += ' of ';
        else if (t.text === ',') text += ', ';
        else text += t.text;
      }
      if (!text) fail('expected a type');
      return text;
    }

    function parseVarDecl() {
      const nameTok = expectIdent('a variable name');
      let address = null;
      if (isKw(peek(), 'AT')) {
        next();
        if (peek().type !== 'addr')
          fail('expected an address like %IX0.0 after AT but found ' + describe(peek()));
        address = next().text;
      }
      expectSym(':');
      const typeRef = parseTypeRef();
      let init = null;
      if (isSym(peek(), ':=')) {
        next();
        init = parseInitializer();
      }
      const semi = expectSym(';');
      const node = { type: 'VarDecl', name: nameTok.text, address, typeRef, init };
      return withEnd(meta(node, nameTok, semi.trailing), semi);
    }

    function parseVarBlock() {
      const kwTok = next();
      let last = kwTok;
      let retain = false;
      let persistent = false;
      if (isKw(peek(), 'RETAIN')) {
        last = next();
        retain = true;
      } else if (isKw(peek(), 'PERSISTENT')) {
        last = next();
        persistent = true;
      }
      const node = meta(
        { type: 'VarBlock', kind: kwTok.text, retain, persistent, vars: [] },
        kwTok,
        last.trailing,
      );
      while (!isKw(peek(), 'END_VAR')) {
        if (peek().type === 'eof') fail('missing END_VAR');
        node.vars.push(parseVarDecl());
      }
      closeBlock(node, 'END_VAR');
      return node;
    }

    function finishTypeDecl(node) {
      const endType = expectKw('END_TYPE');
      if (endType.leading.length) {
        node.typeDangling = (node.typeDangling || []).concat(endType.leading);
        markComments(endType.leading);
      }
      const semi = expectSym(';');
      if (semi.trailing !== null) node.endTrailing = semi.trailing;
      node.endLine = semi.line;
      return node;
    }

    // A named STRUCT is a type declaration whose members use the same
    // VarDecl representation as ordinary variable blocks.
    function parseStructType() {
      const typeTok = expectKw('TYPE');
      const nameTok = expectIdent('a structure type name');
      expectSym(':');
      const structTok = expectKw('STRUCT');
      const node = meta(
        { type: 'StructType', name: nameTok.text, vars: [] },
        typeTok,
        structTok.trailing,
      );
      while (!isKw(peek(), 'END_STRUCT')) {
        if (peek().type === 'eof') fail('missing END_STRUCT');
        node.vars.push(parseVarDecl());
      }
      closeBlock(node, 'END_STRUCT');
      // Keep the two closing lines distinct: END_STRUCT; END_TYPE;.
      if (node.endTrailing !== undefined) node.structEndTrailing = node.endTrailing;
      delete node.endTrailing;
      return finishTypeDecl(node);
    }

    // Enumerations use the IEC form `TYPE state_t : (Stopped, Running);
    // END_TYPE;`. Explicit numeric assignments on enum elements are not
    // interpreted yet; values are kept as their declared names.
    function parseEnumType() {
      const typeTok = expectKw('TYPE');
      const nameTok = expectIdent('an enumeration type name');
      expectSym(':');
      const open = expectSym('(');
      const values = [];
      const enumValueLines = [];
      if (isSym(peek(), ')')) fail('an enumeration must declare at least one value', open);
      const firstValue = expectIdent('an enumeration value');
      values.push(firstValue.text);
      enumValueLines.push(firstValue.line);
      while (isSym(peek(), ',')) {
        next();
        const value = expectIdent('an enumeration value');
        values.push(value.text);
        enumValueLines.push(value.line);
      }
      const close = expectSym(')');
      // An optional default value: TYPE e : (a, b) := a;
      let init = null;
      if (isSym(peek(), ':=')) {
        next();
        const initTok = expectIdent('an enumeration value after ":="');
        init = initTok.text;
        if (values.indexOf(init) < 0)
          fail(init + ' is not a value of the enumeration ' + nameTok.text, initTok);
      }
      const semi = expectSym(';');
      const node = meta(
        { type: 'EnumType', name: nameTok.text, values, init, enumValueLines, enumDefaultLine: close.line },
        typeTok,
        semi.trailing !== null ? semi.trailing : nameTok.trailing,
      );
      return finishTypeDecl(node);
    }

    // Subrange, array and alias types: `TYPE name : <type> [:= default]; END_TYPE;`
    //   subrange  TYPE sr_percent : int (0..100) := 50;
    //   array     TYPE a_temps : array[1..10] of real;
    //   alias     TYPE my_counter : uint;
    // The node keeps the type as text (`typeRef`) plus its default, like a variable declaration.
    // Whether the default fits the type, or the bounds are ordered, is not checked here.
    function parseDerivedType() {
      const typeTok = expectKw('TYPE');
      const nameTok = expectIdent('a type name');
      expectSym(':');
      let kind;
      let typeRef;
      let low = null;
      let high = null;
      if (peek().type === 'ident' && toks[p + 1] && isSym(toks[p + 1], '(')) {
        kind = 'subrange';
        const base = next().text;
        next(); // (
        const lowTok = peek();
        if (lowTok.type !== 'num') fail('expected the lower bound of the subrange but found ' + describe(lowTok));
        low = next().text;
        expectSym('..');
        const highTok = peek();
        if (highTok.type !== 'num') fail('expected the upper bound of the subrange but found ' + describe(highTok));
        high = next().text;
        expectSym(')');
        typeRef = base + ' (' + low + '..' + high + ')';
      } else {
        typeRef = parseTypeRef();
        kind = /^array\b/i.test(typeRef) ? 'array' : 'alias';
      }
      let init = null;
      if (isSym(peek(), ':=')) {
        next();
        init = parseInitializer();
      }
      const semi = expectSym(';');
      const node = meta(
        { type: 'DerivedType', name: nameTok.text, kind, typeRef, init },
        typeTok,
        semi.trailing !== null ? semi.trailing : nameTok.trailing,
      );
      return finishTypeDecl(node);
    }

    function parseTypeDecl() {
      const lookahead = toks[p + 3]; // TYPE name : <kind>
      if (lookahead && isKw(lookahead, 'STRUCT')) return parseStructType();
      if (lookahead && isSym(lookahead, '(')) return parseEnumType();
      return parseDerivedType();
    }

    // Function-block declarations describe the interface only. Executable
    // behaviour continues to be represented by calls in LD/FBD/SFC/ST.
    function parseFunctionBlockDecl() {
      const fbTok = expectKw('FUNCTION_BLOCK');
      const nameTok = expectIdent('a function-block type name');
      const node = meta(
        { type: 'FunctionBlockDecl', name: nameTok.text, blocks: [] },
        fbTok,
        nameTok.trailing,
      );
      while (!isKw(peek(), 'END_FUNCTION_BLOCK')) {
        if (peek().type === 'eof') fail('missing END_FUNCTION_BLOCK');
        if (peek().type !== 'ident' || VAR_KINDS.indexOf(peek().text) < 0)
          fail('expected a VAR block or END_FUNCTION_BLOCK but found ' + describe(peek()));
        node.blocks.push(parseVarBlock());
      }
      closeBlock(node, 'END_FUNCTION_BLOCK');
      return node;
    }

    // ---- ladder
    function parseSimple(type) {
      const opTok = next();
      const operand = parseOperand();
      const semi = expectSym(';');
      return withEnd(meta({ type, op: opTok.text, operand }, opTok, semi.trailing), semi);
    }

    function parseCall(type) {
      const opTok = next();
      const instance = expectIdent('an instance name').text;
      // Ladder function-block calls may bind named input pins with := and assign
      // output pins to variables with =>, just like calls in an FBD diagram.
      const { args, outputs } = parseArgs(true);
      const semi = expectSym(';');
      return withEnd(
        meta({ type, op: opTok.text, instance, args, outputs }, opTok, semi.trailing),
        semi,
      );
    }

    function parseBranch() {
      const bt = next();
      const node = meta({ type: 'Branch', body: [] }, bt, bt.trailing);
      node.body = parseBody('END_BRANCH');
      closeBlock(node, 'END_BRANCH');
      return node;
    }

    function parseBranchGroup() {
      const first = peek();
      const branches = [];
      while (isKw(peek(), 'BRANCH')) branches.push(parseBranch());
      const node = { type: 'BranchGroup', line: first.line, branches, join: null };
      node.endLine = branches[branches.length - 1].endLine;
      if (isKw(peek(), 'JOIN')) {
        const jt = next();
        const opTok = expectIdent('OR, ADD, SUB, MUL or DIV');
        if (JOIN_OPS.indexOf(opTok.text) < 0)
          fail('JOIN needs one of ' + JOIN_OPS.join(', '), opTok);
        const semi = expectSym(';');
        // Keep the JOIN keyword's own source line: the graphical editor treats it as
        // an independently selectable/deletable element, not as part of the branch frame.
        node.join = { op: opTok.text, line: jt.line };
        node.endLine = semi.line;
        if (jt.leading.length) {
          node.join.leading = jt.leading.slice();
          markComments(node.join.leading);
        }
        const joinComments = takeBlockComments(jt.index + 1, p);
        if (joinComments.length) node.join.leading = (node.join.leading || []).concat(joinComments);
        if (semi.trailing !== null) node.join.trailing = semi.trailing;
      }
      return node;
    }

    function parseElement() {
      const t = peek();
      if (t.type !== 'ident') fail('expected an instruction but found ' + describe(t));
      const w = t.text;

      if (CONTACTS.indexOf(w) >= 0) return parseSimple('Contact');
      if (w === 'NOT') {
        // NOT has no operand: it inverts the rung value, drawn as --| NOT |--
        const t = next();
        const semi = expectSym(';');
        return withEnd(meta({ type: 'Not', op: 'NOT' }, t, semi.trailing), semi);
      }
      if (w === 'NMI') return parseSimple('NumberIn');
      if (w === 'NMO') return parseSimple('NumberOut');
      if (EDGES.indexOf(w) >= 0) return parseSimple('Edge');
      if (COILS.indexOf(w) >= 0) return parseSimple('Coil');
      if (MATH.indexOf(w) >= 0) return parseSimple('Math');
      if (COMPARE.indexOf(w) >= 0) return parseSimple('Compare');
      if (w === 'RES') return parseSimple('Reset');
      if (w === 'MOV') return parseSimple('Move');
      if (TIMERS.indexOf(w) >= 0) return parseCall('Timer');
      if (COUNTERS.indexOf(w) >= 0) return parseCall('Counter');
      if (TRIGGERS.indexOf(w) >= 0) return parseCall('Trigger');
      if (BISTABLES.indexOf(w) >= 0) return parseCall('Bistable');
      if (w === 'SEL') return parseCall('Select');
      if (w === 'BRANCH') return parseBranchGroup();
      if (w === 'JOIN') fail('JOIN must follow a BRANCH block');

      if (w === 'SPLIT') {
        const st = next();
        const node = meta({ type: 'Split', body: [] }, st, st.trailing);
        node.body = parseBody('END_SPLIT');
        closeBlock(node, 'END_SPLIT');
        return node;
      }
      if (w === 'SCOPE') {
        const st = next();
        const instance = parseOperand();
        const pin = expectIdent('a pin name');
        const node = meta({ type: 'Scope', instance, pin: pin.text, body: [] }, st, pin.trailing);
        node.body = parseBody('END_SCOPE');
        closeBlock(node, 'END_SCOPE');
        return node;
      }

      // A user-defined function or function block is called by its instance name.
      // Its declared type supplies the named pins; the ladder renderer adds the
      // default boolean `in` pin used by the rung wire.
      if (w === 'FUN') {
        const funTok = next();
        const instance = expectIdent('a function instance name').text;
        const { args, outputs } = parseArgs(true);
        const semi = expectSym(';');
        return withEnd(meta({ type: 'FunCall', instance, args, outputs }, funTok, semi.trailing), semi);
      }

      // a plain function block call: name(pin := value, ...);
      const nameTok = next();
      if (!isSym(peek(), '(')) fail("unknown instruction '" + w + "'", nameTok);
      const { args, outputs } = parseArgs(true);
      const semi = expectSym(';');
      return withEnd(meta({ type: 'FbCall', name: w, args, outputs }, nameTok, semi.trailing), semi);
    }

    function parseBody(endKw) {
      const body = [];
      let scopeOwner = null;
      while (!isKw(peek(), endKw)) {
        if (peek().type === 'eof') fail('missing ' + endKw);
        const node = parseElement();
        if (node.type === 'Scope') {
          if (!scopeOwner)
            fail('SCOPE must follow its function or function block call', {
              line: node.line,
              col: 1,
            });
          if (node.instance !== scopeOwner)
            fail('SCOPE for ' + node.instance + ' must follow FUN or block call ' + scopeOwner, {
              line: node.line,
              col: 1,
            });
        } else if (
          node.type === 'FunCall' ||
          node.type === 'Timer' ||
          node.type === 'Counter' ||
          node.type === 'Trigger' ||
          node.type === 'Bistable' ||
          node.type === 'Select'
        ) {
          scopeOwner = node.instance;
        } else if (node.type === 'FbCall') {
          scopeOwner = node.name;
        } else {
          scopeOwner = null;
        }
        body.push(node);
      }
      return body;
    }

    function parseRung() {
      const rt = next();
      const nameTok = expectIdent('a rung name');
      const node = meta({ type: 'Rung', name: nameTok.text, body: [] }, rt, nameTok.trailing);
      node.body = parseBody('END_RUNG');
      closeBlock(node, 'END_RUNG');
      return node;
    }

    // ---- function block diagram
    function parseFbdStatement() {
      const t = peek();
      if (t.type !== 'ident') fail('expected a block call but found ' + describe(t));
      if (!(toks[p + 1] && isSym(toks[p + 1], '(')))
        fail(
          "a diagram holds only block calls. Write an output into a variable inside the call of its block: block(pin => variable)",
          toks[p + 1] && toks[p + 1].type !== 'eof' ? toks[p + 1] : t,
        );
      next();
      const { args, outputs } = parseArgs(true);
      const semi = expectSym(';');
      return withEnd(meta({ type: 'FbCall', name: t.text, args, outputs }, t, semi.trailing), semi);
    }

    function parseDiagram() {
      const dt = next();
      const nameTok = expectIdent('a diagram name');
      const node = meta({ type: 'Diagram', name: nameTok.text, body: [] }, dt, nameTok.trailing);
      while (!isKw(peek(), 'END_DIAGRAM')) {
        if (peek().type === 'eof') fail('missing END_DIAGRAM');
        node.body.push(parseFbdStatement());
      }
      closeBlock(node, 'END_DIAGRAM');
      return node;
    }

    // ---- structured text
    // ST remains plain text inside a named LOOP. Keeping the source verbatim means
    // expressions and control-flow statements are not restricted to the FBD grammar.
    function parseLoop() {
      const loopTok = next();
      const nameTok = expectIdent('a loop name');
      const bodyStart = nameTok.end;
      const headerEnd = p;
      while (!isKw(peek(), 'END_LOOP')) {
        if (peek().type === 'eof') fail('missing END_LOOP');
        next();
      }
      const endTok = next();
      let body = src.slice(bodyStart, endTok.start).replace(/\r\n?/g, '\n');
      // Inside a POU wrapper the whole loop is indented one level more. Store the
      // body relative to the LOOP line's own indentation so the printer can add
      // the wrapper indentation exactly once when the wrapper is shown.
      const lineStart = src.lastIndexOf('\n', loopTok.start - 1) + 1;
      const linePrefix = src.slice(lineStart, loopTok.start);
      const baseIndent = /^[ \t]*$/.test(linePrefix) ? linePrefix : '';
      if (baseIndent) {
        const lines = body.split('\n');
        for (let i = 1; i < lines.length; i++) {
          if (lines[i].startsWith(baseIndent)) lines[i] = lines[i].slice(baseIndent.length);
        }
        body = lines.join('\n');
      }
      const semi = expectSym(';');
      const node = meta({ type: 'Loop', name: nameTok.text, source: body }, loopTok, null, headerEnd);
      if (semi.trailing !== null) node.endTrailing = semi.trailing;
      node.endLine = semi.line;
      return node;
    }

    // ---- sequential function chart
    function parseAction() {
      const at = next();
      const hint = 'a qualifier (' + QUAL_NAMES.join(', ') + ')';
      const q = expectIdent(hint);
      // Qualifiers can be two words: STO DEL, DEL STO, STO LIM, PUL RIS, PUL FAL.
      let qual = q.text;
      let lastQ = q;
      const follows = { STO: ['DEL', 'LIM'], DEL: ['STO'], PUL: ['RIS', 'FAL'] }[q.text];
      if (follows && peek().type === 'ident' && follows.indexOf(peek().text) >= 0) {
        lastQ = next();
        qual += ' ' + lastQ.text;
      }
      const def = QUALIFIERS.filter((x) => x.qual === qual)[0];
      if (!def) fail('unknown qualifier ' + qual + ' (use ' + QUAL_NAMES.join(', ') + ')', q);
      let time = null;
      let last = lastQ;
      if (def.timed) {
        if (peek().type !== 'time')
          fail(qual + ' needs a duration like T#5s but found ' + describe(peek()));
        last = next();
        time = last.text;
      }
      const node = meta({ type: 'Action', qual, time, targets: [] }, at, last.trailing);
      while (!isKw(peek(), 'END_ACTION')) {
        if (peek().type === 'eof') fail('missing END_ACTION');
        if (isKw(peek(), 'SCOPE')) {
          // A SCOPE binds the pin of a function block instance while the action is on.
          if (!node.scopes) node.scopes = [];
          node.scopes.push(parseSfcScope());
          continue;
        }
        if (!isKw(peek(), 'FOR'))
          fail('expected FOR, SCOPE or END_ACTION but found ' + describe(peek()));
        parseForLine(node);
      }
      if (!node.targets.length && !node.scopes) fail('an action needs a FOR line', at);
      const forComments = takeBlockComments(at.index + 1, p);
      if (forComments.length) node.forLeading = (node.forLeading || []).concat(forComments);
      closeBlock(node, 'END_ACTION');
      return node;
    }

    // One `FOR target [:= value];` line, added to node.targets (node is an Action or an SFC Scope).
    function parseForLine(node) {
      const first = !node.targets.length;
      const f = expectKw('FOR');
      const target = parseOperand();
      let value = null;
      if (isSym(peek(), ':=')) {
        next();
        value = parseOperand();
      }
      // The source line of the FOR is kept off to the side (not enumerable), so the
      // editor can highlight one FOR row without it becoming part of the AST's content.
      const entry = { target, value };
      Object.defineProperty(entry, 'line', { value: f.line, enumerable: false, writable: true });
      node.targets.push(entry);
      if (isSym(peek(), ','))
        fail('each FOR line must contain exactly one operation; use a separate FOR line for each target', peek());
      const semi = expectSym(';');
      if (first) {
        if (f.leading.length) {
          node.forLeading = f.leading.slice();
          markComments(node.forLeading);
        }
        if (semi.trailing !== null) node.forTrailing = semi.trailing;
      }
    }

    // SCOPE instance pin { FOR ...; } END_SCOPE;  -- only directly inside an ACTION of a step.
    function parseSfcScope() {
      const st = next();
      const instance = parseOperand();
      const pin = expectIdent('a pin name');
      const node = meta({ type: 'Scope', instance, pin: pin.text, targets: [] }, st, pin.trailing);
      while (!isKw(peek(), 'END_SCOPE')) {
        if (peek().type === 'eof') fail('missing END_SCOPE');
        if (!isKw(peek(), 'FOR'))
          fail('only FOR lines can sit in a SCOPE of an action, found ' + describe(peek()));
        parseForLine(node);
      }
      if (!node.targets.length) fail('a SCOPE needs a FOR line', st);
      const forComments = takeBlockComments(st.index + 1, p);
      if (forComments.length) node.forLeading = (node.forLeading || []).concat(forComments);
      closeBlock(node, 'END_SCOPE');
      return node;
    }

    function parseTransition() {
      const tt = next();
      expectKw('TO');
      const to = parseTargets();
      expectKw('WHEN');
      const cond = parseCond();
      const semi = expectSym(';');
      return withEnd(meta({ type: 'Transition', to, cond }, tt, semi.trailing), semi);
    }

    // one step name, or a fork: ( a, b, ... )
    function parseTargets() {
      if (!isSym(peek(), '(')) return [expectIdent('a step name').text];
      const open = next();
      const names = [expectIdent('a step name').text];
      while (isSym(peek(), ',')) {
        next();
        names.push(expectIdent('a step name').text);
      }
      expectSym(')');
      if (names.length < 2)
        fail('a fork needs at least two steps, or leave out the parentheses', open);
      return names;
    }

    // the condition text, up to (not including) the ';'
    function parseCond() {
      let cond = '';
      let prev = null;
      while (!isSym(peek(), ';')) {
        const t = peek();
        if (t.type === 'eof') fail("expected ';' at the end of the transition");
        next();
        const tight =
          prev &&
          (['.', '[', '('].indexOf(prev.text) >= 0 ||
            ['.', '[', ']', ')', ','].indexOf(t.text) >= 0);
        cond += (prev && !tight ? ' ' : '') + t.text;
        prev = t;
      }
      if (!cond) fail('a transition needs a condition');
      return cond;
    }

    // a join waits for several steps: TRANSITION FROM ( a, b ) TO c WHEN cond;
    function parseJoinTransition() {
      const tt = next();
      expectKw('FROM');
      const open = peek();
      expectSym('(');
      const from = [expectIdent('a step name').text];
      while (isSym(peek(), ',')) {
        next();
        from.push(expectIdent('a step name').text);
      }
      expectSym(')');
      if (from.length < 2) fail('a join needs at least two steps', open);
      expectKw('TO');
      const to = parseTargets();
      expectKw('WHEN');
      const cond = parseCond();
      const semi = expectSym(';');
      return withEnd(meta({ type: 'JoinTransition', from, to, cond }, tt, semi.trailing), semi);
    }

    function parseStep() {
      const first = peek();
      let initial = false;
      if (isKw(first, 'INITIAL')) {
        next();
        initial = true;
      }
      expectKw('STEP');
      const nameTok = expectIdent('a step name');
      const node = meta(
        { type: 'Step', name: nameTok.text, initial, body: [] },
        first,
        nameTok.trailing,
      );
      while (!isKw(peek(), 'END_STEP')) {
        const t = peek();
        if (t.type === 'eof' || isKw(t, 'END_CHART')) fail('missing END_STEP');
        if (isKw(t, 'ACTION')) node.body.push(parseAction());
        else if (isKw(t, 'SCOPE'))
          fail('a SCOPE in a step must sit inside an ACTION: ACTION NOW SCOPE block pin FOR ...; END_SCOPE; END_ACTION;', t);
        else if (isKw(t, 'TRANSITION')) node.body.push(parseTransition());
        else fail('expected ACTION or TRANSITION but found ' + describe(t));
      }
      closeBlock(node, 'END_STEP');
      return node;
    }

    // An SFC lives in a named CHART block, so one file can hold several charts:
    // CHART name { step | join_transition } END_CHART;
    function parseChart() {
      const ct = next();
      const nameTok = expectIdent('a chart name');
      if (CHART_RESERVED.indexOf(nameTok.text) >= 0)
        fail('expected a chart name but found the keyword ' + nameTok.text, nameTok);
      const node = meta({ type: 'Chart', name: nameTok.text, body: [] }, ct, nameTok.trailing);
      while (!isKw(peek(), 'END_CHART')) {
        const t = peek();
        if (t.type === 'eof') fail('missing END_CHART');
        if (isKw(t, 'STEP') || isKw(t, 'INITIAL')) node.body.push(parseStep());
        else if (isKw(t, 'TRANSITION')) node.body.push(parseJoinTransition());
        else if (isKw(t, 'CHART')) fail('CHART blocks cannot be nested');
        else fail('expected STEP, INITIAL STEP, TRANSITION or END_CHART but found ' + describe(t));
      }
      closeBlock(node, 'END_CHART');
      return node;
    }

    // ---- IEC 61499 holon blocks
    // EVENT_INPUT / EVENT_OUTPUT  name : manage | call | respond;  ...  END_EVENT;
    function parseEventBlock() {
      const kwTok = next();
      const direction = kwTok.text === 'EVENT_INPUT' ? 'input' : 'output';
      const node = meta({ type: 'EventBlock', direction, events: [] }, kwTok, kwTok.trailing);
      while (!isKw(peek(), 'END_EVENT')) {
        if (peek().type === 'eof') fail('missing END_EVENT');
        const nameTok = expectIdent('an event name');
        expectSym(':');
        const typeTok = expectIdent('an event type (' + EVENT_TYPES.join(', ') + ')');
        if (EVENT_TYPES.indexOf(typeTok.text) < 0)
          fail('unknown event type ' + typeTok.text + ' (use ' + EVENT_TYPES.join(', ') + ')', typeTok);
        const semi = expectSym(';');
        node.events.push(
          withEnd(
            meta({ type: 'EventDecl', name: nameTok.text, eventType: typeTok.text }, nameTok, semi.trailing),
            semi,
          ),
        );
      }
      closeBlock(node, 'END_EVENT');
      return node;
    }

    // a reference in CONNECT: name { "." name | "[" operand "]" }, e.g. self.speed, impl.run
    function parseConnectRef() {
      if (peek().type !== 'ident') fail('expected a variable, event or pin but found ' + describe(peek()));
      return parseOperand();
    }

    // CONNECT FROM ref TO ref;   or   CONNECT FROM ref TO ( ref, ref, ... );
    function parseConnect() {
      const cTok = next();
      expectKw('FROM');
      const from = parseConnectRef();
      expectKw('TO');
      const to = [];
      if (isSym(peek(), '(')) {
        const open = next();
        to.push(parseConnectRef());
        while (isSym(peek(), ',')) {
          next();
          to.push(parseConnectRef());
        }
        expectSym(')');
        if (to.length < 2) fail('a list of targets needs at least two, or leave out the parentheses', open);
      } else to.push(parseConnectRef());
      const semi = expectSym(';');
      return withEnd(meta({ type: 'Connect', from, to }, cTok, semi.trailing), semi);
    }

    // ECC action: ACTION [algorithm] { FOR event; } END_ACTION;
    // The algorithm and the events are each optional, but not both missing.
    function parseEccAction() {
      const at = next();
      let algorithm = null;
      let last = at;
      if (peek().type === 'ident' && !isKw(peek(), 'FOR') && !isKw(peek(), 'END_ACTION')) {
        last = next();
        algorithm = last.text;
        if (isSym(peek(), ';')) last = next(); // ACTION run_it; END_ACTION; is accepted too
      }
      const node = meta({ type: 'EccAction', algorithm, events: [] }, at, last.trailing);
      let first = true;
      while (!isKw(peek(), 'END_ACTION')) {
        if (peek().type === 'eof') fail('missing END_ACTION');
        const f = expectKw('FOR');
        node.events.push(expectIdent('an output event name').text);
        // The source line of each FOR is kept off to the side (not enumerable), so the editor can
        // select and highlight one FOR row without it becoming part of the AST's content.
        if (!node.eventLines) Object.defineProperty(node, 'eventLines', { value: [], enumerable: false, writable: true });
        node.eventLines.push(f.line);
        if (isSym(peek(), ',')) fail('each FOR line must name exactly one event', peek());
        const semi = expectSym(';');
        if (first) {
          if (f.leading.length) {
            node.forLeading = f.leading.slice();
            markComments(node.forLeading);
          }
          if (semi.trailing !== null) node.forTrailing = semi.trailing;
          first = false;
        }
      }
      if (algorithm === null && !node.events.length)
        fail('an action needs an algorithm, a FOR event, or both', at);
      const forComments = takeBlockComments(at.index + 1, p);
      if (forComments.length) node.forLeading = (node.forLeading || []).concat(forComments);
      closeBlock(node, 'END_ACTION');
      return node;
    }

    // ECC step: only one step is active, so a transition has one target and there are no SCOPEs.
    function parseEccStep() {
      const first = peek();
      let initial = false;
      if (isKw(first, 'INITIAL')) {
        next();
        initial = true;
      }
      expectKw('STEP');
      const nameTok = expectIdent('a step name');
      const node = meta(
        { type: 'Step', name: nameTok.text, initial, body: [] },
        first,
        nameTok.trailing,
      );
      while (!isKw(peek(), 'END_STEP')) {
        const t = peek();
        if (t.type === 'eof' || isKw(t, 'END_CHART')) fail('missing END_STEP');
        if (isKw(t, 'ACTION')) node.body.push(parseEccAction());
        else if (isKw(t, 'TRANSITION')) {
          const tr = parseTransition();
          if (tr.to.length > 1)
            fail('an ECC has one active step, so a transition can have only one target', t);
          node.body.push(tr);
        } else if (isKw(t, 'SCOPE')) fail('SCOPE is not allowed in an ECC step', t);
        else fail('expected ACTION or TRANSITION but found ' + describe(t));
      }
      closeBlock(node, 'END_STEP');
      return node;
    }

    // The ECC of a BASIC block: CHART { step } END_CHART;  It has no name: a BASIC block has one ECC.
    function parseEcc() {
      const ct = next();
      if (peek().type === 'ident' && !isKw(peek(), 'INITIAL') && !isKw(peek(), 'STEP'))
        fail('an ECC has no name: write CHART and then its steps', peek());
      const name = null;
      const trailing = ct.trailing;
      const node = meta({ type: 'Chart', name, body: [] }, ct, trailing);
      while (!isKw(peek(), 'END_CHART')) {
        const t = peek();
        if (t.type === 'eof') fail('missing END_CHART');
        if (isKw(t, 'STEP') || isKw(t, 'INITIAL')) node.body.push(parseEccStep());
        else if (isKw(t, 'TRANSITION'))
          fail('an ECC has one active step, so a transition from several steps (a join) is not allowed', t);
        else fail('expected STEP, INITIAL STEP or END_CHART but found ' + describe(t));
      }
      closeBlock(node, 'END_CHART');
      return node;
    }

    // BASIC / COMPOSITE / SERVICE name ... END_<kind>;
    function parseHolonBlock() {
      const kwTok = next();
      const kind = kwTok.text;
      const endKw = 'END_' + kind;
      const nameTok = expectIdent('a ' + kind.toLowerCase() + ' block name');
      const node = meta({ type: HOLON_KINDS[kind], name: nameTok.text, body: [] }, kwTok, nameTok.trailing);
      let hasChart = false;
      while (!isKw(peek(), endKw)) {
        const t = peek();
        if (t.type === 'eof') fail('missing ' + endKw);
        // Remember whether the author left a blank line before this item, so that
        // printing the AST again keeps the text's own spacing.
        const itemsBefore = node.body.length;
        parseHolonItem(t);
        if (node.body.length > itemsBefore) node.body[itemsBefore].blankBefore = !!t.blankBefore;
      }
      closeBlock(node, endKw);
      return node;

      function parseHolonItem(t) {
        if (isKw(t, 'EVENT_INPUT') || isKw(t, 'EVENT_OUTPUT')) node.body.push(parseEventBlock());
        else if (t.type === 'ident' && ['VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT'].indexOf(t.text) >= 0) {
          const vb = parseVarBlock();
          if (kind === 'COMPOSITE' && vb.kind === 'VAR') {
            vb.vars.forEach((v) => {
              const base = v.typeRef.toLowerCase();
              if (SIMPLE_TYPES.indexOf(base) >= 0 || /^(array|string|wstring)\b/i.test(v.typeRef))
                throw new ParseError(
                  'a COMPOSITE VAR block holds block instances only, not the data type ' + v.typeRef,
                  v.line,
                  1,
                );
            });
          }
          if (kind === 'SERVICE' && vb.kind === 'VAR')
            fail('a SERVICE block shows its interface only, so it has no internal VAR block', t);
          node.body.push(vb);
        } else if (isKw(t, 'CHART')) {
          if (kind !== 'BASIC') fail(kind + ' blocks have no CHART; only a BASIC block has an ECC', t);
          if (hasChart) fail('a BASIC block has only one CHART', t);
          hasChart = true;
          node.body.push(parseEcc());
        } else if (isKw(t, 'CONNECT')) {
          if (kind === 'SERVICE') fail('a SERVICE block has no CONNECT lines', t);
          node.body.push(parseConnect());
        } else
          fail(
            'expected EVENT_INPUT, EVENT_OUTPUT, VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT, VAR' +
              (kind === 'BASIC' ? ', CHART' : '') +
              (kind === 'SERVICE' ? '' : ', CONNECT') +
              ' or ' + endKw + ' but found ' + describe(t),
          );
      }
    }

    // ---- program
    function parseTopLevelItem() {
      const t = peek();
      if (isKw(t, 'TYPE')) return parseTypeDecl();
      if (isKw(t, 'FUNCTION_BLOCK')) return parseFunctionBlockDecl();
      if (t.type === 'ident' && VAR_KINDS.indexOf(t.text) >= 0) return parseVarBlock();
      if (isKw(t, 'RUNG')) return parseRung();
      if (isKw(t, 'DIAGRAM')) return parseDiagram();
      if (isKw(t, 'LOOP')) return parseLoop();
      if (isKw(t, 'CHART')) return parseChart();
      if (isKw(t, 'BASIC') || isKw(t, 'COMPOSITE') || isKw(t, 'SERVICE')) return parseHolonBlock();
      if (isKw(t, 'STEP') || isKw(t, 'INITIAL') || isKw(t, 'TRANSITION'))
        fail(describe(t) + ' must be inside a CHART ... END_CHART block');
      fail(
        'expected a VAR block or a RUNG, DIAGRAM, CHART, LOOP, TYPE, FUNCTION_BLOCK, BASIC, COMPOSITE or SERVICE but found ' +
          describe(t),
      );
    }

    // A source file can carry a POU wrapper: PROGRAM, FUNCTION_BLOCK or FUNCTION.
    // Its body holds the same declarations and networks as a bare file, one level in.
    // A bare FUNCTION_BLOCK declaration (used in .decl files and interface sections)
    // contains only VAR blocks, so a FUNCTION_BLOCK with other items is a file wrapper.
    function parsePouWrapper() {
      const first = peek();
      if (first.type !== 'ident' || POU_KINDS.indexOf(first.text) < 0) return null;
      const kind = first.text;
      const startP = p;
      try {
        const kwTok = expectKw(kind);
        const nameTok = expectIdent('a ' + kind.toLowerCase() + ' name');
        if (/^END_/.test(nameTok.text)) fail('expected a ' + kind.toLowerCase() + ' name', nameTok);
        let returnType = null;
        if (kind === 'FUNCTION' && isSym(peek(), ':')) {
          const colon = next();
          const typeLine = colon.line;
          let text = '';
          while (peek().type !== 'eof' && peek().line === typeLine) {
            const t = peek();
            if (isSym(t, ':=') || isSym(t, ';')) break;
            next();
            if (t.text.toLowerCase() === 'of') text += ' of ';
            else if (t.text === ',') text += ', ';
            else text += t.text;
          }
          if (!text) fail('expected a return type after ":"', colon);
          returnType = text;
        }
        const endKw = POU_END[kind];
        const node = meta(
          { type: 'Program', kind, name: nameTok.text, items: [] },
          kwTok,
          nameTok.trailing,
        );
        if (returnType) node.returnType = returnType;
        while (!isKw(peek(), endKw)) {
          if (peek().type === 'eof') fail('missing ' + endKw);
          node.items.push(parseTopLevelItem());
        }
        closeBlock(node, endKw);
        if (peek().type !== 'eof') fail('only comments may follow ' + endKw + ';');
        if (kind === 'FUNCTION_BLOCK' && node.items.length > 0 &&
            node.items.every((item) => item.type === 'VarBlock')) {
          p = startP;
          claimedBlockComments = new WeakSet();
          return null;
        }
        const eof = peek();
        if (eof.leading.length) node.eofComments = eof.leading;
        return node;
      } catch (error) {
        if (kind !== 'FUNCTION_BLOCK') throw error;
        // A FUNCTION_BLOCK at the start of a bare file may be an interface
        // declaration (or contain one); let the ordinary body parser decide.
        p = startP;
        claimedBlockComments = new WeakSet();
        return null;
      }
    }

    const wrapped = parsePouWrapper();
    if (wrapped) return wrapped;

    const program = { type: 'Program', items: [] };
    for (;;) {
      const t = peek();
      if (t.type === 'eof') break;
      program.items.push(parseTopLevelItem());
    }
    const eof = peek();
    if (eof.leading.length) program.eofComments = eof.leading;
    return program;
  }

  // --------------------------------------------------------------- printer

  function print(program, options) {
    const sortConnects = !!(options && options.sortConnects);
    let out = [];
    const ind = (d) => '\t'.repeat(d);
    const cmt = (text) => {
      if (!text) return '//';
      const body = String(text);
      // Parsed line comments retain their exact post-delimiter whitespace.
      // For comments created directly in the AST, keep the conventional `// ` prefix.
      return '//' + (/^[ \t]/.test(body) ? body : ' ' + body);
    };
    const writeComments = (comments, d) =>
      (comments || []).forEach((comment) => {
        if (comment && typeof comment === 'object' && comment.kind === 'block')
          out.push(ind(d) + comment.text);
        else out.push(ind(d) + cmt(comment));
      });
    const lead = (node, d) => writeComments(node.leading, d);
    const tail = (line, text) => (text === undefined ? line : line + ' ' + cmt(text));
    const args = (a, outputs) =>
      a
        .map((x) => x.name + ' := ' + x.value)
        .concat((outputs || []).map((x) => x.name + ' => ' + x.target))
        .join(', ');
    const targets = (to) => (to.length > 1 ? '(' + to.join(', ') + ')' : to[0]);

    function block(node, d, header, endKw, printBody) {
      lead(node, d);
      out.push(tail(ind(d) + header, node.trailing));
      printBody(d + 1);
      writeComments(node.dangling, d + 1);
      out.push(tail(ind(d) + endKw + ';', node.endTrailing));
    }

    // The FOR lines of an action or an SFC scope. Each FOR is an atomic operation, so every
    // one is printed on its own line even though the AST keeps them as one list.
    function printFors(n, dd) {
      writeComments(n.forLeading, dd);
      (n.targets || []).forEach((target, index) => {
        const operand = target.target + (target.value !== null ? ' := ' + target.value : '');
        out.push(tail(ind(dd) + 'FOR ' + operand + ';', index === 0 ? n.forTrailing : undefined));
      });
    }

    function element(n, d) {
      switch (n.type) {
        case 'Not':
          lead(n, d);
          out.push(tail(ind(d) + 'NOT;', n.trailing));
          break;
        case 'Contact':
        case 'Edge':
        case 'Coil':
        case 'NumberIn':
        case 'NumberOut':
        case 'Math':
        case 'Compare':
        case 'Reset':
        case 'Move':
          lead(n, d);
          out.push(tail(ind(d) + n.op + ' ' + n.operand + ';', n.trailing));
          break;
        case 'Timer':
        case 'Counter':
        case 'Trigger':
        case 'Bistable':
        case 'Select':
          lead(n, d);
          out.push(tail(ind(d) + n.op + ' ' + n.instance + '(' + args(n.args, n.outputs) + ');', n.trailing));
          break;
        case 'FunCall':
          lead(n, d);
          out.push(tail(ind(d) + 'FUN ' + n.instance + '(' + args(n.args, n.outputs) + ');', n.trailing));
          break;
        case 'Action':
          block(n, d, 'ACTION ' + n.qual + (n.time ? ' ' + n.time : ''), 'END_ACTION', (dd) => {
            printFors(n, dd);
            (n.scopes || []).forEach((sc) => element(sc, dd));
          });
          break;
        case 'Transition':
          lead(n, d);
          out.push(
            tail(ind(d) + 'TRANSITION TO ' + targets(n.to) + ' WHEN ' + n.cond + ';', n.trailing),
          );
          break;
        case 'FbCall':
          lead(n, d);
          out.push(tail(ind(d) + n.name + '(' + args(n.args, n.outputs) + ');', n.trailing));
          break;
        case 'BranchGroup':
          n.branches.forEach((b) =>
            block(b, d, 'BRANCH', 'END_BRANCH', (dd) => b.body.forEach((e) => element(e, dd))),
          );
          if (n.join) {
            writeComments(n.join.leading, d);
            out.push(tail(ind(d) + 'JOIN ' + n.join.op + ';', n.join.trailing));
          }
          break;
        case 'Split':
          block(n, d, 'SPLIT', 'END_SPLIT', (dd) => n.body.forEach((e) => element(e, dd)));
          break;
        case 'Scope':
          block(n, d, 'SCOPE ' + n.instance + ' ' + n.pin, 'END_SCOPE', (dd) =>
            n.targets ? printFors(n, dd) : n.body.forEach((e) => element(e, dd)),
          );
          break;
        default:
          throw new Error('cannot print node type ' + n.type);
      }
    }

    // A chart holds steps and synchronising joins; nothing else may be printed in it.
    function chartItem(n, d) {
      if (n.type === 'JoinTransition') {
        lead(n, d);
        out.push(
          tail(
            ind(d) +
              'TRANSITION FROM (' +
              n.from.join(', ') +
              ') TO ' +
              targets(n.to) +
              ' WHEN ' +
              n.cond +
              ';',
            n.trailing,
          ),
        );
      } else if (n.type === 'Step') {
        block(n, d, (n.initial ? 'INITIAL ' : '') + 'STEP ' + n.name, 'END_STEP', (dd) =>
          n.body.forEach((e) => element(e, dd)),
        );
      } else throw new Error('cannot print node type ' + n.type + ' inside a CHART');
    }

    function varBlock(n, d) {
      d = d || 0;
      const qualifier = n.retain ? ' RETAIN' : n.persistent ? ' PERSISTENT' : '';
      block(n, d, n.kind + qualifier, 'END_VAR', (dd) =>
        n.vars.forEach((v) => {
          lead(v, dd);
          out.push(
            tail(
              ind(dd) +
                v.name +
                (v.address ? ' AT ' + v.address : '') +
                ' : ' +
                v.typeRef +
                (v.init !== null ? ' := ' + v.init : '') +
                ';',
              v.trailing,
            ),
          );
        }),
      );
    }

    function structType(n) {
      lead(n, 0);
      out.push(tail('TYPE ' + n.name + ' : STRUCT', n.trailing));
      n.vars.forEach((v) => {
        lead(v, 1);
        out.push(
          tail(
            ind(1) +
              v.name +
              (v.address ? ' AT ' + v.address : '') +
              ' : ' +
              v.typeRef +
              (v.init !== null ? ' := ' + v.init : '') +
              ';',
            v.trailing,
          ),
        );
      });
      writeComments(n.dangling, 1);
      out.push(tail('END_STRUCT;', n.structEndTrailing));
      writeComments(n.typeDangling, 0);
      out.push(tail('END_TYPE;', n.endTrailing));
    }

    function enumType(n) {
      lead(n, 0);
      out.push('TYPE ' + n.name + ' : (');
      n.values.forEach((value, index) => {
        out.push(ind(1) + value + (index < n.values.length - 1 ? ',' : ''));
      });
      out.push(tail(')' + (n.init ? ' := ' + n.init : '') + ';', n.trailing));
      writeComments(n.typeDangling, 0);
      out.push(tail('END_TYPE;', n.endTrailing));
    }

    function derivedType(n) {
      lead(n, 0);
      out.push(
        tail(
          'TYPE ' + n.name + ' : ' + n.typeRef + (n.init !== null ? ' := ' + n.init : '') + ';',
          n.trailing,
        ),
      );
      writeComments(n.typeDangling, 0);
      out.push(tail('END_TYPE;', n.endTrailing));
    }

    function functionBlockDecl(n) {
      block(n, 0, 'FUNCTION_BLOCK ' + n.name, 'END_FUNCTION_BLOCK', (dd) =>
        n.blocks.forEach((v) => varBlock(v, dd)),
      );
    }

    // ---- holon blocks
    function eventBlock(n, d) {
      block(n, d, n.direction === 'input' ? 'EVENT_INPUT' : 'EVENT_OUTPUT', 'END_EVENT', (dd) =>
        n.events.forEach((e) => {
          lead(e, dd);
          out.push(tail(ind(dd) + e.name + ' : ' + e.eventType + ';', e.trailing));
        }),
      );
    }

    function eccAction(n, d) {
      block(n, d, 'ACTION' + (n.algorithm ? ' ' + n.algorithm : ''), 'END_ACTION', (dd) => {
        writeComments(n.forLeading, dd);
        n.events.forEach((event, index) =>
          out.push(tail(ind(dd) + 'FOR ' + event + ';', index === 0 ? n.forTrailing : undefined)),
        );
      });
    }

    function holonItem(n, d) {
      if (n.type === 'EventBlock') eventBlock(n, d);
      else if (n.type === 'VarBlock') varBlock(n, d);
      else if (n.type === 'Connect') {
        lead(n, d);
        const to = n.to.length > 1 ? '(' + n.to.join(', ') + ')' : n.to[0];
        out.push(tail(ind(d) + 'CONNECT FROM ' + n.from + ' TO ' + to + ';', n.trailing));
      } else if (n.type === 'Chart')
        block(n, d, 'CHART' + (n.name ? ' ' + n.name : ''), 'END_CHART', (dd) =>
          n.body.forEach((step, i) => {
            if (i > 0) out.push('');
            block(step, dd, (step.initial ? 'INITIAL ' : '') + 'STEP ' + step.name, 'END_STEP', (d3) =>
              step.body.forEach((e) => (e.type === 'EccAction' ? eccAction(e, d3) : element(e, d3))),
            );
          }),
        );
      else throw new Error('cannot print node type ' + n.type + ' inside a holon block');
    }

    /**
     * What the Holon formatter needs to know about a block to group its CONNECT lines: the
     * event and algorithm names, and (COMPOSITE only) the pairs of block instances that are wired
     * together, numbered in the order in which their first CONNECT appears.
     */
    function connectContext(block) {
      const events = { input: new Set(), output: new Set() };
      const algorithms = new Set();
      const instances = new Set();
      block.body.forEach((e) => {
        if (e.type === 'EventBlock') e.events.forEach((ev) => events[e.direction].add(ev.name));
        if (e.type === 'VarBlock' && e.kind === 'VAR') {
          e.vars.forEach((v) => {
            // Program-typed declarations are algorithms even when no ECC action
            // currently invokes them.
            if (/_program$/i.test(v.typeRef)) algorithms.add(v.name);
            if (block.type === 'CompositeBlock') instances.add(v.name);
          });
        }
        if (e.type === 'Chart') {
          e.body.forEach((step) => {
            if (step.type !== 'Step') return;
            step.body.forEach((action) => {
              if (action.type === 'EccAction' && action.algorithm) algorithms.add(action.algorithm);
            });
          });
        }
      });
      const ctx = { events, algorithms, instances, pairs: new Map() };
      block.body.forEach((e) => {
        const key = e.type === 'Connect' ? instancePair(e, ctx) : null;
        if (key !== null && !ctx.pairs.has(key)) ctx.pairs.set(key, ctx.pairs.size);
      });
      return ctx;
    }

    const selfPin = (ref) => (ref.indexOf('self.') === 0 ? ref.slice(5) : null);
    const pinName = (ref) => ref.slice(ref.lastIndexOf('.') + 1).replace(/\[.*$/, '');
    // Referenced block interfaces may live in another .hd file and therefore
    // are not always present in this AST. The common *_event spelling lets
    // those inter-instance event wires remain grouped ahead of data wires.
    const looksLikeEvent = (ref) => /_event$/i.test(pinName(ref));

    /**
     * The two block instances a CONNECT runs between, as one key whatever the direction, or null
     * when it touches the block's own pins or an algorithm. These are the connections that can be
     * drawn together as one plug/socket (adapter) wire.
     */
    function instancePair(c, ctx) {
      if (!ctx.instances.size) return null;
      const owner = (ref) => (ref.indexOf('.') < 0 ? null : ref.slice(0, ref.indexOf('.')));
      const from = owner(c.from);
      const to = c.to.map(owner);
      if (![from, ...to].every((name) => name !== null && ctx.instances.has(name))) return null;
      return [from, to[0]].sort().join('|');
    }

    /**
     * CONNECT groups used by the Holon formatter (one blank line between groups):
     *   0 event-datapin (in)
     *   1 event-datapin (out)
     *   2 algo-var
     *   3 var-port, and any connection that does not match an earlier group
     *   4, 5 the connections between one pair of COMPOSITE instances: 4 its events, then 5 its data
     *   6, 7 the next pair (events, data), and so on, in the order the pairs first appear
     * The order inside a group is the order in the text.
     */
    function connectRank(c, ctx) {
      const { events, algorithms } = ctx;
      const pair = instancePair(c, ctx);
      if (pair !== null) {
        const event = looksLikeEvent(c.from) || c.to.some(looksLikeEvent);
        return 4 + 2 * ctx.pairs.get(pair) + (event ? 0 : 1);
      }
      const from = selfPin(c.from);
      if (from !== null && events.input.has(from)) return 0;
      if (from !== null && events.output.has(from)) return 1;
      if (c.to.some((t) => events.output.has(selfPin(t)))) return 1;
      // In a COMPOSITE block, a referenced instance's output event can feed
      // another instance's input event; it is still in the event-output group.
      if (selfPin(c.from) === null && looksLikeEvent(c.from)) return 1;
      const targetsAlgorithm = c.to.some((target) => algorithms.has(target.split('.')[0]));
      if (c.from.indexOf('.') < 0 && targetsAlgorithm) return 2;
      return 3;
    }

    /** The body with its CONNECT nodes put in the default order, other items where they were. */
    function sortedConnects(block, ctx) {
      const sorted = block.body
        .map((e, i) => ({ e, i }))
        .filter((x) => x.e.type === 'Connect')
        .sort((a, b) => connectRank(a.e, ctx) - connectRank(b.e, ctx) || a.i - b.i)
        .map((x) => x.e);
      let next = 0;
      return block.body.map((e) => (e.type === 'Connect' ? sorted[next++] : e));
    }

    function holonBlock(n) {
      const kw = { BasicBlock: 'BASIC', CompositeBlock: 'COMPOSITE', ServiceBlock: 'SERVICE' }[n.type];
      block(n, 0, kw + ' ' + n.name, 'END_' + kw, (dd) => {
        // Declarations, the ECC and the CONNECT lines are separated by a blank line.
        // The formatter (sortConnects) lays the spacing out itself. Otherwise an item that was
        // parsed keeps the author's spacing (`blankBefore`), and only an item created by an
        // edit, which has no such flag, gets a blank line when its group changes.
        let body = n.body;
        const ctx = sortConnects ? connectContext(n) : null;
        if (sortConnects) body = sortedConnects(n, ctx);
        let prev = null;
        body.forEach((e) => {
          let group = e.type === 'EventBlock' || e.type === 'VarBlock' ? 'decl' : e.type;
          if (sortConnects && e.type === 'Connect') group = 'Connect:' + connectRank(e, ctx);
          const keepSource = !sortConnects && typeof e.blankBefore === 'boolean';
          const blank = keepSource ? e.blankBefore : group !== prev;
          if (prev !== null && blank) out.push('');
          holonItem(e, dd);
          prev = group;
        });
      });
    }

    function printItems() {
      program.items.forEach((item, idx) => {
        if (idx > 0) out.push('');
        if (item.type === 'VarBlock') varBlock(item);
        else if (item.type === 'StructType') structType(item);
        else if (item.type === 'EnumType') enumType(item);
        else if (item.type === 'DerivedType') derivedType(item);
        else if (item.type === 'FunctionBlockDecl') functionBlockDecl(item);
        else if (item.type === 'Rung')
          block(item, 0, 'RUNG ' + item.name, 'END_RUNG', (dd) =>
            item.body.forEach((e) => element(e, dd)),
          );
        else if (item.type === 'Chart')
          block(item, 0, 'CHART ' + item.name, 'END_CHART', (dd) =>
            item.body.forEach((e, i) => {
              if (i > 0) out.push('');
              chartItem(e, dd);
            }),
          );
        else if (item.type === 'Diagram')
          block(item, 0, 'DIAGRAM ' + item.name, 'END_DIAGRAM', (dd) =>
            item.body.forEach((e) => element(e, dd)),
          );
        else if (item.type === 'BasicBlock' || item.type === 'CompositeBlock' || item.type === 'ServiceBlock')
          holonBlock(item);
        else if (item.type === 'Loop') {
          lead(item, 0);
          out.push('LOOP ' + item.name + (item.source || '') + tail('END_LOOP;', item.endTrailing));
        } else throw new Error('cannot print node type ' + item.type);
      });
    }

    if (program.kind && program.name) {
      lead(program, 0);
      const header =
        program.kind +
        ' ' +
        program.name +
        (program.kind === 'FUNCTION' && program.returnType ? ' : ' + program.returnType : '');
      out.push(tail(header, program.trailing));
      const outer = out;
      const body = [];
      out = body;
      printItems();
      out = outer;
      body.forEach((chunk) =>
        String(chunk)
          .split('\n')
          .forEach((line) => out.push(line ? ind(1) + line : '')),
      );
      writeComments(program.dangling, 1);
      out.push(tail('END_' + program.kind + ';', program.endTrailing));
    } else {
      printItems();
    }
    if (program.eofComments && program.eofComments.length) {
      if (out.length) out.push('');
      writeComments(program.eofComments, 0);
    }
    return out.join('\n') + '\n';
  }

  // The AST without line numbers, handy for comparing two parses.
  function stripLines(node) {
    if (Array.isArray(node)) return node.map(stripLines);
    if (node && typeof node === 'object') {
      const o = {};
      Object.keys(node).forEach((k) => {
        if (!['line', 'endLine', 'enumValueLines', 'enumDefaultLine', '_commentRanges'].includes(k))
          o[k] = stripLines(node[k]);
      });
      return o;
    }
    return node;
  }

  return {
    parse,
    print,
    tokenize,
    stripLines,
    ParseError,
    QUALIFIERS,
    CONTACTS,
    EDGES,
    COILS,
    MATH,
    COMPARE,
    EVENT_TYPES,
    SIMPLE_TYPES,
  };
});
