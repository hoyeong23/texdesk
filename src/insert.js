// The dialogs behind the insert buttons: figure, table, link, citation and cross-reference.

import { t } from './i18n.js';
import { pictureOf } from './preview.js';
import { modal, popover } from './ui.js';
import { ICONS, clear, el, icon, isImagePath, normalizePath } from './util.js';

// ---------------------------------------------------------------- table

export function tableTemplate(rows, cols) {
  const line = (first) => `    ${Array.from({ length: cols }, (_, i) => (first && !i ? '\u0001 ' : ' ')).join(' & ')} \\\\`;
  return ['\\begin{table}[htbp]', '  \\centering', '  \\caption{}', '  \\label{tab:}', `  \\begin{tabular}{${'c'.repeat(cols)}}`, '    \\hline', line(true), '    \\hline',
    ...Array.from({ length: Math.max(0, rows - 1) }, () => line(false)), ...(rows > 1 ? ['    \\hline'] : []), '  \\end{tabular}', '\\end{table}'].join('\n');
}

/** A grid of squares: the pointer, or the arrow keys and Enter, pick how many rows and columns. */
export function pickTable(anchor, onPick) {
  const ROWS = 8;
  const COLS = 10;
  let rows = 0;
  let cols = 0;
  const label = el('p', { class: 'grid-label', role: 'status' });
  const cells = [];
  const mark = (r, c) => {
    rows = r; cols = c;
    cells.forEach((cell, index) => cell.classList.toggle('on', Math.floor(index / COLS) < r && index % COLS < c));
    label.textContent = r ? t('tableSize', { rows: r, cols: c }) : t('insertTable');
  };
  const pick = () => { if (rows && cols) { close(); onPick(rows, cols); } };
  const grid = el('div', {
    class: 'table-grid', tabindex: '0', role: 'application', 'aria-label': t('insertTable'), style: { gridTemplateColumns: `repeat(${COLS}, 1fr)` },
    onclick: pick,
    onkeydown: (event) => {
      const step = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[event.key];
      if (step) { event.preventDefault(); mark(Math.min(ROWS, Math.max(1, rows + step[0])), Math.min(COLS, Math.max(1, cols + step[1]))); }
      if (event.key === 'Enter') { event.preventDefault(); pick(); }
    },
  });
  for (let index = 0; index < ROWS * COLS; index++) cells.push(el('span', { class: 'grid-cell', onmouseenter: () => mark(Math.floor(index / COLS) + 1, (index % COLS) + 1) }));
  grid.append(...cells);
  mark(0, 0);
  const close = popover(anchor, [label, grid], { label: t('insertTable') });
  if (grid.isConnected) grid.focus();
}

// ---------------------------------------------------------------- link

export function openLinkDialog({ text = '', onInsert }) {
  const isUrl = /^(https?:\/\/|www\.|mailto:)\S+$/i.test(text.trim());
  const address = el('input', { class: 'input', type: 'text', value: isUrl ? text.trim() : '', placeholder: 'https://', spellcheck: 'false', autocomplete: 'off' });
  const shown = el('input', { class: 'input', type: 'text', value: isUrl ? '' : text, placeholder: t('linkTextHint'), autocomplete: 'off' });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const submit = () => {
    const url = address.value.trim();
    if (!url) { error.textContent = t('linkMissing'); address.focus(); return false; }
    const escaped = url.replace(/([%#])/g, '\\$1');
    // Someone who types a backslash or a dollar sign is writing LaTeX and gets it as typed; plain words must not break the compile.
    const words = shown.value.trim();
    onInsert(words ? `\\href{${escaped}}{${/[\\$]/.test(words) ? words : words.replace(/[&%#_]/g, '\\$&')}}` : `\\url{${escaped}}`);
    return true;
  };
  const field = (label, input) => el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input);
  const dialog = modal({
    title: t('insertLink'),
    body: [field(t('linkAddress'), address), field(t('linkText'), shown), error],
    actions: [{ label: t('cancel') }, { label: t('insert'), primary: true, run: submit }],
  });
  for (const input of [address, shown]) input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); if (submit()) dialog.close(); } });
  if (isUrl) shown.focus();
}

