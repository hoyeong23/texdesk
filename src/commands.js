// One list of everything the editor screen can do, shown three ways: the menu bar, the command palette and the table of shortcuts.

import { t } from './i18n.js';
import { modal, popupMenu } from './ui.js';
import { ICONS, clear, el, icon } from './util.js';

/**
 * @typedef {{id: string, label: string, keys?: string, icon?: string, run: () => void, checked?: () => boolean,
 *            enabled?: () => boolean, hidden?: boolean, danger?: boolean}} Command
 *   `hidden`: does not apply to this project or this member, so it is offered nowhere.
 */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
/** "Ctrl+Shift+F" as this computer's keyboard names the keys. */
export const keyLabel = (keys) => (keys && isMac ? keys.replace(/Ctrl/g, '⌘').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/\+/g, '') : keys || '');

/** @param {Map<string, Command>} commands @param {{title: string, items: string[]}[]} menus  items are command ids, '-' for a line */
export function createMenuBar(commands, menus) {
  let openIndex = -1;
  const bar = el('nav', { class: 'menubar', 'aria-label': t('menuBar') });

  const itemsOf = (menu) => {
    const out = [];
    for (const id of menu.items) {
      if (id === '-') { if (out.length && out[out.length - 1] !== 'separator') out.push('separator'); continue; }
      const command = commands.get(id);
      if (!command || command.hidden) continue;
      out.push({
        label: command.label, hint: keyLabel(command.keys), danger: command.danger, run: command.run,
        checked: command.checked ? command.checked() : false, disabled: command.enabled ? !command.enabled() : false,
      });
    }
    while (out[out.length - 1] === 'separator') out.pop();
    // The column for ticks is only there when something in this menu can be ticked.
    if (!menu.items.some((id) => commands.get(id) && commands.get(id).checked)) for (const item of out) if (item !== 'separator') delete item.checked;
    return out;
  };

  const buttons = menus.map((menu, index) => el('button', {
    class: 'menubar-btn', type: 'button', 'aria-haspopup': 'menu',
    onclick: () => open(index),
    onmouseenter: () => { if (openIndex >= 0 && openIndex !== index) open(index); }, // moving along an open menu bar opens its neighbour
  }, menu.title));

  function open(index) {
    const button = buttons[index];
    popupMenu(button, itemsOf(menus[index]), {
      onClose: () => { button.classList.remove('active'); if (openIndex === index) openIndex = -1; },
      onSideways: (step) => open((index + step + menus.length) % menus.length),
    });
    if (document.querySelector('.menu')) { openIndex = index; button.classList.add('active'); }
  }

  bar.append(...buttons);
  return bar;
}

/** How well `text` answers to what was typed: 0 for not at all; letters in order count, whole beginnings count most. */
function score(text, needle) {
  const hay = text.toLowerCase();
  const at = hay.indexOf(needle);
  if (at === 0) return 100;
  if (at > 0) return /[\s:/·]/.test(hay[at - 1]) ? 80 : 60;
  let from = 0;
  for (const letter of needle) {
    const next = hay.indexOf(letter, from);
    if (next < 0) return 0;
    from = next + 1;
  }
  return 20;
}

let closePalette = null;

/**
 * The command palette: type a few letters of a file or a command, press Enter.
 * @param {{commands: Map<string, Command>, files: string[], openFile: (path: string) => void}} options
 */
export function openPalette({ commands, files, openFile }) {
  if (closePalette) { closePalette(); return; }
  const previousFocus = document.activeElement;
  const entries = [
    ...files.map((path) => {
      const cut = path.lastIndexOf('/') + 1;
      return { label: path.slice(cut), detail: path.slice(0, Math.max(0, cut - 1)), text: path, icon: ICONS.file, run: () => openFile(path) };
    }),
    ...[...commands.values()].filter((command) => !command.hidden && command.id !== 'palette' && (!command.enabled || command.enabled()))
      .map((command) => ({ label: command.label, detail: keyLabel(command.keys), text: command.label, icon: command.icon || null, run: command.run })),
  ];
  let shown = [];
  let selected = 0;

  const list = el('div', { class: 'palette-list', role: 'listbox', id: 'palette-list' });
  const input = el('input', {
    class: 'palette-input', type: 'text', placeholder: t('palettePlaceholder'), 'aria-label': t('palette'), spellcheck: 'false', autocomplete: 'off',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list',
    oninput: () => { selected = 0; draw(); },
    onkeydown: (event) => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (shown.length) { selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; mark(); }
      } else if (event.key === 'Enter') { event.preventDefault(); if (shown[selected]) choose(shown[selected]); }
    },
  });

  function close() {
    closePalette = null;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
  }
  function choose(entry) {
    close();
    if (previousFocus && previousFocus.focus) previousFocus.focus();
    entry.run();
  }
  const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); if (previousFocus && previousFocus.focus) previousFocus.focus(); } };

  function mark() {
    [...list.children].forEach((row, index) => {
      row.classList.toggle('selected', index === selected);
      row.setAttribute('aria-selected', String(index === selected));
    });
    if (list.children[selected]) list.children[selected].scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    const needle = input.value.trim().toLowerCase();
    shown = needle
      ? entries.map((entry, index) => ({ entry, index, rank: score(entry.text, needle) })).filter((item) => item.rank)
        .sort((a, b) => b.rank - a.rank || a.index - b.index).map((item) => item.entry)
      : entries;
    clear(list).append(...shown.map((entry, index) => el('button', {
      class: 'palette-row', type: 'button', role: 'option', tabindex: '-1',
      onmousemove: () => { if (selected !== index) { selected = index; mark(); } },
      onclick: () => choose(entry),
    }, el('span', { class: 'palette-icon' }, entry.icon ? icon(entry.icon, 15) : null), el('span', { class: 'palette-label' }, entry.label),
    entry.detail ? el('span', { class: 'palette-detail' }, entry.detail) : null)));
    if (!shown.length) list.append(el('p', { class: 'hint' }, t('paletteNone')));
    else mark();
  }

  const backdrop = el('div', { class: 'palette-backdrop', onmousedown: (event) => { if (event.target === backdrop) close(); } },
    el('div', { class: 'palette', role: 'dialog', 'aria-label': t('palette') }, input, list));
  document.body.append(backdrop);
  document.addEventListener('keydown', onKey, true);
  closePalette = close;
  draw();
  input.focus();
}

/** @param {{title: string, rows: [string, string][]}[]} sections  [what it does, keys] */
export function openShortcuts(sections) {
  modal({
    title: t('shortcuts'), wide: true,
    body: el('div', { class: 'shortcuts' }, sections.map((section) => el('section', {},
      el('h3', { class: 'section-title' }, section.title),
      section.rows.map(([label, keys]) => el('div', { class: 'shortcut' },
        el('span', {}, label),
        el('span', { class: 'shortcut-keys' }, keys.split(' / ').flatMap((key, index) => [index ? ' / ' : null, el('kbd', {}, keyLabel(key))]))))))),
    actions: [{ label: t('close'), primary: true }],
  });
}
