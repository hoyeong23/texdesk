// The row of buttons over the editor. Every button is a command of the shared list (commands.js); what does not fit moves into a "more" menu.

import { keyLabel } from './commands.js';
import { t } from './i18n.js';
import { popupMenu } from './ui.js';
import { ICONS, clear, el, icon } from './util.js';

/**
 * Keeps a row on one line: groups that do not fit are taken off its end and offered by the "more" button instead.
 * @param {HTMLElement} row  its children up to `moreButton` are the groups
 * @param {HTMLElement} moreButton  shown only while something is hidden
 * @param {(count: number) => void} onChange  how many groups, from the end, are hidden now
 */
export function overflowRow(row, moreButton, onChange = () => {}) {
  const groups = [...row.children].filter((child) => child !== moreButton);
  let hiddenNow = -1;
  const fit = () => {
    if (!row.clientWidth) return; // not on screen
    for (const group of groups) group.classList.remove('overflowed');
    moreButton.hidden = true;
    let hidden = 0;
    if (row.scrollWidth > row.clientWidth + 1) {
      moreButton.hidden = false;
      while (row.scrollWidth > row.clientWidth + 1 && hidden < groups.length) groups[groups.length - 1 - hidden++].classList.add('overflowed');
    }
    if (hidden !== hiddenNow) { hiddenNow = hidden; onChange(hidden); }
  };
  const observer = new ResizeObserver(fit);
  observer.observe(row);
  return { fit, hidden: () => groups.filter((group) => group.classList.contains('overflowed')), destroy: () => observer.disconnect() };
}

/** The switch between the source as it is and the view with formulas, tables and figures drawn. */
export function createModeSwitch(setVisual) {
  const make = (on, label) => el('button', { class: 'segment', type: 'button', title: t(on ? 'visualHint' : 'codeHint'), onmousedown: (event) => event.preventDefault(), onclick: () => setVisual(on) }, label);
  const code = make(false, t('modeCode'));
  const visual = make(true, t('modeVisual'));
  const show = (on) => {
    for (const [button, lit] of [[code, !on], [visual, on]]) { button.classList.toggle('active', lit); button.setAttribute('aria-pressed', String(lit)); }
  };
  return { el: el('div', { class: 'segments mode-switch', role: 'group', 'aria-label': t('editorMode') }, code, visual), show };
}

const HEADINGS = [[null, 'headingNone'], ['section', 'headingSection'], ['subsection', 'headingSubsection'], ['subsubsection', 'headingSubsubsection'], ['paragraph', 'headingParagraph'], ['subparagraph', 'headingSubparagraph']];

/**
 * @param {{commands: Map<string, import('./commands.js').Command>, heading: () => string|null, setHeading: (name: string|null) => void,
 *          hasChapters: () => boolean}} options
 */
export function createToolbar({ commands, heading, setHeading, hasChapters }) {
  const buttons = []; // [button, command]
  const button = (id, className = '') => {
    const command = commands.get(id);
    if (!command || command.hidden) return null;
    const label = command.keys ? `${command.label} (${keyLabel(command.keys)})` : command.label;
    const node = el('button', {
      class: `icon-btn ${className}`, type: 'button', title: label, 'aria-label': command.label,
      onmousedown: (event) => event.preventDefault(), // the text keeps the focus and its selection
      onclick: (event) => command.run(event.currentTarget),
    }, icon(command.icon, 16));
    buttons.push([node, command]);
    return node;
  };

  const headingLabel = el('span', { class: 'heading-label' });
  const headingButton = el('button', {
    class: 'heading-btn', type: 'button', title: t('headingMenu'), 'aria-haspopup': 'menu',
    onmousedown: (event) => event.preventDefault(),
    onclick: () => {
      const now = heading();
      const items = hasChapters() ? [HEADINGS[0], ['chapter', 'headingChapter'], ...HEADINGS.slice(1)] : HEADINGS;
      popupMenu(headingButton, items.map(([name, label]) => ({ label: t(label), checked: name === now, run: () => setHeading(name) })));
    },
  }, headingLabel, icon(ICONS.down, 12));

  const mathButton = el('button', {
    class: 'icon-btn', type: 'button', title: t('insertMath'), 'aria-label': t('insertMath'), 'aria-haspopup': 'menu',
    onmousedown: (event) => event.preventDefault(),
    onclick: () => popupMenu(mathButton, ['mathInline', 'mathDisplay', 'mathNumbered'].map((id) => ({ label: commands.get(id).label, run: commands.get(id).run }))),
  }, icon(ICONS.sigma, 16));

  const ids = [['undo', 'redo'], [], ['bold', 'italic'], ['mathInline', 'mathDisplay', 'mathNumbered', 'symbols'], ['link', 'comment', 'crossref', 'cite'], ['figure', 'table'], ['bullets', 'numbers']];
  const group = (...children) => el('div', { class: 'tb-group' }, children);
  const groups = [
    group(ids[0].map((id) => button(id))),
    group(headingButton),
    group(ids[2].map((id) => button(id))),
    group(mathButton, button('symbols')),
    group(ids[4].map((id) => button(id))),
    group(ids[5].map((id) => button(id))),
    group(ids[6].map((id) => button(id))),
  ];
  const moreButton = el('button', {
    class: 'icon-btn tb-more', type: 'button', hidden: true, title: t('more'), 'aria-label': t('more'),
    onmousedown: (event) => event.preventDefault(),
    onclick: () => {
      const items = [];
      for (const [index, node] of groups.entries()) {
        if (!node.classList.contains('overflowed')) continue;
        if (items.length) items.push('separator');
        for (const id of ids[index]) {
          const command = commands.get(id);
          if (command && !command.hidden) items.push({ label: command.label, icon: command.icon, hint: keyLabel(command.keys), run: () => command.run(moreButton) });
        }
        if (index === 1) for (const [name, label] of HEADINGS) items.push({ label: t(label), icon: ICONS.edit, run: () => setHeading(name) });
      }
      popupMenu(moreButton, items);
    },
  }, icon(ICONS.more, 16));
  const row = el('div', { class: 'tb-groups' }, groups, moreButton);
  const overflow = overflowRow(row, moreButton);

  const root = el('div', { class: 'toolbar', role: 'toolbar', 'aria-label': t('toolbar') }, row, el('div', { class: 'tb-right' }, button('find')));

  let shownHeading;
  function refresh() {
    for (const [node, command] of buttons) {
      if (command.enabled) node.disabled = !command.enabled();
      if (command.checked) { const on = command.checked(); node.classList.toggle('active', on); node.setAttribute('aria-pressed', String(on)); }
    }
    const now = heading();
    if (now !== shownHeading) {
      shownHeading = now;
      const name = [...HEADINGS, ['chapter', 'headingChapter'], ['part', 'headingPart']].find(([key]) => key === now);
      clear(headingLabel).append(t(name ? name[1] : 'headingNone'));
    }
  }
  return { el: root, refresh, destroy: () => overflow.destroy() };
}
