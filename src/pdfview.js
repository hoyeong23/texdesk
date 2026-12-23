// Continuous-scroll PDF preview built on PDF.js. Pages render lazily as they scroll into view,
// and the reading position is kept when a new build replaces the document.
//
// Each page is a picture (canvas) with PDF.js's text layer on top: invisible text placed exactly over
// the printed glyphs, so the reader can drag over the page to select and copy.

import * as pdfjs from '../lib/pdf.min.mjs';
import { clear, el } from './util.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../lib/pdf.worker.min.mjs', import.meta.url).href;

// Zoom is a percentage of the printed size, as in other PDF viewers (100% = one point is 1/72 inch on screen).
const ZOOM_STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];
const PX_PER_POINT = 96 / 72;
const PADDING = 32; // .pdf-pages has 16px on every side
const IS_FIREFOX = typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

export class PdfView {
  /**
   * @param {{onZoom?: (percent: number, fit: 'width'|'height'|null) => void, fit?: 'width'|'height'|null, percent?: number,
   *          onPick?: (place: {page: number, x: number, y: number, word: string}) => void,
   *          onPage?: (page: number, total: number) => void}} options
   *        `onPick`: the reader double-clicked or Ctrl+clicked; x and y are PDF points from the page's top left corner.
   *        `onPage`: the page being read, or the number of pages, changed (0, 0 while there is no document).
   */
  constructor(container, { onZoom = () => {}, onPick = () => {}, onPage = () => {}, fit = 'width', percent = 100 } = {}) {
    this.container = container;
    this.onZoom = onZoom;
    this.onPick = onPick;
    this.onPage = onPage;
    this._reported = '0/0';
    this._wanted = null; // { page, top }: the page goToPage was asked for, until the reader scrolls away
    const pick = (event) => {
      const node = event.target instanceof Element ? event.target.closest('.pdf-page') : null;
      if (!node || !this.doc || !this.scale) return;
      event.preventDefault();
      const selection = window.getSelection();
      if (selection) selection.removeAllRanges();
      const box = node.getBoundingClientRect();
      const scale = box.width / (node.offsetWidth || box.width) * this.scale;
      this._pick(Number(node.dataset.page), (event.clientX - box.left) / scale, (event.clientY - box.top) / scale);
    };
    container.addEventListener('dblclick', pick);
    container.addEventListener('click', (event) => { if (event.ctrlKey || event.metaKey) pick(event); });
    // Pressing on text that is already selected would start dragging it, and it could be dropped into the editor by accident.
    container.addEventListener('dragstart', (event) => event.preventDefault());
    this.pagesEl = el('div', { class: 'pdf-pages' });
    container.append(this.pagesEl);
    this.doc = null;
    this.task = null;
    this.fit = fit === 'height' ? 'height' : fit === null ? null : 'width'; // null: the fixed percentage below
    this.percent = percent;
    this.pages = [];
    this.generation = 0;
    this.observer = new IntersectionObserver((entries) => this._onIntersect(entries), { root: container, rootMargin: '600px 0px' });
    this.resizeObserver = new ResizeObserver(() => this._scheduleLayout());
    this.resizeObserver.observe(container);
    this._layoutTimer = null;
    this._lastWidth = 0;
    this._lastHeight = 0;

    this.textLayers = new Map(); // text layer element -> its .endOfContent element
    this._pointerDown = false;
    this._previousRange = null;
    this._listeners = new AbortController();
    const signal = this._listeners.signal;
    document.addEventListener('pointerdown', () => { this._pointerDown = true; }, { signal });
    document.addEventListener('pointerup', () => { this._pointerDown = false; this._settleSelection(); }, { signal });
    window.addEventListener('blur', () => { this._pointerDown = false; this._settleSelection(); }, { signal });
    document.addEventListener('keyup', () => { if (!this._pointerDown) this._settleSelection(); }, { signal });
    document.addEventListener('selectionchange', () => this._onSelectionChange(), { signal });
    container.addEventListener('scroll', () => this._reportPage(), { passive: true, signal });
    // Ctrl+wheel, which is also what a pinch on a touchpad arrives as. The place under the pointer stays where it is.
    this._wheelTarget = null;
    this._wheelFrame = 0;
    container.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault(); // or the browser would zoom the whole page
      if (!this.doc) return;
      const step = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      this._wheelTarget = Math.min(400, Math.max(25, (this._wheelTarget || this.percent) * Math.exp(-Math.max(-60, Math.min(60, step)) * 0.004)));
      const box = container.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      if (!this._wheelFrame) this._wheelFrame = requestAnimationFrame(() => { this._wheelFrame = 0; this.setZoom(this._wheelTarget, at); });
      clearTimeout(this._wheelTimer);
      this._wheelTimer = setTimeout(() => { this._wheelTarget = null; }, 250);
    }, { passive: false, signal });
  }

  // ---- which page is being read

  /** The page that takes up most of the pane; of several shown in full, the first. */
  get currentPage() {
    if (!this.pages.length) return 0;
    const top = this.container.scrollTop;
    const bottom = top + this.container.clientHeight;
    // Asked for by number: that page it is, as long as it is on screen and the reader has not scrolled since.
    // (At a small zoom, or at the end of the document, it would otherwise not be the one that "wins".)
    if (this._wanted && Math.abs(top - this._wanted.top) <= 2) return this._wanted.page;
    this._wanted = null;
    let best = 1;
    let most = -1;
    for (const page of this.pages) {
      const from = page.node.offsetTop;
      const to = from + page.node.offsetHeight;
      if (from >= bottom) break;
      const shown = Math.min(to, bottom) - Math.max(from, top);
      if (shown > most + 0.5) { most = shown; best = page.number; }
    }
    return best;
  }

  _reportPage() {
    const page = this.currentPage;
    const key = `${page}/${this.pages.length}`;
    if (key === this._reported) return;
    this._reported = key;
    this.onPage(page, this.pages.length);
  }

  /** Scrolls so that the page starts at the top of the pane. Numbers outside the document go to its first or last page. */
  goToPage(number) {
    if (!this.pages.length) return;
    const page = this.pages[Math.min(this.pages.length, Math.max(1, Math.round(number))) - 1];
    this.container.scrollTop = Math.max(0, page.node.offsetTop - 8);
    this._wanted = { page: page.number, top: this.container.scrollTop }; // read back: the end of the document stops the scroll short
    this._reportPage();
  }

  /**
   * Scroll to a place on a page and light it up for a moment (from the source to the PDF).
   * @param {number} number
   * @param {{left: number, right: number, top: number, bottom: number}[]} rects  in PDF points from the page's top left corner
   */
  highlight(number, rects) {
    const page = this.pages[number - 1];
    if (!page || !rects.length) return;
    for (const old of this.pagesEl.querySelectorAll('.pdf-flash')) old.remove();
    const marks = rects.map((rect) => el('div', {
      class: 'pdf-flash',
      style: {
        left: `${rect.left * this.scale - 3}px`, top: `${rect.top * this.scale - 2}px`,
        width: `${(rect.right - rect.left) * this.scale + 6}px`, height: `${(rect.bottom - rect.top) * this.scale + 4}px`,
      },
    }));
    page.node.append(...marks);
    setTimeout(() => { for (const mark of marks) mark.remove(); }, 2200);
    const top = page.node.offsetTop + Math.min(...rects.map((rect) => rect.top)) * this.scale - this.container.clientHeight * 0.35;
    const left = page.node.offsetLeft + Math.min(...rects.map((rect) => rect.left)) * this.scale - 24;
    const near = Math.abs(top - this.container.scrollTop) < this.container.clientHeight * 3;
    this.container.scrollTo({ top: Math.max(0, top), left: Math.max(0, Math.min(left, this.container.scrollWidth)), behavior: near ? 'smooth' : 'auto' });
  }

  /** The spot in the middle of the pane, as `onPick` would report it; null when no page is there. */
  placeInView() {
    if (!this.pages.length) return null;
    const y = this.container.scrollTop + this.container.clientHeight * 0.4;
    const page = this.pages.find((candidate) => candidate.node.offsetTop + candidate.node.offsetHeight > y) || this.pages[this.pages.length - 1];
    const x = this.container.scrollLeft + this.container.clientWidth / 2 - page.node.offsetLeft;
    return { page: page.number, x: Math.max(0, x / this.scale), y: Math.max(0, (y - page.node.offsetTop) / this.scale), word: '' };
  }

  /** One page as a picture that fits a box of the given size (CSS pixels), for showing it on its own. */
  async pageCanvas(number, width, height) {
    const page = await this.doc.getPage(number);
    const unit = page.getViewport({ scale: 1 });
    const scale = Math.min(width / unit.width, height / unit.height);
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const viewport = page.getViewport({ scale: scale * ratio });
    const canvas = el('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height), style: { width: `${Math.floor(unit.width * scale)}px`, height: `${Math.floor(unit.height * scale)}px` } });
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas;
  }

  destroy() {
    this._listeners.abort();
    cancelAnimationFrame(this._wheelFrame);
    this.observer.disconnect();
    this.resizeObserver.disconnect();
    clearTimeout(this._layoutTimer);
    for (const page of this.pages) this._cancel(page);
    if (this.task) Promise.resolve(this.task.destroy()).catch(() => {});
  }

  _cancel(page) {
    if (page.task) page.task.cancel();
    if (page.text) page.text.cancel();
  }

  // ---- selecting text
  //
  // A text layer is a set of absolutely placed spans with gaps between them. Left alone, dragging over a gap makes
  // the browser jump the selection to the end (or start) of the whole page. PDF.js's viewer avoids that with an
  // extra element, .endOfContent, which covers the page while a selection is being made and is moved next to the
  // span the selection ends in, so a gap extends the selection by that one span at most. This follows the same
  // method (TextLayerBuilder in pdf.js, Apache-2.0).

  _settle(layer, end) {
    layer.append(end);
    end.style.width = '';
    end.style.height = '';
    end.style.userSelect = '';
    layer.classList.remove('selecting');
  }

  _settleSelection() {
    for (const [layer, end] of this.textLayers) this._settle(layer, end);
  }

  _onSelectionChange() {
    if (!this.textLayers.size) return;
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) { this._settleSelection(); return; }
    const range = selection.getRangeAt(0);
    for (const [layer, end] of this.textLayers) {
      if (range.intersectsNode(layer)) layer.classList.add('selecting');
      else this._settle(layer, end);
    }
    if (IS_FIREFOX) return; // Firefox does not make the jump, and moving the element would disturb it

    const previous = this._previousRange;
    const movingStart = previous
      && (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 || range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
    let anchor = movingStart ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!movingStart && range.endOffset === 0 && !range.collapsed) {
      // The selection ends just before this node: the last selected text is in what comes before it.
      // (Not for a bare caret at the start of a span: the drag that follows begins in that span.)
      try {
        do {
          while (!anchor.previousSibling) anchor = anchor.parentNode;
          anchor = anchor.previousSibling;
        } while (!anchor.childNodes.length);
      } catch { anchor = null; }
    }
    const layer = anchor && anchor.parentElement ? anchor.parentElement.closest('.textLayer') : null;
    const end = layer ? this.textLayers.get(layer) : null;
    if (end) {
      end.style.width = layer.style.width;
      end.style.height = layer.style.height;
      end.style.userSelect = 'text';
      anchor.parentElement.insertBefore(end, movingStart ? anchor : anchor.nextSibling);
    }
    this._previousRange = range.cloneRange();
  }

  get hasDocument() { return !!this.doc; }

  async _pick(number, x, y) {
    let word = '';
    try { word = await this._wordAt(number, x, y); } catch { /* the place alone is enough */ }
    this.onPick({ page: number, x, y, word });
  }

  /** The word printed at a point of a page, or '' (figures, formulas and some fonts give nothing usable). */
  async _wordAt(number, x, y) {
    const page = await this.doc.getPage(number);
    const height = page.getViewport({ scale: 1 }).height;
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!item.str || !item.width) continue;
      const left = item.transform[4];
      const baseline = height - item.transform[5];
      const size = item.height || Math.abs(item.transform[3]) || 10;
      if (x < left || x > left + item.width || y < baseline - size * 1.1 || y > baseline + size * 0.4) continue;
      const at = Math.min(item.str.length - 1, Math.max(0, Math.floor(((x - left) / item.width) * item.str.length)));
      const isWord = (ch) => /[\p{L}\p{N}]/u.test(ch);
      if (!isWord(item.str[at])) return '';
      let from = at;
      let to = at + 1;
      while (from > 0 && isWord(item.str[from - 1])) from--;
      while (to < item.str.length && isWord(item.str[to])) to++;
      return item.str.slice(from, to);
    }
    return '';
  }
  get pageCount() { return this.doc ? this.doc.numPages : 0; }

  async show(bytes) {
    // PDF.js takes ownership of the buffer, so hand it a copy.
    const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const doc = await task.promise;
    const anchor = this._anchor();
    const oldTask = this.task;
    this.doc = doc;
    this.task = task;
    await this._layout(anchor);
    if (oldTask) Promise.resolve(oldTask.destroy()).catch(() => {});
  }

  /** A fixed size; the page no longer follows the width or height of the pane. */
  setZoom(percent, at = null) {
    this.fit = null;
    this.percent = Math.min(400, Math.max(25, percent));
    this.onZoom(this.percent, null);
    if (this.doc) this._layout(this._anchor(at));
  }

  /** 'width': a page is as wide as the pane. 'height': a whole page fits in the pane. Both follow the pane as it is resized. */
  setFit(mode) {
    this.fit = mode === 'height' ? 'height' : 'width';
    if (this.doc) this._layout(this._anchor());
    else this.onZoom(this.percent, this.fit);
  }

  zoomIn() { this.setZoom(ZOOM_STEPS.find((step) => step > this.percent + 0.5) || 400); }
  zoomOut() { this.setZoom([...ZOOM_STEPS].reverse().find((step) => step < this.percent - 0.5) || 25); }

  /**
   * Where the reader is: page index plus the fraction of that page above the top edge.
   * With `at`, a point of the pane, it is that point which will be back in its place after the new layout.
   */
  _anchor(at = null) {
    const top = this.container.scrollTop + (at ? at.y : 0);
    for (let i = 0; i < this.pages.length; i++) {
      const node = this.pages[i].node;
      if (node.offsetTop + node.offsetHeight > top) {
        const anchor = { index: i, fraction: Math.max(0, (top - node.offsetTop) / Math.max(1, node.offsetHeight)) };
        if (at) { anchor.at = at; anchor.across = (this.container.scrollLeft + at.x - node.offsetLeft) / Math.max(1, node.offsetWidth); }
        return anchor;
      }
    }
    return { index: 0, fraction: 0 };
  }

  _scheduleLayout() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!this.doc || !width || !this.fit) return;
    const changed = this.fit === 'height' ? Math.abs(height - this._lastHeight) >= 4 : Math.abs(width - this._lastWidth) >= 4;
    if (!changed) return;
    clearTimeout(this._layoutTimer);
    this._layoutTimer = setTimeout(() => this._layout(this._anchor()), 150);
  }

  async _layout(anchor) {
    const doc = this.doc;
    const generation = ++this.generation;
    const width = this.container.clientWidth;
    if (!doc || !width) return;
    this._lastWidth = width;
    this._lastHeight = this.container.clientHeight;

    const first = await doc.getPage(1);
    if (generation !== this.generation) return;
    const unit = first.getViewport({ scale: 1 });
    let scale = (this.percent / 100) * PX_PER_POINT;
    if (this.fit === 'width') scale = (width - PADDING) / unit.width;
    else if (this.fit === 'height') scale = Math.max(40, this._lastHeight - PADDING) / unit.height;
    scale = Math.max(0.1, scale);
    this.percent = (scale / PX_PER_POINT) * 100;
    this.onZoom(this.percent, this.fit);

    for (const page of this.pages) {
      this.observer.unobserve(page.node);
      this._cancel(page);
    }
    this.textLayers.clear();
    this._previousRange = null;
    const previous = this.pages;
    const pages = [];
    const fragment = document.createDocumentFragment();
    for (let number = 1; number <= doc.numPages; number++) {
      // Assume every page is the size of the first until it is actually rendered.
      const node = el('div', { class: 'pdf-page', style: { width: `${Math.floor(unit.width * scale)}px`, height: `${Math.floor(unit.height * scale)}px` } });
      node.dataset.page = number;
      node.style.setProperty('--scale-factor', String(scale)); // the text layer sizes itself and its fonts from this
      // Until the new picture of a page is ready the old one stands in for it, stretched to the new size: the pane does not
      // flash white after every compile and while zooming.
      const old = previous[number - 1];
      const picture = old && old.node.querySelector('canvas');
      if (picture) node.append(picture);
      pages.push({ number, node, rendered: false, task: null, text: null });
      fragment.append(node);
    }
    clear(this.pagesEl).append(fragment);
    this.pages = pages;
    this.scale = scale;

    const target = pages[Math.min(anchor.index, pages.length - 1)];
    if (target) {
      this.container.scrollTop = target.node.offsetTop + anchor.fraction * target.node.offsetHeight - (anchor.at ? anchor.at.y : 0);
      if (anchor.at) this.container.scrollLeft = target.node.offsetLeft + anchor.across * target.node.offsetWidth - anchor.at.x;
    }
    for (const page of pages) this.observer.observe(page.node);
    this._wanted = null;
    this._reportPage();
  }

  _onIntersect(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const page = this.pages.find((candidate) => candidate.node === entry.target);
      if (page && !page.rendered) this._render(page, this.generation);
    }
  }

  async _render(page, generation) {
    page.rendered = true;
    try {
      const pdfPage = await this.doc.getPage(page.number);
      if (generation !== this.generation) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
      const viewport = pdfPage.getViewport({ scale: this.scale * ratio });
      const canvas = el('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      page.node.style.width = `${Math.floor(viewport.width / ratio)}px`;
      page.node.style.height = `${Math.floor(viewport.height / ratio)}px`;
      page.task = pdfPage.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
      await page.task.promise;
      page.task = null;
      if (generation !== this.generation) return;
      for (const old of page.node.querySelectorAll('canvas, .textLayer')) old.remove();
      page.node.prepend(canvas); // under a highlight that may be showing
      this._renderText(page, pdfPage, generation);
    } catch (error) {
      if (error && error.name !== 'RenderingCancelledException') page.rendered = false;
    }
  }

  /** The selectable text over a page. The page is already readable without it, so a failure here is not reported. */
  async _renderText(page, pdfPage, generation) {
    const layer = el('div', { class: 'textLayer' });
    try {
      page.text = new pdfjs.TextLayer({
        textContentSource: pdfPage.streamTextContent(),
        container: layer,
        viewport: pdfPage.getViewport({ scale: this.scale }),
      });
      await page.text.render();
    } catch {
      return; // cancelled by a new layout, or a page whose text cannot be read
    }
    if (generation !== this.generation) return;
    const end = el('div', { class: 'endOfContent' });
    layer.append(end);
    this.textLayers.set(layer, end);
    page.node.append(layer);
  }
}
