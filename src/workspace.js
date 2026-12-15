// The editor screen: top bar, file tree, source editor, PDF preview and log.

import { strToU8, zipSync } from '../lib/vendor.js';
import { Compiler, ENGINES, REMOTE_ENDPOINT } from './compiler.js';
import { Editor } from './editor.js';
import { openAccount } from './account.js';
import { createAiPanel } from './aipanel.js';
import { createChat } from './chat.js';
import { downloadObject, historyItem, inviteMember, projectHistory, projectInfo, removeMember } from './backend.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { createLive } from './live.js';
import { PdfView } from './pdfview.js';
import { graphicFolders } from './preview.js';
import { loadLastPdf, saveLastPdf } from './store.js';
import { matchInput, parseSynctex, sourceAt } from './synctex.js';
import { EDITOR_THEMES, applyTheme } from './theme.js';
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
  let lastSynctex = null; // { raw, parsed } for the PDF on screen
  let closed = false;
  // PDFs go on screen one after another, so the one remembered from last time can never land on top of a fresh build.
  let showing = Promise.resolve();
  const showPdf = (bytes) => {
    const run = showing.then(() => (closed || lastPdf !== bytes ? null : pdf.show(bytes)));
    showing = run.catch(() => {});
    return run;
  };
  const pdfKey = project.id || 'local';
  let compiling = false;
  let compileAgain = false;
  let previewTab = 'pdf';
  let completionData = null;
  let objectUrl = null;
  const collapsed = new Set(projectPrefs.collapsed || []);
  const readOnly = !project.local && !project.canWrite;
  let live = null; // comments and co-authors' cursors; not in the browser-only demo
  let chat = null; // the members' chat; needs the same server as the comments
  let ai = null;   // the AI tab, built the first time it is opened
  let layoutMode = ['split', 'editor', 'pdf'].includes(pref('layout', 'split')) ? pref('layout', 'split') : 'split';
  let focusMode = false;
  let sideView = 'files'; // which panel the side bar shows: 'files', 'review' or 'chat'
  let outlineItems = [];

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

  const peersEl = el('div', { class: 'peers', hidden: true, role: 'group', 'aria-label': t('peersHere') });
  const commentCount = el('span', { class: 'btn-count rail-count', hidden: true });
  const chatCount = el('span', { class: 'btn-count rail-count', hidden: true });

  const topbar = el('header', { class: 'topbar' },
    el('div', { class: 'topbar-left' },
      el('button', { class: 'brand', type: 'button', title: t('allProjects'), onclick: onHome }, el('span', { class: 'brand-mark' }, 'TeX'), el('span', { class: 'brand-name' }, 'Desk')),
      el('div', { class: 'project-name' },
        project.local
          ? el('span', { class: 'project-repo' }, t('demoProject'))
          : el('span', { class: 'project-repo' }, project.name)),
      statusPill),
    el('div', { class: 'topbar-right' },
      peersEl,
      el('div', { class: 'btn-group' }, compileButton, compileMenuButton),
      el('button', { class: 'btn', type: 'button', title: `${t('aiOpen')} (Ctrl+Alt+A)`, onclick: () => openAi() }, icon(ICONS.spark, 15), el('span', { class: 'btn-text' }, t('aiTab'))),
      project.local ? null : el('button', { class: 'btn', type: 'button', onclick: () => openShare() }, icon(ICONS.users, 15), el('span', { class: 'btn-text' }, t('share'))),
      project.local ? null : el('button', { class: 'btn', type: 'button', onclick: () => openHistory() }, icon(ICONS.history, 15), el('span', { class: 'btn-text' }, t('history'))),
      el('button', { class: 'btn', type: 'button', onclick: (event) => openDownloadMenu(event.currentTarget) }, icon(ICONS.download, 15), el('span', { class: 'btn-text' }, t('download'))),
      el('button', { class: 'btn', type: 'button', title: t('layout'), onclick: (event) => openLayoutMenu(event.currentTarget) }, icon(ICONS.layout, 15), el('span', { class: 'btn-text' }, t('layout'))),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('settings'), title: t('settings'), onclick: () => openSettings() }, icon(ICONS.settings, 17))));

  const treeEl = el('div', { class: 'tree', role: 'tree' });
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true });
  let uploadTarget = '';
  // The side bar shows one of three panels; the rail on the far left picks which, and pressing the lit one puts the bar away.
  const hideButton = () => el('button', { class: 'icon-btn side-hide', type: 'button', title: t('panelHide'), 'aria-label': t('panelHide'), onclick: () => setSidebarHidden(true, true) }, icon(ICONS.sidebar));
  const showFilesButton = el('button', { class: 'icon-btn show-files', type: 'button', hidden: true, title: t('panelShow'), 'aria-label': t('panelShow'), onclick: () => setSidebarHidden(false, true) }, icon(ICONS.sidebar));

  const outlineList = el('div', { class: 'outline-list' });
  const outlineChevron = el('span', { class: 'tree-chevron' }, icon(ICONS.chevron, 13));
  const outlineToggle = el('button', { class: 'outline-head', type: 'button', onclick: () => setOutlineOpen(outlineEl.classList.contains('closed'), true) },
    outlineChevron, el('span', { class: 'pane-title' }, t('outline')));
  const outlineEl = el('div', { class: 'outline' }, outlineToggle, outlineList);
  const outlineGutter = el('div', { class: 'hgutter', role: 'separator', 'aria-orientation': 'horizontal' });

  const filesPanel = el('div', { class: 'side-panel' },
    el('div', { class: 'pane-head' },
      el('span', { class: 'pane-title' }, t('files')),
      el('div', { class: 'pane-tools' },
        readOnly ? null : el('button', { class: 'icon-btn', type: 'button', title: t('newFile'), 'aria-label': t('newFile'), onclick: () => newFile('') }, icon(ICONS.filePlus)),
        readOnly ? null : el('button', { class: 'icon-btn', type: 'button', title: t('upload'), 'aria-label': t('upload'), onclick: () => { uploadTarget = ''; fileInput.click(); } }, icon(ICONS.upload)),
        hideButton())),
    treeEl, fileInput, outlineGutter, outlineEl);
  const reviewHost = el('div', { class: 'review' });
  const reviewPanel = el('div', { class: 'side-panel', hidden: true },
    el('div', { class: 'pane-head' }, el('span', { class: 'pane-title' }, t('comments')), el('div', { class: 'pane-tools' }, hideButton())),
    reviewHost);
  const chatHost = el('div', { class: 'chat' });
  const chatTools = el('div', { class: 'pane-tools' }, hideButton());
  const chatPanel = el('div', { class: 'side-panel', hidden: true },
    el('div', { class: 'pane-head' }, el('span', { class: 'pane-title' }, t('chat')), chatTools),
    chatHost);
  const sidePanels = { files: filesPanel, review: reviewPanel, chat: chatPanel };
  const sidebar = el('aside', { class: 'sidebar' }, filesPanel, reviewPanel, chatPanel);

  const railButton = (view, label, glyph, badge) => el('button', {
    class: 'rail-btn', type: 'button', title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: () => toggleSide(view),
  }, icon(glyph, 18), badge);
  const railButtons = {
    files: railButton('files', t('files'), ICONS.folder),
    review: project.local ? null : railButton('review', t('comments'), ICONS.comment, commentCount),
    chat: project.local ? null : railButton('chat', t('chat'), ICONS.chat, chatCount),
  };
  const rail = el('nav', { class: 'rail', 'aria-label': t('sidePanels') }, railButtons.files, railButtons.review, railButtons.chat);

  const pathLabel = el('span', { class: 'path-label' });
  const editorHost = el('div', { class: 'editor-host' });
  const binaryView = el('div', { class: 'binary-view', hidden: true });
  const editorPane = el('section', { class: 'editor-pane' },
    el('div', { class: 'pane-head' },
      el('div', { class: 'pane-lead' }, showFilesButton, pathLabel),
      readOnly ? el('span', { class: 'chip chip-warn' }, t('readOnly')) : null),
    editorHost, binaryView);

  const pdfTab = el('button', { class: 'tab active', type: 'button', role: 'tab', onclick: () => showPreviewTab('pdf') }, 'PDF');
  const logCount = el('span', { class: 'tab-count', hidden: true });
  const logTab = el('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => showPreviewTab('log') }, t('log'), logCount);
  const aiTab = el('button', { class: 'tab', type: 'button', role: 'tab', title: `${t('aiOpen')} (Ctrl+Alt+A)`, onclick: () => openAi() }, icon(ICONS.spark, 13), t('aiTab'));
  const zoomLabel = el('button', { class: 'zoom-label', type: 'button', title: t('zoomMenu'), 'aria-label': t('zoomMenu'), onclick: () => openZoomMenu() }, t('fitWidth'));
  const fitWidthButton = el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('fitWidth'), title: t('fitWidth'), onclick: () => pdf.setFit('width') }, icon(ICONS.fitWidth));
  const fitHeightButton = el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('fitHeight'), title: t('fitHeight'), onclick: () => pdf.setFit('height') }, icon(ICONS.fitHeight));
  const pdfHost = el('div', { class: 'pdf-host' });
  const logHost = el('div', { class: 'log-host', hidden: true });
  const aiHost = el('div', { class: 'ai-host', hidden: true });
  const emptyPreview = el('div', { class: 'preview-empty' }, el('p', {}, t('previewEmpty')), el('p', { class: 'hint' }, 'Ctrl + Enter'));
  const stageBanner = el('div', { class: 'stage-banner', hidden: true });
  // "3 / 12": the page being read, which can be typed over to go to another one.
  let pdfPageNow = 0;
  const pageInput = el('input', {
    class: 'input page-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': t('pdfPage'), title: t('pdfPageHint'),
    onfocus: () => pageInput.select(),
    onblur: () => { pageInput.value = String(pdfPageNow); },
    onkeydown: (event) => {
      if (event.key === 'Escape') { pageInput.blur(); return; }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      const wanted = Number.parseInt(pageInput.value, 10);
      if (Number.isFinite(wanted)) pdf.goToPage(wanted);
      pageInput.blur(); // shows the page actually reached
    },
  });
  const pageTotal = el('span', { class: 'page-total' });
  const pageBox = el('div', { class: 'page-box', hidden: true }, pageInput, pageTotal);
  const pdfTools = el('div', { class: 'pane-tools' },
    pageBox,
    el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('zoomOut'), title: t('zoomOut'), onclick: () => pdf.zoomOut() }, icon(ICONS.zoomOut)),
    zoomLabel,
    el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('zoomIn'), title: t('zoomIn'), onclick: () => pdf.zoomIn() }, icon(ICONS.zoomIn)),
    fitWidthButton, fitHeightButton);
  const previewPane = el('section', { class: 'preview-pane' },
    el('div', { class: 'pane-head' },
      el('div', { class: 'tabs', role: 'tablist' }, pdfTab, logTab, aiTab),
      pdfTools),
    el('div', { class: 'preview-body' }, pdfHost, logHost, aiHost, emptyPreview, stageBanner));

  const sidebarGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' });
  const previewGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' });
  const workspace = el('div', { class: 'workspace' }, rail, sidebar, sidebarGutter, editorPane, previewGutter, previewPane);
  const focusExit = el('button', { class: 'focus-exit', type: 'button', hidden: true, title: 'Ctrl+Alt+F', onclick: () => setFocusMode(false) }, icon(ICONS.close, 13), t('focusExit'));
  const screen = el('div', { class: 'screen editor-screen' }, topbar, workspace, focusExit);
  clear(root).append(screen);

  // ------------------------------------------------------------ components

  const editor = new Editor(editorHost, {
    onChange: (path, text, info) => {
      project.setText(path, text);
      completionData = null;
      markDirtyRow(path);
      if (live) live.onDocChanged(!!(info && info.remote));
      refreshAi();
      refreshOutline();
      if (pref('autocompile', false)) autoCompile();
    },
    onSelection: () => { if (live) live.onSelection(); refreshAi(); markOutline(); },
    onGeometry: () => { if (live) live.onGeometry(); },
    onAskAi: () => openAi(),
    onCommentClick: (id) => { if (live) live.openThread(id); },
    onAddComment: () => { if (live) live.startNew(); },
    onSave: () => saveAndCompile(),
    onCompile: () => compile(),
    getProjectData: () => projectData(),
    getPreviewContext: () => {
      // \newcommand definitions can live in any file of the project; later files win, the open one last.
      const main = project.get(mainFile() || '');
      const usable = (file) => file && !file.binary && /\.(tex|sty|ltx)$/i.test(file.path) && (file.text || '').length < 400000;
      const sources = project.listFiles().filter((file) => usable(file) && file !== main && file.path !== currentPath);
      if (usable(main) && main.path !== currentPath) sources.push(main);
      const open = project.get(currentPath || '');
      if (usable(open)) sources.push(open);
      const folder = main && main.path.includes('/') ? main.path.slice(0, main.path.lastIndexOf('/') + 1) : '';
      return {
        sources: sources.map((file) => ({ path: file.path, text: file.text || '' })),
        folders: main && !main.binary ? graphicFolders(main.text || '') : [],
        getFile: (path) => (folder && project.get(folder + path)) || project.get(path),
      };
    },
  });
  editor.setWrap(pref('wrap', true));

  const pdf = new PdfView(pdfHost, {
    fit: pref('pdfFit', 'width'), percent: pref('pdfPercent', 100),
    onPick: (place) => { jumpToSource(place); },
    onPage: (page, total) => {
      pdfPageNow = page;
      pageBox.hidden = !total;
      pageTotal.textContent = `/ ${total}`;
      if (document.activeElement !== pageInput) pageInput.value = String(page);
    },
    onZoom: (percent, fit) => {
      zoomLabel.textContent = fit === 'width' ? t('fitWidth') : fit === 'height' ? t('fitHeight') : `${Math.round(percent)}%`;
      fitWidthButton.classList.toggle('active', fit === 'width');
      fitHeightButton.classList.toggle('active', fit === 'height');
      fitWidthButton.setAttribute('aria-pressed', String(fit === 'width'));
      fitHeightButton.setAttribute('aria-pressed', String(fit === 'height'));
      writeSetting('texdesk.pdfFit', fit);
      if (!fit) writeSetting('texdesk.pdfPercent', Math.round(percent));
    },
  });
  pdf.onZoom(pdf.percent, pdf.fit); // label and buttons for the remembered setting

  function openZoomMenu() {
    popupMenu(zoomLabel, [
      { label: t('fitWidth'), checked: pdf.fit === 'width', run: () => pdf.setFit('width') },
      { label: t('fitHeight'), checked: pdf.fit === 'height', run: () => pdf.setFit('height') },
      'separator',
      ...[50, 75, 100, 125, 150, 200, 300].map((percent) => ({
        label: `${percent}%`, checked: !pdf.fit && Math.round(pdf.percent) === percent, run: () => pdf.setZoom(percent),
      })),
    ], { align: 'right' });
  }

  if (!project.local && user) {
    live = createLive({
      project, user, editor, treeEl, peersEl, countEl: commentCount, describeError,
      textPath: () => { const file = currentPath ? project.get(currentPath) : null; return file && !file.binary ? currentPath : null; },
      anyPath: () => currentPath,
      openFile: (path) => openFile(path),
      onPulse: (result) => { if (chat) chat.onPulse(result); },
    });
    live.mountReview(reviewHost);
    chat = createChat({ project, user, host: chatHost, toolsEl: chatTools, badgeEl: chatCount, describeError });
  }

  if (!sharedCompiler) sharedCompiler = new Compiler();
  sharedCompiler.onStage = (stage) => showStage(stage);
  const autoCompile = debounce(() => compile(), 2500);

  // ------------------------------------------------------------ AI: Claude reads the open file and proposes edits

  const refreshAi = debounce(() => { if (ai) ai.refresh(); }, 150);
  const textOf = (path) => {
    const file = path ? project.get(path) : null;
    if (!file || file.binary) return null;
    return path === currentPath && editor.path === path ? editor.text() : (file.text || '');
  };

  function openAi() {
    if (!ai) {
      ai = createAiPanel(aiHost, {
        context: () => {
          const text = textOf(currentPath);
          let selection = null;
          if (text != null && editor.path === currentPath) {
            const range = editor.selection();
            if (!range.empty) {
              // A selection that ends at the start of a line does not include that line.
              const last = editor.slice(range.to - 1, range.to) === '\n' ? range.to - 1 : range.to;
              selection = { fromLine: editor.lineOf(range.from), toLine: editor.lineOf(Math.max(range.from, last)), text: editor.slice(range.from, range.to) };
            }
          }
          return { files: project.listFiles().map((file) => file.path), main: mainFile(), open: text == null ? null : { path: currentPath, text }, selection, readOnly };
        },
        readFile: textOf,
        otherSources: () => project.listFiles()
          .filter((file) => !file.binary && /\.tex$/i.test(file.path) && file.path !== currentPath && (file.text || '').length < 400000)
          .map((file) => ({ path: file.path, text: file.text || '' })),
        issues: () => {
          const shown = issues.filter((issue) => issue.severity !== 'info');
          const lines = shown.map((issue) => `${issue.severity}: ${issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''}: ` : ''}${issue.message}`);
          const tail = rawLog && shown.some((issue) => issue.severity === 'error') ? `\n\nEnd of the compiler log:\n${rawLog.slice(-4000)}` : '';
          return {
            text: lines.length ? `${lines.join('\n')}${tail}` : '',
            errors: shown.filter((issue) => issue.severity === 'error').length,
            warnings: shown.filter((issue) => issue.severity === 'warning').length,
          };
        },
        // Positions are counted in the editor's copy of a file, so the file is opened before anything is located in it.
        open: (path) => {
          if (textOf(path) == null) return false;
          if (path !== currentPath) openFile(path);
          return currentPath === path && editor.path === path;
        },
        applyChanges: (path, changes) => !readOnly && currentPath === path && editor.path === path && editor.applyChanges(changes),
        show: (path, from, to) => { if (currentPath === path && editor.path === path) editor.showRange(from, to); },
      });
    }
    if (layoutMode === 'editor') setLayout('split', true); // the AI tab lives in the preview pane
    showPreviewTab('ai');
    ai.focus();
  }

  // ------------------------------------------------------------ layout: resizable panes

  function applyLayout() {
    const total = workspace.clientWidth || window.innerWidth;
    const sidebarWidth = sidebar.hidden || focusMode ? 0 : Math.min(Math.max(pref('sidebarWidth', 232), 150), Math.max(150, total * 0.4));
    const previewWidth = Math.min(Math.max(pref('previewFraction', 0.46) * total, 240), Math.max(240, total - sidebarWidth - 280));
    sidebar.style.width = `${sidebarWidth}px`;
    previewPane.style.width = layoutMode === 'pdf' ? '' : `${previewWidth}px`; // alone, the preview takes what is left
    if (!outlineEl.classList.contains('closed')) {
      const room = filesPanel.clientHeight || 600;
      outlineEl.style.height = `${Math.min(Math.max(pref('outlineHeight', 220), 70), Math.max(70, room - 150))}px`;
    }
  }

  function makeResizable(gutter, onMove) {
    gutter.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      gutter.setPointerCapture(event.pointerId);
      document.body.classList.add('resizing');
      const move = (moveEvent) => { onMove(moveEvent.clientX, moveEvent.clientY); applyLayout(); };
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
  makeResizable(sidebarGutter, (x) => writeSetting('texdesk.sidebarWidth', x - sidebar.getBoundingClientRect().left));
  makeResizable(previewGutter, (x) => {
    const rect = workspace.getBoundingClientRect();
    writeSetting('texdesk.previewFraction', Math.min(0.8, Math.max(0.15, (rect.right - x) / rect.width)));
  });
  makeResizable(outlineGutter, (x, y) => writeSetting('texdesk.outlineHeight', Math.round(filesPanel.getBoundingClientRect().bottom - y)));

  // The side bar can be put away to give the editor its width; the button that brings it back sits in the editor's header.
  function setSidebarHidden(hidden, byUser) {
    sidebar.hidden = hidden;
    sidebarGutter.hidden = hidden;
    showFilesButton.hidden = !hidden;
    showSide(sideView);
    applyLayout();
    if (!byUser) return;
    writeSetting('texdesk.sidebarHidden', hidden);
    const target = hidden ? showFilesButton : sidePanels[sideView].querySelector('.side-hide');
    if (target && target.offsetParent) target.focus(); // the button just pressed is gone; keep the keyboard on its counterpart
  }

  function showSide(view) {
    sideView = sidePanels[view] && railButtons[view] ? view : 'files';
    for (const [key, panel] of Object.entries(sidePanels)) {
      panel.hidden = key !== sideView;
      const button = railButtons[key];
      if (!button) continue;
      const lit = key === sideView && !sidebar.hidden;
      button.classList.toggle('active', lit);
      button.setAttribute('aria-pressed', String(lit));
    }
    const shown = (key) => sideView === key && !sidebar.hidden && !focusMode;
    if (live) live.setReviewVisible(shown('review'));
    if (chat) chat.setVisible(shown('chat'));
  }

  /** A rail button: show that panel, or put the side bar away when it is the one already showing. */
  function toggleSide(view) {
    if (!sidebar.hidden && sideView === view) { setSidebarHidden(true, true); return; }
    sideView = view;
    writeSetting('texdesk.sidebarView', view);
    setSidebarHidden(false, false);
    writeSetting('texdesk.sidebarHidden', false);
    if (view === 'chat' && chat) chat.focus();
  }

  /** 'split': editor and preview side by side; 'editor' or 'pdf': one of them alone. */
  function setLayout(mode, save) {
    layoutMode = mode;
    workspace.dataset.layout = mode;
    editorPane.hidden = mode === 'pdf';
    previewPane.hidden = mode === 'editor';
    previewGutter.hidden = mode !== 'split';
    if (save) writeSetting('texdesk.layout', mode);
    applyLayout();
    showSide(sideView);
  }

  /** Nothing but the text and the preview: the top bar, the rail and the side bar step aside until it is switched off. */
  function setFocusMode(on) {
    focusMode = on;
    screen.classList.toggle('focus-mode', on);
    focusExit.hidden = !on;
    applyLayout();
    showSide(sideView);
    if (on && layoutMode !== 'pdf') editor.focus();
  }

  function openPdfInTab() {
    if (!lastPdf) { toast(t('compileFirst'), { type: 'warning' }); return; }
    const url = URL.createObjectURL(new Blob([lastPdf], { type: 'application/pdf' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 120000); // long enough for the new tab to have read it
  }

  function openLayoutMenu(button) {
    popupMenu(button, [
      { label: t('layoutSplit'), checked: layoutMode === 'split', run: () => setLayout('split', true) },
      { label: t('layoutEditor'), checked: layoutMode === 'editor', run: () => setLayout('editor', true) },
      { label: t('layoutPdf'), checked: layoutMode === 'pdf', run: () => setLayout('pdf', true) },
      'separator',
      { label: t('layoutPdfTab'), icon: ICONS.external, run: () => openPdfInTab() },
      { label: t('focusMode'), icon: ICONS.focus, hint: 'Ctrl+Alt+F', run: () => setFocusMode(true) },
    ], { align: 'right' });
  }

  // ------------------------------------------------------------ outline: the headings of the open file

  const OUTLINE_LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 };

  function outlineOf(text) {
    const items = [];
    const pattern = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[[^\]]*\])?\s*\{/g;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const lineStart = text.lastIndexOf('\n', match.index) + 1;
      if (/(^|[^\\])%/.test(text.slice(lineStart, match.index))) continue; // commented out
      let depth = 1;
      let end = pattern.lastIndex;
      for (const limit = Math.min(text.length, end + 400); end < limit && depth; end++) {
        if (text[end] === '\\') end++;
        else if (text[end] === '{') depth++;
        else if (text[end] === '}') depth--;
      }
      const title = text.slice(pattern.lastIndex, depth ? end : end - 1)
        .replace(/\\(?:label|index)\s*\{[^}]*\}/g, '').replace(/\\[a-zA-Z]+\*?\s*|\\./g, '').replace(/[{}$~]/g, ' ').replace(/\s+/g, ' ').trim();
      items.push({ level: OUTLINE_LEVELS[match[1]], title: title || `\\${match[1]}`, pos: match.index });
    }
    return items;
  }

  function renderOutline() {
    const text = textOf(currentPath);
    outlineItems = text == null ? [] : outlineOf(text);
    clear(outlineList);
    if (!outlineItems.length) { outlineList.append(el('p', { class: 'tree-empty' }, t('outlineEmpty'))); return; }
    const top = Math.min(...outlineItems.map((item) => item.level));
    for (const item of outlineItems) {
      item.row = el('button', {
        class: 'outline-row', type: 'button', title: item.title, style: { paddingLeft: `${10 + (item.level - top) * 14}px` },
        onclick: () => { if (editor.path === currentPath) editor.gotoLine(editor.lineOf(item.pos)); },
      }, item.title);
      outlineList.append(item.row);
    }
    markOutline();
  }
  const refreshOutline = debounce(renderOutline, 400);

  /** Light up the heading the cursor is under. */
  function markOutline() {
    if (!outlineItems.length || editor.path !== currentPath) return;
    const head = editor.selection().head;
    let current = null;
    for (const item of outlineItems) { if (item.pos <= head) current = item; else break; }
    for (const item of outlineItems) item.row.classList.toggle('current', item === current);
  }

  function setOutlineOpen(open, save) {
    outlineEl.classList.toggle('closed', !open);
    outlineChevron.classList.toggle('open', open);
    outlineToggle.setAttribute('aria-expanded', String(open));
    outlineGutter.hidden = !open;
    if (!open) outlineEl.style.height = '';
    if (save) writeSetting('texdesk.outlineOpen', open);
    applyLayout();
  }

  const onResize = () => applyLayout();
  window.addEventListener('resize', onResize);
  sideView = pref('sidebarView', 'files');
  setOutlineOpen(pref('outlineOpen', true) !== false, false);
  setLayout(layoutMode, false);
  setSidebarHidden(pref('sidebarHidden', false) === true, false);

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
    if (live) live.decorateTree();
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
    if (live) live.flushAnchors(); // before the editor lets go of the file that is open now
    const file = path ? project.get(path) : null;
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    if (!file) {
      currentPath = null;
      pathLabel.textContent = '';
      editorHost.hidden = true;
      binaryView.hidden = false;
      clear(binaryView).append(el('p', { class: 'hint' }, t('noFileOpen')));
      renderTree();
      renderOutline();
      if (live) live.onFileOpened();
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
    refreshOutline.cancel();
    renderOutline();
    if (live) live.onFileOpened();
    refreshAi();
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

  /** The reader double-clicked the PDF: open the source file at the line that produced that spot. */
  async function jumpToSource({ page, x, y, word }) {
    if (!lastSynctex) { toast(t('syncUnavailable'), { type: 'warning' }); return; }
    try {
      lastSynctex.parsed = lastSynctex.parsed || await parseSynctex(lastSynctex.raw);
      const hit = sourceAt(lastSynctex.parsed, page, x, y);
      const path = hit ? matchInput(hit.input, project.listFiles().filter((file) => !file.binary).map((file) => file.path)) : null;
      if (!path) { toast(t('syncNoSource'), { type: 'warning' }); return; }
      if (layoutMode === 'pdf') setLayout('split', true); // the source has to be on screen to be shown
      if (path !== currentPath) openFile(path);
      editor.reveal(hit.line, word);
    } catch (error) {
      toast(t('syncNoSource'), { type: 'warning' });
    }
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
        lastSynctex = result.synctex ? { raw: result.synctex, parsed: null } : null;
        emptyPreview.hidden = true;
        await showPdf(result.pdf);
        saveLastPdf(pdfKey, { pdf: result.pdf, synctex: result.synctex });
      }
      const errors = issues.filter((issue) => issue.severity === 'error').length;
      if (previewTab === 'ai') { /* stay with the conversation; the log tab shows the count */ }
      else if (!result.success || errors) showPreviewTab('log');
      // With the preview put away nobody sees the log tab turn red.
      if (layoutMode === 'editor' && (!result.success || errors)) toast(t('logErrors', { count: Math.max(errors, 1) }), { type: 'error' });
      else if (previewTab === 'log' && !issues.some((issue) => issue.severity === 'warning')) showPreviewTab('pdf');
    } catch (error) {
      issues = [{ severity: 'error', message: String(error && error.message ? error.message : error), file: null, line: null }];
      rawLog = String(error && error.stack ? error.stack : error);
      renderLog({ ms: 0 });
      if (previewTab !== 'ai') showPreviewTab('log');
    } finally {
      refreshAi();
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
    aiTab.classList.toggle('active', tab === 'ai');
    pdfTab.setAttribute('aria-selected', String(tab === 'pdf'));
    logTab.setAttribute('aria-selected', String(tab === 'log'));
    aiTab.setAttribute('aria-selected', String(tab === 'ai'));
    pdfHost.hidden = tab !== 'pdf';
    logHost.hidden = tab !== 'log';
    aiHost.hidden = tab !== 'ai';
    pdfTools.hidden = tab === 'ai';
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
        onclick: clickable ? () => { if (layoutMode === 'pdf') setLayout('split', true); openFile(issue.file); if (issue.line) editor.gotoLine(issue.line); } : null,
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
    const base = project.local ? 'paper' : (project.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'paper');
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
      class: 'btn', type: 'button',
      onclick: async () => {
        try { await navigator.clipboard.writeText(url); } catch { input.select(); document.execCommand('copy'); }
        toast(t('linkCopied'), { type: 'success' });
      },
    }, icon(ICONS.copy, 15), t('copyLink'));
    return el('div', { class: 'copy-row' }, input, copy);
  }

  const ROLE_LABEL = { owner: 'roleOwner', editor: 'roleEditor', viewer: 'roleViewer' };

  function openShare() {
    const isOwner = project.role === 'owner';
    const membersEl = el('div', { class: 'member-list' }, el('p', { class: 'hint' }, t('loading')));
    const membersTitle = el('h3', { class: 'section-title' }, t('membersTitle', { count: '…' }));
    const error = el('p', { class: 'field-error', role: 'alert' });
    const fail = (failure) => { error.textContent = describeError(failure); };
    let dialog = null;

    const roleSelect = (value, onChange) => el('select', { class: 'input input-small', 'aria-label': t('roleEditor'), onchange: (event) => onChange(event.currentTarget.value) },
      ['editor', 'viewer'].map((role) => el('option', { value: role, selected: role === value }, t(ROLE_LABEL[role]))));

    async function refresh() {
      try {
        const info = await projectInfo(project.id);
        membersTitle.textContent = t('membersTitle', { count: info.members.length });
        clear(membersEl).append(...info.members.map((member) => {
          const self = user && member.id === user.id;
          return el('div', { class: 'member' },
            el('span', { class: 'member-main' },
              el('span', { class: 'member-name' }, member.name, self ? el('span', { class: 'member-you' }, ` (${t('you')})`) : null),
              el('span', { class: 'member-email' }, member.email)),
            isOwner && member.role !== 'owner'
              ? roleSelect(member.role, (role) => { error.textContent = ''; inviteMember(project.id, member.email, role).then(refresh, fail); })
              : el('span', { class: `chip ${member.role === 'viewer' ? 'chip-warn' : ''}` }, t(ROLE_LABEL[member.role])),
            isOwner && member.role !== 'owner' ? el('button', {
              class: 'btn btn-small', type: 'button',
              onclick: async () => {
                if (!await confirmDialog({ title: t('removeMember'), message: t('removeMemberConfirm', { name: member.name }), confirmLabel: t('removeMember'), danger: true })) return;
                error.textContent = '';
                removeMember(project.id, member.id).then(refresh, fail);
              },
            }, t('removeMember')) : null);
        }));
      } catch (failure) {
        clear(membersEl);
        fail(failure);
      }
    }

    const emailInput = el('input', { class: 'input', type: 'email', placeholder: 'name@example.com', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('inviteEmail') });
    let inviteRole = 'editor';
    const inviteButton = el('button', { class: 'btn btn-primary', type: 'submit' }, t('inviteButton'));
    const inviteForm = el('form', {
      class: 'invite-form',
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = '';
        if (!emailInput.value.trim()) { emailInput.focus(); return; }
        inviteButton.disabled = true;
        try {
          const member = await inviteMember(project.id, emailInput.value.trim(), inviteRole);
          emailInput.value = '';
          toast(t('inviteDone', { name: member.name }), { type: 'success' });
          await refresh();
        } catch (failure) {
          fail(failure);
        } finally {
          inviteButton.disabled = false;
        }
      },
    }, emailInput, roleSelect('editor', (role) => { inviteRole = role; }), inviteButton);

    dialog = modal({
      title: t('shareTitle'),
      wide: true,
      body: [
        isOwner ? el('h3', { class: 'section-title' }, t('inviteTitle')) : null,
        isOwner ? inviteForm : null,
        isOwner ? el('p', { class: 'hint' }, t('inviteNote')) : null,
        error,
        membersTitle,
        membersEl,
        copyRow(`${location.origin}${location.pathname}#/p/${project.id}`),
        el('p', { class: 'hint' }, t('shareLinkNote')),
      ],
      actions: [
        isOwner ? null : {
          label: t('leaveProject'), danger: true,
          run: async () => {
            if (!await confirmDialog({ title: t('leaveProject'), message: t('leaveProjectConfirm', { name: project.name }), confirmLabel: t('leaveProject'), danger: true })) return false;
            try { await removeMember(project.id, user.id); } catch (failure) { fail(failure); return false; }
            onHome();
            return true;
          },
        },
        { label: t('close'), primary: true },
      ].filter(Boolean),
    });
    refresh();
    return dialog;
  }

  async function openHistory() {
    const body = el('div', { class: 'history' }, el('p', { class: 'hint' }, t('loading')));
    modal({ title: t('history'), wide: true, body, actions: [{ label: t('close') }] });
    const formatter = new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
    const ACTION = { add: 'historyAdd', update: 'historyUpdate', delete: 'historyDelete' };
    const fail = (failure) => clear(body).append(el('p', { class: 'field-error' }, describeError(failure)));

    async function restore(item) {
      const existing = project.get(item.path);
      if (item.text) {
        if (existing && !existing.binary) { project.setText(item.path, item.content); editor.applyRemote(item.path, item.content); }
        else project.createFile(item.path, item.content);
      } else {
        project.createFile(item.path, await downloadObject(project.id, item.sha));
      }
      renderTree();
      openFile(item.path);
      toast(t('historyRestored', { path: item.path }), { type: 'success' });
      document.querySelectorAll('.modal-backdrop').forEach((node) => node.remove());
    }

    async function showItem(id) {
      clear(body).append(el('p', { class: 'hint' }, t('loading')));
      try {
        const item = await historyItem(id);
        clear(body).append(
          el('div', { class: 'history-head' },
            el('button', { class: 'btn btn-small', type: 'button', onclick: showList }, t('historyBack')),
            el('span', { class: 'history-title' }, item.path),
            el('span', { class: 'commit-meta' }, `${t(ACTION[item.action])} · ${item.user} · ${formatter.format(new Date(item.at))}`),
            readOnly ? null : el('button', { class: 'btn btn-primary btn-small', type: 'button', onclick: (event) => { event.currentTarget.disabled = true; restore(item).catch(fail); } }, t('historyRestore'))),
          item.text ? el('pre', { class: 'history-content' }, item.content) : el('p', { class: 'hint' }, t('historyBinary')));
      } catch (failure) {
        fail(failure);
      }
    }

    async function showList() {
      try {
        const entries = await projectHistory(project.id);
        clear(body).append(
          ...entries.map((entry) => el('button', { class: 'commit', type: 'button', onclick: () => showItem(entry.id) },
            el('span', { class: `chip history-${entry.action}` }, t(ACTION[entry.action])),
            el('span', { class: 'commit-main' },
              el('span', { class: 'commit-message' }, entry.path),
              el('span', { class: 'commit-meta' }, `${entry.user} · ${formatter.format(new Date(entry.at))}`)),
            el('span', { class: 'commit-sha' }, formatBytes(entry.size)))),
          entries.length ? el('p', { class: 'hint' }, t('historyNote')) : el('p', { class: 'hint' }, t('noHistory')));
      } catch (failure) {
        fail(failure);
      }
    }
    showList();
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
        row(t('editorTheme'), el('select', { class: 'input', onchange: (event) => { writeSetting('texdesk.editorTheme', event.currentTarget.value); applyTheme(); } },
          [[null, null], ['light', t('editorThemesLight')], ['dark', t('editorThemesDark')]].map(([tone, label]) => {
            const options = EDITOR_THEMES.filter((scheme) => scheme[2] === tone)
              .map(([id, name]) => [id, name || t(id === 'paper' ? 'editorThemePaper' : 'editorThemeDefault')])
              .sort((a, b) => (tone ? a[1].localeCompare(b[1]) : 0))
              .map(([id, name]) => el('option', { value: id, selected: id === pref('editorTheme', 'default') }, name));
            return label ? el('optgroup', { label }, options) : options;
          }))),
        check(t('hoverPreview'), pref('hoverPreview', true), (value) => writeSetting('texdesk.hoverPreview', value), t('hoverPreviewNote')),
        row(t('language'), select([['ko', '한국어'], ['en', 'English']], getLanguage(), (value) => { setLanguage(value); location.reload(); })),
        user ? el('h3', { class: 'section-title' }, t('account')) : null,
        user ? el('div', { class: 'account-row' },
          el('span', { class: 'member-main' }, el('span', { class: 'member-name' }, user.name), el('span', { class: 'member-email' }, user.email)),
          el('button', { class: 'btn account-first', type: 'button', onclick: () => { closeModals(); openAccount(user, { onLogout }); } }, t('accountSettings')),
          el('button', { class: 'btn', type: 'button', onclick: () => { closeModals(); onLogout(); } }, t('logout'))) : null,
      ],
      actions: [{ label: t('close'), primary: true }],
    });
  }

  const closeModals = () => document.querySelectorAll('.modal-backdrop').forEach((node) => node.remove());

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
  const onAccessLost = () => { toast(t('accessLost'), { type: 'warning', timeout: 8000 }); onHome(); };
  project.addEventListener('access-lost', onAccessLost);

  const onKeydown = (event) => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
    if (event.altKey) {
      if (event.code === 'KeyA') { event.preventDefault(); openAi(); }
      else if (event.code === 'KeyF') { event.preventDefault(); setFocusMode(!focusMode); }
      return;
    }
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
  // What this project looked like last time is shown at once; starting the engine and the first build take a few seconds.
  loadLastPdf(pdfKey).then((saved) => {
    if (!saved || !saved.pdf || lastPdf || closed) return null;
    lastPdf = saved.pdf;
    lastSynctex = saved.synctex ? { raw: saved.synctex, parsed: null } : null;
    emptyPreview.hidden = true;
    return showPdf(saved.pdf);
  }).catch(() => {});
  if (mainFile()) compile();

  return {
    destroy() {
      closed = true;
      if (live) live.destroy();
      if (chat) chat.destroy();
      pdf.destroy();
      if (ai) ai.destroy();
      refreshAi.cancel();
      refreshOutline.cancel();
      autoCompile.cancel();
      project.removeEventListener('status', onStatus);
      project.removeEventListener('tree', onTree);
      project.removeEventListener('remote-change', onRemoteChange);
      project.removeEventListener('conflicts', onConflicts);
      project.removeEventListener('access-lost', onAccessLost);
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
