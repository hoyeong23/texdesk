// The visual view of the source: headings look like headings, formulas, tables and figures are drawn, commands step aside.
// Nothing is converted: it is the same text, shown through CodeMirror decorations. Whatever the cursor is in turns back
// into its source, so it can be edited there.

import { Decoration, EditorView, StateEffect, StateField, WidgetType } from '../lib/vendor.js';
import { t } from './i18n.js';
import { drawRegion, pictureOf, regionsOf, resolveGraphic } from './preview.js';
import { ICONS, el, icon } from './util.js';

const showPreamble = StateEffect.define(); // true or false

const HEADINGS = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 4 };
const STYLES = {
  textbf: 'cmv-bold', textit: 'cmv-italic', emph: 'cmv-italic', textsl: 'cmv-italic', underline: 'cmv-underline', texttt: 'cmv-mono', textsc: 'cmv-caps', textrm: '', textsf: '',
  textsuperscript: 'cmv-super', textsubscript: 'cmv-sub', footnote: 'cmv-footnote', mbox: '', text: '',
};
const CITE = /^(?:[A-Za-z]*cite[A-Za-z]*)$/;
const REF = /^(?:ref|eqref|autoref|cref|Cref|pageref|nameref|vref)$/;
const LISTS = new Set(['itemize', 'enumerate', 'description']);
const CODE_ENVS = new Set(['verbatim', 'lstlisting', 'minted', 'tikzpicture', 'algorithmic', 'algorithm', 'thebibliography', 'comment', 'filecontents']);
const CHIP_COMMANDS = { bibliography: 'book', bibliographystyle: 'settings', input: 'file', include: 'file', addbibresource: 'book', printbibliography: 'book', tableofcontents: 'bullets' };
const WITH_ARGUMENT = new Set(['vspace', 'hspace', 'setlength', 'setcounter', 'addtocounter', 'thispagestyle', 'pagestyle', 'label', 'color']);

/** Index just after the "}" (or "]") that closes the one opened at `i`, or -1. */
function closing(text, i) {
  const open = text[i];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  const limit = Math.min(text.length, i + 20000);
  for (let j = i; j < limit; j++) {
    const ch = text[j];
    if (ch === '\\') j++;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return j + 1;
  }
  return -1;
}

// ---------------------------------------------------------------- what stands in for the source

class Stand extends WidgetType {
  /** @param {string} key  equal keys: the same picture, no need to draw it again @param {(view: EditorView, dom: HTMLElement) => void} fill */
  constructor(key, className, fill, { block = false, enter = 1, height = -1, press = null } = {}) {
    super();
    Object.assign(this, { key, className, fill, isBlock: block, enter, height, press });
  }
  eq(other) { return other.key === this.key && other.className === this.className; }
  get estimatedHeight() { return this.height; }
  toDOM(view) {
    const dom = el(this.isBlock ? 'div' : 'span', { class: this.className });
    this.fill(view, dom);
    dom.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (this.press) { this.press(view); return; }
      // Into the source, just past its opening mark; that is what makes it appear.
      const at = Math.min(view.posAtDOM(dom) + this.enter, view.state.doc.length);
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    });
    return dom;
  }
  ignoreEvent() { return true; }
}

const chip = (glyph, label, enter, title = '') => new Stand(`${glyph}|${label}`, 'cmv-chip', (view, dom) => {
  dom.append(icon(ICONS[glyph], 11), label);
  if (title) dom.title = title;
}, { enter });
const textStand = (text, className, enter = 1) => new Stand(text, className, (view, dom) => { dom.textContent = text; }, { enter });

