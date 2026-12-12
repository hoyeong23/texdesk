// Continuous-scroll PDF preview built on PDF.js. Pages render lazily as they scroll into view,
// and the reading position is kept when a new build replaces the document.

import * as pdfjs from '../lib/pdf.min.mjs';
import { clear, el } from './util.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../lib/pdf.worker.min.mjs', import.meta.url).href;

const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export class PdfView {
  constructor(container, { onZoom = () => {} } = {}) {
    this.container = container;
    this.onZoom = onZoom;
    this.pagesEl = el('div', { class: 'pdf-pages' });
    container.append(this.pagesEl);
    this.doc = null;
    this.task = null;
    this.zoom = 1; // 1 = fit width
    this.pages = [];
    this.generation = 0;
    this.observer = new IntersectionObserver((entries) => this._onIntersect(entries), { root: container, rootMargin: '600px 0px' });
    this.resizeObserver = new ResizeObserver(() => this._scheduleLayout());
    this.resizeObserver.observe(container);
    this._layoutTimer = null;
    this._lastWidth = 0;
  }

  get hasDocument() { return !!this.doc; }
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

  setZoom(zoom) {
    this.zoom = Math.min(3, Math.max(0.5, zoom));
    this.onZoom(this.zoom);
    if (this.doc) this._layout(this._anchor());
  }

  zoomIn() { this.setZoom(ZOOM_STEPS.find((z) => z > this.zoom + 0.001) || 3); }
  zoomOut() { this.setZoom([...ZOOM_STEPS].reverse().find((z) => z < this.zoom - 0.001) || 0.5); }

  /** Where the reader is: page index plus the fraction of that page above the top edge. */
  _anchor() {
    const top = this.container.scrollTop;
    for (let i = 0; i < this.pages.length; i++) {
      const node = this.pages[i].node;
      if (node.offsetTop + node.offsetHeight > top) {
        return { index: i, fraction: Math.max(0, (top - node.offsetTop) / Math.max(1, node.offsetHeight)) };
      }
    }
    return { index: 0, fraction: 0 };
  }

  _scheduleLayout() {
    const width = this.container.clientWidth;
    if (!this.doc || !width || Math.abs(width - this._lastWidth) < 4) return;
    clearTimeout(this._layoutTimer);
    this._layoutTimer = setTimeout(() => this._layout(this._anchor()), 150);
  }

  async _layout(anchor) {
    const doc = this.doc;
    const generation = ++this.generation;
    const width = this.container.clientWidth;
    if (!doc || !width) return;
    this._lastWidth = width;

    const first = await doc.getPage(1);
    if (generation !== this.generation) return;
    const unit = first.getViewport({ scale: 1 });
    const scale = ((width - 32) / unit.width) * this.zoom;

    for (const page of this.pages) {
      this.observer.unobserve(page.node);
      if (page.task) page.task.cancel();
    }
    const pages = [];
    const fragment = document.createDocumentFragment();
    for (let number = 1; number <= doc.numPages; number++) {
      // Assume every page is the size of the first until it is actually rendered.
      const node = el('div', { class: 'pdf-page', style: { width: `${Math.floor(unit.width * scale)}px`, height: `${Math.floor(unit.height * scale)}px` } });
      node.dataset.page = number;
      pages.push({ number, node, rendered: false, task: null });
      fragment.append(node);
    }
    clear(this.pagesEl).append(fragment);
    this.pages = pages;
    this.scale = scale;

    const target = pages[Math.min(anchor.index, pages.length - 1)];
    if (target) this.container.scrollTop = target.node.offsetTop + anchor.fraction * target.node.offsetHeight;
    for (const page of pages) this.observer.observe(page.node);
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
      clear(page.node).append(canvas);
    } catch (error) {
      if (error && error.name !== 'RenderingCancelledException') page.rendered = false;
    }
  }
}
