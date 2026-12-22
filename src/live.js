// Comments attached to selected text, and where the other members are right now.
//
// Both arrive through one small request every few seconds (tex_pulse in supabase/live.sql), so they
// work without a realtime connection. A comment remembers the text it was made on plus a little of
// what surrounds it, and is found again by searching for that text; when the commented text itself
// is edited here, the new wording is stored so the comment stays attached.

import {
  addComment, anchorComment, deleteComment, isMissingFunction, leaveProject, listComments, pulse, resolveComment,
} from './backend.js';
import { getLanguage, t } from './i18n.js';
import { confirmDialog, toast } from './ui.js';
import { ICONS, clear, debounce, el, icon } from './util.js';

const PULSE_MS = 2500;
const QUOTE_MAX = 1000;
const CONTEXT = 40;
const COLORS = ['#d9480f', '#1971c2', '#9c36b5', '#2b8a3e', '#c2255c', '#0c8599', '#b35c00', '#5f3dc4'];

/** A stable colour per member, the same in every browser. */
export function colorOf(id) {
  let hash = 0;
  for (const char of String(id || '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

/** Find the commented text in the file as it is now: the occurrence whose surroundings and position fit best. */
export function locate(text, comment) {
  const quote = comment.quote;
  if (!quote) return null;
  let best = -1;
  let bestScore = -Infinity;
  let index = text.indexOf(quote);
  for (let seen = 0; index !== -1 && seen < 300; seen++) {
    let score = -Math.abs(index - comment.pos) / 2000;
    if (comment.prefix && text.slice(Math.max(0, index - comment.prefix.length), index) === comment.prefix) score += 10;
    if (comment.suffix && text.slice(index + quote.length, index + quote.length + comment.suffix.length) === comment.suffix) score += 10;
    if (score > bestScore) { best = index; bestScore = score; }
    index = text.indexOf(quote, index + 1);
  }
  return best < 0 ? null : { from: best, to: best + quote.length };
}

function anchorOf(text, from, to) {
  const quote = text.slice(from, Math.min(to, from + QUOTE_MAX));
  return {
    pos: from, quote,
    prefix: text.slice(Math.max(0, from - CONTEXT), from),
    suffix: text.slice(from + quote.length, from + quote.length + CONTEXT),
  };
}

export const excerpt = (text, length) => {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
};

export function when(at) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US',
    today ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * @param {{
 *   project: import('./project.js').Project, user: {id: string}, editor: import('./editor.js').Editor,
 *   treeEl: HTMLElement, peersEl: HTMLElement, countEl: HTMLElement,
 *   textPath: () => string|null, anyPath: () => string|null, openFile: (path: string) => void,
 *   describeError: (error: unknown) => string, onPulse?: (result: object|null) => void,
 * }} options  textPath: the text file open in the editor; anyPath: whatever file is open, figures included;
 *             onPulse: every answer of the server's pulse (null once it turns out the database has no live.sql)
 */
export function createLive({ project, user, editor, treeEl, peersEl, countEl, textPath, anyPath, openFile, describeError, onPulse = () => {} }) {
  let comments = [];
  let commentsRev = null;
  let peers = [];
  let peersKey = '[]';
  let available = true;
  let stopped = false;
  let timer = null;
  let activeId = null;
  let popover = null;
  let review = null;         // the review panel beside the editor, once mounted
  let reviewVisible = false;
  let reviewTab = 'file';    // 'file': cards next to their lines; 'all': every comment of the project
  let showResolved = false;
  let cardView = null;       // the thread that is open inside the review panel: { id, view, node }
  let layoutFrame = 0;
  let mouseDown = false;
  let unsavedAnchors = false; // typed inside or next to a comment mark since the last save

  const mine = (comment) => comment.author_id === user.id;
  const canResolve = (comment) => project.canWrite || mine(comment);
  const canDelete = (comment) => project.role === 'owner' || mine(comment);
  const threads = () => comments.filter((comment) => !comment.parent);
  const repliesOf = (id) => comments.filter((comment) => comment.parent === id);
  const byId = (id) => comments.find((comment) => comment.id === id);

  function setUnavailable() {
    available = false;
    addButton.hidden = true;
    setPeers([]);
    onPulse(null);
    renderReview();
  }

  // ------------------------------------------------------------ marks in the editor

  /** Place the marks of the open file by searching for each comment's text. */
  function refreshMarks() {
    const path = textPath();
    if (!path) { renderReview(); return; }
    const text = editor.text();
    // While an edit next to a mark is not stored yet, the mark itself knows better than the search.
    const kept = unsavedAnchors ? editor.commentRanges() : new Map();
    const items = [];
    for (const comment of threads()) {
      if (comment.path !== path || comment.resolved_at) continue;
      const range = kept.get(comment.id) || locate(text, comment);
      if (range) items.push({ id: comment.id, from: range.from, to: range.to, active: comment.id === activeId });
    }
    editor.setComments(items);
    renderReview();
  }

  /** Same marks, same places; only which one is highlighted changes. */
  function restyleMarks() {
    if (textPath()) editor.setComments([...editor.commentRanges()].map(([id, range]) => ({ id, from: range.from, to: range.to, active: id === activeId })));
    renderReview();
  }

  /** No comment is singled out any more: neither in the editor nor in the review panel. */
  function clearActive() {
    if (!activeId && !cardView) return;
    activeId = null;
    cardView = null;
    restyleMarks();
  }

  /** Store the new wording of comments whose text was edited in this editor. */
  function flushAnchors() {
    if (!unsavedAnchors) return;
    unsavedAnchors = false;
    const path = textPath();
    if (!path || !available || !project.canWrite) return;
    const text = editor.text();
    for (const [id, range] of editor.commentRanges()) {
      const comment = byId(id);
      if (!comment || comment.path !== path) continue;
      const next = anchorOf(text, range.from, range.to);
      if (!next.quote || (next.quote === comment.quote && next.prefix === comment.prefix && next.suffix === comment.suffix)) continue;
      const moved = next.quote !== comment.quote;
      Object.assign(comment, next);
      if (moved) anchorComment(id, next).catch(() => {});
    }
  }

  // ------------------------------------------------------------ loading

  function renderCount() {
    const open = threads().filter((comment) => !comment.resolved_at).length;
    countEl.textContent = open ? String(open) : '';
    countEl.hidden = !open;
  }

  async function loadComments() {
    if (!available || stopped) return;
    try {
      const data = await listComments(project.id);
      if (stopped) return;
      comments = data.items || [];
      commentsRev = data.rev;
    } catch (error) {
      if (isMissingFunction(error)) setUnavailable();
      return;
    }
    if (activeId && !popover && !byId(activeId)) { activeId = null; cardView = null; }
    refreshMarks();
    renderCount();
    if (popover && popover.id) {
      if (byId(popover.id)) popover.render(); else closePopover();
    }
  }

  async function tick() {
    if (stopped || !available || document.hidden) return;
    const selection = textPath() ? editor.selection() : null;
    let result;
    try {
      result = await pulse(project.id, anyPath(), selection ? selection.anchor : null, selection ? selection.head : null);
    } catch (error) {
      if (isMissingFunction(error)) setUnavailable();
      return; // offline or signed out: the project's own polling reports that
    }
    if (stopped || !result) return;
    onPulse(result);
    setPeers((result.peers || []).map((peer) => ({ ...peer, color: colorOf(peer.id) })));
    if (result.comments !== commentsRev) loadComments();
  }

  function schedule() {
    timer = setTimeout(async () => {
      await tick();
      if (!stopped && available) schedule();
    }, PULSE_MS);
  }

  // ------------------------------------------------------------ who is here

  function setPeers(list) {
    const key = JSON.stringify(list);
    if (key === peersKey) return;
    peersKey = key;
    peers = list;
    renderPeers();
    pushPeers();
    decorateTree();
  }

  function pushPeers() {
    const path = textPath();
    if (path) editor.setPeers(peers.filter((peer) => peer.path === path && peer.head != null));
  }

  function follow(peer) {
    if (!peer.path || !project.get(peer.path)) return;
    if (anyPath() !== peer.path) openFile(peer.path);
    if (textPath() === peer.path && peer.head != null) editor.scrollTo(peer.head);
  }

  function renderPeers() {
    clear(peersEl);
    peersEl.hidden = !peers.length;
    for (const peer of peers) {
      const name = peer.name || '?';
      peersEl.append(el('button', {
        class: 'peer', type: 'button', style: { backgroundColor: peer.color },
        title: peer.path ? t('peerViewing', { name, file: peer.path }) : t('peerHere', { name }),
        onclick: () => follow(peer),
      }, [...name.trim()][0] ? [...name.trim()][0].toUpperCase() : '?'));
    }
  }

  /** A dot per member on the file they have open. Called again whenever the tree is redrawn. */
  function decorateTree() {
    for (const row of treeEl.querySelectorAll('.tree-file')) {
      row.querySelectorAll('.tree-peers').forEach((node) => node.remove());
      const here = peers.filter((peer) => peer.path === row.dataset.path);
      if (!here.length) continue;
      const dots = el('span', { class: 'tree-peers', title: here.map((peer) => peer.name).join(', ') },
        here.slice(0, 3).map((peer) => el('span', { class: 'tree-peer', style: { backgroundColor: peer.color } })));
      row.insertBefore(dots, row.querySelector('.tree-more'));
    }
  }

  // ------------------------------------------------------------ the "add comment" button next to a selection

  const addButton = el('button', {
    class: 'comment-add', type: 'button', hidden: true, title: `${t('addComment')} (Ctrl+Alt+M)`,
    onmousedown: (event) => event.preventDefault(), // keep the selection
    onclick: () => startNew(),
  }, icon(ICONS.comment, 14), t('addComment'));
  document.body.append(addButton);

  function placeAddButton() {
    const selection = textPath() ? editor.selection() : null;
    const focused = editor.hasFocus || !project.canWrite; // a read-only editor never has the keyboard focus
    if (!available || stopped || !selection || selection.empty || mouseDown || popover || !focused) { addButton.hidden = true; return; }
    const at = editor.coords(selection.head);
    const box = editor.scroller.getBoundingClientRect();
    if (!at || at.bottom < box.top || at.top > box.bottom) { addButton.hidden = true; return; }
    addButton.hidden = false;
    const width = addButton.offsetWidth;
    const height = addButton.offsetHeight;
    const left = Math.max(box.left + 4, Math.min(at.left, box.right - width - 14));
    let top = at.bottom + 6;
    if (top + height > Math.min(box.bottom, window.innerHeight) - 4) top = at.top - height - 6;
    addButton.style.left = `${left}px`;
    addButton.style.top = `${top}px`;
  }

  const onMouseDown = (event) => {
    if (editor.scroller.contains(event.target)) { mouseDown = true; addButton.hidden = true; }
  };
  const onMouseUp = () => {
    if (!mouseDown) return;
    mouseDown = false;
    setTimeout(placeAddButton, 0);
  };
  const onScroll = () => { placeAddButton(); scheduleLayout(); };
  const onVisible = () => { if (!document.hidden) tick(); };
  const onStatus = () => { if (project.status === 'synced') flushAnchors(); };
  document.addEventListener('mousedown', onMouseDown, true);
  document.addEventListener('mouseup', onMouseUp, true);
  document.addEventListener('visibilitychange', onVisible);
  editor.scroller.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  project.addEventListener('status', onStatus);

  // ------------------------------------------------------------ the comment card

  function closePopover() {
    if (!popover) return;
    popover.close();
    popover = null;
    clearActive();
  }

  /**
   * One comment with its replies and the box to answer it, or (id null) the form for a new comment on `draft`.
   * The floating card and the review panel both show it. `close` puts the caller's container away.
   */
  function threadView({ id, draft = null, close, closable = false }) {
    const error = el('p', { class: 'field-error', role: 'alert' });
    const input = el('textarea', {
      class: 'input comment-input', rows: id ? '2' : '3', maxlength: '4000',
      placeholder: id ? t('replyPlaceholder') : t('commentPlaceholder'), 'aria-label': id ? t('reply') : t('addComment'), title: t('commentHint'),
      onkeydown: (event) => {
        // Enter posts; Shift+Enter starts a new line. While a Korean syllable is still being composed, Enter only finishes it.
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault(); // also keeps Ctrl+Enter from compiling (the window's handler skips handled keys)
        submit();
      },
    });
    const send = el('button', { class: 'btn btn-primary btn-small', type: 'button', onclick: () => submit() }, id ? t('reply') : t('commentPost'));
    const head = el('div', { class: 'comment-thread' });
    const tools = el('div', { class: 'comment-actions' });

    async function run(action, { closeAfter = false } = {}) {
      error.textContent = '';
      send.disabled = true;
      try {
        await action();
        if (closeAfter) close();
        await loadComments();
      } catch (failure) {
        error.textContent = describeError(failure);
      } finally {
        send.disabled = false;
      }
    }

    function submit() {
      const body = input.value.trim();
      if (!body || send.disabled) { input.focus(); return; } // disabled: the last Enter is still on its way
      if (id) {
        run(async () => {
          await addComment(project.id, { path: '', pos: 0, quote: '', prefix: '', suffix: '', body, parent: id });
          input.value = '';
        });
      } else {
        run(async () => {
          await addComment(project.id, { ...draft, body });
          toast(t('commentAdded'), { type: 'success' });
        }, { closeAfter: true });
      }
    }

    const entryView = (entry) => el('div', { class: 'comment-entry' },
      el('div', { class: 'comment-meta' },
        el('span', { class: 'comment-dot', style: { backgroundColor: colorOf(entry.author_id || entry.author) } }),
        el('span', { class: 'comment-author' }, entry.author || '?'),
        el('span', { class: 'comment-time' }, when(entry.at)),
        // A reply has its own bin. The comment itself is deleted with the labelled button below, next to "resolve".
        entry.parent && canDelete(entry) ? el('button', {
          class: 'icon-btn comment-del', type: 'button', title: t('replyDelete'), 'aria-label': t('replyDelete'), onclick: () => remove(entry),
        }, icon(ICONS.trash, 14)) : null),
      el('div', { class: 'comment-body' }, entry.body));

    async function remove(entry) {
      const ok = await confirmDialog({
        title: t(entry.parent ? 'replyDelete' : 'commentDelete'), message: t(entry.parent ? 'replyDeleteConfirm' : 'commentDeleteConfirm'),
        confirmLabel: t('delete'), danger: true,
      });
      if (ok) run(() => deleteComment(entry.id), { closeAfter: !entry.parent });
    }

    function render() {
      clear(head);
      clear(tools);
      if (!id) {
        head.append(el('blockquote', { class: 'comment-quote' }, excerpt(draft.quote, 160)));
        tools.append(el('button', { class: 'btn btn-small', type: 'button', onclick: () => { close(); editor.focus(); } }, t('cancel')), send);
        return;
      }
      const comment = byId(id);
      if (!comment) return;
      const file = project.get(comment.path);
      const detached = !comment.resolved_at && (!file || file.binary || !locate(file.text, comment));
      head.append(...[
        el('blockquote', { class: 'comment-quote' }, excerpt(comment.quote, 160)),
        detached ? el('p', { class: 'hint' }, t('commentDetachedNote')) : null,
        ...[comment, ...repliesOf(id)].map(entryView),
        comment.resolved_at ? el('p', { class: 'hint' }, t('resolvedBy', { name: comment.resolved_by || '' })) : null,
      ].filter(Boolean));
      if (canDelete(comment)) tools.append(el('button', { class: 'btn btn-small comment-delete', type: 'button', onclick: () => remove(comment) }, t('delete')));
      if (closable) tools.append(el('button', { class: 'btn btn-small', type: 'button', onclick: () => close() }, t('close')));
      if (canResolve(comment)) {
        tools.append(el('button', {
          class: 'btn btn-small', type: 'button',
          onclick: () => run(() => resolveComment(id, !comment.resolved_at), { closeAfter: !comment.resolved_at }),
        }, comment.resolved_at ? t('reopen') : t('resolve')));
      }
      tools.append(send);
    }

    return { parts: [head, input, error, tools], input, render };
  }

  /** @param {{id: string|null, at: {left: number, top: number, bottom: number}|null, draft?: object}} options  id null: a new comment */
  function openPopover({ id, at, draft = null, focus = true }) {
    closePopover();
    clearActive();
    const node = el('div', { class: 'comment-pop', role: 'dialog', 'aria-label': t('comments') });
    const view = threadView({ id, draft, close: closePopover });
    const input = view.input;

    function place() {
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      let left = (window.innerWidth - width) / 2;
      let top = Math.max(8, (window.innerHeight - height) / 3);
      if (at) {
        left = at.left - 24;
        top = at.bottom + 8;
        if (top + height > window.innerHeight - 8) top = at.top - height - 8;
      }
      node.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
      node.style.top = `${Math.max(8, top)}px`;
    }

    const onDown = (event) => {
      if (node.contains(event.target) || (event.target instanceof Element && event.target.closest('.modal-backdrop, .menu'))) return;
      closePopover();
    };
    const onKey = (event) => {
      if (event.key !== 'Escape' || document.querySelector('.modal-backdrop')) return;
      event.stopPropagation();
      closePopover();
      editor.focus();
    };
    node.append(...view.parts);
    document.body.append(node);
    popover = {
      id, node,
      render: () => { view.render(); place(); },
      close: () => {
        document.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        node.remove();
      },
    };
    addButton.hidden = true;
    popover.render();
    setTimeout(() => {
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    if (focus) input.focus();
  }

  function startNew() {
    if (!available) { toast(t('liveMissing'), { type: 'warning', timeout: 9000 }); return; }
    const path = textPath();
    const selection = path ? editor.selection() : null;
    const anchor = selection && !selection.empty ? anchorOf(editor.text(), selection.from, selection.to) : null;
    if (!anchor || !anchor.quote.trim()) { toast(t('commentSelectFirst'), { type: 'warning' }); return; }
    openPopover({ id: null, at: editor.coords(selection.to) || editor.coords(selection.from), draft: { path, ...anchor } });
  }

  /**
   * Show a comment with its replies. With `jump` the editor goes to its file and place first; without it the
   * card opens beside the text that was clicked and the keyboard stays in the editor.
   */
  function openThread(id, { jump = false } = {}) {
    const comment = byId(id);
    if (!comment) return;
    if (jump && project.get(comment.path) && anyPath() !== comment.path) openFile(comment.path);
    // With the review panel open the thread unfolds there, next to its line, instead of in a card over the text.
    if (review && reviewVisible && !comment.resolved_at && textPath() === comment.path && editor.commentRanges().has(id)) {
      reviewTab = 'file';
      activateCard(id, { scroll: jump, focus: jump });
      return;
    }
    closePopover();
    clearActive();
    activeId = id;
    if (textPath() === comment.path) {
      restyleMarks();
      const range = editor.commentRanges().get(id);
      if (range) {
        if (jump) editor.scrollTo(range.from);
        // Wait for the scroll to land before asking where the text is on screen.
        setTimeout(() => {
          if (activeId === id && !stopped) openPopoverKeepingActive(id, editor.coords(range.to) || editor.coords(range.from), jump);
        }, jump ? 80 : 0);
        return;
      }
    }
    openPopoverKeepingActive(id, null, true);
  }

  function openPopoverKeepingActive(id, at, focus) {
    openPopover({ id, at, focus }); // closes any earlier card, which also clears the highlight
    activeId = id;
    restyleMarks();
  }

  // ------------------------------------------------------------ the review panel beside the editor
  //
  // "This file" shows one card per open comment at the height of the line it belongs to, so the cards travel
  // with the text as the editor scrolls. "All" lists every comment of the project, resolved ones on request.

  function mountReview(host) {
    const tab = (key, label) => el('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => { reviewTab = key; renderReview(); } }, label);
    const fileTab = tab('file', t('reviewFile'));
    const allTab = tab('all', t('reviewAll'));
    const cardsEl = el('div', { class: 'review-cards' });
    const emptyEl = el('p', { class: 'review-empty' });
    const lostEl = el('button', { class: 'review-lost', type: 'button', hidden: true, onclick: () => { reviewTab = 'all'; renderReview(); } });
    const fileEl = el('div', { class: 'review-file' }, cardsEl, emptyEl, lostEl);
    const listEl = el('div', { class: 'comment-list review-all', hidden: true });
    const toggle = el('label', { class: 'comment-toggle', hidden: true },
      el('input', { type: 'checkbox', onchange: (event) => { showResolved = event.currentTarget.checked; renderReview(); } }),
      t('showResolved'));
    clear(host).append(fileEl, toggle, listEl, el('div', { class: 'tabs review-tabs', role: 'tablist' }, fileTab, allTab));
    // The cards cannot be scrolled on their own: the wheel moves the text, and the cards follow it.
    fileEl.addEventListener('wheel', (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? editor.scroller.clientHeight : 1;
      editor.scroller.scrollTop += event.deltaY * unit;
    }, { passive: false });
    const observer = new ResizeObserver(() => { measureCards(); scheduleLayout(); });
    observer.observe(fileEl);
    review = { fileTab, allTab, fileEl, cardsEl, emptyEl, lostEl, listEl, toggle, observer, cards: [] };
    renderReview();
  }

  function renderReview() {
    if (!review || !reviewVisible || stopped) return;
    const onFile = reviewTab === 'file';
    review.fileTab.classList.toggle('active', onFile);
    review.allTab.classList.toggle('active', !onFile);
    review.fileTab.setAttribute('aria-selected', String(onFile));
    review.allTab.setAttribute('aria-selected', String(!onFile));
    review.fileEl.hidden = !onFile;
    review.listEl.hidden = onFile;
    review.toggle.hidden = onFile || !available;
    if (!available) {
      review.fileEl.hidden = false;
      review.listEl.hidden = true;
      clear(review.cardsEl);
      review.cards = [];
      review.lostEl.hidden = true;
      review.emptyEl.hidden = false;
      review.emptyEl.textContent = t('liveMissing');
      return;
    }
    if (onFile) renderCards(); else renderOverview();
  }

  function renderCards() {
    const path = textPath();
    const ranges = path ? editor.commentRanges() : new Map();
    const open = threads().filter((comment) => !comment.resolved_at && comment.path === anyPath());
    const placed = open.filter((comment) => ranges.has(comment.id)).sort((a, b) => ranges.get(a.id).from - ranges.get(b.id).from);
    if (cardView && !placed.some((comment) => comment.id === cardView.id)) cardView = null;
    // The open thread keeps its node, so a reply being typed survives the list being redrawn around it.
    const keep = cardView ? cardView.node : null;
    for (const child of [...review.cardsEl.children]) if (child !== keep) child.remove();
    let passed = !keep;
    review.cards = placed.map((comment) => {
      let node;
      if (comment.id === activeId) {
        if (!cardView) {
          const view = threadView({ id: comment.id, close: clearActive, closable: true });
          cardView = { id: comment.id, view, node: el('div', { class: 'review-card active' }, view.parts) };
        }
        cardView.view.render();
        node = cardView.node;
        if (node !== keep) review.cardsEl.append(node);
        passed = true;
      } else {
        const replies = repliesOf(comment.id).length;
        node = el('button', { class: 'review-card', type: 'button', onclick: () => activateCard(comment.id, { scroll: true, focus: true }) },
          el('span', { class: 'comment-meta' },
            el('span', { class: 'comment-dot', style: { backgroundColor: colorOf(comment.author_id || comment.author) } }),
            el('span', { class: 'comment-author' }, comment.author || '?'),
            el('span', { class: 'comment-time' }, when(comment.at))),
          el('span', { class: 'review-card-body' }, excerpt(comment.body, 160)),
          replies ? el('span', { class: 'review-card-more' }, t('commentReplies', { count: replies })) : null);
        if (passed) review.cardsEl.append(node); else review.cardsEl.insertBefore(node, keep);
      }
      return { id: comment.id, node, height: 0 };
    });
    const lost = open.length - placed.length;
    review.lostEl.hidden = !lost;
    review.lostEl.textContent = lost ? t('reviewLost', { count: lost }) : '';
    review.emptyEl.hidden = placed.length > 0;
    review.emptyEl.textContent = t('reviewEmpty');
    measureCards();
    layoutCards();
  }

  function measureCards() {
    if (!review || review.fileEl.hidden) return;
    for (const card of review.cards) card.height = card.node.offsetHeight;
  }

  function scheduleLayout() {
    if (!review || !reviewVisible || reviewTab !== 'file' || layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; layoutCards(); });
  }

  /**
   * Put every card at the height of its line. Where cards would overlap, the open one stays exactly on its
   * line and its neighbours give way; with none open, the first keeps its line and the rest move down.
   */
  function layoutCards() {
    if (!review || !reviewVisible || reviewTab !== 'file' || stopped || !textPath()) return;
    const ranges = editor.commentRanges();
    const base = review.fileEl.getBoundingClientRect().top;
    const gap = 8;
    const cards = review.cards.filter((card) => ranges.has(card.id));
    for (const card of cards) card.want = editor.topOf(ranges.get(card.id).from) - base;
    const anchor = Math.max(0, cards.findIndex((card) => card.id === activeId));
    for (let i = anchor; i < cards.length; i++) {
      cards[i].top = i === anchor ? cards[i].want : Math.max(cards[i].want, cards[i - 1].top + cards[i - 1].height + gap);
    }
    for (let i = anchor - 1; i >= 0; i--) cards[i].top = Math.min(cards[i].want, cards[i + 1].top - gap - cards[i].height);
    for (const card of review.cards) {
      card.node.style.visibility = ranges.has(card.id) ? '' : 'hidden'; // its text was just deleted; the next redraw drops it
      if (ranges.has(card.id)) card.node.style.transform = `translateY(${Math.round(card.top)}px)`;
    }
  }

  /** Unfold a comment inside the review panel. `scroll` brings its text into view, `focus` puts the keyboard in the reply box. */
  function activateCard(id, { scroll = false, focus = false } = {}) {
    closePopover();
    if (activeId !== id) cardView = null;
    activeId = id;
    restyleMarks();
    const range = editor.commentRanges().get(id);
    if (scroll && range) editor.scrollTo(range.from);
    scheduleLayout();
    if (focus && cardView) cardView.view.input.focus({ preventScroll: true });
  }

  function renderOverview() {
    const listEl = review.listEl;
    const items = threads().filter((comment) => showResolved || !comment.resolved_at);
    clear(listEl);
    if (!items.length) { listEl.append(el('p', { class: 'hint' }, t('commentsEmpty'))); return; }
    for (const path of [...new Set(items.map((comment) => comment.path))].sort()) {
      const file = project.get(path);
      const text = file && !file.binary ? file.text : null;
      const rows = items.filter((comment) => comment.path === path)
        .map((comment) => ({ comment, range: text == null ? null : locate(text, comment) }))
        .sort((a, b) => (a.range ? a.range.from : Infinity) - (b.range ? b.range.from : Infinity));
      listEl.append(el('h3', { class: 'section-title' }, path));
      for (const { comment, range } of rows) {
        const replies = repliesOf(comment.id).length;
        listEl.append(el('button', {
          class: 'comment-row', type: 'button',
          onclick: () => openThread(comment.id, { jump: true }),
        },
        el('span', { class: 'comment-row-quote' }, excerpt(comment.quote, 100)),
        el('span', { class: 'comment-row-body' }, excerpt(comment.body, 180)),
        el('span', { class: 'comment-row-meta' },
          `${comment.author || '?'} · ${when(comment.at)}${replies ? ` · ${t('commentReplies', { count: replies })}` : ''}`,
          comment.resolved_at ? el('span', { class: 'chip' }, t('commentResolved')) : null,
          !comment.resolved_at && !range ? el('span', { class: 'chip chip-warn' }, t('commentDetached')) : null)));
      }
    }
  }

  // ------------------------------------------------------------ start

  tick();
  schedule();

  const redrawSoon = debounce(() => renderReview(), 300);

  return {
    mountReview,
    /** The review panel was brought into view or put away. */
    setReviewVisible(visible) {
      reviewVisible = visible;
      if (visible) renderReview();
    },
    /** Lines moved (typing, wrapping, a resized pane): the cards have to follow. */
    onGeometry: () => scheduleLayout(),
    openThread,
    startNew,
    decorateTree,
    flushAnchors,
    onSelection: () => placeAddButton(),
    /** @param {boolean} remote the change came from a co-author, not from the keyboard */
    onDocChanged(remote) {
      if (!remote) {
        unsavedAnchors = true;
        // Typing in the editor while a card is merely showing: get it out of the way.
        if (popover && !popover.node.contains(document.activeElement)) closePopover();
        redrawSoon(); // a mark that was typed away takes its card with it
      } else if (!unsavedAnchors) {
        refreshMarks();
      }
    },
    /** The editor now shows another file (or the same one again): its marks and cursors have to be put back. */
    onFileOpened() {
      closePopover();
      activeId = null;
      cardView = null;
      unsavedAnchors = false;
      refreshMarks();
      pushPeers();
      placeAddButton();
    },
    destroy() {
      stopped = true;
      clearTimeout(timer);
      redrawSoon.cancel();
      cancelAnimationFrame(layoutFrame);
      if (review) review.observer.disconnect();
      closePopover();
      addButton.remove();
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('mouseup', onMouseUp, true);
      document.removeEventListener('visibilitychange', onVisible);
      editor.scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      project.removeEventListener('status', onStatus);
      if (available) leaveProject(project.id).catch(() => {});
    },
  };
}
