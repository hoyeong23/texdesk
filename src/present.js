// Presentation: the PDF one page at a time over the whole screen, for talks and for reading without the editor around it.

import { t } from './i18n.js';
import { ICONS, clear, el, icon } from './util.js';

/** @param {import('./pdfview.js').PdfView} pdf @param {{onClose?: (page: number) => void}} options  told the page it ended on */
export function present(pdf, { onClose = () => {} } = {}) {
  const total = pdf.pageCount;
  let page = Math.max(1, pdf.currentPage);
  let closed = false;
  let turn = 0;
  let pictures = new Map(); // page number -> Promise<canvas>, for the window size they were drawn at

  const stage = el('div', { class: 'present-stage' });
  const counter = el('span', { class: 'present-count' });
  const button = (label, glyph, run) => el('button', { class: 'icon-btn', type: 'button', title: label, 'aria-label': label, onclick: (event) => { event.stopPropagation(); run(); } }, icon(glyph, 18));
  const bar = el('div', { class: 'present-bar', onclick: (event) => event.stopPropagation() },
    button(t('pdfPrevious'), ICONS.arrowLeft, () => go(page - 1)), counter, button(t('pdfNext'), ICONS.arrowRight, () => go(page + 1)), button(t('close'), ICONS.close, () => close()));
  const screen = el('div', {
    class: 'present', tabindex: '-1', role: 'dialog', 'aria-label': t('present'),
    onclick: (event) => go(event.clientX < window.innerWidth / 3 ? page - 1 : page + 1),
  }, stage, bar);

  const picture = (number) => {
    if (number < 1 || number > total) return null;
    if (!pictures.has(number)) pictures.set(number, pdf.pageCanvas(number, window.innerWidth, window.innerHeight));
    return pictures.get(number);
  };

  async function go(number) {
    page = Math.min(total, Math.max(1, number));
    counter.textContent = `${page} / ${total}`;
    const mine = ++turn;
    try {
      const canvas = await picture(page);
      if (mine !== turn || closed) return;
      clear(stage).append(canvas);
      picture(page + 1); // drawn ahead, so that turning the page is immediate
      for (const known of [...pictures.keys()]) if (Math.abs(known - page) > 3) pictures.delete(known);
    } catch { /* the document was replaced by a new build, or the page cannot be drawn: stay on the last picture */ }
  }

  const onKey = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[event.key];
    event.stopPropagation(); // no shortcut of the editor underneath
    if (step) { event.preventDefault(); go(page + (event.key === ' ' && event.shiftKey ? -1 : step)); }
    else if (event.key === 'Home') go(1);
    else if (event.key === 'End') go(total);
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
  };
  let wheelAt = 0;
  const onWheel = (event) => {
    event.preventDefault();
    if (Math.abs(event.deltaY) < 8 || performance.now() - wheelAt < 220) return;
    wheelAt = performance.now();
    go(page + (event.deltaY > 0 ? 1 : -1));
  };
  const onResize = () => { pictures = new Map(); go(page); };
  const onFullscreen = () => { if (!document.fullscreenElement && !closed) close(); }; // Escape leaves full screen before any key event gets here
  let idle = 0;
  const onMove = () => { screen.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => screen.classList.add('idle'), 1800); };

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('resize', onResize);
    if (document.fullscreenElement === screen) document.exitFullscreen().catch(() => {});
    screen.remove();
    onClose(page);
  }

  document.body.append(screen);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  screen.addEventListener('wheel', onWheel, { passive: false });
  screen.addEventListener('mousemove', onMove);
  screen.focus();
  onMove();
  // Where full screen is refused (some embedded browsers) the window itself is the stage.
  if (screen.requestFullscreen) screen.requestFullscreen().then(() => document.addEventListener('fullscreenchange', onFullscreen), () => {});
  go(page);
  return close;
}
