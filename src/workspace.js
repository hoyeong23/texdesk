// The editor screen: top bar, file tree, source editor, PDF preview and log.

import { strToU8, zipSync } from '../lib/vendor.js';
import { Compiler, ENGINES, REMOTE_ENDPOINT } from './compiler.js';
import { Editor } from './editor.js';
import { GitHub } from './github.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { encodeInvite, guestAuthor, inviteUrl, isClassicToken, setGuestName } from './invite.js';
import { PdfView } from './pdfview.js';
import { applyTheme } from './theme.js';
import { confirmDialog, modal, popupMenu, promptDialog, toast } from './ui.js';
import {
  ICONS, clear, debounce, decodeUtf8, downloadBlob, el, extensionOf, formatBytes, icon, isImagePath,
  looksLikeText, normalizePath, readSetting, writeSetting,
} from './util.js';

let sharedCompiler = null; // the TeX engine is expensive to start; keep one per page

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', pdf: 'application/pdf' };

/**
 * @param {HTMLElement} root
 * @param {{project: import('./project.js').Project, user: object|null, onHome: () => void, onLogout: () => void, describeError: (error: unknown) => string}} options
 */
export function mountWorkspace(root, { project, user, onHome, onLogout, describeError }) {
  const projectKey = `texdesk.project:${project.id}`;
  const projectPrefs = readSetting(projectKey, {});
  const saveProjectPrefs = () => writeSetting(projectKey, projectPrefs);
  const pref = (key, fallback) => readSetting(`texdesk.${key}`, fallback);

  let currentPath = null;
  let issues = [];
  let rawLog = '';
  let lastPdf = null;
  let compiling = false;
  let compileAgain = false;
  let previewTab = 'pdf';
  let completionData = null;
  let objectUrl = null;
  const collapsed = new Set(projectPrefs.collapsed || []);
  const readOnly = !project.local && !project.canWrite;

  project.autosave = () => pref('autosave', true);

  // ------------------------------------------------------------ main file and engine

  function mainFile() {
    if (projectPrefs.main && project.get(projectPrefs.main)) return projectPrefs.main;
    const tex = project.listFiles().filter((file) => !file.binary && file.path.endsWith('.tex'));
    const candidates = tex.filter((file) => /\\documentclass/.test(file.text));
    const pool = candidates.length ? candidates : tex;
    const depth = (file) => file.path.split('/').length;
    const priority = (file) => (/(^|\/)(main|paper|manuscript|ms|article|thesis)\.tex$/.test(file.path) ? 0 : 1);
    pool.sort((a, b) => depth(a) - depth(b) || priority(a) - priority(b) || a.path.localeCompare(b.path));
    return pool.length ? pool[0].path : null;
  }

  function engine() {
    if (projectPrefs.engine && ENGINES[projectPrefs.engine]) return projectPrefs.engine;
    const main = project.get(mainFile() || '');
    if (main && !main.binary) {
      const magic = /%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*([A-Za-z]+)/i.exec(main.text.slice(0, 2000));
      if (magic && ENGINES[magic[1].toLowerCase()]) return magic[1].toLowerCase();
      if (/\\usepackage(\[[^\]]*\])?\{[^}]*\b(fontspec|xeCJK|polyglossia|unicode-math)\b/.test(main.text)) return 'xelatex';
    }
    return 'pdflatex';
  }

  // ------------------------------------------------------------ skeleton

  const statusPill = el('button', { class: 'status-pill', type: 'button' });
  const compileLabel = el('span', {}, t('compile'));
  const compileButton = el('button', { class: 'btn btn-primary compile-btn', type: 'button', title: `${t('compile')} (Ctrl+Enter)`, onclick: () => compile() }, icon(ICONS.play, 13), compileLabel);
  const compileMenuButton = el('button', { class: 'btn btn-primary compile-more', type: 'button', 'aria-label': t('compileOptions'), onclick: () => openCompileMenu() }, icon('M6 9l6 6 6-6', 14));

  const topbar = el('header', { class: 'topbar' },
    el('div', { class: 'topbar-left' },
      el('button', { class: 'brand', type: 'button', title: t('allProjects'), onclick: onHome }, el('span', { class: 'brand-mark' }, 'TeX'), el('span', { class: 'brand-name' }, 'Desk')),
      el('div', { class: 'project-name' },
        project.local
          ? el('span', { class: 'project-repo' }, t('demoProject'))
          : [el('span', { class: 'project-owner' }, `${project.owner} /`), el('span', { class: 'project-repo' }, project.repo), el('span', { class: 'chip' }, project.branch)]),
      statusPill),
    el('div', { class: 'topbar-right' },
      el('div', { class: 'btn-group' }, compileButton, compileMenuButton),
      project.local || (user && user.guest) ? null : el('button', { class: 'btn', type: 'button', onclick: () => openShare() }, icon(ICONS.share, 15), el('span', { class: 'btn-text' }, t('share'))),
      project.local ? null : el('button', { class: 'btn', type: 'button', onclick: () => openHistory() }, icon(ICONS.history, 15), el('span', { class: 'btn-text' }, t('history'))),
      el('button', { class: 'btn', type: 'button', onclick: (event) => openDownloadMenu(event.currentTarget) }, icon(ICONS.download, 15), el('span', { class: 'btn-text' }, t('download'))),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('settings'), title: t('settings'), onclick: () => openSettings() }, icon(ICONS.settings, 17))));

  const treeEl = el('div', { class: 'tree', role: 'tree' });
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true });
  let uploadTarget = '';
  const sidebar = el('aside', { class: 'sidebar' },
    el('div', { class: 'pane-head' },
      el('span', { class: 'pane-title' }, t('files')),
      readOnly ? null : el('div', { class: 'pane-tools' },
        el('button', { class: 'icon-btn', type: 'button', title: t('newFile'), 'aria-label': t('newFile'), onclick: () => newFile('') }, icon(ICONS.filePlus)),
        el('button', { class: 'icon-btn', type: 'button', title: t('upload'), 'aria-label': t('upload'), onclick: () => { uploadTarget = ''; fileInput.click(); } }, icon(ICONS.upload)))),
    treeEl, fileInput);

  const pathLabel = el('span', { class: 'path-label' });
  const editorHost = el('div', { class: 'editor-host' });
  const binaryView = el('div', { class: 'binary-view', hidden: true });
  const editorPane = el('section', { class: 'editor-pane' },
    el('div', { class: 'pane-head' }, pathLabel, readOnly ? el('span', { class: 'chip chip-warn' }, t('readOnly')) : null),
    editorHost, binaryView);

  const pdfTab = el('button', { class: 'tab active', type: 'button', role: 'tab', onclick: () => showPreviewTab('pdf') }, 'PDF');
  const logCount = el('span', { class: 'tab-count', hidden: true });
  const logTab = el('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => showPreviewTab('log') }, t('log'), logCount);
  const zoomLabel = el('span', { class: 'zoom-label' }, '100%');
  const pdfHost = el('div', { class: 'pdf-host' });
  const logHost = el('div', { class: 'log-host', hidden: true });
  const emptyPreview = el('div', { class: 'preview-empty' }, el('p', {}, t('previewEmpty')), el('p', { class: 'hint' }, 'Ctrl + Enter'));
  const stageBanner = el('div', { class: 'stage-banner', hidden: true });
  const previewPane = el('section', { class: 'preview-pane' },
    el('div', { class: 'pane-head' },
      el('div', { class: 'tabs', role: 'tablist' }, pdfTab, logTab),
      el('div', { class: 'pane-tools' },
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('zoomOut'), title: t('zoomOut'), onclick: () => pdf.zoomOut() }, icon(ICONS.zoomOut)),
        zoomLabel,
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('zoomIn'), title: t('zoomIn'), onclick: () => pdf.zoomIn() }, icon(ICONS.zoomIn)))),
    el('div', { class: 'preview-body' }, pdfHost, logHost, emptyPreview, stageBanner));

  const sidebarGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' });
  const previewGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' });
  const workspace = el('div', { class: 'workspace' }, sidebar, sidebarGutter, editorPane, previewGutter, previewPane);
  clear(root).append(el('div', { class: 'screen editor-screen' }, topbar, workspace));

  // ------------------------------------------------------------ components

  const editor = new Editor(editorHost, {
    onChange: (path, text) => {
      project.setText(path, text);
      completionData = null;
      markDirtyRow(path);
      if (pref('autocompile', false)) autoCompile();
    },
    onSave: () => saveAndCompile(),
    onCompile: () => compile(),
    getProjectData: () => projectData(),
  });
  editor.setWrap(pref('wrap', true));

  const pdf = new PdfView(pdfHost, { onZoom: (zoom) => { zoomLabel.textContent = `${Math.round(zoom * 100)}%`; } });

  if (!sharedCompiler) sharedCompiler = new Compiler();
  sharedCompiler.onStage = (stage) => showStage(stage);
  const autoCompile = debounce(() => compile(), 2500);

  // ------------------------------------------------------------ layout: resizable panes

  function applyLayout() {
    const total = workspace.clientWidth || window.innerWidth;
    const sidebarWidth = Math.min(Math.max(pref('sidebarWidth', 232), 150), Math.max(150, total * 0.4));
    const previewWidth = Math.min(Math.max(pref('previewFraction', 0.46) * total, 240), Math.max(240, total - sidebarWidth - 280));
    sidebar.style.width = `${sidebarWidth}px`;
    previewPane.style.width = `${previewWidth}px`;
  }

  function makeResizable(gutter, onMove) {
    gutter.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      gutter.setPointerCapture(event.pointerId);
      document.body.classList.add('resizing');
      const move = (moveEvent) => { onMove(moveEvent.clientX); applyLayout(); };
      const up = () => {
        document.body.classList.remove('resizing');
        gutter.removeEventListener('pointermove', move);
        gutter.removeEventListener('pointerup', up);
        gutter.removeEventListener('pointercancel', up);
      };
      gutter.addEventListener('pointermove', move);
      gutter.addEventListener('pointerup', up);
      gutter.addEventListener('pointercancel', up);
    });
  }
  makeResizable(sidebarGutter, (x) => writeSetting('texdesk.sidebarWidth', x - workspace.getBoundingClientRect().left));
  makeResizable(previewGutter, (x) => {
    const rect = workspace.getBoundingClientRect();
    writeSetting('texdesk.previewFraction', Math.min(0.8, Math.max(0.15, (rect.right - x) / rect.width)));
  });
  const onResize = () => applyLayout();
  window.addEventListener('resize', onResize);
  applyLayout();

  // ------------------------------------------------------------ status

  function updateStatus() {
    const status = project.local && project.status === 'synced' ? 'local' : project.status;
    const text = {
      synced: t('statusSynced'), local: t('statusLocal'), dirty: t('statusDirty'), saving: t('statusSaving'), pulling: t('statusPulling'),
      error: t('statusError'), offline: t('statusOffline'), readonly: t('readOnly'), loading: t('loading'),
    }[status] || status;
    statusPill.className = `status-pill status-${status}`;
    clear(statusPill).append(el('span', { class: 'status-dot' }), text);
    statusPill.title = status === 'error' && project.lastError ? describeError(project.lastError) : status === 'dirty' ? t('saveNow') : '';
  }
  statusPill.addEventListener('click', () => {
    if (['dirty', 'error', 'offline'].includes(project.status)) save();
  });

  async function save(message) {
    try {
      await project.sync(message);
    } catch (error) {
      toast(`${t('saveFailed')}: ${describeError(error)}`, { type: 'error', timeout: 7000 });
    }
  }

  async function saveAndCompile() {
    if (!readOnly) save();
    compile();
  }

  // ------------------------------------------------------------ file tree

  function renderTree() {
    const rootDir = { dirs: new Map(), files: [] };
    for (const file of project.listFiles()) {
      const segments = file.path.split('/');
      let dir = rootDir;
      for (const segment of segments.slice(0, -1)) {
        if (!dir.dirs.has(segment)) dir.dirs.set(segment, { dirs: new Map(), files: [] });
        dir = dir.dirs.get(segment);
      }
      dir.files.push(file);
    }
    const main = mainFile();
    clear(treeEl);
    const renderDir = (dir, prefix, depth) => {
      for (const [name, child] of [...dir.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        const path = prefix + name;
        const open = !collapsed.has(path);
        const row = el('div', {
          class: 'tree-row tree-dir', role: 'treeitem', tabindex: '0', 'aria-expanded': String(open), style: { paddingLeft: `${8 + depth * 14}px` },
          onclick: () => toggleDir(path),
          onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleDir(path); } },
        },
        el('span', { class: `tree-chevron ${open ? 'open' : ''}` }, icon(ICONS.chevron, 13)),
        icon(ICONS.folder, 15), el('span', { class: 'tree-name' }, name),
        readOnly ? null : rowMenuButton((button) => openDirMenu(button, path)));
        treeEl.append(row);
        if (open) renderDir(child, `${path}/`, depth + 1);
      }
      for (const file of dir.files.sort((a, b) => a.path.localeCompare(b.path))) {
        const name = file.path.split('/').pop();
        const row = el('div', {
          class: `tree-row tree-file ${file.path === currentPath ? 'selected' : ''}`, role: 'treeitem', tabindex: '0',
          dataset: { path: file.path }, style: { paddingLeft: `${8 + depth * 14 + 17}px` },
          'aria-selected': String(file.path === currentPath),
          onclick: () => openFile(file.path),
          onkeydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); openFile(file.path); } },
        },
        icon(isImagePath(file.path) || extensionOf(file.path) === 'pdf' ? ICONS.image : ICONS.file, 15),
        el('span', { class: 'tree-name' }, name),
        file.path === main ? el('span', { class: 'tree-main', title: t('mainFile') }, icon(ICONS.star, 12)) : null,
        el('span', { class: 'tree-dirty', hidden: !project.isDirty(file), title: t('statusDirty') }),
        rowMenuButton((button) => openFileMenu(button, file.path)));
        treeEl.append(row);
      }
    };
    renderDir(rootDir, '', 0);
    if (!treeEl.firstChild) treeEl.append(el('p', { class: 'tree-empty' }, t('noFiles')));
  }

  function rowMenuButton(open) {
    return el('button', {
      class: 'icon-btn tree-more', type: 'button', 'aria-label': t('more'),
      onclick: (event) => { event.stopPropagation(); open(event.currentTarget); },
      onkeydown: (event) => event.stopPropagation(),
    }, icon(ICONS.more, 15));
  }

  function toggleDir(path) {
    if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
    projectPrefs.collapsed = [...collapsed];
    saveProjectPrefs();
    renderTree();
  }

  function markDirtyRow(path) {
    for (const row of treeEl.querySelectorAll('.tree-file')) {
      if (row.dataset.path !== path) continue;
      const file = project.get(path);
      const dot = row.querySelector('.tree-dirty');
      if (dot && file) dot.hidden = !project.isDirty(file);
    }
  }

  function refreshDirtyMarks() {
    for (const row of treeEl.querySelectorAll('.tree-file')) markDirtyRow(row.dataset.path);
  }

  function openFileMenu(button, path) {
    const file = project.get(path);
    if (!file) return;
    const items = [];
    if (!file.binary && path.endsWith('.tex')) items.push({ label: t('setMain'), icon: ICONS.star, run: () => { projectPrefs.main = path; saveProjectPrefs(); renderTree(); compile(); } });
    items.push({ label: t('downloadFile'), icon: ICONS.download, run: () => downloadBlob(new Blob([file.binary ? file.bytes : file.text]), path.split('/').pop()) });
    if (!readOnly) {
      items.push('separator');
      items.push({ label: t('rename'), icon: ICONS.file, run: () => renameFile(path) });
      items.push({ label: t('delete'), icon: ICONS.close, danger: true, run: () => deleteFiles([path], path) });
    }
    popupMenu(button, items, { align: 'right' });
  }

  function openDirMenu(button, path) {
    popupMenu(button, [
      { label: t('newFileHere'), icon: ICONS.filePlus, run: () => newFile(`${path}/`) },
      { label: t('uploadHere'), icon: ICONS.upload, run: () => { uploadTarget = `${path}/`; fileInput.click(); } },
      'separator',
      { label: t('deleteFolder'), icon: ICONS.close, danger: true, run: () => deleteFiles(project.listFiles().filter((file) => file.path.startsWith(`${path}/`)).map((file) => file.path), `${path}/`) },
    ], { align: 'right' });
  }

  const validateNewPath = (value, except = null) => {
    const path = normalizePath(value);
    if (!path) return t('invalidName');
    if (path !== except && project.get(path)) return t('nameTaken');
    return null;
  };

  async function newFile(prefix) {
    const value = await promptDialog({
      title: t('newFile'), label: t('fileNameLabel'), value: `${prefix}untitled.tex`, confirmLabel: t('create'),
      validate: (input) => validateNewPath(input),
    });
    if (value == null) return;
    const path = normalizePath(value);
    project.createFile(path, '');
    openFile(path);
    editor.focus();
    save(`Add ${path}`);
  }

  async function renameFile(path) {
    const value = await promptDialog({
      title: t('rename'), label: t('fileNameLabel'), value: path, confirmLabel: t('rename'),
      validate: (input) => validateNewPath(input, path),
    });
    if (value == null) return;
    const target = normalizePath(value);
    if (target === path) return;
    if (!project.renameFile(path, target)) return;
    editor.rename(path, target);
    if (projectPrefs.main === path) { projectPrefs.main = target; saveProjectPrefs(); }
    if (currentPath === path) { currentPath = null; openFile(target); }
    save(`Rename ${path} to ${target}`);
  }

  async function deleteFiles(paths, label) {
    if (!paths.length) return;
    const ok = await confirmDialog({ title: t('delete'), message: t('deleteConfirm', { name: label, count: paths.length }), confirmLabel: t('delete'), danger: true });
    if (!ok) return;
    for (const path of paths) {
      project.deleteFile(path);
      editor.close(path);
    }
    if (paths.includes(currentPath)) { currentPath = null; openFile(mainFile() || (project.listFiles()[0] || {}).path); }
    save(`Delete ${label}`);
  }

  async function addUploads(fileList, prefix) {
    const added = [];
    for (const upload of fileList) {
      const path = normalizePath(prefix + upload.name);
      if (!path) continue;
      if (upload.size > 50 * 1024 * 1024) { toast(t('tooLarge', { name: upload.name }), { type: 'warning' }); continue; }
      const bytes = new Uint8Array(await upload.arrayBuffer());
      if (project.get(path)) {
        const ok = await confirmDialog({ title: t('upload'), message: t('overwriteConfirm', { name: path }), confirmLabel: t('overwrite') });
        if (!ok) continue;
        editor.close(path);
      }
      project.createFile(path, looksLikeText(path, bytes) ? decodeUtf8(bytes).replace(/\r\n?/g, '\n') : bytes);
      added.push(path);
    }
    if (!added.length) return;
    toast(t('uploaded', { count: added.length }), { type: 'success' });
    if (!currentPath || added.includes(currentPath)) { currentPath = null; openFile(added[0]); }
    save(`Add ${added.length === 1 ? added[0] : `${added.length} files`}`);
  }

  fileInput.addEventListener('change', () => {
    addUploads([...fileInput.files], uploadTarget);
    fileInput.value = '';
  });
  const onDragOver = (event) => {
    if (readOnly || !event.dataTransfer || ![...event.dataTransfer.types].includes('Files')) return;
    event.preventDefault();
    sidebar.classList.add('drop-target');
  };
  const onDragLeave = (event) => { if (!event.relatedTarget) sidebar.classList.remove('drop-target'); };
  const onDrop = (event) => {
    sidebar.classList.remove('drop-target');
    if (readOnly || !event.dataTransfer || !event.dataTransfer.files.length) return;
    event.preventDefault();
    addUploads([...event.dataTransfer.files], '');
  };
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);

  // ------------------------------------------------------------ opening files

  function openFile(path) {
    const file = path ? project.get(path) : null;
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    if (!file) {
      currentPath = null;
      pathLabel.textContent = '';
      editorHost.hidden = true;
      binaryView.hidden = false;
      clear(binaryView).append(el('p', { class: 'hint' }, t('noFileOpen')));
      renderTree();
      return;
    }
    currentPath = path;
    projectPrefs.open = path;
    saveProjectPrefs();
    clear(pathLabel).append(...path.split('/').flatMap((segment, index, all) => [
      el('span', { class: index === all.length - 1 ? 'path-file' : 'path-dir' }, segment),
      index < all.length - 1 ? el('span', { class: 'path-sep' }, '/') : '',
    ]));
    if (file.binary) {
      editorHost.hidden = true;
      binaryView.hidden = false;
      clear(binaryView);
      const ext = extensionOf(path);
      if (file.bytes && MIME[ext]) {
        objectUrl = URL.createObjectURL(new Blob([file.bytes], { type: MIME[ext] }));
        if (ext === 'pdf') binaryView.append(el('iframe', { class: 'binary-pdf', src: objectUrl, title: path }));
        else binaryView.append(el('img', { class: 'binary-image', src: objectUrl, alt: path }));
      }
      binaryView.append(el('p', { class: 'hint' }, file.skipped ? t('fileSkipped') : `${ext.toUpperCase()} · ${formatBytes(file.bytes ? file.bytes.length : 0)}`));
    } else {
      binaryView.hidden = true;
      editorHost.hidden = false;
      editor.open(path, file.text, readOnly);
      editor.showIssues(issues);
    }
    renderTree();
  }

  function projectData() {
    if (completionData) return completionData;
    const labels = new Set();
    const citations = [];
    const images = [];
    const texFiles = [];
    const bibFiles = [];
    for (const file of project.listFiles()) {
      const ext = extensionOf(file.path);
      if (file.binary) {
        if (isImagePath(file.path) || ['pdf', 'eps'].includes(ext)) images.push(file.path);
        continue;
      }
      if (ext === 'tex') {
        texFiles.push(file.path.replace(/\.tex$/, ''));
        for (const match of file.text.matchAll(/\\label\{([^}]+)\}/g)) labels.add(match[1]);
      } else if (ext === 'bib') {
        bibFiles.push(file.path.replace(/\.bib$/, ''));
        for (const match of file.text.matchAll(/@(\w+)\s*\{\s*([^,\s{}]+)\s*,/g)) {
          if (/^(comment|string|preamble)$/i.test(match[1])) continue;
          const title = /\btitle\s*=\s*[{"]+([^}"]+)/i.exec(file.text.slice(match.index, match.index + 1200));
          citations.push({ key: match[2], detail: title ? title[1].slice(0, 60) : '' });
        }
      }
    }
    completionData = { labels: [...labels].sort(), citations, images, texFiles, bibFiles };
    return completionData;
  }

  // ------------------------------------------------------------ compile

  function showStage(stage) {
    if (!stage || stage.stage !== 'engine') { stageBanner.hidden = true; return; }
    stageBanner.hidden = false;
    clear(stageBanner).append(
      el('span', {}, t('engineLoading')),
      el('div', { class: 'progress' }, el('div', { class: 'progress-bar', style: { width: `${Math.max(4, stage.percent || 0)}%` } })));
  }

  async function compile() {
    if (compiling) { compileAgain = true; return; }
    const main = mainFile();
    if (!main) { toast(t('noMainFile'), { type: 'warning' }); return; }
    autoCompile.cancel();
    compiling = true;
    compileButton.classList.add('busy');
    compileLabel.textContent = t('compiling');
    try {
      const result = await sharedCompiler.compile({ files: project.compileFiles(), main, engine: engine(), useRemote: pref('remotePackages', true) });
      issues = result.issues;
      rawLog = result.rawLog;
      renderLog(result);
      editor.showIssues(issues);
      if (result.pdf) {
        lastPdf = result.pdf;
        emptyPreview.hidden = true;
        await pdf.show(result.pdf);
      }
      const errors = issues.filter((issue) => issue.severity === 'error').length;
      if (!result.success || errors) showPreviewTab('log');
      else if (previewTab === 'log' && !issues.some((issue) => issue.severity === 'warning')) showPreviewTab('pdf');
    } catch (error) {
      issues = [{ severity: 'error', message: String(error && error.message ? error.message : error), file: null, line: null }];
      rawLog = String(error && error.stack ? error.stack : error);
      renderLog({ ms: 0 });
      showPreviewTab('log');
    } finally {
      compiling = false;
      stageBanner.hidden = true;
      compileButton.classList.remove('busy');
      compileLabel.textContent = t('compile');
      if (compileAgain) { compileAgain = false; compile(); }
    }
  }

  function showPreviewTab(tab) {
    previewTab = tab;
    pdfTab.classList.toggle('active', tab === 'pdf');
    logTab.classList.toggle('active', tab === 'log');
    pdfTab.setAttribute('aria-selected', String(tab === 'pdf'));
    logTab.setAttribute('aria-selected', String(tab === 'log'));
    pdfHost.hidden = tab !== 'pdf';
    logHost.hidden = tab !== 'log';
    emptyPreview.hidden = tab !== 'pdf' || !!lastPdf;
  }

  function renderLog(result) {
    const errors = issues.filter((issue) => issue.severity === 'error').length;
    const warnings = issues.filter((issue) => issue.severity === 'warning').length;
    logCount.hidden = !(errors || warnings);
    logCount.textContent = String(errors || warnings);
    logCount.className = `tab-count ${errors ? 'count-error' : 'count-warning'}`;

    const summary = el('div', { class: `log-summary ${errors ? 'has-error' : ''}` },
      errors ? t('logErrors', { count: errors }) : t('logSuccess'),
      warnings ? ` · ${t('logWarnings', { count: warnings })}` : '',
      result && result.ms ? el('span', { class: 'log-time' }, `${(result.ms / 1000).toFixed(1)}s`) : null);
    const list = el('div', { class: 'issue-list' }, issues.map((issue) => {
      const clickable = issue.file && project.get(issue.file);
      return el(clickable ? 'button' : 'div', {
        class: `issue issue-${issue.severity}`, type: clickable ? 'button' : null,
        onclick: clickable ? () => { openFile(issue.file); if (issue.line) editor.gotoLine(issue.line); } : null,
      },
      el('span', { class: 'issue-badge' }, t(`severity_${issue.severity}`)),
      el('span', { class: 'issue-message' }, issue.message),
      issue.file ? el('span', { class: 'issue-where' }, issue.line ? `${issue.file}:${issue.line}` : issue.file) : null);
    }));
    clear(logHost).append(summary, list,
      el('details', { class: 'raw-log', open: errors > 0 && !issues.some((issue) => issue.line) ? true : null },
        el('summary', {}, t('rawLog')), el('pre', {}, rawLog || '')));
  }

  function openCompileMenu() {
    const current = engine();
    popupMenu(compileMenuButton, [
      ...Object.entries(ENGINES).map(([key, value]) => ({
        label: value.label, checked: key === current,
        run: () => { projectPrefs.engine = key; saveProjectPrefs(); compile(); },
      })),
      'separator',
      { label: t('autoCompile'), checked: pref('autocompile', false), run: () => writeSetting('texdesk.autocompile', !pref('autocompile', false)) },
    ], { align: 'right' });
  }

  function openDownloadMenu(button) {
    const base = project.local ? 'paper' : project.repo;
    popupMenu(button, [
      {
        label: t('downloadPdf'), icon: ICONS.file,
        run: () => { if (lastPdf) downloadBlob(new Blob([lastPdf], { type: 'application/pdf' }), `${base}.pdf`); else toast(t('compileFirst'), { type: 'warning' }); },
      },
      {
        label: t('downloadZip'), icon: ICONS.folder,
        run: () => {
          const entries = {};
          for (const file of project.compileFiles()) entries[file.path] = typeof file.content === 'string' ? strToU8(file.content) : file.content;
          downloadBlob(new Blob([zipSync(entries)], { type: 'application/zip' }), `${base}.zip`);
        },
      },
    ], { align: 'right' });
  }

  // ------------------------------------------------------------ dialogs

  function copyRow(url) {
    const input = el('input', { class: 'input', type: 'text', readonly: true, value: url, onfocus: (event) => event.currentTarget.select() });
    const copy = el('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: async () => {
        try { await navigator.clipboard.writeText(url); } catch { input.select(); document.execCommand('copy'); }
        toast(t('linkCopied'), { type: 'success' });
      },
    }, icon(ICONS.copy, 15), t('copyLink'));
    return el('div', { class: 'copy-row' }, input, copy);
  }

  function openShare() {
    const repoName = `${project.owner}/${project.repo}`;
    const repoUrl = `https://github.com/${repoName}`;
    const plainUrl = `${location.origin}${location.pathname}#/${repoName}${project.branch ? `/${project.branch}` : ''}`;
    const tokenUrl = 'https://github.com/settings/personal-access-tokens/new'
      + `?name=${encodeURIComponent(`TeXDesk ${project.repo}`)}&description=${encodeURIComponent('Invite link for co-authors')}`
      + `&target_name=${encodeURIComponent(project.owner)}&contents=write`;
    const external = (href, label) => el('a', { href, target: '_blank', rel: 'noopener' }, label, icon(ICONS.external, 12));

    const tokenInput = el('input', { class: 'input', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('inviteTokenLabel') });
    const passwordInput = el('input', { class: 'input', type: 'text', placeholder: t('invitePasswordOptional'), autocomplete: 'off', spellcheck: 'false', 'aria-label': t('invitePasswordOptional') });
    const error = el('p', { class: 'field-error', role: 'alert' });
    const result = el('div', { class: 'invite-result', hidden: true });
    const create = el('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: async () => {
        const token = tokenInput.value.trim();
        error.textContent = '';
        if (!token) { error.textContent = t('tokenEmpty'); return; }
        if (isClassicToken(token)) { error.textContent = t('inviteClassicRefused'); return; }
        create.disabled = true;
        try {
          const info = await new GitHub(token).repo(project.owner, project.repo);
          if (!(info.permissions && info.permissions.push)) throw new Error(t('inviteNoWrite'));
          const password = passwordInput.value;
          const url = inviteUrl(project.owner, project.repo, project.branch, await encodeInvite(token, password));
          result.hidden = false;
          clear(result).append(
            el('p', { class: 'invite-ready' }, icon(ICONS.check, 15), password ? t('inviteReadyPassword') : t('inviteReady')),
            copyRow(url));
        } catch (failure) {
          error.textContent = describeError(failure);
        } finally {
          create.disabled = false;
        }
      },
    }, t('inviteCreate'));

    modal({
      title: t('shareTitle'),
      wide: true,
      body: [
        el('h3', { class: 'section-title' }, t('inviteTitle')),
        el('p', { class: 'modal-text' }, t('inviteIntro')),
        el('ol', { class: 'steps' },
          el('li', {}, t('inviteStep1'), ' ', external(tokenUrl, t('inviteTokenCreate')), el('span', { class: 'step-detail' }, t('inviteStep1Detail', { repo: repoName }))),
          el('li', {}, t('inviteStep2'))),
        el('div', { class: 'invite-form' }, tokenInput, passwordInput, create),
        error, result,
        el('p', { class: 'hint' }, t('inviteWarning'), ' ', external('https://github.com/settings/personal-access-tokens', t('inviteManage'))),
        el('details', { class: 'share-alt' },
          el('summary', {}, t('shareAccountTitle')),
          el('ol', { class: 'steps' },
            el('li', {}, t('shareStep1'), ' ', external(`${repoUrl}/settings/access`, t('shareInvite'))),
            el('li', {}, t('shareStep2')),
            el('li', {}, t('shareStep3'), ' ', external('https://github.com/settings/tokens/new?scopes=repo&description=TeXDesk', t('shareToken')))),
          copyRow(plainUrl)),
        el('p', { class: 'hint' }, project.isPrivate ? t('sharePrivateNote') : t('sharePublicNote')),
      ],
      actions: [{ label: t('close') }],
    });
  }

  async function openHistory() {
    const list = el('div', { class: 'commit-list' }, el('p', { class: 'hint' }, t('loading')));
    modal({ title: t('history'), wide: true, body: list, actions: [{ label: t('close') }] });
    try {
      const commits = await project.gh.commits(project.owner, project.repo, project.branch);
      const formatter = new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
      clear(list).append(...commits.map((entry) => el('a', { class: 'commit', href: entry.html_url, target: '_blank', rel: 'noopener' },
        entry.author && entry.author.avatar_url ? el('img', { class: 'avatar', src: `${entry.author.avatar_url}&s=48`, alt: '' }) : el('span', { class: 'avatar avatar-blank' }),
        el('span', { class: 'commit-main' },
          el('span', { class: 'commit-message' }, entry.commit.message.split('\n')[0]),
          el('span', { class: 'commit-meta' }, `${entry.commit.author.name} · ${formatter.format(new Date(entry.commit.author.date))}`)),
        el('span', { class: 'commit-sha' }, entry.sha.slice(0, 7)))));
      if (!commits.length) clear(list).append(el('p', { class: 'hint' }, t('noHistory')));
    } catch (error) {
      clear(list).append(el('p', { class: 'field-error' }, describeError(error)));
    }
  }

  function openSettings() {
    const texFiles = project.listFiles().filter((file) => !file.binary && file.path.endsWith('.tex')).map((file) => file.path);
    const select = (options, value, onChange) => el('select', { class: 'input', onchange: (event) => onChange(event.currentTarget.value) },
      options.map(([key, label]) => el('option', { value: key, selected: key === value }, label)));
    const check = (label, value, onChange, note) => el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: value, onchange: (event) => onChange(event.currentTarget.checked) }),
      el('span', {}, el('span', {}, label), note ? el('span', { class: 'check-note' }, note) : null));
    const row = (label, control) => el('label', { class: 'field field-row' }, el('span', { class: 'field-label' }, label), control);

    modal({
      title: t('settings'),
      body: [
        el('h3', { class: 'section-title' }, t('settingsProject')),
        row(t('compiler'), select(Object.entries(ENGINES).map(([key, value]) => [key, value.label]), engine(), (value) => { projectPrefs.engine = value; saveProjectPrefs(); })),
        row(t('mainFile'), select(texFiles.map((path) => [path, path]), mainFile(), (value) => { projectPrefs.main = value; saveProjectPrefs(); renderTree(); })),
        project.local ? null : check(t('autoSave'), pref('autosave', true), (value) => writeSetting('texdesk.autosave', value), t('autoSaveNote')),
        check(t('autoCompile'), pref('autocompile', false), (value) => writeSetting('texdesk.autocompile', value)),
        check(t('remotePackages'), pref('remotePackages', true), (value) => writeSetting('texdesk.remotePackages', value), t('remotePackagesNote', { host: new URL(REMOTE_ENDPOINT).host })),
        el('h3', { class: 'section-title' }, t('settingsEditor')),
        check(t('wordWrap'), pref('wrap', true), (value) => { writeSetting('texdesk.wrap', value); editor.setWrap(value); }),
        row(t('fontSize'), select([['12', '12'], ['13', '13'], ['14', '14'], ['15', '15'], ['16', '16'], ['18', '18']], String(pref('fontSize', 14)), (value) => { writeSetting('texdesk.fontSize', Number(value)); applyTheme(); })),
        row(t('theme'), select([['auto', t('themeAuto')], ['light', t('themeLight')], ['dark', t('themeDark')]], pref('theme', 'auto'), (value) => { writeSetting('texdesk.theme', value); applyTheme(); })),
        row(t('language'), select([['ko', '한국어'], ['en', 'English']], getLanguage(), (value) => { setLanguage(value); location.reload(); })),
        user ? el('h3', { class: 'section-title' }, t('account')) : null,
        user ? el('div', { class: 'account-row' },
          user.avatar_url ? el('img', { class: 'avatar', src: user.avatar_url, alt: '' }) : null,
          el('span', { class: 'account-name' }, user.login),
          user.guest ? el('span', { class: 'chip' }, t('guest')) : null,
          user.guest ? el('button', { class: 'btn account-first', type: 'button', onclick: () => { closeModals(); changeGuestName(); } }, t('changeName')) : null,
          el('button', { class: `btn ${user.guest ? '' : 'account-first'}`, type: 'button', onclick: () => { closeModals(); onLogout(); } }, user.guest ? t('leaveProject') : t('logout'))) : null,
      ],
      actions: [{ label: t('close'), primary: true }],
    });
  }

  const closeModals = () => document.querySelectorAll('.modal-backdrop').forEach((node) => node.remove());

  async function changeGuestName() {
    const value = await promptDialog({
      title: t('changeName'), label: t('guestNameLabel'), value: user.login, confirmLabel: t('ok'),
      validate: (input) => (input.trim() ? null : t('invalidName')),
    });
    if (value == null) return;
    user.login = value.trim().slice(0, 40);
    setGuestName(user.login);
    project.author = guestAuthor(user.login);
  }

  // ------------------------------------------------------------ project events

  const onStatus = () => { updateStatus(); if (project.status === 'synced') refreshDirtyMarks(); };
  const onTree = () => { completionData = null; renderTree(); };
  const onRemoteChange = (event) => {
    const { changed, conflicts, author } = event.detail;
    completionData = null;
    for (const path of changed) {
      const file = project.get(path);
      if (file && !file.binary) editor.applyRemote(path, file.text);
      else editor.close(path);
    }
    if (currentPath && !project.get(currentPath)) { currentPath = null; openFile(mainFile() || (project.listFiles()[0] || {}).path); }
    else if (currentPath && changed.includes(currentPath) && project.get(currentPath).binary) { const path = currentPath; currentPath = null; openFile(path); }
    renderTree();
    if (conflicts) toast(t('conflictNotice', { count: conflicts }), { type: 'warning', timeout: 9000 });
    else if (changed.length) toast(t('remoteApplied', { author: author || t('coauthor'), count: changed.length }));
    if (pref('autocompile', false)) autoCompile();
  };
  const onConflicts = (event) => toast(t('conflictNotice', { count: event.detail.count }), { type: 'warning', timeout: 9000 });
  project.addEventListener('status', onStatus);
  project.addEventListener('tree', onTree);
  project.addEventListener('remote-change', onRemoteChange);
  project.addEventListener('conflicts', onConflicts);

  const onKeydown = (event) => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key === 's' || event.key === 'S') { event.preventDefault(); saveAndCompile(); }
    else if (event.key === 'Enter') { event.preventDefault(); compile(); }
  };
  const onBeforeUnload = () => project.saveDraftsNow();
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('beforeunload', onBeforeUnload);

  // ------------------------------------------------------------ start

  updateStatus();
  const initial = projectPrefs.open && project.get(projectPrefs.open) ? projectPrefs.open : mainFile() || (project.listFiles()[0] || {}).path;
  openFile(initial);
  if (mainFile()) compile();

  return {
    destroy() {
      autoCompile.cancel();
      project.removeEventListener('status', onStatus);
      project.removeEventListener('tree', onTree);
      project.removeEventListener('remote-change', onRemoteChange);
      project.removeEventListener('conflicts', onConflicts);
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      project.saveDraftsNow();
      project.stop();
      clear(root);
    },
  };
}