const plain = (text) => text.replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\(?:thanks|footnote|label)\s*\{[^{}]*\}/g, '').replace(/\\\\(\[[^\]]*\])?/g, ' ')
  .replace(/\\and\b/g, ' · ').replace(/\\[A-Za-z]+\*?|\\./g, '').replace(/[{}$]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();

function argumentOf(text, command) {
  const at = new RegExp(`\\\\${command}\\s*(?:\\[[^\\]]*\\])?\\s*\\{`).exec(text);
  if (!at) return '';
  const open = at.index + at[0].length - 1;
  const end = closing(text, open);
  return end < 0 ? '' : text.slice(open + 1, end - 1);
}

// ---------------------------------------------------------------- the decorations of a document

const hidden = Decoration.replace({});
const lineClass = (name) => Decoration.line({ class: name });
const codeLine = lineClass('cmv-code');
const headingLines = [null, 1, 2, 3, 4].map((level) => level && lineClass(`cmv-line-${level}`));

function build(state, preambleOpen, getContext) {
  const { doc } = state;
  const text = doc.toString();
  const ranges = [];
  const cursors = state.selection.ranges.flatMap((range) => (range.empty ? [range.head] : [range.anchor, range.head]));
  const touched = (from, to) => cursors.some((at) => at >= from && at <= to);
  const inside = (from, to) => cursors.some((at) => at > from && at < to);
  const hide = (from, to) => { if (to > from) ranges.push(hidden.range(from, to)); };
  const mark = (from, to, name) => { if (to > from && name) ranges.push(Decoration.mark({ class: name }).range(from, to)); };
  const put = (from, to, widget, block = false) => ranges.push(Decoration.replace({ widget, block }).range(from, to));
  const lines = (from, to, decoration) => {
    for (let at = doc.lineAt(from).from; at <= to;) { ranges.push(decoration.range(at)); const next = doc.lineAt(at).to + 1; if (next > doc.length) break; at = next; }
  };
  /** The whole lines a passage fills by itself, or null when something else is on them. */
  const alone = (from, to) => {
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    return /^\s*$/.test(text.slice(first.from, from)) && /^\s*%?\s*$/.test(text.slice(to, last.to)) ? [first.from, last.to] : null;
  };
  const remeasure = (view) => (late) => { if (late) view.requestMeasure(); };

  let i = 0;
  let end = text.length;
  const begin = text.indexOf('\\begin{document}');
  if (begin >= 0) {
    i = begin + 16;
    const count = doc.lineAt(i).number;
    const whole = doc.lineAt(i).to === i;
    if (preambleOpen || inside(0, i)) {
      lines(0, i, codeLine);
      ranges.push(Decoration.widget({
        widget: new Stand('close', 'cmv-preamble open', (view, dom) => { dom.append(icon(ICONS.chevron, 12), t('visualPreambleHide')); }, { block: true, height: 30, press: (view) => view.dispatch({ effects: showPreamble.of(false), selection: { anchor: Math.min(i + 1, view.state.doc.length) } }) }),
        block: true, side: -1,
      }).range(0));
    } else {
      put(0, i, new Stand(`open ${count}`, 'cmv-preamble', (view, dom) => { dom.append(icon(ICONS.chevron, 12), t('visualPreamble', { count })); }, { block: whole, height: 30, press: (view) => view.dispatch({ effects: showPreamble.of(true) }) }), whole);
    }
    const last = text.indexOf('\\end{document}', i);
    if (last >= 0) { end = last; if (!touched(last, last + 14)) put(last, last + 14, textStand(t('visualEnd'), 'cmv-env')); }
  }

  const regions = regionsOf(doc);
  let next = 0;
  const lists = []; // open list environments: {name, count}
  while (i < end) {
    while (next < regions.length && regions[next].from < i) next++;
    const region = regions[next];
    if (region && region.from === i) {
      const { from, to } = region;
      const source = text.slice(from, to);
      const wide = alone(from, to);
      const [a, b] = wide || [from, to];
      if (region.type === 'image') {
        if (touched(from, to)) mark(from, to, 'cmv-source');
        else {
          put(from, to, new Stand(`image ${region.path}`, 'cmv-figure', (view, dom) => {
            const context = getContext();
            const file = resolveGraphic(region.path, context.folders, context.getFile);
            const missing = () => { dom.classList.add('missing'); dom.append(icon(ICONS.image, 14), region.path); };
            if (!file || file.skipped || (file.binary && !file.bytes)) { missing(); return; }
            pictureOf(file).then((picture) => {
              if (!picture) { missing(); return; }
              dom.append(el('img', { src: picture.url, alt: region.path, title: region.path, onload: () => view.requestMeasure() }));
            }).catch(missing);
          }, { enter: 1 }));
        }
      } else if (touched(a, b)) {
        if (region.type === 'table' || (wide && region.display)) lines(from, to, codeLine); else mark(from, to, 'cmv-source');
      } else {
        const label = region.type === 'math' && region.display ? /\\label\s*\{([^}]*)\}/.exec(source) : null;
        const rows = source.split('\n').length;
        const enter = region.type === 'table' || region.env ? (source.indexOf('\n') + 1 || 1) + (from - a) : (source.startsWith('$') && !source.startsWith('$$') ? 1 : 2) + (from - a);
        put(a, b, new Stand(`${region.type} ${source}`, `cmv-${region.type}${region.display ? ' cmv-display' : ''}`, (view, dom) => {
          const holder = el(wide ? 'div' : 'span', { class: 'cmv-drawn' });
          dom.append(holder);
          if (label) dom.append(el('span', { class: 'cmv-label' }, label[1]));
          drawRegion(holder, source, region, getContext().sources, remeasure(view));
        }, { block: !!wide, enter, height: wide ? Math.max(44, rows * 26) : -1 }), !!wide);
      }
      i = to;
      continue;
    }

    const ch = text[i];
    if (ch === '%') {
      const eol = text.indexOf('\n', i);
      i = eol < 0 ? end : eol + 1;
      continue;
    }
    if (ch === '~') { if (!touched(i, i + 1)) mark(i, i + 1, 'cmv-tie'); i++; continue; }
    if ((ch === '`' && text[i + 1] === '`') || (ch === "'" && text[i + 1] === "'")) {
      if (!inside(i, i + 2)) put(i, i + 2, textStand(ch === '`' ? '“' : '”', 'cmv-quote'));
      i += 2;
      continue;
    }
    if (ch !== '\\') { i++; continue; }

    const word = /^[A-Za-z]+\*?/.exec(text.slice(i + 1, i + 40));
    if (!word) {
      const symbol = text[i + 1];
      if (symbol === '\\') { if (!touched(i, i + 2)) put(i, i + 2, textStand('↵', 'cmv-env')); } else if (/[%&_#$]/.test(symbol || '') && !inside(i, i + 2)) hide(i, i + 1);
      i += 2;
      continue;
    }
    const name = word[0].replace(/\*$/, '');
    const after = i + 1 + word[0].length;
    let open = after;
    let option = null;
    if (text[open] === '[') { const close = closing(text, open); if (close > 0 && close - open < 400) { option = [open, close]; open = close; } }
    const close = text[open] === '{' ? closing(text, open) : -1;

    if (name in HEADINGS && close > 0) {
      const level = HEADINGS[name];
      if (!touched(i, close)) { hide(i, open + 1); hide(close - 1, close); }
      mark(open + 1, close - 1, `cmv-heading cmv-h${level}`);
      ranges.push(headingLines[level].range(doc.lineAt(i).from));
      i = open + 1;
    } else if (name in STYLES && close > 0) {
      if (!touched(i, close)) { hide(i, open + 1); hide(close - 1, close); } else { mark(i, open + 1, 'cmv-dim'); mark(close - 1, close, 'cmv-dim'); }
      mark(open + 1, close - 1, STYLES[name]);
      i = open + 1;
    } else if ((CITE.test(name) || REF.test(name)) && close > 0) {
      if (!touched(i, close)) {
        const keys = text.slice(open + 1, close - 1).split(',').map((key) => key.trim()).filter(Boolean).join(', ');
        put(i, close, chip(CITE.test(name) ? 'book' : 'tag', keys || '?', open + 1 - i, text.slice(i, close)));
      }
      i = close;
    } else if (name === 'label' && close > 0) {
      if (!touched(i, close)) put(i, close, chip('tag', text.slice(open + 1, close - 1), open + 1 - i, text.slice(i, close)));
      i = close;
    } else if (name === 'href' && close > 0) {
      const second = text[close] === '{' ? closing(text, close) : -1;
      if (second < 0) { i = close; continue; }
      if (!touched(i, second)) { hide(i, close + 1); hide(second - 1, second); }
      mark(close + 1, second - 1, 'cmv-link');
      i = close + 1;
    } else if (name === 'url' && close > 0) {
      if (!touched(i, close)) { hide(i, open + 1); hide(close - 1, close); }
      mark(open + 1, close - 1, 'cmv-link');
      i = close;
    } else if (name === 'caption' && close > 0) {
      if (!touched(i, open + 1)) { put(i, open + 1, textStand(t('visualCaption'), 'cmv-caption-label', open + 1 - i)); if (!touched(close - 1, close)) hide(close - 1, close); }
      mark(open + 1, close - 1, 'cmv-caption');
      i = open + 1;
    } else if (name === 'item') {
      const list = lists[lists.length - 1];
      const spaces = /^[ \t]*/.exec(text.slice(after, after + 40))[0].length;
      if (list) list.count++;
      if (option) {
        if (!inside(i, option[1])) { hide(i, option[0] + 1); hide(option[1] - 1, option[1]); }
        mark(option[0] + 1, option[1] - 1, 'cmv-bold');
        i = option[1];
      } else {
        const stop = after + spaces;
        const sign = list && list.name === 'enumerate' ? `${list.count}.` : ['•', '◦', '▪'][Math.max(0, lists.length - 1) % 3];
        if (!inside(i, stop)) put(i, stop, textStand(sign, 'cmv-bullet', 1));
        i = stop;
      }
    } else if ((name === 'begin' || name === 'end') && close > 0) {
      const env = text.slice(open + 1, close - 1);
      let stop = close;
      if (name === 'begin') while (text[stop] === '[') { const more = closing(text, stop); if (more < 0) break; stop = more; }
      if (name === 'begin' && CODE_ENVS.has(env.replace(/\*$/, ''))) {
        const last = text.indexOf(`\\end{${env}}`, stop);
        const finish = last < 0 ? stop : last + 6 + env.length;
        lines(i, finish, codeLine);
        i = finish;
        continue;
      }
      if (LISTS.has(env)) { if (name === 'begin') lists.push({ name: env, count: 0 }); else lists.pop(); }
      if (!touched(i, stop)) {
        if (env === 'abstract' && name === 'begin') put(i, stop, textStand(t('visualAbstract'), 'cmv-abstract', open + 1 - i));
        else put(i, stop, textStand(name === 'begin' ? env : `/ ${env}`, 'cmv-env', open + 1 - i));
      }
      i = stop;
    } else if (name === 'maketitle') {
      const title = plain(argumentOf(text, 'title'));
      const author = plain(argumentOf(text, 'author'));
      const wide = alone(i, after);
      if (title && !touched(i, after)) {
        put(wide ? wide[0] : i, wide ? wide[1] : after, new Stand(`title ${title}|${author}`, 'cmv-title', (view, dom) => {
          dom.append(el('div', { class: 'cmv-title-text' }, title), author ? el('div', { class: 'cmv-title-author' }, author) : '');
        }, { block: !!wide, height: 80 }), !!wide);
      }
      i = after;
    } else if (name in CHIP_COMMANDS) {
      const stop = close > 0 ? close : after;
      if (!touched(i, stop)) put(i, stop, chip(CHIP_COMMANDS[name], close > 0 ? `${name}: ${text.slice(open + 1, close - 1)}` : name, 1));
      i = stop;
    } else {
      const stop = WITH_ARGUMENT.has(name) && close > 0 ? close : after;
      mark(i, stop, 'cmv-dim');
      i = stop;
    }
  }
  return Decoration.set(ranges, true);
}

/** @param {() => {sources: {path: string, text: string}[], folders: string[], getFile: (path: string) => object|null}} getContext */
export function visualMode(getContext) {
  const compute = (state, open) => ({ open, decorations: build(state, open, getContext) });
  const field = StateField.define({
    create: (state) => compute(state, false),
    update(value, transaction) {
      let { open } = value;
      for (const effect of transaction.effects) if (effect.is(showPreamble)) open = effect.value;
      if (!transaction.docChanged && !transaction.selection && open === value.open) return value;
      return compute(transaction.state, open);
    },
    provide: (own) => EditorView.decorations.from(own, (value) => value.decorations),
  });
  return [field, EditorView.editorAttributes.of({ class: 'cm-visual' })];
}
