// Toasts, dialogs and popup menus.

import { t } from './i18n.js';
import { ICONS, el, icon } from './util.js';

function layer(id) {
  let node = document.getElementById(id);
  if (!node) {
    node = el('div', { id });
    document.body.append(node);
  }
  return node;
}

/** @param {{type?: string, timeout?: number, action?: {label: string, run: () => void}}} options  `action`: a button that offers to do something about it */
export function toast(message, { type = 'info', timeout = 4200, action = null } = {}) {
  const node = el('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
    icon(type === 'error' || type === 'warning' ? ICONS.alert : ICONS.check, 15),
    el('span', {}, message),
    action ? el('button', { class: 'btn btn-small', type: 'button', onclick: () => action.run() }, action.label) : null);
  layer('toasts').append(node);
  const remove = () => { node.classList.add('leaving'); setTimeout(() => node.remove(), 180); };
  node.addEventListener('click', remove);
  if (timeout) setTimeout(remove, timeout);
  return remove;
}

/**
 * @param {{title: string, body: Node|Node[], actions?: {label: string, primary?: boolean, danger?: boolean, run?: () => (boolean|void|Promise<boolean|void>)}[], wide?: boolean, size?: ''|'huge', onClose?: () => void}} options
 */
export function modal({ title, body, actions = [], wide = false, size = '', onClose = () => {} }) {
  const previousFocus = document.activeElement;
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    onClose();
    if (previousFocus && previousFocus.focus) previousFocus.focus();
  };
  const onKey = (event) => {
    if (backdrop.nextElementSibling) return; // another dialog is open on top of this one
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  };
  const footer = actions.length
    ? el('div', { class: 'modal-actions' }, actions.map((action) => el('button', {
      class: `btn ${action.primary ? 'btn-primary' : ''} ${action.danger ? 'btn-danger' : ''}`,
      type: 'button',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const keepOpen = action.run ? await action.run() : undefined;
          if (keepOpen !== false) close();
        } finally {
          button.disabled = false;
        }
      },
    }, action.label)))
    : null;
  const dialog = el('div', { class: `modal ${size ? `modal-${size}` : wide ? 'modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'modal-head' },
      el('h2', {}, title),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('close'), onclick: close }, icon(ICONS.close))),
    el('div', { class: 'modal-body' }, body),
    footer);
  const backdrop = el('div', { class: 'modal-backdrop', onmousedown: (event) => { if (event.target === backdrop) close(); } }, dialog);
  layer('modals').append(backdrop);
  document.addEventListener('keydown', onKey, true);
  const focusable = dialog.querySelector('input, textarea, select') || dialog.querySelector('.btn-primary') || dialog.querySelector('button');
  if (focusable) focusable.focus();
  return { close, dialog };
}

export function promptDialog({ title, label, value = '', placeholder = '', confirmLabel, validate = () => null }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; resolve(result); } };
    const error = el('p', { class: 'field-error', role: 'alert' });
    const input = el('input', { class: 'input', type: 'text', value, placeholder, spellcheck: 'false', autocomplete: 'off' });
    const submit = () => {
      const problem = validate(input.value);
      if (problem) { error.textContent = problem; input.focus(); return false; }
      finish(input.value);
      return true;
    };
    const dialog = modal({
      title,
      body: [el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input), error],
      actions: [
        { label: t('cancel'), run: () => finish(null) },
        { label: confirmLabel || t('ok'), primary: true, run: submit },
      ],
      onClose: () => finish(null),
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); if (submit()) dialog.close(); }
    });
    input.focus();
    const dot = value.lastIndexOf('.');
    input.setSelectionRange(value.lastIndexOf('/') + 1, dot > value.lastIndexOf('/') ? dot : value.length);
  });
}

export function confirmDialog({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; resolve(result); } };
    modal({
      title,
      body: el('p', { class: 'modal-text' }, message),
      actions: [
        { label: t('cancel'), run: () => finish(false) },
        { label: confirmLabel || t('ok'), primary: !danger, danger, run: () => finish(true) },
      ],
      onClose: () => finish(false),
    });
  });
}

/** Puts a floating box under its button, or above it when there is no room below, and keeps it on the screen. */
function placeUnder(anchor, box, align) {
  const rect = anchor.getBoundingClientRect();
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  let left = align === 'right' ? rect.right - width : rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  let top = rect.bottom + 4;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
}

let closeOpenMenu = null; // the menu or popover on screen: only one at a time
const justClosed = { anchor: null, at: 0 };

/** Pressing the button of an open menu closes it (on mouse down); the click that follows must not open it again. */
const reopening = (anchor) => justClosed.anchor === anchor && performance.now() - justClosed.at < 400;

/** Any content in a box under a button; it closes on Escape or a press outside. Returns its close function. */
export function popover(anchor, content, { align = 'left', label = '', onClose = () => {} } = {}) {
  if (reopening(anchor)) { justClosed.anchor = null; return () => {}; }
  if (closeOpenMenu) closeOpenMenu();
  const box = el('div', { class: 'menu popover', role: 'dialog', 'aria-label': label }, content);
  const close = () => {
    if (closeOpenMenu === close) closeOpenMenu = null;
    box.remove();
    document.removeEventListener('mousedown', onDocument, true);
    document.removeEventListener('keydown', onKey, true);
    onClose();
  };
  const onDocument = (event) => {
    if (box.contains(event.target)) return;
    if (anchor.contains(event.target)) { justClosed.anchor = anchor; justClosed.at = performance.now(); }
    close();
  };
  const onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); anchor.focus(); } };
  document.body.append(box);
  placeUnder(anchor, box, align);
  closeOpenMenu = close;
  setTimeout(() => {
    if (closeOpenMenu !== close) return;
    document.addEventListener('mousedown', onDocument, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
  return close;
}

/**
 * @param {HTMLElement} anchor
 * @param {({label: string, icon?: string, hint?: string, run: () => void, danger?: boolean, checked?: boolean, disabled?: boolean}|'separator')[]} items
 * @param {{align?: 'left'|'right', onClose?: () => void, onSideways?: (step: 1|-1) => void}} options  `onSideways`: the left or right arrow was pressed (menu bars)
 */
export function popupMenu(anchor, items, { align = 'left', onClose = () => {}, onSideways = null } = {}) {
  if (reopening(anchor)) { justClosed.anchor = null; onClose(); return () => {}; }
  if (closeOpenMenu) closeOpenMenu();
  const close = () => {
    if (closeOpenMenu === close) closeOpenMenu = null;
    menu.remove();
    document.removeEventListener('mousedown', onDocument, true);
    document.removeEventListener('keydown', onKey, true);
    onClose();
  };
  const onDocument = (event) => {
    if (menu.contains(event.target)) return;
    if (anchor.contains(event.target)) { justClosed.anchor = anchor; justClosed.at = performance.now(); }
    close();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); anchor.focus(); }
    if (onSideways && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); onSideways(event.key === 'ArrowRight' ? 1 : -1); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement);
      const next = buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length];
      if (next) next.focus();
    }
  };
  const menu = el('div', { class: 'menu', role: 'menu' }, items.map((item) => {
    if (item === 'separator') return el('div', { class: 'menu-separator' });
    return el('button', {
      class: `menu-item ${item.danger ? 'danger' : ''}`, type: 'button', role: 'menuitem', disabled: !!item.disabled,
      onclick: () => { close(); item.run(); },
    },
    item.checked !== undefined ? el('span', { class: 'menu-check' }, item.checked ? icon(ICONS.check, 14) : null) : (item.icon ? icon(item.icon, 15) : null),
    el('span', {}, item.label),
    item.hint ? el('span', { class: 'menu-hint' }, item.hint) : null);
  }));
  document.body.append(menu);
  placeUnder(anchor, menu, align);
  closeOpenMenu = close;
  setTimeout(() => {
    if (closeOpenMenu !== close) return; // already closed again
    document.addEventListener('mousedown', onDocument, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
  const first = menu.querySelector('button:not(:disabled)');
  if (first) first.focus();
  return close;
}
