/*
 * Syntax highlighting for the text editor (the source textarea).
 *
 * A textarea cannot colour its own text, so this module paints a read-only copy of the
 * source in a <pre> layer that sits behind the textarea (styles/main.css makes the
 * textarea's own text transparent and keeps its caret). The layer is rebuilt on every
 * edit and scrolls with the textarea, so both always show the same characters.
 *
 * The colours follow the VS Code Dark+ palette, matched to the scopes a typical IEC
 * grammar assigns:
 *
 *   keyword   #c586c0  control words and instructions (VAR, RUNG, XIC, CTUD, IF, ...)
 *   operator  #c586c0  :=, =>, .., <>, >=, <=, **, +, -, *, /, =, <, >
 *   type      #4ec9b0  data, function-block and event types (bool, time, ctud, manage, ...)
 *                       and SFC action qualifiers after ACTION (NOW, SET, STO DEL, ...)
 *   boolean   #569cd6  TRUE and FALSE, the blue VS Code uses for boolean literals
 *   variable  #9cdcfe  every other name (variables, instances, pins, steps, ...)
 *   number    #b5cea8  250, 1, 10.0, and the index in array[80]
 *   string    #ce9178  ordinary string text, including its quotes
 *   escape    #d7ba7d  $ escapes inside a string ($N, $', $0A)
 *   comment   #6a9955  //... and (* ... *), also used by the graphical editors
 *
 * The language is case-sensitive for the standard function blocks: the instruction is upper
 * case (CTUD last_block()) and its type lower case (first_block : ctud). Other keywords and
 * types match in any case, so `of`, `if` or `BOOL` are recognised however they are written.
 *
 * Tokenizing is deliberately tolerant: it runs on every intermediate state while a person
 * is typing, so it never throws and just treats unfinished strings or block comments as
 * running to the end of their line or text.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).highlight = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Control words and instructions. Matched in any case, so a word may be written in the
  // canonical upper-case spelling or, for ST, in lower case.
  const KEYWORDS = [
    // declarations and program structure
    'VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_GLOBAL', 'VAR_EXTERNAL', 'VAR_CONST',
    'RETAIN', 'PERSISTENT', 'END_VAR', 'AT',
    'TYPE', 'END_TYPE', 'STRUCT', 'END_STRUCT',
    'FUNCTION_BLOCK', 'END_FUNCTION_BLOCK',
    'FUNCTION', 'END_FUNCTION',
    'PROGRAM', 'END_PROGRAM',
    // rungs, diagrams, charts, loops and holon blocks
    'RUNG', 'END_RUNG', 'DIAGRAM', 'END_DIAGRAM', 'LOOP', 'END_LOOP',
    'CHART', 'END_CHART', 'INITIAL', 'STEP', 'END_STEP', 'TRANSITION', 'TO', 'WHEN', 'FROM',
    'ACTION', 'END_ACTION', 'SCOPE', 'END_SCOPE', 'FOR',
    'BRANCH', 'END_BRANCH', 'JOIN', 'SPLIT', 'END_SPLIT',
    'EVENT_INPUT', 'EVENT_OUTPUT', 'END_EVENT', 'CONNECT',
    'BASIC', 'END_BASIC', 'COMPOSITE', 'END_COMPOSITE', 'SERVICE', 'END_SERVICE', 'FUN',
    // ladder instructions
    'XIC', 'XIO', 'XIP', 'XIN', 'NOT', 'NMI', 'NMO', 'RISING', 'FALLING',
    'OTE', 'OTD', 'OTL', 'OTU', 'OTP', 'OTN',
    'ADD', 'SUB', 'MUL', 'DIV', 'EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ', 'RES', 'MOV',
    // structured text
    'IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF', 'CASE', 'OF', 'END_CASE',
    'WHILE', 'DO', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'BY',
    'EXIT', 'CONTINUE', 'RETURN', 'AND', 'OR', 'XOR', 'MOD',
    // project files (.iec)
    'CONFIGURATION', 'END_CONFIGURATION', 'RESOURCE', 'END_RESOURCE', 'ON',
    'TASK', 'DEVICE', 'END_DEVICE', 'APPLICATION', 'END_APPLICATION', 'MAP',
    'SYSTEM', 'END_SYSTEM', 'WITH',
  ];

  // Standard function-block names double as instructions and types. The instruction is
  // written in upper case (CTUD last_block()), its type in lower case (first_block : ctud),
  // so these match exactly rather than in any case.
  const FUNCTION_BLOCKS = [
    'TON', 'TOF', 'TP', 'RTO', 'TONR', 'TOFR', 'RTOR',
    'CTU', 'CTD', 'CTUD', 'R_TRIG', 'F_TRIG', 'SR', 'RS', 'SEL',
  ];

  // Data types, function-block types and event types, matched in any case.
  const TYPES = [
    'BOOL', 'SINT', 'INT', 'DINT', 'LINT', 'USINT', 'UINT', 'UDINT', 'ULINT',
    'BYTE', 'WORD', 'DWORD', 'LWORD', 'REAL', 'LREAL', 'TIME', 'STRING', 'WSTRING', 'ARRAY',
    'TON', 'TOF', 'TP', 'RTO', 'TONR', 'TOFR', 'RTOR',
    'CTU', 'CTD', 'CTUD', 'R_TRIG', 'F_TRIG', 'SR', 'RS', 'SEL',
    // Built-in FBD gate block types. AND, OR, NOT and XOR are also ST keywords, so
    // their type colour is chosen contextually when they appear in a type position.
    'AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR', 'XNOR', 'IMPLY', 'NIMPLY',
  ];

  // IEC 61499 event types are written in lower case, so they match exactly.
  const EVENT_TYPES = ['manage', 'call', 'respond'];

  // The word (or two-word combination) after ACTION in an SFC is an action qualifier and
  // uses the same teal as a type. Only known qualifiers switch colour, so an ECC
  // `ACTION algorithm_name` keeps its ordinary variable colour.
  const ACTION_QUALIFIERS = new Set(['NOW', 'SET', 'RST', 'PUL', 'LIM', 'DEL', 'STO']);
  const ACTION_QUALIFIER_FOLLOW = {
    STO: ['DEL', 'LIM'],
    DEL: ['STO'],
    PUL: ['RIS', 'FAL'],
  };

  const MULTI_OPERATORS = [':=', '=>', '..', '<>', '>=', '<=', '**'];
  const SINGLE_OPERATORS = '+-*/=<>';

  const BOOLEANS = ['TRUE', 'FALSE'];
  const KEYWORD_SET = new Set(KEYWORDS);
  const FUNCTION_BLOCK_SET = new Set(FUNCTION_BLOCKS);
  const TYPE_SET = new Set(TYPES);
  const EVENT_TYPE_SET = new Set(EVENT_TYPES);
  const BOOLEAN_SET = new Set(BOOLEANS);

  /** The token class of an identifier: a keyword, a type, or an ordinary name. */
  function classify(word, typePosition, declaredType) {
    if (BOOLEAN_SET.has(word.toUpperCase())) return 'boolean';
    if (FUNCTION_BLOCK_SET.has(word)) return 'keyword';
    // Some built-in FBD block types share their spelling with ST operators (notably
    // `or`). In a declaration such as `unload_or : or`, the type position wins; in
    // an expression such as `a OR b`, the same word remains a keyword.
    if (typePosition && TYPE_SET.has(word.toUpperCase())) return 'type';
    // The name after the colon of a declaration (`x : some_struct_type`) is a type, even a
    // user-defined one that no list knows. Control words keep their keyword colour.
    if (declaredType && !KEYWORD_SET.has(word.toUpperCase())) return 'type';
    if (KEYWORD_SET.has(word.toUpperCase())) return 'keyword';
    if (TYPE_SET.has(word.toUpperCase())) return 'type';
    if (EVENT_TYPE_SET.has(word)) return 'type';
    return 'variable';
  }

  const isDigit = (ch) => ch >= '0' && ch <= '9';
  const isHex = (ch) =>
    isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
  const isIdentStart = (ch) =>
    (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
  const isIdentPart = (ch) => isIdentStart(ch) || isDigit(ch);

  const CLASS_OF = {
    keyword: 'hl-kw',
    operator: 'hl-op',
    type: 'hl-type',
    boolean: 'hl-bool',
    variable: 'hl-var',
    number: 'hl-num',
    string: 'hl-str',
    escape: 'hl-esc',
    comment: 'hl-comment',
  };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /**
   * Splits `text` into segments that together cover it exactly, each with a `kind` of
   * 'keyword', 'operator', 'type', 'boolean', 'variable', 'number', 'string', 'escape',
   * 'comment' or null (whitespace and punctuation).
   */
  function tokenize(text) {
    const value = String(text == null ? '' : text);
    const out = [];
    let plain = '';
    let i = 0;
    const n = value.length;
    let expectingType = false;
    let insideArrayType = false;
    // true when the colon that set `expectingType` follows a name (`name : type`), as opposed
    // to a CASE label (`1: x := 1;`), whose following word is an ordinary variable
    let declaration = false;
    let lastKind = null; // the kind of the last coloured token, comments aside
    let actionQualifier = false; // an ACTION keyword just ended: its qualifier follows
    let qualifierFollower = null; // a two-word qualifier such as STO DEL is half way

    const flush = () => {
      if (plain) {
        out.push({ kind: null, text: plain });
        plain = '';
      }
    };
    const push = (kind, part) => {
      flush();
      out.push({ kind, text: part });
      if (kind !== 'comment') lastKind = kind;
    };

    while (i < n) {
      const ch = value[i];

      // // line comment, to the end of the line
      if (ch === '/' && value[i + 1] === '/') {
        let j = value.indexOf('\n', i);
        if (j < 0) j = n;
        push('comment', value.slice(i, j));
        i = j;
        continue;
      }

      // (* ... *) block comment; an unfinished one runs to the end of the text
      if (ch === '(' && value[i + 1] === '*') {
        const close = value.indexOf('*)', i + 2);
        const end = close < 0 ? n : close + 2;
        push('comment', value.slice(i, end));
        i = end;
        continue;
      }

      // String literal: its text is one colour, each $ escape another. Doubled quotes stay
      // string text; an unfinished string ends its line.
      if (ch === "'" || ch === '"') {
        const quote = ch;
        let j = i + 1;
        let start = i;
        while (j < n) {
          const q = value[j];
          if (q === '\n') break;
          if (q === '$') {
            if (j > start) push('string', value.slice(start, j));
            let length = 1;
            const next = value[j + 1];
            if (next !== undefined && next !== '\n') {
              if (isHex(next)) {
                // IEC character codes: two hex digits in STRING, four in WSTRING.
                const width = quote === "'" ? 2 : 4;
                let digits = 0;
                while (digits < width && isHex(value[j + 1 + digits])) digits++;
                length = 1 + digits;
              } else length = 2;
            }
            push('escape', value.slice(j, j + length));
            j += length;
            start = j;
            continue;
          }
          if (q === quote) {
            if (value[j + 1] === quote) {
              j += 2;
              continue;
            }
            j++;
            break;
          }
          j++;
        }
        if (j > start) push('string', value.slice(start, j));
        i = j;
        continue;
      }

      if (isIdentStart(ch)) {
        let j = i + 1;
        while (j < n && isIdentPart(value[j])) j++;
        const word = value.slice(i, j);
        const upper = word.toUpperCase();
        let kind;
        if (actionQualifier) {
          actionQualifier = false;
          if (ACTION_QUALIFIERS.has(upper)) {
            kind = 'type';
            qualifierFollower = ACTION_QUALIFIER_FOLLOW[upper] || null;
          } else {
            kind = classify(word, expectingType, expectingType && declaration);
            qualifierFollower = null;
          }
        } else if (qualifierFollower && qualifierFollower.indexOf(upper) >= 0) {
          kind = 'type';
          qualifierFollower = null;
        } else {
          qualifierFollower = null;
          kind = classify(word, expectingType, expectingType && declaration);
          if (upper === 'ACTION') actionQualifier = true;
        }
        push(kind, word);

        if (expectingType) {
          // ARRAY is itself the declared type, but its element type follows OF.
          insideArrayType = upper === 'ARRAY';
          // A qualified type (`library.type`) stays one type name.
          const qualified = value[j] === '.' && isIdentStart(value[j + 1] || '');
          expectingType = qualified;
          if (!qualified) declaration = false;
        } else if (insideArrayType && upper === 'OF') {
          expectingType = true;
          declaration = true;
          insideArrayType = false;
        }
        i = j;
        continue;
      }

      if (isDigit(ch)) {
        let j = i + 1;
        while (j < n && isDigit(value[j])) j++;
        if (value[j] === '.' && isDigit(value[j + 1])) {
          j++;
          while (j < n && isDigit(value[j])) j++;
        }
        if (value[j] === 'e' || value[j] === 'E') {
          let k = j + 1;
          if (value[k] === '+' || value[k] === '-') k++;
          if (isDigit(value[k])) {
            j = k + 1;
            while (j < n && isDigit(value[j])) j++;
          }
        }
        push('number', value.slice(i, j));
        i = j;
        continue;
      }

      const two = value.slice(i, i + 2);
      if (MULTI_OPERATORS.indexOf(two) >= 0) {
        push('operator', two);
        if (two === ':=') {
          expectingType = false;
          declaration = false;
          insideArrayType = false;
        }
        i += 2;
        continue;
      }
      if (SINGLE_OPERATORS.indexOf(ch) >= 0) {
        push('operator', ch);
        i++;
        continue;
      }

      // A single colon introduces a declared type (`name : type`). The `:=`
      // assignment operator has already been consumed above and does not enter
      // this state. Comments and whitespace leave the state intact.
      if (ch === ':') {
        declaration = lastKind === 'variable';
        plain += ch;
        expectingType = true;
        insideArrayType = false;
        i++;
        continue;
      }

      if (ch === ';') {
        expectingType = false;
        declaration = false;
        insideArrayType = false;
        actionQualifier = false;
        qualifierFollower = null;
      }

      plain += ch;
      i++;
    }
    flush();
    return out;
  }

  /** The highlighted HTML of `text`, ready for the backdrop layer's innerHTML. */
  function highlightHtml(text) {
    return tokenize(text)
      .map((segment) =>
        segment.kind
          ? `<span class="${CLASS_OF[segment.kind]}">${esc(segment.text)}</span>`
          : esc(segment.text),
      )
      .join('');
  }

  /**
   * Creates the highlight layer for `ed.els.src` and keeps it in sync. Returns
   * { refresh, syncScroll, layer }; without a DOM the functions do nothing, so the module
   * stays safe in tests and other hosts.
   */
  function install(ed) {
    const src = ed && ed.els ? ed.els.src : null;
    const api = { refresh() {}, syncScroll() {}, layer: null };
    if (!src) return api;

    const host = src.parentNode;
    const doc = src.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (host && doc && typeof doc.createElement === 'function' && typeof host.insertBefore === 'function') {
      api.layer = doc.createElement('pre');
      api.layer.className = 'src-highlight';
      api.layer.setAttribute('aria-hidden', 'true');
      host.insertBefore(api.layer, src);
    }

    api.syncScroll = () => {
      if (!api.layer) return;
      api.layer.scrollTop = src.scrollTop || 0;
      api.layer.scrollLeft = src.scrollLeft || 0;
    };
    // update() runs for layout and selection changes too; repaint only a changed source.
    let painted = null;
    api.refresh = () => {
      if (!api.layer || src.value === painted) return;
      painted = src.value;
      api.layer.innerHTML = highlightHtml(src.value);
      api.syncScroll();
    };

    if (typeof src.addEventListener === 'function') {
      src.addEventListener('input', api.refresh);
      src.addEventListener('scroll', api.syncScroll);
    }
    api.refresh();
    return api;
  }

  return { install, tokenize, highlightHtml, KEYWORDS, FUNCTION_BLOCKS, TYPES, EVENT_TYPES };
});