// ---------------------------------------------------------------- what the project has to cite and to refer to

const flat = (text) => text.replace(/\\((?:La|Bib|Xe)?TeX)\b\s*/g, '$1').replace(/\\["'`^~=.uvHtcdbkr](?:\{(\w)\}|(\w))/g, '$1$2').replace(/\\[A-Za-z]+\s*/g, '').replace(/[{}"]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();

/** The entries of a .bib file with the fields people look for. */
export function bibEntries(text) {
  const out = [];
  const start = /@([A-Za-z]+)\s*\{\s*([^,\s{}]+)\s*,/g;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    if (/^(comment|string|preamble)$/i.test(match[1])) continue;
    const next = text.indexOf('\n@', start.lastIndex);
    const body = text.slice(start.lastIndex, next < 0 ? text.length : next);
    const field = (name) => {
      const at = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*`, 'i').exec(body);
      if (!at) return '';
      const from = at.index + at[0].length;
      if (body[from] === '{') {
        let depth = 0;
        for (let i = from; i < body.length; i++) {
          if (body[i] === '{') depth++;
          else if (body[i] === '}' && --depth === 0) return flat(body.slice(from + 1, i));
        }
        return '';
      }
      if (body[from] === '"') return flat(body.slice(from + 1, body.indexOf('"', from + 1)));
      return flat((/^[^,\n}]*/.exec(body.slice(from)) || [''])[0]);
    };
    const authors = (field('author') || field('editor')).split(/\s+and\s+/).filter(Boolean);
    const last = (name) => (name.includes(',') ? name.split(',')[0] : name.split(' ').pop()).trim();
    out.push({
      key: match[2], title: field('title'), year: field('year') || field('date').slice(0, 4), where: field('journal') || field('booktitle') || field('publisher'),
      authors: authors.length > 2 ? `${last(authors[0])} et al.` : authors.map(last).join(', '), search: authors.join(' '),
    });
  }
  return out;
}

const KINDS = [[/^(sub|wrap|sidewaysf)?figure\*?$/, 'figure'], [/^(sidewaystable|table|longtable|tabular)\*?$/, 'table'], [/^(equation|align|gather|multline|eqnarray|subequations|alignat|flalign)\*?$/, 'equation'],
  [/^(theorem|lemma|corollary|proposition|definition|remark|proof|algorithm|listing|lstlisting)\*?$/, 'other']];

/** Every \label of a file with what it labels: {label, kind, detail, path}. */
export function labelsOf(path, text) {
  const out = [];
  const open = []; // environments: {kind, labels, caption, from}
  let heading = '';
  const source = text.replace(/(^|[^\\])%.*$/gm, '$1');
  const token = /\\(begin|end|label|caption|part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{/g;
  for (let match = token.exec(source); match; match = token.exec(source)) {
    let depth = 1;
    let end = token.lastIndex;
    for (; end < source.length && depth; end++) { if (source[end] === '\\') end++; else if (source[end] === '{') depth++; else if (source[end] === '}') depth--; }
    const inner = source.slice(token.lastIndex, end - 1);
    const command = match[1];
    if (command === 'begin') {
      const kind = KINDS.find(([pattern]) => pattern.test(inner));
      if (kind) open.push({ kind: kind[1], labels: [], caption: '', from: end, name: inner });
    } else if (command === 'end') {
      const at = open.map((entry) => entry.name).lastIndexOf(inner);
      if (at >= 0) {
        const [done] = open.splice(at);
        const body = done.kind === 'equation' ? source.slice(done.from, match.index).replace(/\\label\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim() : '';
        for (const label of done.labels) label.detail = done.caption || body.slice(0, 120);
      }
    } else if (command === 'caption') {
      if (open.length) open[open.length - 1].caption = flat(inner.replace(/\$([^$]*)\$/g, '$1'));
    } else if (command === 'label') {
      const inside = open[open.length - 1];
      const entry = { label: inner.trim(), kind: inside ? inside.kind : 'section', detail: inside ? '' : heading, path };
      if (inside) inside.labels.push(entry);
      out.push(entry);
    } else {
      heading = flat(inner.replace(/\\label\{[^}]*\}/g, ''));
    }
    if (command === 'begin' || command === 'end' || command === 'label') token.lastIndex = end; // captions and headings can have a \label inside
  }
  return out;
}

// ---------------------------------------------------------------- choosing from a list

/**
 * @param {{title: string, placeholder: string, empty: string, rows: {id: string, text: string, draw: () => (Node|string)[]}[],
 *          multiple: boolean, picked?: string[], onPick: (ids: string[]) => void}} options
 */
function openPicker({ title, placeholder, empty, rows, multiple, picked = [], onPick }) {
  const chosen = new Set(picked);
  let shown = [];
  let selected = 0;
  let insertButton = null;
  const input = el('input', { class: 'input', type: 'search', placeholder, 'aria-label': placeholder, spellcheck: 'false', autocomplete: 'off', oninput: () => { selected = 0; draw(); } });
  const list = el('div', { class: 'picker-list', role: 'listbox', 'aria-multiselectable': String(multiple) });

  const finish = (ids) => { dialog.close(); onPick(ids); };
  const choose = (row) => {
    if (!multiple) { finish([row.id]); return; }
    if (chosen.has(row.id)) chosen.delete(row.id); else chosen.add(row.id);
    draw(true);
    input.focus();
  };
  const mark = () => {
    [...list.querySelectorAll('.picker-row')].forEach((node, index) => node.classList.toggle('selected', index === selected));
    const node = list.querySelectorAll('.picker-row')[selected];
    if (node) node.scrollIntoView({ block: 'nearest' });
  };
  function draw(keep = false) {
    const top = list.scrollTop;
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = rows.filter((row) => words.every((word) => row.text.includes(word))).slice(0, 300);
    clear(list).append(...shown.map((row, index) => el('button', {
      class: `picker-row ${chosen.has(row.id) ? 'chosen' : ''}`, type: 'button', role: 'option', tabindex: '-1', 'aria-selected': String(chosen.has(row.id)),
      onmousemove: () => { if (selected !== index) { selected = index; mark(); } },
      onclick: () => choose(row),
    }, multiple ? el('span', { class: 'picker-check' }, chosen.has(row.id) ? icon(ICONS.check, 13) : null) : null, el('span', { class: 'picker-main' }, row.draw()))));
    if (!shown.length) list.append(el('p', { class: 'hint' }, rows.length ? t('noMatch') : empty));
    if (keep) list.scrollTop = top;
    mark();
    if (insertButton) { insertButton.disabled = !chosen.size; insertButton.textContent = chosen.size ? t('insertCount', { count: chosen.size }) : t('insert'); }
  }
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (shown.length) { selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; mark(); }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // With several to choose from: Enter takes the lit one along with those already ticked; Ctrl+Enter only the ticked ones.
      if (multiple && chosen.size && (event.ctrlKey || event.metaKey || !shown[selected])) finish([...chosen]);
      else if (shown[selected]) finish(multiple ? [...new Set([...chosen, shown[selected].id])] : [shown[selected].id]);
    }
  });
  const dialog = modal({
    title, wide: true, body: [input, list],
    actions: multiple ? [{ label: t('cancel') }, { label: t('insert'), primary: true, run: () => { const ids = [...chosen]; setTimeout(() => onPick(ids), 0); } }] : [{ label: t('cancel') }],
  });
  if (multiple) insertButton = dialog.dialog.querySelector('.modal-actions .btn-primary');
  draw();
  input.focus();
}

/** @param {{entries: ReturnType<typeof bibEntries>, picked: string[], onPick: (keys: string[]) => void}} options */
export function openCitePicker({ entries, picked, onPick }) {
  openPicker({
    title: t('insertCite'), placeholder: t('citeSearch'), empty: t('citeEmpty'), multiple: true, picked: picked.filter((key) => entries.some((entry) => entry.key === key)),
    rows: entries.map((entry) => ({
      id: entry.key, text: `${entry.key} ${entry.title} ${entry.search} ${entry.authors} ${entry.year} ${entry.where}`.toLowerCase(),
      draw: () => [
        el('span', { class: 'picker-title' }, entry.title || entry.key),
        el('span', { class: 'picker-note' }, [entry.authors, entry.year, entry.where].filter(Boolean).join(' · ')),
        el('span', { class: 'picker-key' }, entry.key)],
    })),
    onPick,
  });
}

/** @param {{labels: ReturnType<typeof labelsOf>, onPick: (label: {label: string, kind: string}) => void}} options */
export function openRefPicker({ labels, onPick }) {
  const KIND = { figure: 'refFigure', table: 'refTable', equation: 'refEquation', section: 'refSection', other: 'refOther' };
  openPicker({
    title: t('insertRef'), placeholder: t('refSearch'), empty: t('refEmpty'), multiple: false,
    rows: labels.map((entry) => ({
      id: entry.label, text: `${entry.label} ${entry.detail} ${t(KIND[entry.kind])} ${entry.path}`.toLowerCase(),
      draw: () => [
        el('span', { class: 'picker-title' }, el('span', { class: 'chip' }, t(KIND[entry.kind])), ' ', entry.label),
        entry.detail ? el('span', { class: 'picker-note' }, entry.detail) : null],
    })),
    onPick: ([label]) => onPick(labels.find((entry) => entry.label === label)),
  });
}

// ---------------------------------------------------------------- figure

/**
 * @param {{images: import('./project.js').Project['files'][], texPath: (path: string) => string, taken: (path: string) => boolean, file?: File|null,
 *          onUpload: (path: string, file: File) => Promise<void>, onInsert: (code: string) => void}} options
 *   `images`: the project's picture files. `file`: a picture that was just pasted or dropped and is not in the project yet
 */
export function openFigureDialog({ images, texPath, taken, file = null, onUpload, onInsert }) {
  let picked = null;    // path of a picture that is in the project
  let incoming = null;  // {file, url}: one that will be
  const urls = [];
  const error = el('p', { class: 'field-error', role: 'alert' });
  const search = el('input', { class: 'input', type: 'search', placeholder: t('figureSearch'), 'aria-label': t('figureSearch'), spellcheck: 'false', autocomplete: 'off', oninput: () => drawGrid() });
  const grid = el('div', { class: 'figure-grid' });
  const chooser = el('input', { type: 'file', accept: 'image/*,.pdf,.eps', hidden: true, onchange: () => { if (chooser.files[0]) take(chooser.files[0]); chooser.value = ''; } });
  const nameInput = el('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off', oninput: () => { error.textContent = ''; suggestLabel(nameInput.value); } });
  const nameField = el('label', { class: 'field', hidden: true }, el('span', { class: 'field-label' }, t('figureSaveAs')), nameInput);
  const incomingView = el('div', { class: 'figure-incoming', hidden: true });
  const width = el('select', { class: 'input' }, [['0.25', '25%'], ['0.5', '50%'], ['0.75', '75%'], ['0.8', '80%'], ['', '100%']].map(([value, label]) => el('option', { value, selected: value === '0.8' }, t('figureWidthOf', { percent: label }))));
  const caption = el('input', { class: 'input', type: 'text', autocomplete: 'off', placeholder: t('figureCaptionHint') });
  const label = el('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'fig:' });
  let labelTyped = false;
  label.addEventListener('input', () => { labelTyped = true; });
  const suggestLabel = (path) => { if (!labelTyped) label.value = `fig:${path.split('/').pop().replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase()}`; };
  const row = (text, control) => el('label', { class: 'field field-row' }, el('span', { class: 'field-label' }, text), control);

  function take(next) {
    incoming = { file: next, url: null };
    picked = null;
    const folder = images.map((image) => image.path).filter((path) => path.includes('/')).map((path) => path.slice(0, path.lastIndexOf('/') + 1));
    const common = folder.sort((a, b) => folder.filter((item) => item === b).length - folder.filter((item) => item === a).length)[0] || ''; // where most of the pictures are
    // Browsers call every pasted picture "image.png"; such a name says nothing and would be taken the second time.
    const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/\D/g, '');
    const plain = /^image\.\w+$/i.test(next.name) ? `figure-${stamp}.${next.name.split('.').pop()}` : next.name.replace(/[^\p{L}\p{N}._-]+/gu, '-');
    nameInput.value = common + plain;
    suggestLabel(plain);
    clear(incomingView);
    if (/^image\//.test(next.type)) { incoming.url = URL.createObjectURL(next); urls.push(incoming.url); incomingView.append(el('img', { src: incoming.url, alt: next.name })); }
    else incomingView.append(icon(ICONS.image, 28), next.name);
    incomingView.hidden = false;
    nameField.hidden = false;
    error.textContent = '';
    drawGrid();
  }

  function drawGrid() {
    const needle = search.value.trim().toLowerCase();
    const shown = images.filter((image) => image.path.toLowerCase().includes(needle));
    clear(grid).append(...shown.map((image) => {
      const thumb = el('span', { class: 'figure-thumb' });
      const cell = el('button', {
        class: `figure-cell ${picked === image.path ? 'chosen' : ''}`, type: 'button', title: image.path, 'aria-pressed': String(picked === image.path),
        onclick: () => {
          picked = image.path; incoming = null; nameField.hidden = true; incomingView.hidden = true; error.textContent = '';
          suggestLabel(image.path);
          for (const other of grid.children) { other.classList.toggle('chosen', other === cell); other.setAttribute('aria-pressed', String(other === cell)); }
        },
      }, thumb, el('span', { class: 'figure-name' }, image.path.split('/').pop()));
      waiting.set(cell, { image, thumb });
      watcher.observe(cell);
      return cell;
    }));
    grid.hidden = !images.length;
    if (images.length && !shown.length) grid.append(el('p', { class: 'hint' }, t('noMatch')));
  }

  // Pictures are drawn when their cell comes into view: a paper can have a hundred PDF figures.
  const waiting = new Map();
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !waiting.has(entry.target)) continue;
      const { image, thumb } = waiting.get(entry.target);
      waiting.delete(entry.target);
      watcher.unobserve(entry.target);
      if (image.binary && !image.bytes) { thumb.append(icon(ICONS.image, 22)); continue; }
      pictureOf(image).then((picture) => thumb.append(picture ? el('img', { src: picture.url, alt: '' }) : icon(ICONS.image, 22)), () => thumb.append(icon(ICONS.image, 22)));
    }
  });

  async function submit() {
    let path = picked;
    if (incoming) {
      path = normalizePath(nameInput.value);
      if (!path || !(isImagePath(path) || /\.(pdf|eps)$/i.test(path))) { error.textContent = t('invalidName'); nameInput.focus(); return false; }
      if (taken(path)) { error.textContent = t('nameTaken'); nameInput.focus(); return false; }
      await onUpload(path, incoming.file);
    }
    if (!path) { error.textContent = t('figurePickFirst'); return false; }
    const code = ['\\begin{figure}[htbp]', '  \\centering', `  \\includegraphics[width=${width.value}\\linewidth]{${texPath(path)}}`, `  \\caption{${caption.value.trim() || '\u0001'}}`,
      label.value.trim() && label.value.trim() !== 'fig:' ? `  \\label{${label.value.trim()}}` : null, `\\end{figure}${caption.value.trim() ? '\u0001' : ''}`].filter((part) => part != null).join('\n');
    setTimeout(() => onInsert(code), 0); // after the dialog has given the focus back
    return true;
  }

  const dialog = modal({
    title: t('insertFigure'), wide: true,
    body: [
      el('div', { class: 'figure-head' }, search, el('button', { class: 'btn', type: 'button', onclick: () => chooser.click() }, icon(ICONS.upload, 15), t('figureUpload')), chooser),
      grid, images.length ? null : el('p', { class: 'hint' }, t('figureNone')), incomingView, nameField,
      row(t('figureCaption'), caption), row(t('figureLabel'), label), row(t('figureWidth'), width), error],
    actions: [{ label: t('cancel') }, { label: t('insert'), primary: true, run: submit }],
    onClose: () => { watcher.disconnect(); for (const url of urls) URL.revokeObjectURL(url); },
  });
  dialog.dialog.classList.add('figure-dialog');
  for (const input of [caption, label, nameInput]) input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); dialog.dialog.querySelector('.modal-actions .btn-primary').click(); } });
  drawGrid();
  if (file) { take(file); caption.focus(); }
}
