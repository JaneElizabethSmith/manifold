/*
 * File-system workspace and VS Code-style file tabs.
 *
 * Chromium's File System Access API provides read/write access to the chosen folder.
 * Browsers without that API use a directory input instead; files can still be edited,
 * but saving downloads the updated file because the browser cannot overwrite the source.
 */
(function (root) {
  'use strict';

  // Move an item in a tab-order array immediately before another item; null appends it.
  function reorderPaths(paths, movedPath, beforePath) {
    const next = paths.filter((path) => path !== movedPath);
    if (!paths.includes(movedPath)) return paths.slice();
    const index = beforePath == null ? next.length : next.indexOf(beforePath);
    next.splice(index < 0 ? next.length : index, 0, movedPath);
    return next;
  }

  function extensionOf(name) {
    const match = /\.([^.]+)$/.exec(String(name || ''));
    return match ? match[1].toLowerCase() : '';
  }

  /** Maps graphical source files to their sibling JSON layout files. */
  function findPairedSidecars(children, sidecarName) {
    const pairs = new Map();
    const parentOf = (path) => {
      const value = String(path || '');
      const separator = value.lastIndexOf('/');
      return separator < 0 ? '' : value.slice(0, separator);
    };
    (children || []).forEach((source) => {
      if (source.kind !== 'file' || !['hd', 'fbd'].includes(extensionOf(source.name))) return;
      const expectedName = sidecarName(source.name);
      const sidecar = (children || []).find(
        (candidate) => candidate.kind === 'file' && candidate.name === expectedName &&
          parentOf(candidate.path) === parentOf(source.path),
      );
      if (sidecar) pairs.set(source.path, sidecar);
    });
    return pairs;
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { reorderPaths, findPairedSidecars };
    return;
  }

  const SKIP_DIRECTORIES = new Set(['.git', 'node_modules', '.next', 'dist', 'build']);
  const BINARY_EXTENSIONS = new Set([
    '7z', 'avi', 'bmp', 'class', 'dll', 'dmg', 'doc', 'docx', 'exe', 'gif', 'ico', 'jar',
    'jpeg', 'jpg', 'mp3', 'mp4', 'otf', 'pdf', 'png', 'ppt', 'pptx', 'psd', 'rar', 'so',
    'tar', 'ttf', 'wav', 'webm', 'webp', 'woff', 'woff2', 'xls', 'xlsx', 'zip',
  ]);

  const programFile = () => (root.IEC && root.IEC.programFile) || null;

  /**
   * The text written to disk for a tab. The editor may hide the outer POU wrapper;
   * other editors see it as PROGRAM, FUNCTION_BLOCK or FUNCTION ... END_...;.
   */
  function diskText(tab) {
    const pf = programFile();
    return pf && tab.pouKind && tab.pouName && pf.appliesTo(tab.name)
      ? pf.wrap(tab.pouKind, tab.pouName, tab.content, tab.pouReturnType)
      : tab.content;
  }

  function joinPath(parent, child) {
    return parent ? parent + '/' + child : child;
  }

  function sortChildren(children) {
    return children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  async function readDirectory(handle, relativePath) {
    const children = [];
    for await (const [name, entry] of handle.entries()) {
      if (entry.kind === 'directory') {
        if (SKIP_DIRECTORIES.has(name)) continue;
        const childPath = joinPath(relativePath, name);
        children.push(await readDirectory(entry, childPath));
      } else {
        children.push({
          kind: 'file',
          name,
          path: joinPath(relativePath, name),
          handle: entry,
        });
      }
    }
    return {
      kind: 'directory',
      name: handle.name,
      path: relativePath,
      children: sortChildren(children),
    };
  }

  function fallbackDirectory(files) {
    const firstPath = files[0] && (files[0].webkitRelativePath || files[0].name);
    const rootName = firstPath && firstPath.includes('/') ? firstPath.split('/')[0] : 'Workspace';
    const rootNode = { kind: 'directory', name: rootName, path: '', children: [] };

    files.forEach((file) => {
      const parts = (file.webkitRelativePath || file.name).split('/').filter(Boolean);
      if (parts.length > 1 && parts[0] === rootName) parts.shift();
      let parent = rootNode;
      let path = '';
      parts.forEach((part, index) => {
        path = joinPath(path, part);
        const isFile = index === parts.length - 1;
        let child = parent.children.find((item) => item.name === part && item.kind === (isFile ? 'file' : 'directory'));
        if (!child) {
          child = isFile
            ? { kind: 'file', name: part, path, file }
            : { kind: 'directory', name: part, path, children: [] };
          parent.children.push(child);
        }
        parent = child;
      });
    });

    function sortTree(node) {
      sortChildren(node.children);
      node.children.forEach((child) => {
        if (child.kind === 'directory') sortTree(child);
      });
    }
    sortTree(rootNode);
    return rootNode;
  }

  function install(doc, ed) {
    const win = doc.defaultView;
    const els = {
      explorer: doc.getElementById('fileExplorer'),
      openFolder: doc.getElementById('openFolder'),
      folderInput: doc.getElementById('folderInput'),
      workspaceName: doc.getElementById('workspaceName'),
      fileTree: doc.getElementById('fileTree'),
      fileTabs: doc.getElementById('fileTabs'),
      save: doc.getElementById('saveFile'),
      source: doc.getElementById('src'),
    };

    if (Object.values(els).some((element) => !element)) return null;

    const tabs = new Map();
    let rootHandle = null;
    let rootNode = null;
    let rootName = '';
    let activePath = null;
    let selectedPath = '';
    let selectedKind = 'directory';
    let tabDrag = null;
    let suppressTabClickPath = null;
    let showPouWrapper = false;
    try {
      showPouWrapper =
        !!(win && win.localStorage && win.localStorage.getItem('iec-editor-show-pou-wrapper') === '1');
    } catch (error) {
      // Storage may be unavailable; the toggle still works for this session.
    }

    const activeTab = () => (activePath ? tabs.get(activePath) || null : null);

    const tabHasWrapper = (tab) => {
      const pf = programFile();
      return !!(pf && tab && pf.appliesTo(tab.name));
    };

    const isSourceDirty = (tab) =>
      tab.content !== tab.savedContent ||
      (tabHasWrapper(tab) &&
        (tab.pouKind !== tab.savedPouKind ||
          tab.pouName !== tab.savedPouName ||
          (tab.pouReturnType || null) !== (tab.savedPouReturnType || null)));

    /** What the text area shows for a tab: wrapped or bare according to the view toggle. */
    function editorTextFor(tab) {
      const pf = programFile();
      if (showPouWrapper && pf && tab.pouKind && tab.pouName && pf.appliesTo(tab.name))
        return pf.wrap(tab.pouKind, tab.pouName, tab.content, tab.pouReturnType);
      return tab.content;
    }

    function rememberWrapperPreference() {
      try {
        if (win && win.localStorage)
          win.localStorage.setItem('iec-editor-show-pou-wrapper', showPouWrapper ? '1' : '0');
      } catch (error) {
        // The view still changes when persistence is unavailable.
      }
    }

    const canTogglePouWrapper = () => tabHasWrapper(activeTab());

    /** Switches the wrapper view without changing what is stored on disk. */
    function setPouWrapperShown(next) {
      const value = !!next;
      if (value === showPouWrapper) return showPouWrapper;
      const tab = activeTab();
      if (tab) syncActiveDraft();
      showPouWrapper = value;
      rememberWrapperPreference();
      if (tab) {
        const shown = editorTextFor(tab);
        els.source.value = shown;
        tab.viewText = shown;
        ed.programmaticWrite = true;
        ed.history.reset(shown, ed.layoutHistorySnapshot());
        ed.sel.clear();
        ed.update();
      } else if (ed.floating && typeof ed.floating.refresh === 'function') {
        ed.floating.refresh();
      }
      return showPouWrapper;
    }

    function togglePouWrapper() {
      return setPouWrapperShown(!showPouWrapper);
    }

    function reorderTabMap(paths) {
      const ordered = new Map();
      paths.forEach((path) => {
        if (tabs.has(path)) ordered.set(path, tabs.get(path));
      });
      tabs.forEach((tab, path) => {
        if (!ordered.has(path)) ordered.set(path, tab);
      });
      tabs.clear();
      ordered.forEach((tab, path) => tabs.set(path, tab));
    }

    function replaceTabPath(oldPath, newPath, tab) {
      const entries = Array.from(tabs.entries()).map(([path, value]) => [
        path === oldPath ? newPath : path,
        value,
      ]);
      tabs.clear();
      entries.forEach(([path, value]) => tabs.set(path, value));
      if (!tabs.has(newPath)) tabs.set(newPath, tab);
    }

    function animateTabReflow(beforeRects, draggedWrapper) {
      Array.from(els.fileTabs.querySelectorAll('.file-tab')).forEach((item) => {
        if (item === draggedWrapper) return;
        const before = beforeRects.get(item);
        if (!before) return;
        const after = item.getBoundingClientRect();
        const dx = before.left - after.left;
        if (Math.abs(dx) < 0.5) return;
        if (typeof item.animate === 'function') {
          if (typeof item.getAnimations === 'function') {
            item.getAnimations().forEach((animation) => animation.cancel());
          }
          item.animate(
            [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }],
            { duration: 145, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
          );
        } else {
          item.style.transition = 'none';
          item.style.transform = `translateX(${dx}px)`;
          // Force the starting position to be committed before animating to the new slot.
          item.getBoundingClientRect();
          win.requestAnimationFrame(() => {
            item.style.transition = 'transform 145ms cubic-bezier(0.2, 0.8, 0.2, 1)';
            item.style.transform = 'translateX(0)';
          });
        }
      });
    }

    function updateTabDrag(event) {
      const drag = tabDrag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.dragging) {
        if (Math.abs(dy) > 18 && Math.abs(dx) < 10) {
          tabDrag = null;
          return;
        }
        if (Math.abs(dx) < 5 && Math.abs(dy) < 7) return;
        drag.dragging = true;
        drag.wrapper.classList.add('dragging');
        els.fileTabs.classList.add('is-dragging');
      }

      event.preventDefault();
      const rail = els.fileTabs.getBoundingClientRect();
      if (event.clientX < rail.left + 30) els.fileTabs.scrollLeft -= 14;
      else if (event.clientX > rail.right - 30) els.fileTabs.scrollLeft += 14;

      const children = Array.from(els.fileTabs.querySelectorAll('.file-tab'));
      const beforeItem = children.find((item) => {
        if (item === drag.wrapper) return false;
        const rect = item.getBoundingClientRect();
        return event.clientX < rect.left + rect.width / 2;
      });
      const beforePath = beforeItem ? beforeItem.dataset.path : null;
      const currentOrder = children.map((item) => item.dataset.path);
      const nextOrder = reorderPaths(currentOrder, drag.path, beforePath);
      if (nextOrder.some((path, index) => path !== currentOrder[index])) {
        const beforeRects = new Map(children.map((item) => [item, item.getBoundingClientRect()]));
        const nodesByPath = new Map(children.map((item) => [item.dataset.path, item]));
        nextOrder.forEach((path) => els.fileTabs.appendChild(nodesByPath.get(path)));
        reorderTabMap(nextOrder);
        animateTabReflow(beforeRects, drag.wrapper);
      }

      // Keep the dragged tab under the pointer while its natural flex slot changes.
      const previousTransform = drag.wrapper.style.transform;
      drag.wrapper.style.transform = 'none';
      const naturalLeft = drag.wrapper.getBoundingClientRect().left;
      drag.wrapper.style.transform = previousTransform;
      drag.wrapper.style.transform = `translateX(${event.clientX - drag.offsetX - naturalLeft}px)`;
    }

    function finishTabDrag(event) {
      const drag = tabDrag;
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      tabDrag = null;
      if (!drag.dragging) return;
      suppressTabClickPath = drag.path;
      win.setTimeout(() => {
        if (suppressTabClickPath === drag.path) suppressTabClickPath = null;
      }, 0);
      drag.wrapper.classList.remove('dragging');
      drag.wrapper.style.transform = '';
      els.fileTabs.classList.remove('is-dragging');
    }

    // Listen on the document so a drag can continue past the original tab or tab rail.
    doc.addEventListener('pointermove', updateTabDrag);
    doc.addEventListener('pointerup', finishTabDrag);
    doc.addEventListener('pointercancel', finishTabDrag);
    win.addEventListener('blur', () => finishTabDrag());

    function syncActiveDraft() {
      const tab = activeTab();
      if (!tab) return;
      const pf = programFile();
      const raw = els.source.value;
      // When the view toggle rebuilt the textarea, syncing the same text must not
      // rewrite the tab through wrap/unwrap and accidentally canonicalize a bare file.
      if (tab.viewText !== raw) {
        if (showPouWrapper && pf && pf.appliesTo(tab.name)) {
          const unwrapped = pf.unwrap(raw);
          if (unwrapped.wrapped && !unwrapped.error) {
            tab.pouKind = unwrapped.kind;
            tab.pouName = unwrapped.name;
            tab.pouReturnType = unwrapped.returnType || null;
            tab.pouError = null;
            tab.content = unwrapped.body;
          } else {
            // While the wrapper is being edited it may be incomplete. Keep the text
            // as it is so nothing is lost; saving writes it verbatim until it is fixed.
            tab.pouKind = null;
            tab.pouName = null;
            tab.pouReturnType = null;
            tab.pouError = unwrapped.error || null;
            tab.content = raw;
          }
        } else {
          tab.content = raw;
        }
        tab.viewText = raw;
      }
      if (holonIndex && extensionOf(tab.name) === 'hd') holonIndex.update(tab.path, tab.content);
      if (stIndex && extensionOf(tab.name) === 'st') {
        if (tab.pouKind === 'PROGRAM')
          stIndex.update(tab.path, tab.content, tab.pouName || (pf && pf.defaultName(tab.name)));
        else stIndex.remove(tab.path);
      }
      if (typeIndex) {
        const ext = extensionOf(tab.name);
        if (ext === 'decl') typeIndex.update(tab.path, tab.content);
        else if (pf && pf.appliesTo(tab.name)) {
          if ((tab.pouKind === 'FUNCTION_BLOCK' || tab.pouKind === 'FUNCTION') && tab.pouName)
            typeIndex.update(tab.path, tab.content, {
              kind: tab.pouKind,
              name: tab.pouName,
              returnType: tab.pouReturnType || null,
            });
          else typeIndex.remove(tab.path);
        }
      }
      if (extensionOf(tab.name) === 'hd' && ed.hd && ed.hd.getLayoutDocument) {
        tab.layoutDocument = ed.hd.getLayoutDocument();
        tab.layoutContent = layoutContentFor(tab);
      } else if (extensionOf(tab.name) === 'fbd' && ed.fbd && ed.fbd.getLayoutDocument) {
        // Keep stale entries while editing: hand-edited source may be renamed or
        // restored with undo. Reconciliation/pruning happens only on save.
        tab.layoutDocument = ed.fbd.getLayoutDocument();
        tab.layoutContent = layoutContentFor(tab);
      }
      tab.sourceDirty = isSourceDirty(tab);
      tab.layoutDirty = (tab.layoutContent || '') !== (tab.layoutSavedContent || '');
      tab.dirty = tab.sourceDirty || tab.layoutDirty;
      renderTabs();
      els.save.disabled = false;
      els.save.textContent = tab.dirty ? 'Save *' : 'Save';
    }

    function renderTabs() {
      els.fileTabs.replaceChildren();
      if (!tabs.size) {
        const empty = doc.createElement('span');
        empty.className = 'empty-tabs';
        empty.textContent = 'No file open';
        els.fileTabs.appendChild(empty);
        els.save.disabled = true;
        els.save.textContent = 'Save';
        return;
      }

      tabs.forEach((tab) => {
        const wrapper = doc.createElement('div');
        wrapper.className = 'file-tab' + (tab.path === activePath ? ' active' : '');
        wrapper.setAttribute('role', 'presentation');
        wrapper.dataset.path = tab.path;
        wrapper.addEventListener('pointerdown', (event) => {
          if (event.button !== 0 || event.target.closest('.tab-close')) return;
          const rect = wrapper.getBoundingClientRect();
          tabDrag = {
            path: tab.path,
            wrapper,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            offsetX: event.clientX - rect.left,
            dragging: false,
          };
        });

        const openButton = doc.createElement('button');
        openButton.type = 'button';
        openButton.className = 'tab-open';
        openButton.setAttribute('role', 'tab');
        openButton.setAttribute('aria-selected', String(tab.path === activePath));
        openButton.title = tab.path;
        openButton.addEventListener('click', () => {
          if (suppressTabClickPath === tab.path) {
            suppressTabClickPath = null;
            return;
          }
          activateTab(tab.path);
        });

        const dirty = doc.createElement('span');
        dirty.className = 'tab-dirty';
        dirty.textContent = tab.dirty ? '●' : '';
        dirty.setAttribute('aria-hidden', 'true');
        const label = doc.createElement('span');
        label.className = 'tab-label';
        label.textContent = tab.name;
        openButton.append(dirty, label);

        const closeButton = doc.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'tab-close';
        closeButton.textContent = '×';
        closeButton.title = 'Close ' + tab.name;
        closeButton.setAttribute('aria-label', 'Close ' + tab.name);
        closeButton.addEventListener('click', () => closeTab(tab.path));

        // Middle click closes the tab (as in VS Code); mousedown is stopped so the browser
        // does not start auto-scrolling.
        wrapper.addEventListener('mousedown', (ev) => {
          if (ev.button === 1) ev.preventDefault();
        });
        wrapper.addEventListener('auxclick', (ev) => {
          if (ev.button !== 1) return;
          ev.preventDefault();
          closeTab(tab.path);
        });

        wrapper.append(openButton, closeButton);
        els.fileTabs.appendChild(wrapper);
      });

      const current = activeTab();
      els.save.disabled = !current;
      els.save.textContent = current && current.dirty ? 'Save *' : 'Save';
    }

    function renderDirectoryContents(node, container, isRoot, expandedPaths) {
      const sidecarsBySourcePath = findPairedSidecars(node.children, sidecarNameFor);
      const hiddenSidecarPaths = new Set(
        Array.from(sidecarsBySourcePath.values()).map((sidecar) => sidecar.path),
      );
      node.children.forEach((child) => {
        // A companion JSON file is represented by a cog on its .hd/.fbd source row.
        if (child.kind === 'file' && hiddenSidecarPaths.has(child.path)) return;
        if (child.kind === 'directory') {
          const details = doc.createElement('details');
          details.className = 'tree-directory';
          details.dataset.path = child.path;
          if (isRoot || expandedPaths.has(child.path)) details.open = true;
          const summary = doc.createElement('summary');
          const icon = doc.createElement('span');
          icon.className = 'tree-icon folder-icon';
          icon.textContent = '▸';
          const name = doc.createElement('span');
          name.textContent = child.name;
          summary.append(icon, name);
          summary.addEventListener('contextmenu', (event) => { event.preventDefault(); selectedPath = child.path; selectedKind = 'directory'; showContextMenu(event.clientX, event.clientY); });
          details.appendChild(summary);
          const nested = doc.createElement('div');
          nested.className = 'tree-children';
          renderDirectoryContents(child, nested, false, expandedPaths);
          details.appendChild(nested);
          container.appendChild(details);
        } else {
          const row = doc.createElement('div');
          row.className = 'tree-file-row';
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = 'tree-file';
          button.setAttribute('role', 'treeitem');
          button.dataset.path = child.path;
          button.title = child.path;
          if (child.path === activePath) button.classList.add('active');
          const icon = doc.createElement('span');
          icon.className = 'tree-icon file-icon';
          icon.textContent = extensionOf(child.name) === 'il' ? '◆' : '·';
          const name = doc.createElement('span');
          name.textContent = child.name;
          button.append(icon, name);
          button.addEventListener('click', () => { selectedPath = child.path; selectedKind = 'file'; openFile(child); });
          button.addEventListener('contextmenu', (event) => { event.preventDefault(); selectedPath = child.path; selectedKind = 'file'; showContextMenu(event.clientX, event.clientY); });
          row.appendChild(button);

          const sidecar = sidecarsBySourcePath.get(child.path);
          if (sidecar) {
            const settings = doc.createElement('button');
            settings.type = 'button';
            settings.className = 'tree-file-sidecar';
            settings.innerHTML =
              '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<circle cx="12" cy="12" r="3"/>' +
              '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
              '</svg>';
            settings.title = 'Open ' + sidecar.name;
            settings.setAttribute('aria-label', 'Open companion JSON file ' + sidecar.name);
            settings.dataset.path = sidecar.path;
            if (sidecar.path === activePath) settings.classList.add('active');
            settings.addEventListener('click', (event) => {
              event.stopPropagation();
              selectedPath = sidecar.path;
              selectedKind = 'file';
              openFile(sidecar);
            });
            settings.addEventListener('contextmenu', (event) => {
              event.preventDefault();
              selectedPath = sidecar.path;
              selectedKind = 'file';
              showContextMenu(event.clientX, event.clientY);
            });
            row.appendChild(settings);
          }
          container.appendChild(row);
        }
      });
    }

    function renderTree() {
      const expandedPaths = new Set(
        Array.from(els.fileTree.querySelectorAll('details[open]')).map((item) => item.dataset.path),
      );
      els.fileTree.replaceChildren();
      if (!rootNode || !rootNode.children.length) {
        const empty = doc.createElement('p');
        empty.className = 'explorer-empty';
        empty.textContent = rootNode ? 'This folder is empty.' : 'Open a folder to browse and edit its files.';
        els.fileTree.appendChild(empty);
        return;
      }
      renderDirectoryContents(rootNode, els.fileTree, true, expandedPaths);
    }

    function confirmDiscardDirty() {
      const count = Array.from(tabs.values()).filter((tab) => tab.dirty).length;
      if (!count) return true;
      return win.confirm(
        count === 1
          ? 'One file has unsaved changes. Discard them and open another folder?'
          : count + ' files have unsaved changes. Discard them and open another folder?',
      );
    }

    function clearTabs() {
      tabs.clear();
      activePath = null;
      els.source.value = '';
      ed.mode.setForFile('untitled.il');
      applyLayoutDocument(null);
      ed.history.reset('', ed.layoutHistorySnapshot());
      ed.sel.clear();
      ed.update();
      renderTabs();
    }

    function setWorkspace(name, tree, handle) {
      if (!confirmDiscardDirty()) return false;
      clearTabs();
      rootName = name || 'Workspace';
      rootNode = tree;
      rootHandle = handle || null;
      els.workspaceName.textContent = rootName.toUpperCase();
      els.workspaceName.title = rootName;
      renderTree();
      ed.info('Workspace opened: ' + rootName);
      scanHolonFiles();
      return true;
    }

    function activateTab(path) {
      if (path === activePath) return;
      syncActiveDraft();
      const tab = tabs.get(path);
      if (!tab) return;
      activePath = path;
      ed.mode.setForFile(tab.name);
      applyLayoutDocument(tab);
      const shown = editorTextFor(tab);
      els.source.value = shown;
      tab.viewText = shown;
      ed.history.reset(shown, ed.layoutHistorySnapshot());
      ed.sel.clear();
      ed.update();
      renderTabs();
      renderTree();
    }

    async function loadFileText(descriptor) {
      if (BINARY_EXTENSIONS.has(extensionOf(descriptor.name)))
        throw new Error('Binary files are not supported by the source editor.');
      const file = descriptor.handle ? await descriptor.handle.getFile() : descriptor.file;
      if (!file) throw new Error('The file is no longer available.');
      if (file.size > 8 * 1024 * 1024)
        throw new Error('Files larger than 8 MB are not opened in the editor.');
      const text = await file.text();
      if (text.includes('\0')) throw new Error('This looks like a binary file and cannot be edited as text.');
      return text;
    }

    async function openFile(descriptor) {
      if (tabs.has(descriptor.path)) {
        activateTab(descriptor.path);
        return;
      }
      try {
        const fileText = await loadFileText(descriptor);
        const pf = programFile();
        let content = fileText;
        let pouKind = null;
        let pouName = null;
        let pouReturnType = null;
        let pouError = null;
        if (pf && pf.appliesTo(descriptor.name)) {
          const unwrapped = pf.unwrap(fileText);
          if (unwrapped.wrapped && !unwrapped.error) {
            content = unwrapped.body;
            pouKind = unwrapped.kind || 'PROGRAM';
            pouName = unwrapped.name || pf.defaultName(descriptor.name);
            pouReturnType = unwrapped.returnType || null;
          } else if (!unwrapped.error) {
            // An older bare file is still treated as one program when it is next saved.
            content = unwrapped.body;
            pouKind = 'PROGRAM';
            pouName = pf.defaultName(descriptor.name);
          } else {
            // Incomplete wrapper: show and save the text verbatim so nothing is lost.
            pouError = unwrapped.error;
          }
        }
        const sidecar = await loadLayoutSidecar(descriptor);
        const tab = {
          path: descriptor.path,
          name: descriptor.name,
          handle: descriptor.handle || null,
          file: descriptor.file || null,
          content,
          savedContent: content,
          pouKind,
          pouName,
          pouReturnType,
          pouError,
          savedPouKind: pouKind,
          savedPouName: pouName,
          savedPouReturnType: pouReturnType,
          viewText: '',
          layoutDocument: sidecar.document,
          layoutContent: sidecar.content,
          layoutSavedContent: sidecar.content,
          layoutHandle: sidecar.handle,
          layoutPath: sidecar.path || null,
          layoutName: sidecar.name || null,
          sourceDirty: false,
          layoutDirty: false,
          dirty: false,
        };
        tabs.set(tab.path, tab);
        activateTab(tab.path);
        if (pouError) {
          ed.note(descriptor.path + ' is shown as it is and will be saved as it is: ' + pouError);
        }
      } catch (error) {
        ed.note('Could not open ' + descriptor.path + ': ' + error.message);
      }
    }

    function closeTab(path) {
      const tab = tabs.get(path);
      if (!tab) return;
      if (path === activePath) syncActiveDraft();
      if (tab.dirty && !win.confirm('Discard unsaved changes to ' + tab.name + '?')) return;
      const wasActive = path === activePath;
      const paths = Array.from(tabs.keys());
      const oldIndex = paths.indexOf(path);
      tabs.delete(path);
      if (wasActive) {
        const nextPaths = Array.from(tabs.keys());
        const nextPath = nextPaths[Math.min(oldIndex, nextPaths.length - 1)];
        if (nextPath) {
          activePath = null;
          activateTab(nextPath);
        } else {
          activePath = null;
          els.source.value = '';
          ed.mode.setForFile('untitled.il');
          applyLayoutDocument(null);
          ed.history.reset('', ed.layoutHistorySnapshot());
          ed.sel.clear();
          ed.update();
        }
      }
      renderTabs();
      renderTree();
    }

    async function saveTab(tab) {
      if (!tab) return;
      if (tab.path === activePath) syncActiveDraft();
      if (hasSidecar(tab.name)) reconcileTabLayout(tab);
      const sourceDirty = isSourceDirty(tab);
      const layoutDirty = (tab.layoutContent || '') !== (tab.layoutSavedContent || '');
      if (!sourceDirty && !layoutDirty) {
        if (tab.path === activePath) ed.info(tab.name + ' is already saved');
        return;
      }

      try {
        if (tab.handle && typeof tab.handle.createWritable === 'function') {
          if (typeof tab.handle.queryPermission === 'function') {
            let permission = await tab.handle.queryPermission({ mode: 'readwrite' });
            if (permission !== 'granted' && typeof tab.handle.requestPermission === 'function') {
              permission = await tab.handle.requestPermission({ mode: 'readwrite' });
            }
            if (permission !== 'granted') throw new Error('Write permission was not granted.');
          }
          if (sourceDirty) {
            const writable = await tab.handle.createWritable();
            await writable.write(diskText(tab));
            await writable.close();
            tab.savedContent = tab.content;
            tab.savedPouKind = tab.pouKind;
            tab.savedPouName = tab.pouName;
            tab.savedPouReturnType = tab.pouReturnType || null;
          }
          if (layoutDirty && hasSidecar(tab.name)) {
            const parent = await directoryHandle(parentPath(tab.path), false);
            const sidecarName = sidecarNameFor(tab.name);
            if (tab.layoutContent) {
              const sidecarHandle = await parent.getFileHandle(sidecarName, { create: true });
              const writable = await sidecarHandle.createWritable();
              await writable.write(tab.layoutContent);
              await writable.close();
              tab.layoutHandle = sidecarHandle;
              tab.layoutPath = joinPath(parentPath(tab.path), sidecarName);
              tab.layoutName = sidecarName;
            } else if (tab.layoutPath || tab.layoutHandle || tab.layoutSavedContent) {
              try { await parent.removeEntry(sidecarName); } catch (error) {
                if (!error || error.name !== 'NotFoundError') throw error;
              }
              tab.layoutHandle = null;
              tab.layoutPath = null;
              tab.layoutName = null;
            }
            tab.layoutSavedContent = tab.layoutContent;
          }
          tab.sourceDirty = isSourceDirty(tab);
          tab.layoutDirty = (tab.layoutContent || '') !== (tab.layoutSavedContent || '');
          tab.dirty = tab.sourceDirty || tab.layoutDirty;
          if (tab.path === activePath) ed.info(`Saved ${tab.path}${layoutDirty ? ' and its ' + extensionOf(tab.name).toUpperCase() + ' layout' : ''}`);
          await refreshWorkspace();
          renderTabs();
          return;
        }

        // Directory-input / dropped-file fallback: source is downloadable, sidecar is read-only.
        if (sourceDirty) {
          const blob = new win.Blob([diskText(tab)], { type: 'text/plain;charset=utf-8' });
          const url = win.URL.createObjectURL(blob);
          const link = doc.createElement('a');
          link.href = url;
          const pf = programFile();
          link.download = pf && pf.kebabCaseFileName ? pf.kebabCaseFileName(tab.name) : tab.name;
          doc.body.appendChild(link);
          link.click();
          link.remove();
          win.URL.revokeObjectURL(url);
          tab.savedContent = tab.content;
          tab.savedPouKind = tab.pouKind;
          tab.savedPouName = tab.pouName;
          tab.savedPouReturnType = tab.pouReturnType || null;
        }
        tab.sourceDirty = isSourceDirty(tab);
        tab.layoutDirty = (tab.layoutContent || '') !== (tab.layoutSavedContent || '');
        tab.dirty = tab.sourceDirty || tab.layoutDirty;
        renderTabs();
        if (layoutDirty) {
          ed.note('The layout is active, but this browser cannot save the companion JSON from a file selection. Reopen the project folder in a browser with File System Access support to save free-layout positions.');
        } else if (sourceDirty) {
          ed.info('Downloaded ' + tab.name + '. Replace the original file in your folder.');
        }
      } catch (error) {
        ed.note('Could not save ' + tab.name + ': ' + error.message);
      }
    }

    async function saveActive() {
      syncActiveDraft();
      await saveTab(activeTab());
    }

    function requireWritableWorkspace() {
      if (!rootHandle) throw new Error('This browser opened the folder in read-only fallback mode. Use a browser with File System Access support to manage files directly.');
    }
    function parentPath(path) { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); }
    function baseName(path) { return path.slice(path.lastIndexOf('/') + 1); }
    function fbdSidecarName(name) { return String(name || '').replace(/\.fbd$/i, '.json'); }
    // The indexes of the open folder: .hd files provide block interfaces, .st files provide
    // BASIC algorithm ports, and .decl files provide user-defined types such as STRUCTs.
    const holonIndex =
      root.IEC && root.IEC.hdIndex && root.IL ? root.IEC.hdIndex.createIndex((text) => root.IL.parse(text)) : null;
    const stIndex =
      root.IEC && root.IEC.stIndex && root.IL ? root.IEC.stIndex.createIndex((text) => root.IL.parse(text)) : null;
    const typeIndex =
      root.IEC && root.IEC.typeIndex && root.IL ? root.IEC.typeIndex.createIndex((text) => root.IL.parse(text)) : null;

    const projectNames = { known: false, programs: [], blocks: [] };

    /** Reads .hd interfaces, .st algorithm interfaces and .decl user types; open drafts win. */
    async function scanHolonFiles() {
      if ((!holonIndex && !stIndex && !typeIndex) || !rootNode) return;
      const hdFiles = [];
      const stFiles = [];
      const declFiles = [];
      const wrappedFiles = []; // source POUs that may define reusable FUNCTION_BLOCK/FUNCTION types
      const runnableFiles = []; // the programs a project.iec can run: .ld, .fbd, .sfc and .st files
      const walk = (node) =>
        (node.children || []).forEach((child) => {
          if (child.kind === 'directory') return walk(child);
          const ext = extensionOf(child.name);
          if (['ld', 'fbd', 'sfc', 'st'].indexOf(ext) >= 0) runnableFiles.push(child);
          if (['il', 'ld', 'fbd', 'sfc', 'st'].indexOf(ext) >= 0) wrappedFiles.push(child);
          if (ext === 'hd') hdFiles.push(child);
          else if (ext === 'st') stFiles.push(child);
          else if (ext === 'decl') declFiles.push(child);
        });
      walk(rootNode);

      const pf = programFile();
      const infoCache = new Map();
      const sourceInfo = async (file) => {
        const open = tabs.get(file.path);
        if (open) {
          return {
            kind: open.pouKind || null,
            name: open.pouName || (pf && pf.defaultName(file.name)),
            returnType: open.pouReturnType || null,
            text: open.content,
          };
        }
        try {
          const raw = await loadFileText(file);
          if (pf && pf.appliesTo(file.name)) {
            const unwrapped = pf.unwrap(raw);
            if (unwrapped.wrapped && !unwrapped.error) {
              return {
                kind: unwrapped.kind || 'PROGRAM',
                name: unwrapped.name || pf.defaultName(file.name),
                returnType: unwrapped.returnType || null,
                text: unwrapped.body,
              };
            }
            if (!unwrapped.error) {
              return { kind: 'PROGRAM', name: pf.defaultName(file.name), text: unwrapped.body };
            }
            return { kind: null, name: null, text: raw, error: unwrapped.error };
          }
          return { kind: null, name: null, text: raw };
        } catch (error) {
          // A file that cannot be read is left out of the index.
          return null;
        }
      };
      const infoFor = (file) => {
        if (!infoCache.has(file.path)) infoCache.set(file.path, sourceInfo(file));
        return infoCache.get(file.path);
      };

      if (holonIndex) {
        const entries = [];
        for (const file of hdFiles) {
          const open = tabs.get(file.path);
          try {
            entries.push({ path: file.path, text: open ? open.content : await loadFileText(file) });
          } catch (error) {
            // A file that cannot be read is left out of the index.
          }
        }
        holonIndex.replaceAll(entries);
        const clashes = holonIndex.duplicates();
        if (clashes.length)
          ed.note(`The block ${clashes[0].name} is declared in ${clashes[0].paths.join(' and ')}; the first one is used.`);
      }

      if (stIndex) {
        const entries = [];
        for (const file of stFiles) {
          const info = await infoFor(file);
          if (info && info.kind === 'PROGRAM')
            entries.push({
              path: file.path,
              text: info.text,
              name: info.name || (pf && pf.defaultName(file.name)),
            });
        }
        stIndex.replaceAll(entries);
        const clashes = stIndex.duplicates();
        if (clashes.length)
          ed.note(`The algorithm ${clashes[0].name} is declared in ${clashes[0].paths.join(' and ')}; the first one is used.`);
      }

      if (typeIndex) {
        const entries = [];
        for (const file of declFiles) {
          const open = tabs.get(file.path);
          try {
            entries.push({ path: file.path, text: open ? open.content : await loadFileText(file) });
          } catch (error) {
            // A file that cannot be read is left out of the index.
          }
        }
        for (const file of wrappedFiles) {
          const info = await infoFor(file);
          if (info && (info.kind === 'FUNCTION_BLOCK' || info.kind === 'FUNCTION'))
            entries.push({
              path: file.path,
              text: info.text,
              meta: { kind: info.kind, name: info.name, returnType: info.returnType || null },
            });
        }
        typeIndex.replaceAll(entries);
        const clashes = typeIndex.duplicates();
        if (clashes.length)
          ed.note(`The declaration ${clashes[0].name} is defined in ${clashes[0].paths.join(' and ')}; the first one is used.`);
      }

      // What a project file may name: runnable PROGRAM files (named by their wrapper)
      // and the .hd blocks. FUNCTION_BLOCK and FUNCTION files are reusable, not runnable.
      {
        const infos = await Promise.all(runnableFiles.map((file) => infoFor(file)));
        projectNames.programs = runnableFiles
          .map((file, index) => {
            const info = infos[index];
            return info && info.kind === 'PROGRAM'
              ? info.name || (pf && pf.defaultName(file.name))
              : null;
          })
          .filter(Boolean);
        projectNames.blocks = holonIndex ? holonIndex.names() : [];
        projectNames.known = true;
      }

      const tab = activeTab();
      if (tab) ed.update();
    }
    // Files with a graphical layout kept in a companion .json file: .fbd and .hd.
    const hasSidecar = (name) => ['fbd', 'hd'].indexOf(extensionOf(name)) >= 0;
    const hdLayoutLib = () => root.IEC && root.IEC.hdLayout;
    function sidecarNameFor(name) {
      if (extensionOf(name) === 'hd') {
        const lib = hdLayoutLib();
        return lib ? lib.sidecarName(name) : String(name || '').replace(/\.hd$/i, '.json');
      }
      return fbdSidecarName(name);
    }
    /** Gives each editor its own layout: the active file's, and an empty one to the other. */
    function applyLayoutDocument(tab) {
      const ext = tab ? extensionOf(tab.name) : '';
      if (ed.fbd && ed.fbd.setLayoutDocument) ed.fbd.setLayoutDocument(ext === 'fbd' ? tab.layoutDocument : null);
      if (ed.hd && ed.hd.setLayoutDocument) ed.hd.setLayoutDocument(ext === 'hd' ? tab.layoutDocument : null);
    }
    function findFileDescriptor(node, path) {
      if (!node || !node.children) return null;
      for (const child of node.children) {
        if (child.kind === 'file' && child.path === path) return child;
        if (child.kind === 'directory') {
          const found = findFileDescriptor(child, path);
          if (found) return found;
        }
      }
      return null;
    }
    async function loadLayoutSidecar(descriptor) {
      if (!hasSidecar(descriptor.name)) return { document: null, content: '', handle: null };
      const isHd = extensionOf(descriptor.name) === 'hd';
      const sidecarName = sidecarNameFor(descriptor.name);
      const sidecarPath = joinPath(parentPath(descriptor.path), sidecarName);
      try {
        let handle = null;
        let file = null;
        if (descriptor.handle && rootHandle) {
          const parent = await directoryHandle(parentPath(descriptor.path), false);
          handle = await parent.getFileHandle(sidecarName);
          file = await handle.getFile();
        } else {
          const sidecar = findFileDescriptor(rootNode, sidecarPath);
          if (sidecar) file = sidecar.file || (sidecar.handle && await sidecar.handle.getFile());
          if (!file) return { document: null, content: '', handle: null };
        }
        if (!file) return { document: null, content: '', handle };
        const rawContent = await file.text();
        let document = null;
        let content = '';
        try {
          document = JSON.parse(rawContent);
          if (isHd && hdLayoutLib()) {
            const normalized = hdLayoutLib().normalize(document);
            if (normalized.notice) ed.note(`${sidecarPath}: ${normalized.notice}`);
            document = normalized.document;
            content = hdLayoutLib().serialize(document);
          } else content = root.IEC && root.IEC.fbdLayout
            ? root.IEC.fbdLayout.serialize(document)
            : JSON.stringify(document, null, 2) + '\n';
        } catch (error) {
          ed.note(`Could not read ${sidecarPath}: ${error.message}. A fresh layout will be used.`);
        }
        return { document, content, handle, path: document ? sidecarPath : null, name: document ? sidecarName : null };
      } catch (error) {
        // A missing sidecar is normal; the first free-layout save creates it.
        if (error && error.name === 'NotFoundError') return { document: null, content: '', handle: null };
        throw error;
      }
    }
    function hasLayoutMetadata(document) {
      const diagrams = document && document.diagrams;
      return !!(diagrams && Object.keys(diagrams).some((name) => {
        const item = diagrams[name] || {};
        return item.layout === 'free' || Object.keys(item.blocks || {}).length ||
          Object.keys(item.wires || {}).length || (item.inputOrder || []).length || (item.outputOrder || []).length;
      }));
    }
    function layoutContentFor(tab) {
      const document = tab.layoutDocument;
      if (extensionOf(tab.name) === 'hd') {
        const lib = hdLayoutLib();
        const used = document && (document.outline || Object.keys(document.blocks || {}).length || Object.keys(document.wires || {}).length);
        return lib && used ? lib.serialize(document) : '';
      }
      return hasLayoutMetadata(document)
        ? root.IEC && root.IEC.fbdLayout ? root.IEC.fbdLayout.serialize(document) : JSON.stringify(document, null, 2) + '\n'
        : '';
    }
    function reconcileTabLayout(tab) {
      if (tab && extensionOf(tab.name) === 'hd') {
        // Drop positions of instances that no longer exist, but only when the source parses.
        const lib = hdLayoutLib();
        const parser = (root.IEC && root.IEC.il) || root.IL;
        if (lib && parser && tab.layoutDocument) {
          try {
            const names = [];
            const wireKeys = [];
            parser.parse(tab.content).items.forEach((item) =>
              (item.body || []).forEach((b) => {
                if (b.type === 'VarBlock') b.vars.forEach((v) => names.push(v.name));
                if (b.type === 'Connect') b.to.forEach((target) => wireKeys.push(`${b.from}->${target}`));
              }),
            );
            tab.layoutDocument = lib.prune(tab.layoutDocument, names, wireKeys);
          } catch (error) {
            // Invalid source stays editable; keep the layout as it is.
          }
          if (tab.path === activePath && ed.hd && ed.hd.setLayoutDocument) ed.hd.setLayoutDocument(tab.layoutDocument);
        }
        tab.layoutContent = layoutContentFor(tab);
        return;
      }
      if (!tab || extensionOf(tab.name) !== 'fbd') return;
      const layout = root.IEC && root.IEC.fbdLayout;
      const parser = root.IEC && root.IEC.il;
      if (layout && parser && typeof parser.parse === 'function') {
        try {
          const ast = parser.parse(tab.content);
          tab.layoutDocument = layout.syncWithAst(tab.layoutDocument, ast);
        } catch (error) {
          // Invalid source remains editable. Do not destroy metadata until it parses.
        }
      }
      if (tab.path === activePath && ed.fbd && ed.fbd.setLayoutDocument) {
        ed.fbd.setLayoutDocument(tab.layoutDocument);
      }
      tab.layoutContent = layoutContentFor(tab);
    }
    async function directoryHandle(path, create) {
      let handle = rootHandle;
      for (const part of path.split('/').filter(Boolean)) handle = await handle.getDirectoryHandle(part, { create: !!create });
      return handle;
    }
    async function refreshWorkspace() {
      if (!rootHandle) return;
      rootNode = await readDirectory(rootHandle, '');
      renderTree();
      await scanHolonFiles();
    }
    async function createFile(folderPath) {
      try {
        requireWritableWorkspace();
        const requestedName = win.prompt('New file name (include extension):', 'untitled.il');
        if (!requestedName) return;
        if (requestedName.includes('/') || requestedName.includes('\\') || requestedName === '.' || requestedName === '..') throw new Error('Enter a file name, not a path.');
        const pf = programFile();
        const name = pf && pf.kebabCaseFileName ? pf.kebabCaseFileName(requestedName) : requestedName;
        const dir = await directoryHandle(folderPath, false);
        const handle = await dir.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(pf && pf.appliesTo(name) ? pf.wrap('PROGRAM', pf.defaultName(name), '') : '');
        await writable.close();
        await refreshWorkspace();
        await openFile({ kind: 'file', name, path: joinPath(folderPath, name), handle });
      } catch (error) { ed.note('Could not create file: ' + error.message); }
    }
    async function createFolder(folderPath) {
      try {
        requireWritableWorkspace();
        const name = win.prompt('New folder name:'); if (!name) return;
        if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') throw new Error('Enter a folder name, not a path.');
        const dir = await directoryHandle(folderPath, false);
        await dir.getDirectoryHandle(name, { create: true });
        await refreshWorkspace();
      } catch (error) { ed.note('Could not create folder: ' + error.message); }
    }
    async function renameSelected() {
      try {
        requireWritableWorkspace(); if (!selectedPath) return;
        const oldName = baseName(selectedPath); const requestedName = win.prompt('Rename to:', oldName);
        if (!requestedName) return;
        if (requestedName.includes('/') || requestedName.includes('\\') || requestedName === '.' || requestedName === '..') throw new Error('Enter a name, not a path.');
        const pf = programFile();
        const name = selectedKind === 'file' && pf && pf.kebabCaseFileName
          ? pf.kebabCaseFileName(requestedName)
          : requestedName;
        if (name === oldName) return;
        const parent = await directoryHandle(parentPath(selectedPath), false);
        const targetPath = joinPath(parentPath(selectedPath), name);
        let targetSidecar = null;
        if (selectedKind === 'directory') {
          const source = await parent.getDirectoryHandle(oldName);
          const target = await parent.getDirectoryHandle(name, { create: true });
          await copyDirectory(source, target);
          await parent.removeEntry(oldName, { recursive: true });
        } else {
          const source = await parent.getFileHandle(oldName);
          const target = await parent.getFileHandle(name, { create: true });
          const writable = await target.createWritable();
          await writable.write(await (await source.getFile()).arrayBuffer());
          await writable.close();
          if (extensionOf(oldName) === 'fbd' && extensionOf(name) === 'fbd') {
            targetSidecar = await copyFileEntry(parent, fbdSidecarName(oldName), parent, fbdSidecarName(name));
            if (targetSidecar) await removeFileIfPresent(parent, fbdSidecarName(oldName));
          }
          await parent.removeEntry(oldName);
        }
        if (tabs.has(selectedPath)) {
          const tab = tabs.get(selectedPath);
          tab.path = targetPath;
          tab.name = name;
          tab.handle = selectedKind === 'file' ? await parent.getFileHandle(name) : null;
          if (selectedKind === 'file') {
            tab.layoutHandle = extensionOf(name) === 'fbd' ? targetSidecar : null;
            tab.layoutPath = extensionOf(name) === 'fbd' && targetSidecar ? joinPath(parentPath(targetPath), fbdSidecarName(name)) : null;
            tab.layoutName = extensionOf(name) === 'fbd' && targetSidecar ? fbdSidecarName(name) : null;
          }
          replaceTabPath(selectedPath, targetPath, tab);
          if (activePath === selectedPath) activePath = targetPath;
        }
        selectedPath = targetPath; await refreshWorkspace(); renderTabs();
      } catch (error) { ed.note('Could not rename item: ' + error.message); }
    }
    async function copyDirectory(source, target) {
      for await (const [name, entry] of source.entries()) {
        if (entry.kind === 'directory') await copyDirectory(entry, await target.getDirectoryHandle(name, { create: true }));
        else { const file = await entry.getFile(); const out = await (await target.getFileHandle(name, { create: true })).createWritable(); await out.write(await file.arrayBuffer()); await out.close(); }
      }
    }
    async function copyFileEntry(sourceParent, sourceName, targetParent, targetName) {
      let source;
      try { source = await sourceParent.getFileHandle(sourceName); }
      catch (error) { if (error && error.name === 'NotFoundError') return null; throw error; }
      const file = await source.getFile();
      const target = await targetParent.getFileHandle(targetName, { create: true });
      const writable = await target.createWritable();
      await writable.write(await file.arrayBuffer());
      await writable.close();
      return target;
    }
    async function removeFileIfPresent(parent, name) {
      try { await parent.removeEntry(name); }
      catch (error) { if (!error || error.name !== 'NotFoundError') throw error; }
    }
    async function deleteSelected() {
      try {
        requireWritableWorkspace(); if (!selectedPath) return;
        const deletedPath = selectedPath;
        const deletedKind = selectedKind;
        const affectedTabs = Array.from(tabs.entries()).filter(([path]) =>
          path === deletedPath || path.startsWith(deletedPath + '/')
        );
        if (activePath && affectedTabs.some(([path]) => path === activePath)) syncActiveDraft();

        // Resolve every dirty-tab confirmation before touching the filesystem. A
        // cancelled confirmation must never leave a file deleted on disk.
        for (const [, tab] of affectedTabs) {
          if (tab.dirty && !win.confirm('Discard unsaved changes to ' + tab.name + '?')) return;
        }
        const label = deletedKind === 'directory' ? 'folder and all its contents' : 'file';
        if (!win.confirm('Permanently delete this ' + label + '?\n' + deletedPath)) return;

        const parent = await directoryHandle(parentPath(deletedPath), false);
        await parent.removeEntry(baseName(deletedPath), { recursive: deletedKind === 'directory' });
        if (deletedKind === 'file' && extensionOf(baseName(deletedPath)) === 'fbd') {
          await removeFileIfPresent(parent, fbdSidecarName(baseName(deletedPath)));
        }
        for (const [path] of affectedTabs) tabs.delete(path);
        if (activePath === deletedPath || (activePath && activePath.startsWith(deletedPath + '/'))) {
          activePath = null;
          els.source.value = '';
          if (ed.fbd && ed.fbd.setLayoutDocument) ed.fbd.setLayoutDocument(null);
          ed.mode.setForFile('untitled.il');
          ed.history.reset('', ed.fbd && ed.fbd.getLayoutHistorySnapshot ? ed.fbd.getLayoutHistorySnapshot() : null);
          ed.sel.clear();
          ed.update();
        }
        selectedPath = ''; await refreshWorkspace(); renderTabs();
      } catch (error) { ed.note('Could not delete item: ' + error.message); }
    }
    async function duplicateSelected() {
      try {
        requireWritableWorkspace(); if (!selectedPath || selectedKind !== 'file') return;
        const parent = await directoryHandle(parentPath(selectedPath), false); const oldName = baseName(selectedPath);
        const dot = oldName.lastIndexOf('.'); const stem = dot > 0 ? oldName.slice(0, dot) : oldName; const ext = dot > 0 ? oldName.slice(dot) : '';
        let name = stem + ' copy' + ext; let n = 2;
        while (true) { try { await parent.getFileHandle(name); name = stem + ' copy ' + n++ + ext; } catch (_) { break; } }
        await copyFileEntry(parent, oldName, parent, name);
        if (extensionOf(oldName) === 'fbd') await copyFileEntry(parent, fbdSidecarName(oldName), parent, fbdSidecarName(name));
        await refreshWorkspace();
      } catch (error) { ed.note('Could not duplicate file: ' + error.message); }
    }
    function showContextMenu(x, y) {
      doc.getElementById('fileContextMenu')?.remove();
      const menu = doc.createElement('div'); menu.id = 'fileContextMenu'; menu.className = 'file-context-menu';
      const actions = [['New File', () => createFile(selectedKind === 'directory' ? selectedPath : parentPath(selectedPath))], ['New Folder', () => createFolder(selectedKind === 'directory' ? selectedPath : parentPath(selectedPath))], ['Rename', renameSelected], ['Duplicate', duplicateSelected], ['Move to…', moveSelected], ['Delete', deleteSelected], ['Refresh', refreshWorkspace]];
      actions.forEach(([label, action]) => { const b = doc.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', () => { menu.remove(); action(); }); menu.appendChild(b); });
      menu.style.left = Math.max(4, Math.min(x, win.innerWidth - 170)) + 'px'; menu.style.top = Math.max(4, Math.min(y, win.innerHeight - 220)) + 'px'; doc.body.appendChild(menu);
      const dismiss = (event) => { if (!menu.contains(event.target)) { menu.remove(); doc.removeEventListener('pointerdown', dismiss); } }; win.setTimeout(() => doc.addEventListener('pointerdown', dismiss), 0);
    }

    async function saveAll() {
      syncActiveDraft();
      const pending = Array.from(tabs.values()).filter((tab) => tab.dirty);
      for (const tab of pending) await saveTab(tab);
      renderTabs();
      const unsavedLayouts = Array.from(tabs.values()).filter((tab) => tab.layoutDirty && extensionOf(tab.name) === 'fbd');
      if (!rootHandle && unsavedLayouts.length) {
        ed.note(`Saved downloadable source files. ${unsavedLayouts.length} FBD layout sidecar(s) still need a File System Access workspace to save.`);
      } else {
        ed.info('Save All finished.');
      }
    }

    async function moveSelected() {
      try {
        requireWritableWorkspace(); if (!selectedPath) return;
        const destinationPath = win.prompt('Move to folder path (relative to workspace root; leave blank for root):', parentPath(selectedPath));
        if (destinationPath === null) return;
        const destination = await directoryHandle(destinationPath, false);
        const oldParent = await directoryHandle(parentPath(selectedPath), false); const name = baseName(selectedPath);
        if (destinationPath === selectedPath || selectedPath.startsWith(destinationPath ? destinationPath + '/' : '\0')) throw new Error('A folder cannot be moved into itself or its own child.');
        if (selectedKind === 'directory') {
          const source = await oldParent.getDirectoryHandle(name); const target = await destination.getDirectoryHandle(name, { create: true });
          await copyDirectory(source, target); await oldParent.removeEntry(name, { recursive: true });
        } else {
          const source = await oldParent.getFileHandle(name); const target = await destination.getFileHandle(name, { create: true });
          const out = await target.createWritable(); await out.write(await (await source.getFile()).arrayBuffer()); await out.close();
          if (extensionOf(name) === 'fbd') {
            const movedSidecar = await copyFileEntry(oldParent, fbdSidecarName(name), destination, fbdSidecarName(name));
            if (movedSidecar) await removeFileIfPresent(oldParent, fbdSidecarName(name));
          }
          await oldParent.removeEntry(name);
        }
        const newPath = joinPath(destinationPath, name);
        for (const [path, tab] of Array.from(tabs.entries())) if (path === selectedPath || path.startsWith(selectedPath + '/')) {
          const nextPath = newPath + path.slice(selectedPath.length);
          const oldLayoutPath = tab.layoutPath;
          tab.path = nextPath;
          replaceTabPath(path, tab.path, tab);
          if (activePath === path) activePath = tab.path;
          if (selectedKind === 'file') {
            tab.handle = await destination.getFileHandle(name);
            if (extensionOf(name) === 'fbd' && tab.layoutPath) {
              tab.layoutPath = joinPath(parentPath(newPath), fbdSidecarName(name));
              tab.layoutName = fbdSidecarName(name);
              try { tab.layoutHandle = await destination.getFileHandle(fbdSidecarName(name)); }
              catch (error) { if (error && error.name === 'NotFoundError') tab.layoutHandle = null; else throw error; }
            }
          } else if (oldLayoutPath) {
            tab.layoutPath = newPath + oldLayoutPath.slice(selectedPath.length);
            const parent = await directoryHandle(parentPath(tab.layoutPath), false);
            try { tab.layoutHandle = await parent.getFileHandle(baseName(tab.layoutPath)); }
            catch (error) { if (error && error.name === 'NotFoundError') tab.layoutHandle = null; else throw error; }
            tab.handle = await directoryHandle(parentPath(tab.path), false).then((parentHandle) => parentHandle.getFileHandle(baseName(tab.path)));
          } else if (tab.handle) {
            tab.handle = await directoryHandle(parentPath(tab.path), false).then((parentHandle) => parentHandle.getFileHandle(baseName(tab.path)));
          }
        }
        selectedPath = newPath; await refreshWorkspace(); renderTabs();
      } catch (error) { ed.note('Could not move item: ' + error.message); }
    }

    async function chooseFolder() {
      if (typeof win.showDirectoryPicker === 'function') {
        try {
          const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
          const tree = await readDirectory(handle, '');
          setWorkspace(handle.name, tree, handle);
        } catch (error) {
          if (error && error.name !== 'AbortError') ed.note('Could not open folder: ' + error.message);
        }
      } else {
        els.folderInput.click();
      }
    }

    els.openFolder.addEventListener('click', chooseFolder);
    doc.addEventListener('click', (event) => { if (!event.target.closest('.file-context-menu')) doc.getElementById('fileContextMenu')?.remove(); });
    els.save.addEventListener('click', saveActive);
    els.folderInput.addEventListener('change', () => {
      const files = Array.from(els.folderInput.files || []);
      els.folderInput.value = '';
      if (!files.length) return;
      const tree = fallbackDirectory(files);
      setWorkspace(tree.name, tree, null);
    });
    els.source.addEventListener('input', syncActiveDraft);
    ed.onSourceUpdate = syncActiveDraft;
    ed.resolveBlock = holonIndex ? (name) => holonIndex.resolve(name) || (root.IEC.hdEventBlocks && root.IEC.hdEventBlocks.resolve(name)) : (root.IEC.hdEventBlocks ? (name) => root.IEC.hdEventBlocks.resolve(name) : null);
    ed.resolveProgram = stIndex ? (name) => stIndex.resolve(name) : null;
    // The names a project.iec may use; empty until a folder was scanned, so nothing is reported missing before then.
    ed.projectContext = () => (projectNames.known ? { programs: projectNames.programs, blocks: projectNames.blocks } : {});
    ed.resolveType = typeIndex ? (name) => typeIndex.resolve(name) : null;
    ed.projectTypes = typeIndex ? () => typeIndex.nodes() : null;
    ed.validateSource = (ast) => {
      const tab = activeTab();
      const pf = programFile();
      if (!tab || !pf || !pf.appliesTo(tab.name)) return null;
      return pf.validateSource(ast, {
        kind: tab.pouKind,
        name: tab.pouName,
        returnType: tab.pouReturnType || null,
      });
    };
    ed.holonNames = holonIndex ? () => holonIndex.names() : null;
    ed.onLayoutUpdate = syncActiveDraft;

    doc.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's') {
        event.preventDefault();
        saveActive();
      } else if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'k') {
        event.preventDefault(); saveAll();
      }
    });
    win.addEventListener('beforeunload', (event) => {
      syncActiveDraft();
      if (Array.from(tabs.values()).some((tab) => tab.dirty)) {
        event.preventDefault();
        event.returnValue = '';
      }
    });

    renderTree();
    renderTabs();

    const api = {
      chooseFolder,
      openFile,
      saveActive,
      saveAll,
      canTogglePouWrapper,
      isPouWrapperShown: () => showPouWrapper,
      setPouWrapperShown,
      togglePouWrapper,
      get activePath() {
        return activePath;
      },
      get fileCount() {
        return countFiles(rootNode);
      },
    };
    ed.workspace = api;
    return api;
  }

  function countFiles(node) {
    if (!node) return 0;
    return node.children.reduce(
      (count, child) => count + (child.kind === 'file' ? 1 : countFiles(child)),
      0,
    );
  }

  (root.IEC = root.IEC || {}).workspace = { install, reorderPaths, findPairedSidecars };
  if (typeof module !== 'undefined' && module.exports) module.exports = { install, reorderPaths, findPairedSidecars };
})(typeof self !== 'undefined' ? self : this);
