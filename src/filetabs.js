// The files that are open, as tabs over the editor.

import { t } from './i18n.js';
import { popupMenu } from './ui.js';
import { ICONS, clear, el, extensionOf, icon, isImagePath } from './util.js';

/**
 * @param {{paths: () => string[], current: () => string|null, save: (paths: string[]) => void, open: (path: string|null) => void}} hooks
 *   `open(null)`: the last tab was closed
 */
export function createFileTabs({ paths, current, save, open }) {
  const host = el('div', { class: 'file-tabs', role: 'tablist', 'aria-label': t('openTabs') });
  host.addEventListener('wheel', (event) => { if (event.deltaY && !event.shiftKey) { host.scrollLeft += event.deltaY; event.preventDefault(); } }, { passive: false });

  function close(path) {
    const list = paths();
    const at = list.indexOf(path);
    if (at < 0) return;
    const rest = list.filter((other) => other !== path);
    save(rest);
    if (current() === path) open(rest[Math.min(at, rest.length - 1)] || null);
    else draw();
  }
  function closeOthers(path) {
    save([path]);
    if (current() !== path) open(path); else draw();
  }

  /** The name, with its folder in front when another open file is called the same. */
  const nameOf = (path, list) => {
    const name = path.split('/').pop();
    return list.some((other) => other !== path && other.split('/').pop() === name) ? path.split('/').slice(-2).join('/') : name;
  };

  let dragged = null;
  function draw() {
    const list = paths();
    clear(host).append(...list.map((path) => {
      const active = path === current();
      const tab = el('div', {
        class: `file-tab ${active ? 'active' : ''}`, role: 'tab', tabindex: active ? '0' : '-1', title: path, 'aria-selected': String(active), draggable: 'true',
        onclick: () => { if (!active) open(path); },
        onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(path); } if (event.key === 'Delete') close(path); },
        onmousedown: (event) => { if (event.button === 1) event.preventDefault(); }, // no scrolling with the wheel button
        onauxclick: (event) => { if (event.button === 1) { event.preventDefault(); close(path); } },
        oncontextmenu: (event) => {
          event.preventDefault();
          popupMenu(tab, [{ label: t('closeTab'), icon: ICONS.close, run: () => close(path) }, { label: t('closeOtherTabs'), icon: ICONS.close, run: () => closeOthers(path) }]);
        },
        ondragstart: (event) => { dragged = path; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/x-texdesk-tab', path); },
        ondragend: () => { dragged = null; },
        ondragover: (event) => { if (dragged && dragged !== path) event.preventDefault(); },
        ondrop: (event) => {
          if (!dragged || dragged === path) return;
          event.preventDefault();
          event.stopPropagation();
          const others = list.filter((other) => other !== dragged);
          const box = tab.getBoundingClientRect();
          others.splice(others.indexOf(path) + (event.clientX > box.left + box.width / 2 ? 1 : 0), 0, dragged);
          save(others);
          draw();
        },
      },
      icon(isImagePath(path) || extensionOf(path) === 'pdf' ? ICONS.image : ICONS.file, 13),
      el('span', { class: 'file-tab-name' }, nameOf(path, list)),
      el('button', { class: 'file-tab-close', type: 'button', tabindex: '-1', title: t('closeTab'), 'aria-label': `${t('closeTab')}: ${path}`, onclick: (event) => { event.stopPropagation(); close(path); } }, icon(ICONS.close, 11)));
      return tab;
    }));
    const active = host.querySelector('.active');
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  return { el: host, draw, close, closeOthers };
}
