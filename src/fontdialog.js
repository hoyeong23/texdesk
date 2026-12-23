// The font dialog: a font for Latin letters, one for Hangul and one for the visual view, each shown in its own shape.

import { FONT_SETTINGS, applyFonts, canListFonts, familyOf, fontChoices, fontName, installedAs, listInstalled, mayListFonts } from './fonts.js';
import { t } from './i18n.js';
import { modal, toast } from './ui.js';
import { ICONS, clear, el, icon, readSetting, writeSetting } from './util.js';

const ROLES = [['latin', 'fontLatin'], ['hangul', 'fontHangul'], ['visual', 'fontVisual']];
const PLACES = [['recommended', 'fontRecommended'], ['installed', 'fontInstalled'], ['free', 'fontFree']];
const AUTOMATIC = { latin: 'editorFontDefault', hangul: 'fontHangulAuto', visual: 'fontVisualAuto' };

/** What a role is set to, in words. */
export function fontLabel(role) {
  return fontName(readSetting(FONT_SETTINGS[role], 'default')) || t(AUTOMATIC[role]);
}

/**
 * @param {'latin'|'hangul'|'visual'} [role]  the tab to begin with
 * @param {{onChange?: () => void}} [hooks]
 */
export function openFontDialog(role = 'latin', { onChange = () => {} } = {}) {
  let place = 'recommended';
  let choices = null;
  let open = true;

  const segments = (items, onPick) => {
    const buttons = items.map(([key, label]) => el('button', { class: 'segment', type: 'button', dataset: { key }, onclick: () => onPick(key) }, t(label)));
    return {
      el: el('div', { class: 'segments' }, buttons),
      show: (key) => { for (const button of buttons) { const on = button.dataset.key === key; button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on)); } },
    };
  };
  const roles = segments(ROLES, (key) => { role = key; refresh(); });
  const places = segments(PLACES, (key) => { place = key; search.value = ''; draw(); });

  const search = el('input', {
    class: 'input', type: 'search', placeholder: t('fontSearch'), 'aria-label': t('fontSearch'), spellcheck: 'false', autocomplete: 'off',
    oninput: () => draw(),
    onkeydown: (event) => {
      if (event.isComposing || event.key !== 'ArrowDown') return;
      event.preventDefault();
      const first = list.querySelector('.font-row');
      if (first) first.focus();
    },
  });
  const list = el('div', {
    class: 'picker-list font-list', role: 'listbox', 'aria-label': t('fonts'),
    onkeydown: (event) => {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const rows = [...list.querySelectorAll('.font-row')];
      const next = rows[rows.indexOf(document.activeElement) + step];
      if (next) next.focus(); else if (step < 0) search.focus();
    },
  });
  const note = el('div', { class: 'font-note' });
  const sample = el('div', { class: 'font-sample', 'aria-hidden': 'true' });

  // A font is only fetched for its row when the row comes into sight.
  const watcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      watcher.unobserve(target);
      familyOf(target.dataset.font, { bold: false }).then((found) => { if (found) target.style.fontFamily = `${found.family}, var(--sans)`; }, () => target.classList.add('missing'));
    }
  }, { root: list, rootMargin: '60px' });

  async function pick(id) {
    writeSetting(FONT_SETTINGS[role], id);
    for (const row of list.querySelectorAll('.font-row')) markRow(row, row.dataset.id === id);
    onChange();
    if (!await applyFonts()) toast(t('fontFailed'), { type: 'error' });
  }

  function markRow(row, on) {
    row.classList.toggle('chosen', on);
    row.setAttribute('aria-selected', String(on));
  }

  function rowFor({ id, name, fixed = false, download = false }) {
    const shown = el('span', { class: 'font-name', dataset: { font: id } }, name);
    const example = el('span', { class: 'font-example', dataset: { font: id } }, t(role === 'latin' ? 'fontExampleLatin' : 'fontExampleHangul'));
    const row = el('button', { class: 'picker-row font-row', type: 'button', role: 'option', dataset: { id }, onclick: () => pick(id) },
      el('span', { class: 'font-check' }, icon(ICONS.check, 15)), shown,
      fixed ? el('span', { class: 'chip' }, t('fontFixed')) : null,
      download ? el('span', { class: 'font-download', title: t('fontDownloadNote') }, icon(ICONS.download, 13)) : null,
      id === 'default' ? null : example);
    if (id !== 'default') { watcher.observe(shown); watcher.observe(example); }
    markRow(row, id === readSetting(FONT_SETTINGS[role], 'default'));
    return row;
  }

  function draw() {
    roles.show(role);
    watcher.disconnect();
    clear(list);
    clear(note);
    if (!choices) return;
    const query = search.value.trim().toLowerCase();
    places.show(query ? null : place);
    let rows = choices[place];
    if (query) {
      // Everywhere at once; what is installed under its own name is left out where the catalogue has it.
      const seen = new Set();
      rows = [...choices.recommended, ...choices.free, ...choices.installed].filter((row) => row.search.includes(query) && !seen.has(row.name) && seen.add(row.name));
    } else if (place === 'recommended') {
      const current = readSetting(FONT_SETTINGS[role], 'default');
      const elsewhere = fontName(current) && !rows.some((row) => row.id === current); // chosen from one of the other lists
      rows = [{ id: 'default', name: t(AUTOMATIC[role]) }, ...(elsewhere ? [{ id: current, name: fontName(current) }] : []), ...rows];
    }
    list.append(...rows.map(rowFor));
    if (query && !rows.some((row) => row.search.trim() === query)) {
      // A browser that keeps the list to itself still knows a font by its name.
      const typed = search.value.trim();
      list.append(el('button', { class: 'picker-row font-row', type: 'button', role: 'option', dataset: { id: `local:${typed}` }, onclick: async () => { if (await installedAs(typed)) pick(`local:${typed}`); else toast(t('fontNotHere', { name: typed }), { type: 'warning' }); } }, el('span', { class: 'font-check' }, icon(ICONS.check, 15)), t('fontUseTyped', { name: typed })));
    }
    if (!query && place === 'installed' && !choices.complete) {
      if (canListFonts()) note.append(el('button', { class: 'btn', type: 'button', onclick: () => listAll() }, t('fontListAll')), el('span', { class: 'hint' }, t('fontListAllNote')));
      else note.append(el('span', { class: 'hint' }, t('fontNoList')));
    } else note.append(el('span', { class: 'hint' }, t(!query && place === 'free' ? 'fontFreeNote' : 'fontScreenNote')));
    const chosen = list.querySelector('.font-row.chosen');
    if (chosen) chosen.scrollIntoView({ block: 'nearest' }); else list.scrollTop = 0;
    drawSample();
  }

  function drawSample() {
    sample.classList.toggle('visual', role === 'visual');
    clear(sample).append(...(role === 'visual' ? [t('fontSampleVisual')] : ['\\section{Introduction}  % 0O 1lI {}[]()', t('fontSampleCode')]).map((line) => el('div', {}, line)));
  }

  let listed = false;
  async function refresh() {
    const wanted = role;
    const found = await fontChoices(wanted);
    if (!open || wanted !== role) return;
    choices = { ...found, complete: listed };
    draw();
  }

  async function listAll() {
    try { listed = await listInstalled(); } catch { listed = false; }
    if (!listed) toast(t('fontListRefused'), { type: 'warning' });
    await refresh();
  }

  const dialog = modal({
    title: t('fonts'), wide: true,
    body: [el('div', { class: 'font-head' }, roles.el, places.el), search, list, note, sample],
    actions: [{ label: t('close'), primary: true }],
    onClose: () => { open = false; watcher.disconnect(); },
  });
  roles.show(role);
  mayListFonts().then((allowed) => (allowed ? listAll() : refresh()));
  return dialog;
}
