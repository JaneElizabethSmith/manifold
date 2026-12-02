/*
 * Page entry point: builds the editor, installs the file workspace and makes the divider
 * between text and diagram panes draggable.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;
  const editor = IEC.editor.createEditor(document);
  IEC.modePicker.install(document, document.getElementById('mode'));
  IEC.floatingToolbar.install(document, editor);
  IEC.reorder.install(document, editor);
  IEC.nodes.install(document, editor);
  IEC.connect.install(document, editor);
  IEC.sfcMulti.install(document, editor);
  editor.update();
  IEC.splitter.install(document);
  IEC.paneLayout.install(document);
  IEC.workspace.install(document, editor);
})();
