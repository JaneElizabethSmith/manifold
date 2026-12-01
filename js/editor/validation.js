/*
 * Input rules for names, values and conditions typed into the toolbar, and the
 * messages shown when they do not match.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../il.js'));
  else (root.IEC = root.IEC || {}).validation = factory(root.IL);
})(typeof self !== 'undefined' ? self : this, function (IL) {
  'use strict';

  /** A plain identifier: step names, block instance names, rung names. */
  const IDENT = /^[A-Za-z_]\w*$/;
  /** An index may be an identifier or an integer; brackets can contain several indices. */
  const INDEX_SOURCE = '(?:[A-Za-z_]\\w*|-?\\d+)';
  /** A variable reference with interleaved member selection and array indexes. */
  const INDEX_LIST_SOURCE = '\\[' + INDEX_SOURCE + '(?:\\s*,\\s*' + INDEX_SOURCE + ')*\\]';
  const REF_SOURCE = '[A-Za-z_]\\w*(?:(?:\\.\\w+)|(?:' + INDEX_LIST_SOURCE + '))*';
  const REF = new RegExp('^' + REF_SOURCE + '$');
  /** A time literal such as T#5s or T#1m30s. */
  const TIME = /^T#(\d+(ms|s|m|h|d))+$/;
  /** Shared IEC escapes; character-code width depends on STRING or WSTRING. */
  const STRING_ESCAPE = String.raw`(?:\$\$|\$['"]|\$[lLnNpPrRtT])`;
  /** Single quotes are STRING (two hex digits), double quotes are WSTRING (four). */
  const STRING = new RegExp(
    String.raw`^(?:'(?:[^'$\r\n]|${STRING_ESCAPE}|\$[0-9a-fA-F]{2}|'')*'|` +
      String.raw`"(?:[^"$\r\n]|${STRING_ESCAPE}|\$[0-9a-fA-F]{4}|"")*")$`,
  );
  /** What can be typed as a function block input: a literal or a variable reference. */
  const ENUM_VALUE_SOURCE = REF_SOURCE + '#[A-Za-z_]\\w*';
  const PIN_VALUE_SOURCE =
    '-?\\d+(?:\\.\\d+)?|T#(?:\\d+(?:ms|s|m|h|d))+|TRUE|FALSE|' +
    ENUM_VALUE_SOURCE +
    '|' +
    REF_SOURCE;
  const PIN_VALUE = new RegExp('^(?:' + PIN_VALUE_SOURCE + '|' + STRING.source.slice(1, -1) + ')$');

  const MESSAGES = {
    fixText: 'Fix the IL text first',
    identOnly: 'Name: letters, digits and _ only',
    refOnly: 'Name: use a variable, dotted member path or indexed array element',
  };

  /** `5s` -> `T#5s`. Anything that does not start with a digit is left alone. */
  function normalizeTime(v) {
    v = v.trim();
    return /^\d/.test(v) ? `T#${v}` : v;
  }

  /** The reason a transition condition is not acceptable, or null when it is. */
  function conditionError(cond) {
    if (!cond) return 'Type the transition condition first';
    if (cond.indexOf(';') >= 0) return 'No ; in a condition';
    try {
      IL.tokenize(cond);
    } catch (e) {
      return `Condition: ${e.message}`;
    }
    return null;
  }

  return {
    IDENT,
    REF,
    TIME,
    STRING,
    PIN_VALUE,
    MESSAGES,
    normalizeTime,
    conditionError,
  };
});
