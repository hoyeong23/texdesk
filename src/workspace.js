// The editor screen: top bar, file tree, source editor, PDF preview and log.

import { strToU8, zipSync } from '../lib/vendor.js';
import { Compiler, ENGINES, REMOTE_ENDPOINT } from './compiler.js';
import { Editor } from './editor.js';
import { openAccount } from './account.js';
import { createAiPanel } from './aipanel.js';
import { createChat } from './chat.js';
import { downloadObject, inviteMember, projectInfo, removeMember, renameProject } from './backend.js';
import { createMenuBar, openPalette, openShortcuts } from './commands.js';
import { copyProject } from './copyproject.js';
import { createFileTabs } from './filetabs.js';
import { fontLabel, openFontDialog } from './fontdialog.js';
import { onFontsChanged } from './fonts.js';
import { openHistoryView } from './historyview.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { bibEntries, labelsOf, openCitePicker, openFigureDialog, openLinkDialog, openRefPicker, pickTable, tableTemplate } from './insert.js';
import { createLive } from './live.js';
import { explain } from './loghelp.js';
import { PdfView } from './pdfview.js';
import { present } from './present.js';
import { graphicFolders } from './preview.js';
import { createProjectSearch } from './projectsearch.js';
import { loadLastPdf, saveLastPdf } from './store.js';
import { createSymbolPalette } from './symbols.js';
import { matchInput, parseSynctex, placeOf, sourceAt } from './synctex.js';
import { EDITOR_THEMES, applyTheme } from './theme.js';
import { createModeSwitch, createToolbar, overflowRow } from './toolbar.js';
import { countText, flatten } from './wordcount.js';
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
  let logFilter = 'all';
  let sideView = 'files'; // which panel the side bar shows: 'files', 'search', 'review' or 'chat'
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

  const menuSlot = el('div', { class: 'menu-slot' }); // the menu bar goes here once the commands exist
  const projectLabel = el('span', { class: 'project-repo' }, project.local ? t('demoProject') : project.name);
  const projectButton = el('button', { class: 'project-btn', type: 'button', title: t('projectActions'), 'aria-haspopup': 'menu', onclick: () => openProjectActions() }, projectLabel, icon(ICONS.down, 12));

  const topbar = el('header', { class: 'topbar' },
    el('div', { class: 'topbar-left' },
      el('button', { class: 'brand', type: 'button', title: t('allProjects'), onclick: onHome }, el('span', { class: 'brand-mark' }, 'TeX'), el('span', { class: 'brand-name' }, 'Desk')),
      menuSlot,
      el('div', { class: 'project-name' }, projectButton),
      statusPill),
    el('div', { class: 'topbar-right' },
      peersEl,
      el('div', { class: 'btn-group' }, compileButton, compileMenuButton),
      el('button', { class: 'btn top-extra', type: 'button', title: `${t('aiOpen')} (Ctrl+Alt+A)`, onclick: () => openAi() }, icon(ICONS.spark, 15), el('span', { class: 'btn-text' }, t('aiTab'))),
      project.local ? null : el('button', { class: 'btn', type: 'button', onclick: () => openShare() }, icon(ICONS.users, 15), el('span', { class: 'btn-text' }, t('share'))),
      project.local ? null : el('button', { class: 'btn', type: 'button', onclick: () => openHistory() }, icon(ICONS.history, 15), el('span', { class: 'btn-text' }, t('history'))),
      el('button', { class: 'btn top-extra', type: 'button', onclick: (event) => openDownloadMenu(event.currentTarget) }, icon(ICONS.download, 15), el('span', { class: 'btn-text' }, t('download'))),
      el('button', { class: 'btn', type: 'button', title: t('layout'), onclick: (event) => openLayoutMenu(event.currentTarget) }, icon(ICONS.layout, 15), el('span', { class: 'btn-text' }, t('layout'))),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('settings'), title: t('settings'), onclick: () => openSettings() }, icon(ICONS.settings, 17))));

  const treeEl = el('div', { class: 'tree', role: 'tree' });
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true });
  const folderInput = el('input', { type: 'file', webkitdirectory: true, hidden: true });
  let uploadTarget = '';
  const chooseFiles = (target) => { uploadTarget = target; fileInput.click(); };
  const chooseFolder = (target) => { uploadTarget = target; folderInput.click(); };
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
        readOnly ? null : el('button', { class: 'icon-btn', type: 'button', title: t('newFolder'), 'aria-label': t('newFolder'), onclick: () => newFolder('') }, icon(ICONS.folderPlus)),
        readOnly ? null : el('button', { class: 'icon-btn', type: 'button', title: t('upload'), 'aria-label': t('upload'), onclick: () => chooseFiles('') }, icon(ICONS.upload)),
        el('button', { class: 'icon-btn', type: 'button', title: t('more'), 'aria-label': t('more'), onclick: (event) => openTreeMenu(event.currentTarget) }, icon(ICONS.more)),
        hideButton())),
    treeEl, fileInput, folderInput, outlineGutter, outlineEl);
  const searchHost = el('div', { class: 'search' });
  const searchPanel = el('div', { class: 'side-panel', hidden: true },
    el('div', { class: 'pane-head' }, el('span', { class: 'pane-title' }, t('projectSearch')), el('div', { class: 'pane-tools' }, hideButton())),
    searchHost);
  const reviewHost = el('div', { class: 'review' });
  const reviewPanel = el('div', { class: 'side-panel', hidden: true },
    el('div', { class: 'pane-head' }, el('span', { class: 'pane-title' }, t('comments')), el('div', { class: 'pane-tools' }, hideButton())),
    reviewHost);
  const chatHost = el('div', { class: 'chat' });
  const chatTools = el('div', { class: 'pane-tools' }, hideButton());
  const chatPanel = el('div', { class: 'side-panel', hidden: true },
    el('div', { class: 'pane-head' }, el('span', { class: 'pane-title' }, t('chat')), chatTools),
    chatHost);
  const sidePanels = { files: filesPanel, search: searchPanel, review: reviewPanel, chat: chatPanel };
  const sidebar = el('aside', { class: 'sidebar' }, filesPanel, searchPanel, reviewPanel, chatPanel);

  const railButton = (view, label, glyph, badge) => el('button', {
    class: 'rail-btn', type: 'button', title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: () => toggleSide(view),
  }, icon(glyph, 18), badge);
  const railButtons = {
    files: railButton('files', t('files'), ICONS.folder),
    search: railButton('search', `${t('projectSearch')} (Ctrl+Shift+F)`, ICONS.search),
    review: project.local ? null : railButton('review', t('comments'), ICONS.comment, commentCount),
    chat: project.local ? null : railButton('chat', t('chat'), ICONS.chat, chatCount),
  };
  const rail = el('nav', { class: 'rail', 'aria-label': t('sidePanels') }, railButtons.files, railButtons.search, railButtons.review, railButtons.chat,
    el('button', { class: 'rail-btn rail-last', type: 'button', title: `${t('palette')} (Ctrl+P)`, 'aria-label': t('palette'), onclick: () => run('palette') }, icon(ICONS.menu, 18)));

  const pathLabel = el('span', { class: 'path-label' });
  const editorHost = el('div', { class: 'editor-host' });
  const binaryView = el('div', { class: 'binary-view', hidden: true });
  // Files the reader has open. The one on screen is always among them.
  const tabs = createFileTabs({
    paths: () => (projectPrefs.tabs || []).filter((path) => project.get(path)),
    current: () => currentPath,
    save: (paths) => { projectPrefs.tabs = paths; saveProjectPrefs(); },
    open: (path) => openFile(path),
  });
  const crumbs = el('nav', { class: 'crumbs', 'aria-label': t('showBreadcrumbs') });
  const toolbarSlot = el('div', { class: 'toolbar-slot' });
  const symbolSlot = el('div', { class: 'symbol-slot', hidden: true });
  const modeSwitch = createModeSwitch((on) => setVisual(on));
  const editorPane = el('section', { class: 'editor-pane' },
    el('div', { class: 'pane-head editor-head' },
      el('div', { class: 'pane-lead' }, showFilesButton, tabs.el, pathLabel),
      readOnly ? el('span', { class: 'chip chip-warn' }, t('readOnly')) : null, modeSwitch.el),
    toolbarSlot, crumbs, editorHost, symbolSlot, binaryView);

  const pdfTab = el('button', { class: 'tab active', type: 'button', role: 'tab', onclick: () => showPreviewTab('pdf') }, 'PDF');
  const logCount = el('span', { class: 'tab-count', hidden: true });
  const logTab = el('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => showPreviewTab('log', true) }, t('log'), logCount);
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
  const pdfButton = (label, glyph, onclick) => el('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label, onclick }, icon(glyph));
  const pageBox = el('div', { class: 'page-box', hidden: true },
    pdfButton(t('pdfPrevious'), ICONS.up, () => pdf.goToPage(pdfPageNow - 1)), pageInput, pageTotal, pdfButton(t('pdfNext'), ICONS.down, () => pdf.goToPage(pdfPageNow + 1)));
  const invertButton = pdfButton(t('pdfInvert'), ICONS.invert, () => run('pdfInvert'));
  const pdfMore = pdfButton(t('more'), ICONS.more, () => {
    const hidden = pdfFit.hidden();
    popupMenu(pdfMore, [
      ...(hidden.includes(fitGroup) ? [{ label: t('fitWidth'), icon: ICONS.fitWidth, run: () => pdf.setFit('width') }, { label: t('fitHeight'), icon: ICONS.fitHeight, run: () => pdf.setFit('height') }] : []),
      ...(hidden.includes(zoomGroup) ? [{ label: t('zoomIn'), icon: ICONS.zoomIn, run: () => pdf.zoomIn() }, { label: t('zoomOut'), icon: ICONS.zoomOut, run: () => pdf.zoomOut() }] : []),
      ...['present', 'downloadPdf', 'pdfInvert'].map((id) => ({ label: commands.get(id).label, icon: commands.get(id).icon, run: () => run(id) })),
    ], { align: 'right' });
  });
  pdfMore.hidden = true;
  const zoomGroup = el('div', { class: 'tb-group' }, pdfButton(t('zoomOut'), ICONS.zoomOut, () => pdf.zoomOut()), zoomLabel, pdfButton(t('zoomIn'), ICONS.zoomIn, () => pdf.zoomIn()));
  const fitGroup = el('div', { class: 'tb-group' }, fitWidthButton, fitHeightButton);
  const pdfTools = el('div', { class: 'pane-tools' },
    el('div', { class: 'tb-group' }, pageBox), zoomGroup, fitGroup,
    el('div', { class: 'tb-group' }, invertButton, pdfButton(t('present'), ICONS.present, () => run('present')), pdfButton(t('downloadPdf'), ICONS.download, () => run('downloadPdf'))),
    pdfMore);
  const previewPane = el('section', { class: 'preview-pane' },
    el('div', { class: 'pane-head' },
      el('div', { class: 'tabs', role: 'tablist' }, pdfTab, logTab, aiTab),
      pdfTools),
    el('div', { class: 'preview-body' }, pdfHost, logHost, aiHost, emptyPreview, stageBanner));

  const sidebarGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' });
  // Two arrows on the line between the source and the PDF: each shows on its side what the other side is at.
  const syncButton = (id, glyph) => el('button', {
    class: 'sync-btn', type: 'button', title: `${t(id)} (${id === 'showInPdf' ? 'Ctrl+Alt+J' : 'Ctrl+Alt+K'})`, 'aria-label': t(id),
    onpointerdown: (event) => event.stopPropagation(), // the line itself is there to be dragged
    onclick: () => run(id),
  }, icon(glyph, 12));
  const previewGutter = el('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical' },
    el('div', { class: 'sync-buttons' }, syncButton('showInPdf', ICONS.arrowRight), syncButton('showInSource', ICONS.arrowLeft)));
  const workspace = el('div', { class: 'workspace' }, rail, sidebar, sidebarGutter, editorPane, previewGutter, previewPane);
  const focusExit = el('button', { class: 'focus-exit', type: 'button', hidden: true, title: 'Ctrl+Alt+F', onclick: () => setFocusMode(false) }, icon(ICONS.close, 13), t('focusExit'));
  const screen = el('div', { class: 'screen editor-screen' }, topbar, workspace, focusExit);
  clear(root).append(screen);
  pdfHost.tabIndex = 0; // so that it can take the zoom keys
  const pdfFit = overflowRow(pdfTools, pdfMore);

  // ------------------------------------------------------------ components

  const editor = new Editor(editorHost, {
    onChange: (path, text, info) => {
      project.setText(path, text);
      completionData = null;
      markDirtyRow(path);
      if (live) live.onDocChanged(!!(info && info.remote));
      refreshAi();
      refreshOutline();
      if (search) search.refresh();
      refreshToolbar();
      if (pref('autocompile', false)) autoCompile();
    },
    onSelection: () => { if (live) live.onSelection(); refreshAi(); markOutline(); refreshToolbar(); },
    onGeometry: () => { if (live) live.onGeometry(); },
    onAskAi: () => openAi(),
    onGotoLine: () => run('gotoLine'),
    onFiles: (files) => {
      if (readOnly || files.length !== 1 || !(isImagePath(files[0].name) || /\.(pdf|eps)$/i.test(files[0].name) || files[0].type.startsWith('image/'))) return false;
      insertFigure(files[0]);
      return true;
    },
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
  const EDITOR_OPTIONS = { wrap: ['wrap', true], visual: ['visual', false], blink: ['cursorBlink', true], complete: ['autoComplete', true], brackets: ['autoBrackets', true], math: ['mathPreview', true], spell: ['spellcheck', true] };
  const applyEditorOptions = () => {
    for (const [name, [key, fallback]] of Object.entries(EDITOR_OPTIONS)) editor.setOption(name, pref(key, fallback) !== false);
    editor.setOption('visual', pref('visual', false) === true);
    editor.setKeys(pref('keys', 'default')).catch(() => toast(t('keyBindingsFailed'), { type: 'error' }));
  };
  applyEditorOptions();

  const search = createProjectSearch(searchHost, {
    readOnly,
    files: () => project.listFiles().filter((file) => !file.binary).map((file) => ({ path: file.path, text: textOf(file.path) || '' })),
    open: (path, from, to) => {
      if (path !== currentPath) openFile(path);
      if (layoutMode === 'pdf') setLayout('split', true);
      if (editor.path === path) editor.select(from, to);
    },
    replace: (edits) => {
      for (const { path, changes } of edits) {
        if (path === currentPath && editor.path === path) { editor.applyChanges(changes); continue; }
        const file = project.get(path);
        let text = file.text || '';
        for (const change of [...changes].sort((a, b) => b.from - a.from)) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
        project.setText(path, text);
        editor.applyRemote(path, text);
      }
      completionData = null;
      refreshDirtyMarks();
      save('Replace in project');
    },
  });

  const pdf = new PdfView(pdfHost, {
    fit: pref('pdfFit', 'width'), percent: pref('pdfPercent', 100),
    onPick: (place) => { jumpToSource(place); },
    onPage: (page, total) => {
      pdfPageNow = page;
      if (pageBox.hidden !== !total || pageTotal.textContent !== `/ ${total}`) {
        pageBox.hidden = !total;
        pageTotal.textContent = `/ ${total}`;
        pdfFit.fit(); // the row has become longer or shorter
      }
      if (document.activeElement !== pageInput) pageInput.value = String(page);
    },
    onZoom: (percent, fit) => {
      const label = fit === 'width' ? t('fitWidth') : fit === 'height' ? t('fitHeight') : `${Math.round(percent)}%`;
      if (zoomLabel.textContent !== label) { zoomLabel.textContent = label; pdfFit.fit(); }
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
      ...[50, 75, 100, 125, 150, 200, 300, 400].map((percent) => ({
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

  const narrow = window.matchMedia('(max-width: 700px)'); // a phone: the panes lie on top of each other, and the side bar over them (see app.css)

  function applyLayout() {
    const total = workspace.clientWidth || window.innerWidth;
    const sidebarWidth = sidebar.hidden || focusMode ? 0 : narrow.matches ? Math.min(270, total - 60) : Math.min(Math.max(pref('sidebarWidth', 232), 150), Math.max(150, total * 0.4));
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
  let sliding = 0;
  function setSidebarHidden(hidden, byUser) {
    const width = sidebar.hidden ? 0 : sidebar.offsetWidth;
    const changes = sidebar.hidden !== hidden;
    sidebar.hidden = hidden;
    sidebarGutter.hidden = hidden;
    showFilesButton.hidden = !hidden;
    showSide(sideView);
    applyLayout();
    clearTimeout(sliding);
    sidebar.classList.remove('sliding');
    if (changes && byUser && !focusMode) slideSidebar(hidden, width);
    if (!byUser) return;
    writeSetting('texdesk.sidebarHidden', hidden);
    const target = hidden ? showFilesButton : sidePanels[sideView].querySelector('.side-hide');
    if (target && target.offsetParent) target.focus(); // the button just pressed is gone; keep the keyboard on its counterpart
  }

  /** Only for the eye: everything already is as it will be; the bar's width runs from where it was to where it is. */
  function slideSidebar(hidden, from) {
    const target = hidden ? 0 : sidebar.offsetWidth;
    const inner = hidden ? from : target;
    if (hidden) sidebar.hidden = false;
    sidebar.style.setProperty('--slide-width', `${inner}px`); // the panel keeps its width while the bar grows or shrinks around it
    sidebar.style.width = `${from}px`;
    sidebar.classList.add('sliding');
    sidebar.offsetWidth; // the browser has to see the first width for there to be a way to the second
    sidebar.style.width = `${target}px`;
    sliding = setTimeout(() => {
      sidebar.classList.remove('sliding');
      sidebar.hidden = hidden;
      applyLayout();
    }, 190);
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
    search.setVisible(shown('search'));
  }

  /** A rail button: show that panel, or put the side bar away when it is the one already showing. */
  function toggleSide(view) {
    if (!sidebar.hidden && sideView === view) { setSidebarHidden(true, true); return; }
    openSide(view);
  }

  function openSide(view) {
    if (!railButtons[view]) return;
    if (focusMode) setFocusMode(false);
    const selected = view === 'search' && currentPath === editor.path && editor.path ? editor.slice(editor.selection().from, editor.selection().to) : '';
    sideView = view;
    writeSetting('texdesk.sidebarView', view);
    if (sidebar.hidden) setSidebarHidden(false, true); else setSidebarHidden(false, false);
    writeSetting('texdesk.sidebarHidden', false);
    if (view === 'chat' && chat) chat.focus();
    if (view === 'search') search.focus(selected);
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
      { label: t('present'), icon: ICONS.present, run: () => run('present') },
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
    drawCrumbs();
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
    drawCrumbs(current);
  }

  /** "sections / method.tex > Method > Data": the file and the headings the cursor is under. */
  let shownCrumbs = null;
  function drawCrumbs(current = null) {
    crumbs.hidden = !currentPath || pref('breadcrumbs', true) === false;
    if (crumbs.hidden) return;
    const above = [];
    if (current) {
      let { level } = current;
      above.unshift(current);
      for (let i = outlineItems.indexOf(current) - 1; i >= 0; i--) if (outlineItems[i].level < level) { above.unshift(outlineItems[i]); level = outlineItems[i].level; }
    }
    const key = [currentPath, ...above.map((item) => `${item.pos} ${item.title}`)].join('\n');
    if (key === shownCrumbs) return;
    shownCrumbs = key;
    const go = (item) => { if (editor.path === currentPath) editor.gotoLine(editor.lineOf(item.pos)); };
    const separator = () => el('span', { class: 'crumb-sep' }, icon(ICONS.chevron, 11));
    clear(crumbs).append(
      el('button', { class: 'crumb', type: 'button', title: currentPath, onclick: (event) => popupMenu(event.currentTarget, project.listFiles().map((file) => ({ label: file.path, checked: file.path === currentPath, run: () => openFile(file.path) }))) }, currentPath),
      ...above.flatMap((item) => [separator(), el('button', {
        class: 'crumb', type: 'button', title: item.title,
        // The other headings of the same rank, for hopping between them.
        onclick: (event) => popupMenu(event.currentTarget, outlineItems.filter((other) => other.level === item.level).slice(0, 40).map((other) => ({ label: other.title, checked: other === item, run: () => go(other) }))),
      }, item.title)]));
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
  const stopFontWatch = onFontsChanged(() => editor.measure());
  sideView = pref('sidebarView', 'files');
  setOutlineOpen(pref('outlineOpen', true) !== false, false);
  setLayout(layoutMode, false);
  setSidebarHidden(narrow.matches || pref('sidebarHidden', false) === true, false);
  // There it covers the text, so it goes away as soon as something was chosen in it, or the text is touched.
  sidebar.addEventListener('click', ({ target }) => {
    if (narrow.matches && !target.closest('.icon-btn') && target.closest('.tree-row:not(.tree-dir), .outline-row, .search-hit')) setSidebarHidden(true, false);
  });
  for (const pane of [editorPane, previewPane]) pane.addEventListener('pointerdown', ({ target }) => { if (narrow.matches && !sidebar.hidden && !target.closest('.show-files')) setSidebarHidden(true, false); });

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

  const folders = () => (Array.isArray(projectPrefs.folders) ? projectPrefs.folders : []); // empty ones; the server only knows files
  const setFolders = (list) => { projectPrefs.folders = [...new Set(list)]; saveProjectPrefs(); };
  const baseName = (path) => path.split('/').pop();
  const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1); // "" or "figures/"
  let dragging = null; // {path, dir}: the row being dragged

  function renderTree() {
    const rootDir = { dirs: new Map(), files: [] };
    const dirAt = (segments) => {
      let dir = rootDir;
      for (const segment of segments) {
        if (!dir.dirs.has(segment)) dir.dirs.set(segment, { dirs: new Map(), files: [] });
        dir = dir.dirs.get(segment);
      }
      return dir;
    };
    for (const file of project.listFiles()) dirAt(file.path.split('/').slice(0, -1)).files.push(file);
    for (const folder of folders()) dirAt(folder.split('/'));
    const main = mainFile();
    const byType = pref('treeSort', 'name') === 'type';
    const collator = new Intl.Collator(getLanguage(), { numeric: true }); // figure2 before figure10
    const order = (a, b) => (byType ? collator.compare(extensionOf(a.path), extensionOf(b.path)) : 0) || collator.compare(a.path, b.path);
    const scroll = treeEl.scrollTop;
    const focused = treeEl.contains(document.activeElement) ? document.activeElement.closest('.tree-row') : null;
    const focusKey = focused ? focused.dataset.path || focused.dataset.dir : null;
    clear(treeEl);
    const dragProps = (path, dir) => (readOnly ? {} : {
      draggable: 'true',
      ondragstart: (event) => { dragging = { path, dir }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/x-texdesk-path', path); event.stopPropagation(); },
      ondragend: () => { dragging = null; clearDropMarks(); },
    });
    const renderDir = (dir, prefix, depth) => {
      for (const [name, child] of [...dir.dirs].sort((a, b) => collator.compare(a[0], b[0]))) {
        const path = prefix + name;
        const open = !collapsed.has(path);
        const empty = !child.dirs.size && !child.files.length;
        const row = el('div', {
          class: 'tree-row tree-dir', role: 'treeitem', tabindex: '0', 'aria-expanded': String(open), style: { paddingLeft: `${8 + depth * 14}px` }, dataset: { dir: path },
          title: empty ? t('folderEmptyNote') : null,
          onclick: () => toggleDir(path),
          onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleDir(path); } if (event.key === 'F2' && !readOnly) renameFolder(path); },
          oncontextmenu: (event) => { event.preventDefault(); if (!readOnly) openDirMenu(event.currentTarget, path); },
          ...dragProps(path, true),
        },
        el('span', { class: `tree-chevron ${open ? 'open' : ''}` }, icon(ICONS.chevron, 13)),
        icon(ICONS.folder, 15), el('span', { class: 'tree-name' }, name),
        readOnly ? null : rowMenuButton((button) => openDirMenu(button, path)));
        treeEl.append(row);
        if (open) renderDir(child, `${path}/`, depth + 1);
      }
      for (const file of dir.files.sort(order)) {
        const row = el('div', {
          class: `tree-row tree-file ${file.path === currentPath ? 'selected' : ''}`, role: 'treeitem', tabindex: '0',
          dataset: { path: file.path }, style: { paddingLeft: `${8 + depth * 14 + 17}px` },
          'aria-selected': String(file.path === currentPath),
          onclick: () => openFile(file.path),
          onkeydown: (event) => {
            if (event.key === 'Enter') { event.preventDefault(); openFile(file.path); }
            if (event.key === 'F2' && !readOnly) renameFile(file.path);
            if (event.key === 'Delete' && !readOnly) deleteFiles([file.path], file.path);
          },
          oncontextmenu: (event) => { event.preventDefault(); openFileMenu(event.currentTarget, file.path); },
          ...dragProps(file.path, false),
        },
        icon(isImagePath(file.path) || extensionOf(file.path) === 'pdf' ? ICONS.image : ICONS.file, 15),
        el('span', { class: 'tree-name' }, baseName(file.path)),
        file.path === main ? el('span', { class: 'tree-main', title: t('mainFile') }, icon(ICONS.star, 12)) : null,
        el('span', { class: 'tree-dirty', hidden: !project.isDirty(file), title: t('statusDirty') }),
        rowMenuButton((button) => openFileMenu(button, file.path)));
        treeEl.append(row);
      }
    };
    renderDir(rootDir, '', 0);
    if (!treeEl.firstChild) treeEl.append(el('p', { class: 'tree-empty' }, t('noFiles')));
    treeEl.scrollTop = scroll;
    if (focusKey) { const again = [...treeEl.querySelectorAll('.tree-row')].find((row) => (row.dataset.path || row.dataset.dir) === focusKey); if (again) again.focus({ preventScroll: true }); }
    tabs.draw();
    if (live) live.decorateTree();
  }

  // Dropping on a folder, or on a file in it, moves there; anywhere else in the tree is the top level.
  const clearDropMarks = () => { treeEl.classList.remove('drop-root'); for (const row of treeEl.querySelectorAll('.drop-into')) row.classList.remove('drop-into'); };
  const dropFolder = (event) => {
    const row = event.target instanceof Element ? event.target.closest('.tree-row') : null;
    if (!row) return '';
    return row.dataset.dir != null ? `${row.dataset.dir}/` : folderOf(row.dataset.path);
  };
  const isFileDrag = (event) => !!event.dataTransfer && [...event.dataTransfer.types].includes('Files');
  treeEl.addEventListener('dragover', (event) => {
    if (readOnly || !(dragging || isFileDrag(event))) return;
    const folder = dropFolder(event);
    clearDropMarks();
    if (dragging && (folderOf(dragging.path) === folder || (dragging.dir && folder.startsWith(`${dragging.path}/`)))) return; // already there, or into itself
    event.preventDefault();
    const row = folder ? [...treeEl.querySelectorAll('.tree-dir')].find((node) => `${node.dataset.dir}/` === folder) : null;
    if (row) row.classList.add('drop-into'); else treeEl.classList.add('drop-root');
  });
  treeEl.addEventListener('dragleave', (event) => { if (!treeEl.contains(event.relatedTarget)) clearDropMarks(); });
  treeEl.addEventListener('drop', async (event) => {
    const folder = dropFolder(event);
    clearDropMarks();
    if (readOnly) return;
    if (dragging) {
      event.preventDefault();
      event.stopPropagation();
      const { path, dir } = dragging;
      dragging = null;
      if (dir) moveFolder(path, folder + baseName(path)); else movePaths([[path, folder + baseName(path)]]);
    } else if (isFileDrag(event)) {
      event.preventDefault();
      event.stopPropagation();
      sidebar.classList.remove('drop-target');
      addUploads(await droppedFiles(event.dataTransfer), folder);
    }
  });

  function rowMenuButton(open) {
    return el('button', {
      class: 'icon-btn tree-more', type: 'button', 'aria-label': t('more'),
      onclick: (event) => { event.stopPropagation(); open(event.currentTarget); },
      onkeydown: (event) => event.stopPropagation(),
    }, icon(ICONS.more, 15));
  }

  function openTreeMenu(button) {
    const sort = pref('treeSort', 'name');
    const sortBy = (value) => { writeSetting('texdesk.treeSort', value); renderTree(); };
    popupMenu(button, [
      ...(readOnly ? [] : [{ label: t('uploadFolder'), icon: ICONS.folder, run: () => chooseFolder('') }, 'separator']),
      { label: t('sortByName'), checked: sort !== 'type', run: () => sortBy('name') },
      { label: t('sortByType'), checked: sort === 'type', run: () => sortBy('type') },
    ], { align: 'right' });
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
    items.push({ label: t('downloadFile'), icon: ICONS.download, run: () => downloadBlob(new Blob([file.binary ? file.bytes : file.text]), baseName(path)) });
    items.push({ label: t('copyPath'), icon: ICONS.copy, run: () => navigator.clipboard.writeText(path).then(() => toast(t('pathCopied'), { type: 'success' }), () => {}) });
    if (!readOnly) {
      items.push('separator');
      items.push({ label: t('duplicate'), icon: ICONS.copy, disabled: file.binary && !file.bytes, run: () => duplicateFile(path) });
      items.push({ label: t('rename'), icon: ICONS.edit, hint: 'F2', run: () => renameFile(path) });
      items.push({ label: t('delete'), icon: ICONS.trash, danger: true, run: () => deleteFiles([path], path) });
    }
    popupMenu(button, items, { align: 'right' });
  }

  function openDirMenu(button, path) {
    const inside = project.listFiles().filter((file) => file.path.startsWith(`${path}/`)).map((file) => file.path);
    popupMenu(button, [
      { label: t('newFileHere'), icon: ICONS.filePlus, run: () => newFile(`${path}/`) },
      { label: t('newFolderHere'), icon: ICONS.folderPlus, run: () => newFolder(`${path}/`) },
      { label: t('uploadHere'), icon: ICONS.upload, run: () => chooseFiles(`${path}/`) },
      'separator',
      { label: t('rename'), icon: ICONS.edit, hint: 'F2', run: () => renameFolder(path) },
      {
        label: t('deleteFolder'), icon: ICONS.trash, danger: true,
        run: async () => {
          if (inside.length && !await deleteFiles(inside, `${path}/`)) return;
          setFolders(folders().filter((folder) => folder !== path && !folder.startsWith(`${path}/`)));
          renderTree();
        },
      },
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

  const folderExists = (path) => folders().some((folder) => folder === path || folder.startsWith(`${path}/`)) || project.listFiles().some((file) => file.path.startsWith(`${path}/`));

  async function newFolder(prefix) {
    const value = await promptDialog({
      title: t('newFolder'), label: t('folderNameLabel'), value: prefix, confirmLabel: t('create'),
      validate: (input) => { const path = normalizePath(input); return !path || input.endsWith('/') ? t('invalidName') : project.get(path) || folderExists(path) ? t('folderTaken') : null; },
    });
    if (value == null) return;
    const path = normalizePath(value);
    setFolders([...folders(), path]);
    const parts = path.split('/');
    parts.forEach((_, index) => collapsed.delete(parts.slice(0, index + 1).join('/')));
    renderTree();
  }

  async function renameFolder(path) {
    const value = await promptDialog({
      title: t('rename'), label: t('folderNameLabel'), value: path, confirmLabel: t('rename'),
      validate: (input) => { const next = normalizePath(input); return !next || next.startsWith(`${path}/`) ? t('invalidName') : next !== path && (project.get(next) || folderExists(next)) ? t('folderTaken') : null; },
    });
    if (value != null && normalizePath(value) !== path) moveFolder(path, normalizePath(value));
  }

  function moveFolder(from, to) {
    if (project.get(to) || folderExists(to)) { toast(t('moveFailed', { name: to }), { type: 'warning' }); return; }
    const move = (path) => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path);
    setFolders(folders().map(move));
    for (const path of [...collapsed]) if (move(path) !== path) { collapsed.delete(path); collapsed.add(move(path)); }
    const pairs = project.listFiles().filter((file) => file.path.startsWith(`${from}/`)).map((file) => [file.path, move(file.path)]);
    const parent = folderOf(from).slice(0, -1);
    if (pairs.length) movePaths(pairs, parent ? [parent] : []); else { if (parent) setFolders([...folders(), parent]); renderTree(); }
  }

  /**
   * Give files new paths, all or none.
   * @param {[string, string][]} pairs
   * @param {string[]} left  folders that stay in the tree even if this takes the last file out of them
   */
  function movePaths(pairs, left = pairs.map(([from]) => folderOf(from).slice(0, -1)).filter(Boolean)) {
    const taken = pairs.find(([from, to]) => from !== to && project.get(to));
    if (taken) { toast(t('moveFailed', { name: taken[1] }), { type: 'warning' }); return; }
    if (live) live.flushAnchors();
    const names = new Map(pairs);
    const unloaded = pairs.map(([from]) => project.get(from)).find((file) => file && file.binary && !file.bytes);
    if (unloaded) { toast(t('fileSkipped'), { type: 'warning' }); return; } // too large to have been loaded, so it cannot be saved under another name
    const open = currentPath;
    projectPrefs.tabs = (projectPrefs.tabs || []).map((path) => names.get(path) || path);
    if (names.has(projectPrefs.main)) projectPrefs.main = names.get(projectPrefs.main);
    setFolders([...folders(), ...left].filter((folder) => !pairs.some(([, to]) => to.startsWith(`${folder}/`))));
    for (const [from, to] of pairs) if (project.renameFile(from, to)) editor.rename(from, to);
    if (names.has(open)) { currentPath = null; openFile(names.get(open)); } else renderTree();
    save(pairs.length === 1 ? `Rename ${pairs[0][0]} to ${pairs[0][1]}` : `Move ${pairs.length} files`);
  }

  function duplicateFile(path) {
    const file = project.get(path);
    const dot = path.lastIndexOf('.') > path.lastIndexOf('/') + 1 ? path.lastIndexOf('.') : path.length;
    let copy = '';
    for (let number = 1; !copy || project.get(copy); number++) copy = `${path.slice(0, dot)}-copy${number > 1 ? number : ''}${path.slice(dot)}`;
    project.createFile(copy, file.binary ? file.bytes : textOf(path));
    openFile(copy);
    save(`Copy ${path} to ${copy}`);
  }

  async function renameFile(path) {
    const value = await promptDialog({
      title: t('rename'), label: t('fileNameLabel'), value: path, confirmLabel: t('rename'),
      validate: (input) => validateNewPath(input, path),
    });
    if (value == null) return;
    const target = normalizePath(value);
    if (target !== path) movePaths([[path, target]]);
  }

  async function deleteFiles(paths, label) {
    if (!paths.length) return false;
    const ok = await confirmDialog({ title: t('delete'), message: t('deleteConfirm', { name: label, count: paths.length }), confirmLabel: t('delete'), danger: true });
    if (!ok) return false;
    projectPrefs.tabs = (projectPrefs.tabs || []).filter((path) => !paths.includes(path));
    for (const path of paths) {
      project.deleteFile(path);
      editor.close(path);
    }
    if (paths.includes(currentPath)) { currentPath = null; openFile(projectPrefs.tabs[projectPrefs.tabs.length - 1] || mainFile() || (project.listFiles()[0] || {}).path); }
    save(`Delete ${label}`);
    return true;
  }

  async function addUploads(fileList, prefix) {
    const added = [];
    for (const upload of fileList) {
      // From a folder, files carry the path they had in it.
      const path = normalizePath(prefix + (upload.fromFolder || upload.webkitRelativePath || upload.name));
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

  /** The files of a drop, including everything inside dropped folders. */
  async function droppedFiles(transfer) {
    const entries = [...transfer.items].map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)).filter(Boolean);
    if (!entries.some((entry) => entry.isDirectory)) return [...transfer.files];
    const out = [];
    const walk = async (entry) => {
      if (/^\./.test(entry.name) || entry.name === '__MACOSX') return; // .git, .DS_Store and the like
      if (entry.isFile) {
        const file = await new Promise((resolve, reject) => { entry.file(resolve, reject); });
        file.fromFolder = entry.fullPath.replace(/^\//, '');
        out.push(file);
        return;
      }
      const reader = entry.createReader();
      for (;;) { // hands out a hundred at a time
        const some = await new Promise((resolve, reject) => { reader.readEntries(resolve, reject); });
        if (!some.length) break;
        for (const child of some) await walk(child);
      }
    };
    for (const entry of entries) await walk(entry);
    return out;
  }

  for (const input of [fileInput, folderInput]) {
    input.addEventListener('change', () => {
      addUploads([...input.files].filter((file) => !/(^|\/)(\.|__MACOSX\/)/.test(file.webkitRelativePath)), uploadTarget);
      input.value = '';
    });
  }
  const onDragOver = (event) => {
    if (readOnly || !event.dataTransfer || ![...event.dataTransfer.types].includes('Files')) return;
    event.preventDefault();
    sidebar.classList.add('drop-target');
  };
  const onDragLeave = (event) => { if (!event.relatedTarget) sidebar.classList.remove('drop-target'); };
  const onDrop = async (event) => {
    sidebar.classList.remove('drop-target');
    if (readOnly || event.defaultPrevented || !event.dataTransfer || !event.dataTransfer.files.length) return;
    event.preventDefault();
    addUploads(await droppedFiles(event.dataTransfer), '');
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
      toolbarSlot.hidden = true;
      renderTree();
      renderOutline();
      if (live) live.onFileOpened();
      return;
    }
    currentPath = path;
    projectPrefs.open = path;
    if (!(projectPrefs.tabs || []).includes(path)) projectPrefs.tabs = [...(projectPrefs.tabs || []).filter((other) => project.get(other)), path];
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
    applyShown();
    refreshToolbar();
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
    } catch {
      toast(t('syncNoSource'), { type: 'warning' });
    }
  }

  /** The other way round: light up in the PDF what the line with the cursor produced. */
  async function showInPdf() {
    if (!lastSynctex) { toast(t('syncUnavailable'), { type: 'warning' }); return; }
    if (editor.path !== currentPath || !currentPath) return;
    try {
      lastSynctex.parsed = lastSynctex.parsed || await parseSynctex(lastSynctex.raw);
      const paths = project.listFiles().filter((file) => !file.binary).map((file) => file.path);
      const tags = [...lastSynctex.parsed.inputs].filter(([, name]) => matchInput(name, paths) === currentPath).map(([tag]) => tag);
      const place = placeOf(lastSynctex.parsed, tags, editor.lineOf(editor.selection().head));
      if (!place) { toast(t('syncNoPdf'), { type: 'warning' }); return; }
      if (layoutMode === 'editor') setLayout('split', true);
      showPreviewTab('pdf');
      pdf.highlight(place.page, place.rects);
    } catch {
      toast(t('syncNoPdf'), { type: 'warning' });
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
      const result = await sharedCompiler.compile({
        files: project.compileFiles(), main, engine: engine(), useRemote: pref('remotePackages', true),
        stopOnError: pref('stopOnError', false) === true, draft: pref('draft', false) === true,
      });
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
      // With a PDF to look at, the red number on the log tab says enough; without one the log is what there is to see.
      if (previewTab === 'ai') { /* stay with the conversation; the log tab shows the count */ }
      else if (!result.pdf) showPreviewTab('log');
      else if (previewTab === 'log' && !logPinned && !errors) showPreviewTab('pdf');
      // With the preview put away nobody sees the log tab turn red.
      if (layoutMode === 'editor' && (!result.success || errors)) toast(t('logErrors', { count: Math.max(errors, 1) }), { type: 'error' });
    } catch (error) {
      if (error && error.stopped) { compileAgain = false; toast(t('compileStopped')); return; }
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

  let logPinned = false; // the reader chose the log tab, so a compile that goes well does not take them away from it
  function showPreviewTab(tab, byUser = false) {
    previewTab = tab;
    logPinned = tab === 'log' && byUser;
    pdfTab.classList.toggle('active', tab === 'pdf');
    logTab.classList.toggle('active', tab === 'log');
    aiTab.classList.toggle('active', tab === 'ai');
    pdfTab.setAttribute('aria-selected', String(tab === 'pdf'));
    logTab.setAttribute('aria-selected', String(tab === 'log'));
    aiTab.setAttribute('aria-selected', String(tab === 'ai'));
    pdfHost.hidden = tab !== 'pdf';
    logHost.hidden = tab !== 'log';
    aiHost.hidden = tab !== 'ai';
    pdfTools.hidden = tab !== 'pdf';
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
    const counts = { all: issues.length, error: errors, warning: warnings, info: issues.length - errors - warnings };
    if (!counts[logFilter]) logFilter = 'all';
    const list = el('div', { class: 'issue-list' });
    const filters = el('div', { class: 'segments log-filters' }, [['all', 'logAll'], ['error', 'logFilterErrors'], ['warning', 'logFilterWarnings'], ['info', 'logFilterInfo']].map(([key, label]) => el('button', {
      class: 'segment', type: 'button', disabled: !counts[key], dataset: { key },
      onclick: () => { logFilter = key; drawIssues(); },
    }, t(label), ` ${counts[key]}`)));

    const goTo = (issue) => { if (layoutMode === 'pdf') setLayout('split', true); openFile(issue.file); if (issue.line) editor.gotoLine(issue.line); };
    function drawIssues() {
      for (const button of filters.children) { const on = button.dataset.key === logFilter; button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on)); }
      const shown = issues.filter((issue) => logFilter === 'all' || issue.severity === logFilter);
      clear(list).append(...shown.map((issue) => {
        const where = issue.file ? (issue.line ? `${issue.file}:${issue.line}` : issue.file) : '';
        const reachable = issue.file && project.get(issue.file);
        const help = explain(issue.message);
        return el('div', { class: `issue issue-${issue.severity} ${reachable ? 'reachable' : ''}`, onclick: reachable ? (event) => { if (!event.target.closest('button, details') && getSelection().isCollapsed) goTo(issue); } : null },
          el('div', { class: 'issue-head' },
            el('span', { class: 'issue-badge' }, t(`severity_${issue.severity}`)),
            el('span', { class: 'issue-message' }, issue.message)),
          help ? el('p', { class: 'issue-help' }, help) : null,
          issue.context ? el('details', { class: 'issue-context' }, el('summary', {}, t('logContext')), el('pre', {}, issue.context)) : null,
          reachable || issue.severity !== 'info' ? el('div', { class: 'issue-actions' },
            reachable ? el('button', { class: 'issue-where', type: 'button', title: t('logGo', { where }), onclick: () => goTo(issue) }, where, icon(ICONS.arrowRight, 11)) : where ? el('span', { class: 'issue-where' }, where) : null,
            issue.severity !== 'info' ? el('button', {
              class: 'issue-ai', type: 'button',
              onclick: () => {
                if (reachable) goTo(issue);
                openAi();
                ai.prepare(t('logAskAiText', { message: issue.message, where: where ? ` (${where})` : '' }));
              },
            }, icon(ICONS.spark, 12), t('logAskAi')) : null) : null);
      }));
      if (!shown.length && issues.length) list.append(el('p', { class: 'hint' }, t('logEmpty')));
    }
    drawIssues();
    clear(logHost).append(summary, errors && result && result.pdf ? el('p', { class: 'hint' }, t('logDespite')) : '', issues.length ? filters : '', list,
      el('details', { class: 'raw-log', open: errors > 0 && !issues.some((issue) => issue.line) ? true : null },
        el('summary', {}, t('rawLog')), el('pre', {}, rawLog || '')));
  }

  function openCompileMenu() {
    const current = engine();
    const stop = pref('stopOnError', false) === true;
    popupMenu(compileMenuButton, [
      ...(compiling ? [{ label: t('stopCompile'), icon: ICONS.close, run: () => run('stopCompile') }, 'separator'] : []),
      ...Object.entries(ENGINES).map(([key, value]) => ({
        label: value.label, checked: key === current,
        run: () => { projectPrefs.engine = key; saveProjectPrefs(); compile(); },
      })),
      'separator',
      { label: t('continueOnError'), checked: !stop, run: () => { writeSetting('texdesk.stopOnError', false); compile(); } },
      { label: t('stopOnError'), checked: stop, run: () => { writeSetting('texdesk.stopOnError', true); compile(); } },
      'separator',
      { label: t('autoCompile'), checked: pref('autocompile', false), run: () => run('autoCompile') },
      { label: t('draftMode'), checked: pref('draft', false) === true, run: () => run('draftMode') },
      'separator',
      { label: t('cleanCompile'), icon: ICONS.sync, run: () => run('cleanCompile') },
    ], { align: 'right' });
  }

  const downloadName = () => (project.local ? 'paper' : (project.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'paper'));
  function downloadPdf() {
    if (lastPdf) downloadBlob(new Blob([lastPdf], { type: 'application/pdf' }), `${downloadName()}.pdf`);
    else toast(t('compileFirst'), { type: 'warning' });
  }
  function downloadZip() {
    const entries = {};
    for (const file of project.compileFiles()) entries[file.path] = typeof file.content === 'string' ? strToU8(file.content) : file.content;
    downloadBlob(new Blob([zipSync(entries)], { type: 'application/zip' }), `${downloadName()}.zip`);
  }
  function openDownloadMenu(button) {
    popupMenu(button, ['downloadPdf', 'downloadZip'].map((id) => ({ label: commands.get(id).label, icon: commands.get(id).icon, run: () => run(id) })), { align: 'right' });
  }

  // ------------------------------------------------------------ inserting

  const canEdit = () => !readOnly && !!currentPath && editor.path === currentPath;
  const texSources = () => project.listFiles().filter((file) => !file.binary && /\.(tex|ltx|sty|cls)$/i.test(file.path)).map((file) => ({ path: file.path, text: textOf(file.path) || '' }));
  const usesPackage = (...names) => {
    const pattern = new RegExp(`^[^%\\n]*\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*(?<![\\w-])(?:${names.join('|')})(?![\\w-])`, 'm');
    return texSources().some((file) => pattern.test(file.text));
  };

  /** Something was put in that needs a package the document does not load: say so, and offer to load it. */
  function offerPackage(name, ...alsoFine) {
    const main = mainFile();
    const place = () => /^[^%\n]*\\begin\{document\}/m.exec(textOf(main) || '');
    if (!main || !place() || usesPackage(name, ...alsoFine)) return;
    const dismiss = toast(t('packageMissing', { name }), {
      type: 'warning', timeout: 10000,
      action: {
        label: t('packageAdd'),
        run: () => {
          dismiss();
          const at = place();
          if (!at || usesPackage(name)) return;
          const insert = `\\usepackage{${name}}\n`;
          if (main === currentPath && editor.path === main) editor.patch([{ from: at.index, insert }]);
          else {
            const text = textOf(main);
            const next = text.slice(0, at.index) + insert + text.slice(at.index);
            project.setText(main, next);
            editor.applyRemote(main, next);
          }
          toast(t('packageAdded', { name, path: main }), { type: 'success' });
        },
      },
    });
  }

  function insertCite() {
    if (!canEdit()) return;
    const inside = editor.argumentAt(/cite/i);
    const entries = project.listFiles().filter((file) => !file.binary && /\.bib$/i.test(file.path)).flatMap((file) => bibEntries(textOf(file.path) || ''));
    const known = new Set(entries.map((entry) => entry.key));
    openCitePicker({
      entries, picked: inside ? inside.keys : [],
      onPick: (keys) => {
        if (inside) { editor.replaceRange(inside.from, inside.to, [...inside.keys.filter((key) => !known.has(key)), ...keys].join(',')); return; }
        // The command this paper cites with: \cite, \citep, \parencite, ...
        const used = new Map();
        for (const { text } of texSources()) for (const match of text.matchAll(/\\((?!nocite)[A-Za-z]*cite[a-z]*)\*?(?:\[[^\]]*\])*\{/g)) used.set(match[1], (used.get(match[1]) || 0) + 1);
        const command = [...used].sort((a, b) => b[1] - a[1])[0];
        editor.insert(`\\${command ? command[0] : 'cite'}{${keys.join(',')}}`);
      },
    });
  }

  function insertRef() {
    if (!canEdit()) return;
    const inside = editor.argumentAt(/ref$/i);
    openRefPicker({
      labels: texSources().flatMap((file) => labelsOf(file.path, file.text)),
      onPick: (entry) => {
        if (inside) { editor.replaceRange(inside.from, inside.to, entry.label); return; }
        const command = usesPackage('cleveref') ? 'cref' : entry.kind === 'equation' && usesPackage('amsmath', 'mathtools') ? 'eqref' : 'ref';
        editor.insert(`\\${command}{${entry.label}}`);
      },
    });
  }

  function insertFigure(file = null) {
    if (!canEdit()) return;
    const folder = folderOf(mainFile() || '');
    openFigureDialog({
      file: file instanceof File ? file : null,
      images: project.listFiles().filter((item) => isImagePath(item.path) || /\.(pdf|eps)$/i.test(item.path)),
      texPath: (path) => (folder && path.startsWith(folder) ? path.slice(folder.length) : path), // TeX runs in the main file's folder
      taken: (path) => !!project.get(path),
      onUpload: async (path, picture) => {
        project.createFile(path, new Uint8Array(await picture.arrayBuffer()));
        completionData = null;
        save(`Add ${path}`);
      },
      onInsert: (code) => { editor.insert(code, { block: true }); offerPackage('graphicx', 'graphics', 'epsfig'); },
    });
  }

  function insertLink() {
    if (!canEdit()) return;
    const { from, to } = editor.selection();
    openLinkDialog({
      text: editor.slice(from, to),
      onInsert: (code) => setTimeout(() => { editor.insert(code); offerPackage('hyperref', ...(code.startsWith('\\url') ? ['url', 'xurl'] : [])); }, 0),
    });
  }

  const insertTable = (anchor) => { if (canEdit()) pickTable(anchor || toolbarSlot, (rows, cols) => editor.insert(tableTemplate(rows, cols), { block: true })); };

  let palette = null; // the symbols under the editor
  function toggleSymbols() {
    const open = symbolSlot.hidden;
    if (open && !palette) {
      palette = createSymbolPalette({
        onInsert: (command) => {
          if (!canEdit()) return;
          editor.insertMath(command);
          if (/^\\mathbb/.test(command)) offerPackage('amssymb', 'amsfonts');
        },
        onClose: () => toggleSymbols(),
      });
      symbolSlot.append(palette.el);
    }
    symbolSlot.hidden = !open;
    if (open && !editor.hasFocus) palette.focus();
    if (!open) editor.focus();
    refreshToolbar();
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

  function openHistory() {
    openHistoryView({
      projectId: project.id, currentPath, readOnly, describeError, textOf,
      restore: async (item) => {
        const existing = project.get(item.path);
        if (item.text && existing && !existing.binary) {
          project.setText(item.path, item.content);
          editor.applyRemote(item.path, item.content);
        } else {
          project.createFile(item.path, item.text ? item.content : await downloadObject(project.id, item.sha));
        }
        renderTree();
        openFile(item.path);
        toast(t('historyRestored', { path: item.path }), { type: 'success' });
      },
    });
  }

  function openWordCount() {
    const read = (path) => { const text = textOf(path); return text == null ? null : text; };
    const main = mainFile();
    const folder = folderOf(main || '');
    const columns = [];
    if (main) columns.push([t('wordCountDocument'), countText(flatten(main, (path) => (path === main ? read(main) : read(folder + path) ?? read(path))))]);
    if (currentPath && textOf(currentPath) != null && currentPath !== main) columns.push([t('wordCountFile'), countText(textOf(currentPath))]);
    const range = editor.path === currentPath && currentPath ? editor.selection() : null;
    if (range && !range.empty) columns.push([t('wordCountSelection'), countText(editor.slice(range.from, range.to))]);
    if (!columns.length) { toast(t('noFileOpen'), { type: 'warning' }); return; }
    const figure = (value) => (typeof value === 'number' ? value.toLocaleString() : value);
    const rows = [
      ['wcWords', (count) => count.words, true], ['wcAbstract', (count) => count.abstractWords], ['wcHeadings', (count) => count.headingWords], ['wcCaptions', (count) => count.captionWords],
      ['wcTotal', (count) => count.words + count.headingWords + count.captionWords, true], ['wcCharacters', (count) => count.characters],
      ['wcSections', (count) => count.headings], ['wcFigures', (count) => `${count.figures} / ${count.tables}`], ['wcMath', (count) => `${count.inline} / ${count.display}`],
    ];
    modal({
      title: t('wordCount'),
      body: [
        el('table', { class: 'word-count' },
          el('thead', {}, el('tr', {}, el('th', {}), columns.map(([label]) => el('th', { scope: 'col' }, label)))),
          el('tbody', {}, rows.map(([label, value, strong]) => el('tr', { class: strong ? 'strong' : '' }, el('th', { scope: 'row' }, t(label)), columns.map(([, count]) => el('td', {}, figure(value(count)))))))),
        el('p', { class: 'hint' }, t('wcNote'))],
      actions: [{ label: t('close'), primary: true }],
    });
  }

  async function renameThisProject() {
    const name = await promptDialog({ title: t('renameProject'), label: t('projectName'), value: project.name, confirmLabel: t('ok'), validate: (value) => (value.trim() && value.trim().length <= 120 ? null : t('invalidName')) });
    if (name == null || name.trim() === project.name) return;
    try {
      await renameProject(project.id, name.trim());
      project.name = name.trim();
      projectLabel.textContent = project.name;
      document.title = `${project.name} · TeXDesk`;
    } catch (error) { toast(describeError(error), { type: 'error' }); }
  }

  async function copyThisProject() {
    const name = await promptDialog({ title: t('copyProject'), label: t('projectName'), value: t('copyProjectName', { name: project.name }).slice(0, 120), confirmLabel: t('copyProject'), validate: (value) => (value.trim() && value.trim().length <= 120 ? null : t('invalidName')) });
    if (name == null) return;
    const done = toast(t('copyingProject'), { timeout: 0 });
    try {
      if (!readOnly) await project.sync(); // the copy is made from what is saved
      const id = await copyProject(project.id, name.trim());
      toast(t('projectCopied'), { type: 'success', timeout: 12000, action: { label: t('open'), run: () => { location.hash = `#/p/${id}`; } } });
    } catch (error) { toast(describeError(error), { type: 'error' }); } finally { done(); }
  }

  function openProjectActions() {
    const items = [];
    for (const id of ['renameProject', 'copyProject', 'share', '-', 'wordCount', 'history', '-', 'downloadPdf', 'downloadZip', '-', 'settings', 'allProjects']) {
      if (id === '-') { if (items.length && items[items.length - 1] !== 'separator') items.push('separator'); continue; }
      const command = commands.get(id);
      if (!command.hidden) items.push({ label: command.label, icon: command.icon, run: () => run(id) });
    }
    popupMenu(projectButton, items);
  }

  const SETTINGS_TABS = [['project', 'settingsProject'], ['editor', 'settingsEditor'], ['look', 'settingsLook'], ['account', 'account']];
  function openSettings(tab = readSetting('texdesk.settingsTab', 'project')) {
    const texFiles = project.listFiles().filter((file) => !file.binary && file.path.endsWith('.tex')).map((file) => file.path);
    const select = (options, value, onChange) => el('select', { class: 'input', onchange: (event) => onChange(event.currentTarget.value) },
      options.map(([key, label]) => el('option', { value: key, selected: key === value }, label)));
    const check = (label, value, onChange, note) => el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: value, onchange: (event) => onChange(event.currentTarget.checked) }),
      el('span', {}, el('span', {}, label), note ? el('span', { class: 'check-note' }, note) : null));
    const row = (label, control) => el('label', { class: 'field field-row' }, el('span', { class: 'field-label' }, label), control);
    /** A switch for one of the editor's options. */
    const option = (name, label, note) => {
      const [key, fallback] = EDITOR_OPTIONS[name];
      return check(t(label), pref(key, fallback) !== false, (value) => { writeSetting(`texdesk.${key}`, value); editor.setOption(name, value); }, note);
    };
    const fontButton = (role) => {
      const name = el('span', {}, fontLabel(role));
      return el('button', { class: 'input font-button', type: 'button', onclick: () => openFontDialog(role, { onChange: refreshFontButtons }) }, name, icon(ICONS.chevron, 14));
    };
    /** The dialog can change any of the three, whichever button opened it. */
    const refreshFontButtons = () => [...page.querySelectorAll('.font-button > span')].forEach((node, index) => { node.textContent = fontLabel(['latin', 'hangul', 'visual'][index]); });
    const show = (key, label) => check(t(label), pref(key, true) !== false, (value) => setShown(key, value));

    const pages = {
      project: () => [
        row(t('compiler'), select(Object.entries(ENGINES).map(([key, value]) => [key, value.label]), engine(), (value) => { projectPrefs.engine = value; saveProjectPrefs(); })),
        row(t('mainFile'), select(texFiles.map((path) => [path, path]), mainFile(), (value) => { projectPrefs.main = value; saveProjectPrefs(); renderTree(); })),
        project.local ? null : check(t('autoSave'), pref('autosave', true), (value) => writeSetting('texdesk.autosave', value), t('autoSaveNote')),
        el('h3', { class: 'section-title' }, t('settingsCompile')),
        check(t('autoCompile'), pref('autocompile', false), (value) => writeSetting('texdesk.autocompile', value)),
        check(t('stopOnError'), pref('stopOnError', false) === true, (value) => writeSetting('texdesk.stopOnError', value)),
        check(t('draftMode'), pref('draft', false) === true, (value) => writeSetting('texdesk.draft', value)),
        check(t('remotePackages'), pref('remotePackages', true), (value) => writeSetting('texdesk.remotePackages', value), t('remotePackagesNote', { host: new URL(REMOTE_ENDPOINT).host })),
      ],
      editor: () => [
        option('complete', 'autoComplete'),
        option('brackets', 'autoBrackets'),
        option('spell', 'spellcheck'),
        option('wrap', 'wordWrap'),
        option('blink', 'cursorBlink'),
        row(t('keyBindings'), select([['default', t('keyBindingsNormal')], ['vim', 'Vim'], ['emacs', 'Emacs']], pref('keys', 'default'), (value) => { writeSetting('texdesk.keys', value); editor.setKeys(value).catch(() => toast(t('keyBindingsFailed'), { type: 'error' })); })),
        el('h3', { class: 'section-title' }, t('settingsPreview')),
        option('math', 'mathPreview', t('mathPreviewNote')),
        check(t('hoverPreview'), pref('hoverPreview', true), (value) => writeSetting('texdesk.hoverPreview', value), t('hoverPreviewNote')),
      ],
      look: () => [
        row(t('theme'), select([['auto', t('themeAuto')], ['light', t('themeLight')], ['dark', t('themeDark')]], pref('theme', 'auto'), (value) => { writeSetting('texdesk.theme', value); applyTheme(); })),
        row(t('editorTheme'), el('select', { class: 'input', onchange: (event) => { writeSetting('texdesk.editorTheme', event.currentTarget.value); applyTheme(); } },
          [[null, null], ['light', t('editorThemesLight')], ['dark', t('editorThemesDark')]].map(([tone, label]) => {
            const options = EDITOR_THEMES.filter((scheme) => scheme[2] === tone)
              .map(([id, name]) => [id, name || t(id === 'paper' ? 'editorThemePaper' : 'editorThemeDefault')])
              .sort((a, b) => (tone ? a[1].localeCompare(b[1]) : 0))
              .map(([id, name]) => el('option', { value: id, selected: id === pref('editorTheme', 'default') }, name));
            return label ? el('optgroup', { label }, options) : options;
          }))),
        ...['latin', 'hangul', 'visual'].map((role) => row(t({ latin: 'fontLatin', hangul: 'fontHangul', visual: 'fontVisual' }[role]), fontButton(role))),
        row(t('fontSize'), select(['11', '12', '13', '14', '15', '16', '18', '20', '24'].map((size) => [size, size]), String(pref('fontSize', 14)), (value) => { writeSetting('texdesk.fontSize', Number(value)); applyTheme(); editor.measure(); })),
        row(t('lineHeight'), select([['1.4', t('lineCompact')], ['1.6', t('lineNormal')], ['1.9', t('lineWide')]], String(pref('lineHeight', '1.6')), (value) => { writeSetting('texdesk.lineHeight', value); applyTheme(); editor.measure(); })),
        show('toolbar', 'showToolbar'), show('fileTabs', 'showTabs'), show('breadcrumbs', 'showBreadcrumbs'),
        check(t('pdfInvert'), pref('pdfInvert', false) === true, () => run('pdfInvert')),
        row(t('language'), select([['ko', '한국어'], ['en', 'English']], getLanguage(), (value) => { setLanguage(value); location.reload(); })),
      ],
      account: user ? () => [
        el('div', { class: 'account-row' },
          el('span', { class: 'member-main' }, el('span', { class: 'member-name' }, user.name), el('span', { class: 'member-email' }, user.email)),
          el('button', { class: 'btn account-first', type: 'button', onclick: () => { closeModals(); openAccount(user, { onLogout }); } }, t('accountSettings')),
          el('button', { class: 'btn', type: 'button', onclick: () => { closeModals(); onLogout(); } }, t('logout'))),
      ] : null,
    };
    if (!pages[tab]) tab = 'project';
    const page = el('div', { class: 'settings-page', role: 'tabpanel' });
    const tabButtons = SETTINGS_TABS.filter(([key]) => pages[key]).map(([key, label]) => el('button', { class: 'settings-tab', type: 'button', role: 'tab', dataset: { key }, onclick: () => turnTo(key) }, t(label)));
    const turnTo = (key) => {
      writeSetting('texdesk.settingsTab', key);
      for (const button of tabButtons) { const on = button.dataset.key === key; button.classList.toggle('active', on); button.setAttribute('aria-selected', String(on)); }
      clear(page).append(...pages[key]().filter(Boolean));
    };
    turnTo(tab);
    modal({
      title: t('settings'), wide: true,
      body: el('div', { class: 'settings' }, el('div', { class: 'settings-tabs', role: 'tablist' }, tabButtons), page),
      actions: [{ label: t('close'), primary: true }],
    });
  }

  /** Show or hide the tool bar, the file tabs or the breadcrumbs. */
  function setShown(key, shown) {
    writeSetting(`texdesk.${key}`, shown);
    applyShown();
  }
  function applyShown() {
    const file = currentPath ? project.get(currentPath) : null;
    toolbarSlot.hidden = readOnly || !file || file.binary || pref('toolbar', true) === false;
    const withTabs = pref('fileTabs', true) !== false;
    tabs.el.hidden = !withTabs;
    pathLabel.hidden = withTabs;
    modeSwitch.el.hidden = !file || file.binary || !/\.(tex|ltx)$/i.test(currentPath);
    shownCrumbs = null;
    markOutline();
    drawCrumbs(outlineItems.find((item) => item.row.classList.contains('current')) || null);
  }

  /** Dark paper and light ink, for reading at night. Only the pages on screen; the file is what it was. */
  function applyInvert() {
    const on = pref('pdfInvert', false) === true;
    pdfHost.classList.toggle('inverted', on);
    invertButton.classList.toggle('active', on);
    invertButton.setAttribute('aria-pressed', String(on));
  }

  // ------------------------------------------------------------ commands: one list for the menus, the palette and the tool bar

  const toggle = (key, fallback, after = () => {}) => () => { writeSetting(`texdesk.${key}`, !(pref(key, fallback) !== false)); after(); };
  const setFlag = (key) => () => writeSetting(`texdesk.${key}`, pref(key, false) !== true);
  const writable = () => canEdit();
  const hasText = () => !!currentPath && editor.path === currentPath;
  const formula = (code) => () => { if (canEdit()) { const { from, to } = editor.selection(); editor.insert(code.replace('…', `\u0001${editor.slice(from, to).trim()}`), { block: true }); } };
  const isOwner = !project.local && project.role === 'owner';
  const COMMANDS = [
    { id: 'newFile', label: t('newFile'), icon: ICONS.filePlus, hidden: readOnly, run: () => newFile('') },
    { id: 'newFolder', label: t('newFolder'), icon: ICONS.folderPlus, hidden: readOnly, run: () => newFolder('') },
    { id: 'upload', label: t('upload'), icon: ICONS.upload, hidden: readOnly, run: () => chooseFiles('') },
    { id: 'uploadFolder', label: t('uploadFolder'), icon: ICONS.folder, hidden: readOnly, run: () => chooseFolder('') },
    { id: 'saveCompile', label: t(readOnly ? 'compile' : 'saveCompile'), keys: 'Ctrl+S', icon: ICONS.check, run: () => saveAndCompile() },
    { id: 'renameProject', label: t('renameProject'), icon: ICONS.edit, hidden: !isOwner, run: () => renameThisProject() },
    { id: 'copyProject', label: t('copyProject'), icon: ICONS.copy, hidden: project.local, run: () => copyThisProject() },
    { id: 'share', label: t('share'), icon: ICONS.users, hidden: project.local, run: () => openShare() },
    { id: 'history', label: t('history'), icon: ICONS.history, hidden: project.local, run: () => openHistory() },
    { id: 'wordCount', label: t('wordCount'), icon: ICONS.numbers, run: () => openWordCount() },
    { id: 'downloadPdf', label: t('downloadPdf'), icon: ICONS.download, enabled: () => !!lastPdf, run: () => downloadPdf() },
    { id: 'downloadZip', label: t('downloadZip'), icon: ICONS.download, run: () => downloadZip() },
    { id: 'settings', label: t('settings'), icon: ICONS.settings, run: () => openSettings() },
    { id: 'allProjects', label: t('allProjects'), icon: ICONS.folder, run: onHome },

    { id: 'undo', label: t('undo'), keys: 'Ctrl+Z', icon: ICONS.undo, hidden: readOnly, enabled: () => editor.canUndo, run: () => editor.undo() },
    { id: 'redo', label: t('redo'), keys: 'Ctrl+Y', icon: ICONS.redo, hidden: readOnly, enabled: () => editor.canRedo, run: () => editor.redo() },
    { id: 'selectAll', label: t('selectAll'), keys: 'Ctrl+A', enabled: hasText, run: () => editor.select(0, editor.text().length) },
    { id: 'find', label: t(readOnly ? 'find' : 'findReplace'), keys: 'Ctrl+F', icon: ICONS.search, enabled: hasText, run: () => { if (layoutMode === 'pdf') setLayout('split', true); editor.find(); } },
    { id: 'projectSearch', label: t('projectSearch'), keys: 'Ctrl+Shift+F', icon: ICONS.search, run: () => openSide('search') },
    { id: 'gotoLine', label: t('gotoLine'), keys: 'Ctrl+Alt+G', enabled: hasText, run: () => gotoLine() },
    { id: 'toggleComment', label: t('toggleComment'), keys: 'Ctrl+/', hidden: readOnly, enabled: writable, run: () => editor.toggleComment() },
    { id: 'foldAll', label: t('foldAll'), keys: 'Ctrl+Alt+[', enabled: hasText, run: () => editor.foldAll() },
    { id: 'unfoldAll', label: t('unfoldAll'), keys: 'Ctrl+Alt+]', enabled: hasText, run: () => editor.unfoldAll() },

    { id: 'mathInline', label: t('mathInline'), icon: ICONS.sigma, hidden: readOnly, enabled: writable, run: () => editor.surround('$', '$') },
    { id: 'mathDisplay', label: t('mathDisplay'), icon: ICONS.sigma, hidden: readOnly, enabled: writable, run: formula('\\[\n  …\n\\]') },
    { id: 'mathNumbered', label: t('mathNumbered'), icon: ICONS.sigma, hidden: readOnly, enabled: writable, run: formula('\\begin{equation}\n  \\label{eq:}\n  …\n\\end{equation}') },
    { id: 'symbols', label: t('symbols'), icon: ICONS.omega, hidden: readOnly, enabled: writable, checked: () => !symbolSlot.hidden, run: () => toggleSymbols() },
    { id: 'figure', label: t('insertFigure'), icon: ICONS.image, hidden: readOnly, enabled: writable, run: () => insertFigure() },
    { id: 'table', label: t('insertTable'), icon: ICONS.table, hidden: readOnly, enabled: writable, run: (anchor) => insertTable(anchor instanceof Element ? anchor : null) },
    { id: 'cite', label: t('insertCite'), icon: ICONS.book, hidden: readOnly, enabled: writable, run: () => insertCite() },
    { id: 'crossref', label: t('insertRef'), icon: ICONS.tag, hidden: readOnly, enabled: writable, run: () => insertRef() },
    { id: 'link', label: t('insertLink'), icon: ICONS.link, hidden: readOnly, enabled: writable, run: () => insertLink() },
    { id: 'footnote', label: t('footnote'), hidden: readOnly, enabled: writable, run: () => editor.surround('\\footnote{', '}') },
    { id: 'comment', label: t('addComment'), keys: 'Ctrl+Alt+M', icon: ICONS.comment, hidden: !live, enabled: hasText, run: () => { editor.focus(); live.startNew(); } },

    { id: 'bold', label: t('bold'), keys: 'Ctrl+B', icon: ICONS.bold, hidden: readOnly, enabled: writable, run: () => editor.surround('\\textbf{', '}') },
    { id: 'italic', label: t('italic'), keys: 'Ctrl+I', icon: ICONS.italic, hidden: readOnly, enabled: writable, run: () => editor.surround('\\textit{', '}') },
    { id: 'underline', label: t('underline'), hidden: readOnly, enabled: writable, run: () => editor.surround('\\underline{', '}') },
    { id: 'monospace', label: t('monospace'), hidden: readOnly, enabled: writable, run: () => editor.surround('\\texttt{', '}') },
    { id: 'smallCaps', label: t('smallCaps'), hidden: readOnly, enabled: writable, run: () => editor.surround('\\textsc{', '}') },
    ...[[null, 'headingNone'], ['section', 'headingSection'], ['subsection', 'headingSubsection'], ['subsubsection', 'headingSubsubsection'], ['paragraph', 'headingParagraph']].map(([name, label]) => ({
      id: `heading-${name || 'none'}`, label: t(label), hidden: readOnly, enabled: writable, checked: () => hasText() && editor.heading() === name, run: () => editor.setHeading(name),
    })),
    { id: 'bullets', label: t('bulletList'), icon: ICONS.bullets, hidden: readOnly, enabled: writable, checked: () => editor.listKind() === 'itemize', run: () => editor.toggleList('itemize') },
    { id: 'numbers', label: t('numberedList'), icon: ICONS.numbers, hidden: readOnly, enabled: writable, checked: () => editor.listKind() === 'enumerate', run: () => editor.toggleList('enumerate') },
    { id: 'upperCase', label: t('upperCase'), keys: 'Ctrl+U', hidden: readOnly, enabled: writable, run: () => editor.changeCase(true) },
    { id: 'lowerCase', label: t('lowerCase'), keys: 'Ctrl+Shift+U', hidden: readOnly, enabled: writable, run: () => editor.changeCase(false) },

    { id: 'layoutSplit', label: t('layoutSplit'), icon: ICONS.layout, checked: () => layoutMode === 'split', run: () => setLayout('split', true) },
    { id: 'layoutEditor', label: t('layoutEditor'), icon: ICONS.layout, checked: () => layoutMode === 'editor', run: () => setLayout('editor', true) },
    { id: 'layoutPdf', label: t('layoutPdf'), icon: ICONS.layout, checked: () => layoutMode === 'pdf', run: () => setLayout('pdf', true) },
    { id: 'layoutPdfTab', label: t('layoutPdfTab'), icon: ICONS.external, enabled: () => !!lastPdf, run: () => openPdfInTab() },
    { id: 'toggleVisual', label: t('toggleVisual'), keys: 'Ctrl+Alt+V', icon: ICONS.edit, checked: () => pref('visual', false) === true, run: () => setVisual(pref('visual', false) !== true) },
    { id: 'files', label: t('files'), icon: ICONS.folder, checked: () => !sidebar.hidden && sideView === 'files', run: () => toggleSide('files') },
    { id: 'review', label: t('comments'), keys: 'Ctrl+J', icon: ICONS.comment, hidden: project.local, checked: () => !sidebar.hidden && sideView === 'review', run: () => toggleSide('review') },
    { id: 'chat', label: t('chat'), icon: ICONS.chat, hidden: project.local, checked: () => !sidebar.hidden && sideView === 'chat', run: () => toggleSide('chat') },
    { id: 'ai', label: t('aiOpen'), keys: 'Ctrl+Alt+A', icon: ICONS.spark, run: () => openAi() },
    { id: 'toolbar', label: t('showToolbar'), hidden: readOnly, checked: () => pref('toolbar', true) !== false, run: toggle('toolbar', true, () => applyShown()) },
    { id: 'fileTabs', label: t('showTabs'), checked: () => pref('fileTabs', true) !== false, run: toggle('fileTabs', true, () => applyShown()) },
    { id: 'breadcrumbs', label: t('showBreadcrumbs'), checked: () => pref('breadcrumbs', true) !== false, run: toggle('breadcrumbs', true, () => applyShown()) },
    { id: 'fonts', label: `${t('fonts')}…`, run: () => openFontDialog() },
    { id: 'wordWrap', label: t('wordWrap'), checked: () => pref('wrap', true) !== false, run: toggle('wrap', true, () => editor.setOption('wrap', pref('wrap', true) !== false)) },
    { id: 'showInPdf', label: t('showInPdf'), keys: 'Ctrl+Alt+J', icon: ICONS.arrowRight, enabled: hasText, run: () => showInPdf() },
    { id: 'showInSource', label: t('showInSource'), keys: 'Ctrl+Alt+K', icon: ICONS.arrowLeft, enabled: () => pdf.hasDocument, run: () => showInSource() },
    { id: 'pdfInvert', label: t('pdfInvert'), icon: ICONS.invert, checked: () => pref('pdfInvert', false) === true, run: () => { setFlag('pdfInvert')(); applyInvert(); } },
    { id: 'present', label: t('present'), icon: ICONS.present, enabled: () => pdf.hasDocument, run: () => { if (pdf.hasDocument) present(pdf, { onClose: (page) => { if (previewTab === 'pdf' && layoutMode !== 'editor') pdf.goToPage(page); } }); else toast(t('compileFirst'), { type: 'warning' }); } },
    { id: 'focusMode', label: t('focusMode'), keys: 'Ctrl+Alt+F', icon: ICONS.focus, checked: () => focusMode, run: () => setFocusMode(!focusMode) },

    { id: 'compile', label: t('compile'), keys: 'Ctrl+Enter', icon: ICONS.play, run: () => compile() },
    { id: 'stopCompile', label: t('stopCompile'), icon: ICONS.close, enabled: () => compiling, run: () => { compileAgain = false; sharedCompiler.stop(); } },
    { id: 'autoCompile', label: t('autoCompile'), checked: () => pref('autocompile', false) === true, run: setFlag('autocompile') },
    { id: 'draftMode', label: t('draftMode'), checked: () => pref('draft', false) === true, run: () => { setFlag('draft')(); compile(); } },
    { id: 'stopOnError', label: t('stopOnError'), checked: () => pref('stopOnError', false) === true, run: () => { setFlag('stopOnError')(); compile(); } },
    { id: 'cleanCompile', label: t('cleanCompile'), icon: ICONS.sync, enabled: () => !compiling, run: async () => { if (compiling) return; await sharedCompiler.reset(); compile(); } },
    { id: 'log', label: t('log'), icon: ICONS.alert, run: () => { if (layoutMode === 'editor') setLayout('split', true); showPreviewTab('log', true); } },

    { id: 'palette', label: t('palette'), keys: 'Ctrl+P', icon: ICONS.search, run: () => openPalette({ commands, files: project.listFiles().map((file) => file.path), openFile: (path) => openFile(path) }) },
    { id: 'shortcuts', label: t('shortcuts'), icon: ICONS.keyboard, run: () => showShortcuts() },
    { id: 'helpReadme', label: t('helpReadme'), icon: ICONS.help, run: () => window.open('https://github.com/hoyeong23/texdesk#readme', '_blank', 'noopener') },
    { id: 'helpLatex', label: t('helpLatex'), icon: ICONS.help, run: () => window.open('https://www.learnlatex.org/', '_blank', 'noopener') },
  ];
  const commands = new Map(COMMANDS.map((command) => [command.id, command]));
  function run(id) {
    const command = commands.get(id);
    if (command && !command.hidden && (!command.enabled || command.enabled())) command.run();
  }

  menuSlot.append(createMenuBar(commands, [
    { title: t('menuFile'), items: ['newFile', 'newFolder', 'upload', 'uploadFolder', '-', 'saveCompile', '-', 'renameProject', 'copyProject', 'share', 'history', 'wordCount', '-', 'downloadPdf', 'downloadZip', '-', 'settings', 'allProjects'] },
    { title: t('menuEdit'), items: ['undo', 'redo', '-', 'selectAll', 'find', 'projectSearch', 'gotoLine', '-', 'toggleComment', 'upperCase', 'lowerCase', '-', 'foldAll', 'unfoldAll'] },
    { title: t('menuInsert'), items: ['mathInline', 'mathDisplay', 'mathNumbered', 'symbols', '-', 'figure', 'table', '-', 'cite', 'crossref', 'link', 'footnote', '-', 'comment'] },
    { title: t('menuFormat'), items: ['bold', 'italic', 'underline', 'monospace', 'smallCaps', '-', 'heading-none', 'heading-section', 'heading-subsection', 'heading-subsubsection', 'heading-paragraph', '-', 'bullets', 'numbers'] },
    { title: t('menuView'), items: ['layoutSplit', 'layoutEditor', 'layoutPdf', 'focusMode', '-', 'toggleVisual', 'files', 'review', 'chat', 'ai', '-', 'toolbar', 'fileTabs', 'breadcrumbs', 'wordWrap', 'fonts', '-', 'showInPdf', 'showInSource', '-', 'pdfInvert', 'present', 'layoutPdfTab'] },
    { title: t('menuCompile'), items: ['compile', 'stopCompile', '-', 'autoCompile', 'draftMode', 'stopOnError', '-', 'cleanCompile', 'log'] },
    { title: t('menuHelp'), items: ['palette', 'shortcuts', '-', 'helpReadme', 'helpLatex'] },
  ].filter((menu) => menu.items.some((id) => commands.get(id) && !commands.get(id).hidden))));

  function setVisual(on) {
    writeSetting('texdesk.visual', on);
    editor.setOption('visual', on);
    modeSwitch.show(on);
    editor.focus();
  }

  async function gotoLine() {
    if (!hasText()) return;
    const count = editor.lineOf(editor.text().length);
    const value = await promptDialog({
      title: t('gotoLine'), label: t('gotoLineLabel', { count }), confirmLabel: t('open'),
      validate: (input) => { const line = Number(input); return Number.isInteger(line) && line >= 1 && line <= count ? null : t('gotoLineLabel', { count }); },
    });
    if (value != null) editor.gotoLine(Number(value));
  }

  async function showInSource() {
    if (previewTab !== 'pdf') showPreviewTab('pdf');
    const place = pdf.placeInView();
    if (!place) return;
    if (layoutMode === 'pdf') setLayout('split', true);
    await jumpToSource(place);
  }

  function showShortcuts() {
    const rows = (...ids) => ids.map((id) => commands.get(id)).filter((command) => command && !command.hidden && command.keys).map((command) => [command.label, command.keys]);
    openShortcuts([
      { title: t('menuCompile'), rows: rows('saveCompile', 'compile') },
      { title: t('menuEdit'), rows: [...rows('undo', 'redo', 'find', 'projectSearch', 'gotoLine', 'toggleComment', 'upperCase', 'lowerCase', 'foldAll', 'unfoldAll'), [t('keysMoveLine'), 'Alt+↑ / Alt+↓'], [t('keysMultiCursor'), 'Ctrl+D'], [t('keysCompletion'), 'Ctrl+Space']] },
      { title: t('menuFormat'), rows: rows('bold', 'italic', 'comment') },
      { title: t('menuView'), rows: [...rows('palette', 'toggleVisual', 'review', 'ai', 'showInPdf', 'showInSource', 'focusMode'), [t('keysPdfZoom'), 'Ctrl++ / Ctrl+-'], [t('fitWidth'), 'Ctrl+0'], [t('fitHeight'), 'Ctrl+9']] },
    ].filter((section) => section.rows.length));
  }

  let toolbar = null;
  function refreshToolbar() { if (toolbar && !toolbarSlot.hidden) toolbar.refresh(); }
  if (!readOnly) {
    toolbar = createToolbar({
      commands, heading: () => (hasText() ? editor.heading() : null), setHeading: (name) => { if (canEdit()) editor.setHeading(name); },
      hasChapters: () => /\\documentclass\s*(?:\[[^\]]*\])?\s*\{(?:[A-Za-z]*(?:book|report|thesis|memoir)[A-Za-z]*)\}/.test(textOf(mainFile()) || ''),
    });
    toolbarSlot.append(toolbar.el);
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
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || document.querySelector('.modal-backdrop, .present')) return;
    const press = (id) => { event.preventDefault(); run(id); };
    if (event.altKey) {
      const id = { KeyA: 'ai', KeyF: 'focusMode', KeyV: 'toggleVisual', KeyJ: 'showInPdf', KeyK: 'showInSource', KeyG: 'gotoLine' }[event.code];
      if (id) press(id);
      return;
    }
    const letter = event.code.startsWith('Key') ? event.code.slice(3) : ''; // the key itself: with a Korean keyboard event.key can be a jamo
    if (event.shiftKey) { if (letter === 'F') press('projectSearch'); return; }
    if (letter === 'S') press('saveCompile');
    else if (letter === 'P') press('palette');
    else if (letter === 'J') press('review');
    else if (event.key === 'Enter') press('compile');
    // The browser's own zoom keys stay what they are, except while the PDF is what one is working with.
    else if (previewTab === 'pdf' && pdf.hasDocument && previewPane.contains(document.activeElement)) {
      const zoom = { '+': () => pdf.zoomIn(), '=': () => pdf.zoomIn(), '-': () => pdf.zoomOut(), 0: () => pdf.setFit('width'), 9: () => pdf.setFit('height') }[event.key];
      if (zoom) { event.preventDefault(); zoom(); }
    }
  };
  const onBeforeUnload = () => project.saveDraftsNow();
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('beforeunload', onBeforeUnload);

  // ------------------------------------------------------------ start

  applyInvert();
  modeSwitch.show(pref('visual', false) === true);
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
      stopFontWatch();
      if (live) live.destroy();
      if (chat) chat.destroy();
      pdf.destroy();
      pdfFit.destroy();
      search.destroy();
      if (toolbar) toolbar.destroy();
      clearTimeout(sliding);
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
