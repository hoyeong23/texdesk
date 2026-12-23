// Hover previews in the editor: maths rendered with KaTeX, tables laid out as HTML, figures shown as pictures.
// Nothing here runs TeX; the previews are quick approximations and say so when a command is not understood.

import { StateField, hoverTooltip, showTooltip } from '../lib/vendor.js';
import * as pdfjs from '../lib/pdf.min.mjs';
import { t } from './i18n.js';
import { el, extensionOf, readSetting } from './util.js';

// ---------------------------------------------------------------- finding what is under the pointer

const MATH_ENVS = new Set(['equation', 'align', 'gather', 'multline', 'eqnarray', 'displaymath', 'math', 'alignat', 'flalign', 'xalignat', 'IEEEeqnarray']);
const VERBATIM_ENVS = new Set(['verbatim', 'lstlisting', 'minted', 'Verbatim', 'comment']);
const TABLE_ENVS = new Set(['tabular', 'tabularx', 'tabulary', 'longtable', 'supertabular']);
const MAX_MATH = 20000;

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Index just after the `\end{name}` that closes the environment opened before `from`, or -1. */
function findEnvEnd(text, from, name) {
  const re = new RegExp(`\\\\(begin|end)\\{${escapeRegExp(name)}\\}`, 'g');
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    depth += m[1] === 'begin' ? 1 : -1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

/** Index of the next `token` that is neither escaped nor inside a comment, or -1. A blank line ends inline maths. */
function findClosing(text, from, token, stopAtBlankLine) {
  const limit = Math.min(text.length, from + MAX_MATH);
  for (let i = from; i < limit; i++) {
    const ch = text[i];
    if (ch === '\\') {
      if (token[0] === '\\' && text.startsWith(token, i)) return i;
      i++;
    } else if (ch === '%') {
      const eol = text.indexOf('\n', i);
      if (eol < 0) return -1;
      i = eol - 1;
    } else if (ch === '\n' && stopAtBlankLine && /^[ \t]*\n/.test(text.slice(i + 1, i + 200))) {
      return -1;
    } else if (token[0] !== '\\' && text.startsWith(token, i)) {
      return i;
    }
  }
  return -1;
}

/** `{...}` starting at `i` (after optional spaces): [content, index after the closing brace], or null. */
function readGroup(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const ch = text[j];
    if (ch === '\\') j++;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return [text.slice(i + 1, j), j + 1];
  }
  return null;
}

/** `[...]` starting at `i` (after optional spaces): [content, index after it], or null. */
function readOptional(text, i) {
  while (i < text.length && /[ \t]/.test(text[i])) i++;
  if (text[i] !== '[') return null;
  let depth = 0;
  for (let j = i + 1; j < text.length; j++) {
    const ch = text[j];
    if (ch === '\\') j++;
    else if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === ']' && depth === 0) return [text.slice(i + 1, j), j + 1];
  }
  return null;
}

/**
 * Every formula, table and \includegraphics in a document.
 * @returns {{type: 'math'|'table'|'image', from: number, to: number, display?: boolean, env?: string, path?: string}[]}
 */
export function scanRegions(text) {
  const regions = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '%') {
      const eol = text.indexOf('\n', i);
      i = eol < 0 ? n : eol + 1;
    } else if (ch === '\\') {
      const next = text[i + 1];
      if (next === '[' || next === '(') {
        const close = findClosing(text, i + 2, next === '[' ? '\\]' : '\\)', false);
        if (close < 0) { i += 2; continue; }
        regions.push({ type: 'math', from: i, to: close + 2, display: next === '[' });
        i = close + 2;
      } else if (text.startsWith('\\begin{', i)) {
        const brace = text.indexOf('}', i + 7);
        if (brace < 0 || brace - i > 40) { i += 7; continue; }
        const name = text.slice(i + 7, brace);
        const base = name.replace(/\*$/, '');
        const special = MATH_ENVS.has(base) || VERBATIM_ENVS.has(base) || TABLE_ENVS.has(base);
        const end = special ? findEnvEnd(text, brace + 1, name) : -1;
        if (end < 0) { i = brace + 1; continue; }
        if (MATH_ENVS.has(base)) {
          regions.push({ type: 'math', from: i, to: end, display: base !== 'math', env: name });
          i = end;
        } else if (VERBATIM_ENVS.has(base)) {
          i = end;
        } else {
          regions.push({ type: 'table', from: i, to: end, env: name });
          i = brace + 1; // formulas and figures inside the table are found too
        }
      } else if (text.startsWith('\\includegraphics', i) && !/[A-Za-z]/.test(text[i + 16] || '')) {
        let j = i + 16;
        if (text[j] === '*') j++;
        for (let option = readOptional(text, j); option; option = readOptional(text, j)) j = option[1];
        const group = readGroup(text, j);
        if (!group) { i += 16; continue; }
        regions.push({ type: 'image', from: i, to: group[1], path: group[0].trim() });
        i = group[1];
      } else {
        i += 2;
      }
    } else if (ch === '$') {
      const display = text[i + 1] === '$';
      const open = display ? 2 : 1;
      const close = findClosing(text, i + open, display ? '$$' : '$', !display);
      if (close < 0 || close === i + open) { i += open; continue; }
      regions.push({ type: 'math', from: i, to: close + open, display });
      i = close + open;
    } else {
      i++;
    }
  }
  return regions;
}

/** What a pointer at `pos` should preview: a figure first, then the table around it, then the formula. */
export function regionAt(regions, pos) {
  let table = null;
  let math = null;
  for (const region of regions) {
    if (region.from > pos) break;
    if (pos >= region.to) continue;
    if (region.type === 'image') return region;
    if (region.type === 'table') table = table || region;
    else math = region;
  }
  return table || math;
}

// ---------------------------------------------------------------- KaTeX, loaded on first use

let katexLoading = null;
let katexLoaded = null; // the same thing once it is there, for drawing without waiting

function loadKatex() {
  katexLoading = katexLoading || Promise.all([
    import('../lib/katex/katex.mjs'),
    new Promise((resolve) => {
      const link = el('link', { rel: 'stylesheet', href: new URL('../lib/katex/katex.min.css', import.meta.url).href });
      link.onload = resolve;
      link.onerror = resolve;
      document.head.append(link);
    }),
  ]).then(([module]) => { katexLoaded = module.default; return katexLoaded; }, (error) => { katexLoading = null; throw error; });
  return katexLoading;
}

// Commands from packages KaTeX does not know, written in terms of ones it does. Units cover everyday siunitx use.
const UNIT = (text) => `\\mathrm{${text}}`;
const BASE_MACROS = {
  '\\SI': '{#1\\,\\mathrm{#2}}', '\\qty': '{#1\\,\\mathrm{#2}}', '\\si': '\\mathrm{#1}', '\\unit': '\\mathrm{#1}', '\\num': '{#1}',
  '\\SIrange': '{#1\\text{–}#2\\,\\mathrm{#3}}', '\\numrange': '{#1\\text{–}#2}', '\\ang': '{#1^\\circ}',
  '\\meter': UNIT('m'), '\\metre': UNIT('m'), '\\second': UNIT('s'), '\\gram': UNIT('g'), '\\kilogram': UNIT('kg'), '\\hertz': UNIT('Hz'),
  '\\newton': UNIT('N'), '\\volt': UNIT('V'), '\\ampere': UNIT('A'), '\\watt': UNIT('W'), '\\joule': UNIT('J'), '\\pascal': UNIT('Pa'),
  '\\kelvin': UNIT('K'), '\\ohm': '\\Omega', '\\radian': UNIT('rad'), '\\degree': '{}^\\circ', '\\celsius': '{}^\\circ\\mathrm{C}',
  '\\minute': UNIT('min'), '\\hour': UNIT('h'), '\\decibel': UNIT('dB'), '\\bit': UNIT('bit'), '\\byte': UNIT('B'), '\\rpm': UNIT('rpm'),
  '\\percent': '\\%', '\\per': '/', '\\squared': '^2', '\\cubed': '^3', '\\square': '', '\\cubic': '', '\\tothe': '^{#1}',
  '\\nano': UNIT('n'), '\\micro': '\\mu', '\\milli': UNIT('m'), '\\centi': UNIT('c'), '\\kilo': UNIT('k'), '\\mega': UNIT('M'), '\\giga': UNIT('G'),
  '\\pico': UNIT('p'), '\\femto': UNIT('f'), '\\tera': UNIT('T'),
  '\\accentset': '\\overset{#1}{#2}', '\\underaccent': '\\underline{#2}', '\\mathbbm': '\\mathbb{#1}', '\\mathds': '\\mathbb{#1}',
  '\\dddot': '\\overset{\\dots}{#1}', '\\ddddot': '\\overset{\\dots.}{#1}', '\\bigtimes': '\\times', '\\coloneqq': '\\mathrel{:=}',
  '\\eqref': '\\text{(ref)}', '\\ref': '\\text{ref}', '\\cite': '\\text{[cite]}', '\\mbox': '\\text{#1}', '\\hbox': '\\text{#1}',
  '\\ensuremath': '#1', '\\xspace': '', '\\allowbreak': '', '\\displaybreak': '', '\\nobreak': '',
};

const stripComments = (text) => text.replace(/(^|[^\\])%.*$/gm, '$1');

/**
 * \newcommand, \def and \DeclareMathOperator definitions in a file, in the form KaTeX takes.
 * An optional first argument is replaced by its default, which is how such a macro is nearly always called.
 */
export function collectMacros(source) {
  const macros = {};
  const text = stripComments(source);
  const re = /\\(?:(?:re|provide)?newcommand|DeclareRobustCommand)\*?\s*\{?\s*(\\[A-Za-z]+)\s*\}?\s*(?:\[(\d)\])?|\\def\s*(\\[A-Za-z]+)((?:\s*#\d)*)|\\DeclareMathOperator(\*?)\s*\{?\s*(\\[A-Za-z]+)\s*\}?/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let at = m.index + m[0].length;
    if (m[6]) {
      const body = readGroup(text, at);
      if (body) macros[m[6]] = `\\operatorname${m[5]}{${body[0]}}`;
    } else if (m[3]) {
      const body = readGroup(text, at);
      if (body) macros[m[3]] = body[0];
    } else {
      const optional = readOptional(text, at);
      if (optional) at = optional[1];
      const body = readGroup(text, at);
      if (!body) continue;
      macros[m[1]] = optional
        ? body[0].replace(/#(\d)/g, (_, digit) => (digit === '1' ? optional[0] : `#${digit - 1}`))
        : body[0];
    }
  }
  return macros;
}

/** The formula as KaTeX wants it: no comments or labels, and a numbered environment as its unnumbered inner form. */
export function prepareMath(source, region) {
  let body = source;
  let display = !!region.display;
  if (region.env) {
    const name = region.env;
    const base = name.replace(/\*$/, '');
    const open = `\\begin{${name}}`;
    body = source.slice(open.length, source.length - `\\end{${name}}`.length);
    if (base === 'alignat' || base === 'xalignat') {
      const columns = readGroup(body, 0);
      body = `\\begin{alignedat}{${columns ? columns[0] : '1'}}${columns ? body.slice(columns[1]) : body}\\end{alignedat}`;
    } else if (base === 'IEEEeqnarray') {
      const columns = readGroup(body, 0);
      const spec = (columns ? columns[0] : '').replace(/[^lcrLCR]/g, '').toLowerCase() || 'rcl';
      body = `\\begin{array}{${spec}}${columns ? body.slice(columns[1]) : body}\\end{array}`;
    } else if (base === 'eqnarray') {
      body = `\\begin{array}{rcl}${body}\\end{array}`;
    } else if (base === 'align' || base === 'flalign') {
      body = `\\begin{aligned}${body}\\end{aligned}`;
    } else if (base === 'gather' || base === 'multline') {
      body = `\\begin{gathered}${body}\\end{gathered}`;
    }
  } else if (source.startsWith('$$')) {
    body = source.slice(2, -2);
  } else if (source.startsWith('$')) {
    body = source.slice(1, -1);
  } else {
    body = source.slice(2, -2);
  }
  body = stripComments(body)
    .replace(/\\label\s*\{[^{}]*\}/g, '')
    .replace(/\\(?:nonumber|notag|IEEEnonumber|IEEEyesnumber|IEEEyessubnumber)\b\*?/g, '')
    .replace(/\\(?:eq|auto|c|C)?ref\s*\{([^{}]*)\}/g, '\\text{(ref)}')
    .replace(/\\tag\*?\s*\{[^{}]*\}/g, '')
    .trim();
  return { body, display };
}

function renderMathInto(target, katex, body, display, macros) {
  const options = { displayMode: display, strict: 'ignore', trust: false, macros: { ...BASE_MACROS, ...macros }, errorColor: '#cc3b2f', maxExpand: 2000 };
  try {
    katex.render(body, target, { ...options, throwOnError: true });
    return null;
  } catch (error) {
    try {
      katex.render(body, target, { ...options, macros: { ...BASE_MACROS, ...macros }, throwOnError: false });
    } catch {
      target.textContent = body;
    }
    return String(error && error.message ? error.message : error).replace(/^KaTeX parse error:\s*/, '');
  }
}

// ---------------------------------------------------------------- text and tables

const TEXT_SYMBOLS = {
  '%': '%', '&': '&', _: '_', '#': '#', $: '$', '{': '{', '}': '}', ',': ' ', ' ': ' ', ';': ' ', ':': ' ', '!': '', '/': '', '-': '',
  textbackslash: '\\', textpm: '±', pm: '±', texttimes: '×', times: '×', textdegree: '°', textmu: 'µ', dots: '…', ldots: '…', cdots: '⋯',
  checkmark: '✓', LaTeX: 'LaTeX', TeX: 'TeX', textasciitilde: '~', textasciicircum: '^', S: '§', dag: '†', ddag: '‡', copyright: '©',
  quad: ' ', qquad: '  ', textbar: '|', textless: '<', textgreater: '>', textendash: '–', textemdash: '—', textbullet: '•',
  rightarrow: '→', leftarrow: '←', leq: '≤', geq: '≥', approx: '≈', neq: '≠', cdot: '·', infty: '∞', degree: '°', star: '⋆', ast: '∗',
};
const WRAPPERS = { textbf: 'b', textit: 'i', emph: 'i', textsl: 'i', texttt: 'code', underline: 'u', textsuperscript: 'sup', textsubscript: 'sub' };
const DECLARATIONS = { bfseries: ['fontWeight', '650'], bf: ['fontWeight', '650'], itshape: ['fontStyle', 'italic'], it: ['fontStyle', 'italic'], em: ['fontStyle', 'italic'], ttfamily: ['fontFamily', 'var(--mono)'], scshape: ['fontVariant', 'small-caps'] };
const MATH_IN_TEXT = new Set(['SI', 'si', 'num', 'qty', 'unit', 'SIrange', 'numrange', 'ang']);
// Commands whose arguments say nothing a preview can show: [optional arguments allowed, number of {} arguments].
const DROPPED = { label: 1, footnote: 1, vspace: 1, hspace: 1, phantom: 1, hphantom: 1, vphantom: 1, rule: 2, color: 1, rowcolor: 1, cellcolor: 1, fontsize: 2, setlength: 2, index: 1, vskip: 0, hskip: 0 };

/**
 * Appends LaTeX text (not maths) to `parent` as HTML. Unknown commands vanish and their arguments stay, which is
 * right for font and layout commands and harmless for most others.
 */
function renderText(parent, source, context) {
  let buffer = '';
  const flush = () => { if (buffer) { parent.append(buffer); buffer = ''; } };
  const math = (body, display = false) => {
    flush();
    const span = el('span', { class: 'tp-math' });
    const problem = renderMathInto(span, context.katex, body, display, context.macros);
    if (problem) context.problems.add(problem);
    parent.append(span);
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '$') {
      const close = findClosing(source, i + 1, '$', false);
      if (close < 0) { i++; continue; }
      math(source.slice(i + 1, close));
      i = close + 1;
    } else if (ch === '{') {
      const group = readGroup(source, i);
      if (!group) { i++; continue; }
      flush();
      const span = el('span');
      renderText(span, group[0], context);
      parent.append(span);
      i = group[1];
    } else if (ch === '}') {
      i++;
    } else if (ch === '~') {
      buffer += ' ';
      i++;
    } else if (ch === '-' && source.startsWith('---', i)) {
      buffer += '—';
      i += 3;
    } else if (ch === '-' && source.startsWith('--', i)) {
      buffer += '–';
      i += 2;
    } else if ((ch === '`' && source[i + 1] === '`') || (ch === "'" && source[i + 1] === "'")) {
      buffer += ch === '`' ? '“' : '”';
      i += 2;
    } else if (ch === '\n' || ch === '\t') {
      buffer += ' ';
      i++;
    } else if (ch !== '\\') {
      buffer += ch;
      i++;
    } else {
      const next = source[i + 1] || '';
      if (next === '\\') {
        flush();
        parent.append(el('br'));
        i += 2;
        if (source[i] === '*') i++;
        const skip = readOptional(source, i);
        if (skip) i = skip[1];
        continue;
      }
      if (next === '(') {
        const close = findClosing(source, i + 2, '\\)', false);
        if (close < 0) { i += 2; continue; }
        math(source.slice(i + 2, close));
        i = close + 2;
        continue;
      }
      if (!/[A-Za-z]/.test(next)) {
        buffer += TEXT_SYMBOLS[next] ?? next;
        i += 2;
        continue;
      }
      const name = /^[A-Za-z]+/.exec(source.slice(i + 1))[0];
      let j = i + 1 + name.length;
      if (source[j] === '*') j++;
      if (MATH_IN_TEXT.has(name)) {
        const start = i;
        for (let option = readOptional(source, j); option; option = readOptional(source, j)) j = option[1];
        for (let group = readGroup(source, j); group; group = readGroup(source, j)) j = group[1];
        math(source.slice(start, j).replace(/\[[^\]]*\]/, ''));
      } else if (WRAPPERS[name]) {
        const group = readGroup(source, j);
        if (group) {
          flush();
          const node = el(WRAPPERS[name]);
          renderText(node, group[0], context);
          parent.append(node);
          j = group[1];
        }
      } else if (DECLARATIONS[name]) {
        flush();
        const [property, value] = DECLARATIONS[name];
        const rest = el('span');
        rest.style[property] = value;
        renderText(rest, source.slice(j), context);
        parent.append(rest);
        return;
      } else if (name in DROPPED) {
        for (let option = readOptional(source, j); option; option = readOptional(source, j)) j = option[1];
        for (let k = 0; k < DROPPED[name]; k++) { const group = readGroup(source, j); if (group) j = group[1]; }
      } else if (name === 'textcolor' || name === 'colorbox') {
        const first = readOptional(source, j);
        if (first) j = first[1];
        const colour = readGroup(source, j);
        const group = colour && readGroup(source, colour[1]);
        if (group) {
          flush();
          const node = el('span');
          if (name === 'textcolor' && /^[a-zA-Z]+$/.test(colour[0]) && CSS.supports('color', colour[0])) node.style.color = colour[0];
          renderText(node, group[0], context);
          parent.append(node);
          j = group[1];
        }
      } else if (/^(cite[a-zA-Z]*|ref|eqref|autoref|cref|Cref|pageref)$/.test(name)) {
        for (let option = readOptional(source, j); option; option = readOptional(source, j)) j = option[1];
        const group = readGroup(source, j);
        if (group) {
          flush();
          parent.append(el('span', { class: 'tp-ref' }, `[${group[0].trim()}]`));
          j = group[1];
        }
      } else if (name === 'makecell' || name === 'shortstack' || name === 'parbox' || name === 'resizebox' || name === 'scalebox' || name === 'rotatebox' || name === 'multirow') {
        // Layout wrappers: skip the leading size arguments and keep the last group.
        for (let option = readOptional(source, j); option; option = readOptional(source, j)) j = option[1];
        let last = null;
        for (let group = readGroup(source, j); group; group = readGroup(source, j)) { last = group; j = group[1]; for (let option = readOptional(source, j); option; option = readOptional(source, j)) j = option[1]; }
        if (last) {
          flush();
          const node = el('span', { class: 'tp-stack' });
          renderText(node, last[0], context);
          parent.append(node);
        }
      } else if (name in TEXT_SYMBOLS) {
        buffer += TEXT_SYMBOLS[name];
        if (source[j] === ' ') j++;
      } else {
        // \small, \centering, \hfill, a user macro …: nothing to draw for the command itself.
        const option = readOptional(source, j);
        if (option && /^(small|footnotesize|scriptsize|tiny|large|Large|normalsize|centering|raggedright|raggedleft|arraybackslash|hfill|noindent|par|strut)$/.test(name) === false) j = option[1];
        if (source[j] === ' ') j++;
      }
      i = j;
    }
  }
  flush();
}

/** Column alignments and vertical rules from a tabular column specification such as `|l|c|p{2cm}|r@{}`. */
function parseColumns(spec) {
  const columns = [];
  let bar = false;
  let i = 0;
  const skipGroup = () => { const group = readGroup(spec, i + 1); i = group ? group[1] : i + 1; };
  while (i < spec.length) {
    const ch = spec[i];
    if (ch === '|') {
      if (columns.length) columns[columns.length - 1].right = true; else bar = true;
      i++;
    } else if ('lcrLCRXSsJ'.includes(ch)) {
      columns.push({ align: { l: 'left', L: 'left', r: 'right', R: 'right', X: 'left', J: 'left' }[ch] || 'center', left: bar && !columns.length, right: false });
      i++;
      if ((ch === 'S' || ch === 's') && spec[i] === '[') { const option = readOptional(spec, i); if (option) i = option[1]; }
    } else if ('pmbPMB'.includes(ch)) {
      columns.push({ align: 'left', left: bar && !columns.length, right: false, wrap: true });
      skipGroup();
    } else if (ch === '@' || ch === '!' || ch === '>' || ch === '<') {
      skipGroup();
    } else if (ch === '*') {
      const count = readGroup(spec, i + 1);
      const inner = count && readGroup(spec, count[1]);
      if (!inner) { i++; continue; }
      const repeated = parseColumns(inner[0]);
      for (let k = 0; k < Math.min(Number(count[0]) || 0, 60); k++) columns.push(...repeated.map((column) => ({ ...column })));
      i = inner[1];
    } else {
      i++;
    }
  }
  return columns;
}

/** Splits at `separator` where it is not inside braces, maths or a nested environment. */
function splitTop(text, isSeparator) {
  const parts = [];
  let depth = 0;
  let env = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      if (text.startsWith('\\begin{', i)) env++;
      else if (text.startsWith('\\end{', i)) env--;
      const length = depth === 0 && env === 0 ? isSeparator(text, i) : 0;
      if (length) { parts.push(text.slice(start, i)); i += length; start = i; continue; }
      i += 2;
    } else if (ch === '{') { depth++; i++; } else if (ch === '}') { depth--; i++; } else if (ch === '$') {
      const close = findClosing(text, i + 1, '$', false);
      i = close < 0 ? i + 1 : close + 1;
    } else {
      const length = depth === 0 && env === 0 ? isSeparator(text, i) : 0;
      if (length) { parts.push(text.slice(start, i)); i += length; start = i; continue; }
      i++;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

const RULE = /^\s*\\(hline|toprule|midrule|bottomrule|specialrule|cline|cmidrule|addlinespace|noalign|arrayrulecolor|hhline|bigstrut|endhead|endfirsthead|endfoot|endlastfoot|rowcolor|morecmidrules|hdashline|Xhline|thickhline|firsthline|lasthline|caption|label)\b/;

/** A tabular environment as an HTML table. `source` runs from \begin{...} to \end{...}. */
function renderTable(source, env, context) {
  let at = `\\begin{${env}}`.length;
  const position = readOptional(source, at);
  if (position) at = position[1];
  if (/^(tabular\*|tabularx|tabulary)$/.test(env)) { const width = readGroup(source, at); if (width) at = width[1]; }
  const spec = readGroup(source, at);
  const columns = parseColumns(spec ? spec[0] : '');
  const body = stripComments(source.slice(spec ? spec[1] : at, source.length - `\\end{${env}}`.length));

  const table = el('table', { class: 'tp-table' });
  const spanLeft = [];
  let pending = [];
  let lastRow = null;
  const rows = splitTop(body, (text, i) => {
    if (text.startsWith('\\\\', i)) {
      let length = 2;
      if (text[i + length] === '*') length++;
      const option = readOptional(text, i + length);
      return option && /^[-\d.\s]*[a-z]*$/i.test(option[0]) ? option[1] - i : length;
    }
    if (text.startsWith('\\tabularnewline', i)) return 15;
    return 0;
  });

  for (let chunk of rows) {
    // Rules and other between-row commands at the start of the row.
    for (let m = RULE.exec(chunk); m; m = RULE.exec(chunk)) {
      let j = m[0].length;
      let range = null;
      for (;;) {
        const option = readOptional(chunk, j);
        if (option) { j = option[1]; continue; }
        const round = /^\s*\([^)]*\)/.exec(chunk.slice(j));
        if (round) { j += round[0].length; continue; }
        const group = readGroup(chunk, j);
        if (!group || !/^(specialrule|cline|cmidrule|addlinespace|noalign|arrayrulecolor|hhline|rowcolor|Xhline|caption|label)$/.test(m[1])) break;
        if (m[1] === 'cline' || m[1] === 'cmidrule') range = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(group[0]);
        j = group[1];
      }
      if (/^(hline|toprule|midrule|bottomrule|specialrule|hdashline|Xhline|thickhline|firsthline|lasthline)$/.test(m[1])) pending.push({ heavy: m[1] === 'toprule' || m[1] === 'bottomrule' });
      else if (range) pending.push({ from: Number(range[1]) - 1, to: Number(range[2]) - 1 });
      chunk = chunk.slice(j);
    }
    if (!chunk.trim()) continue;

    const row = el('tr');
    let column = 0;
    const cells = splitTop(chunk, (text, i) => (text[i] === '&' ? 1 : 0));
    for (const raw of cells) {
      let content = raw.trim();
      if (spanLeft[column] > 0 && !/^\\multicolumn/.test(content)) { spanLeft[column]--; column++; continue; }
      const layout = columns[column] || { align: 'left' };
      let align = layout.align;
      let left = !!layout.left;
      let right = !!layout.right;
      let colspan = 1;
      let rowspan = 1;
      const multicolumn = /^\\multicolumn\s*/.exec(content);
      if (multicolumn) {
        const count = readGroup(content, multicolumn[0].length);
        const inner = count && readGroup(content, count[1]);
        const text = inner && readGroup(content, inner[1]);
        if (text) {
          colspan = Math.max(1, Math.min(Number(count[0]) || 1, 60));
          const own = parseColumns(inner[0]);
          if (own[0]) { align = own[0].align; left = own[0].left; right = own[0].right; }
          content = text[0].trim();
        }
      }
      const multirow = /^\\multirow\s*(?:\[[^\]]*\])?\s*\{\s*(-?\d+)\s*\}/.exec(content);
      if (multirow && Number(multirow[1]) > 1) {
        rowspan = Math.min(Number(multirow[1]), 60);
        for (let k = 0; k < colspan; k++) spanLeft[column + k] = rowspan - 1;
      }
      const cell = el('td', { class: `tp-${align}${left ? ' tp-bar-left' : ''}${right ? ' tp-bar-right' : ''}${layout.wrap ? ' tp-wrap' : ''}` });
      if (colspan > 1) cell.colSpan = colspan;
      if (rowspan > 1) cell.rowSpan = rowspan;
      for (const rule of pending) {
        if (rule.from == null || (column + colspan - 1 >= rule.from && column <= rule.to)) cell.classList.add(rule.heavy ? 'tp-top-heavy' : 'tp-top');
      }
      renderText(cell, content, context);
      row.append(cell);
      column += colspan;
    }
    pending = [];
    table.append(row);
    lastRow = row;
  }
  if (lastRow && pending.length) lastRow.classList.add(pending.some((rule) => rule.heavy) ? 'tp-bottom-heavy' : 'tp-bottom');
  return table;
}

// ---------------------------------------------------------------- figures

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };
const pictureCache = new Map(); // "<path>\n<sha or size>" -> { url, width, height }
const MAX_PICTURES = 24;

/** The project file an \includegraphics path means: LaTeX tries the \graphicspath folders and the usual extensions. */
export function resolveGraphic(path, folders, getFile) {
  const clean = path.replace(/^"|"$/g, '').replace(/^\.\//, '');
  const prefixes = ['', ...folders.map((folder) => folder.replace(/^\.\//, '').replace(/^\.$/, '')).map((folder) => (folder && !folder.endsWith('/') ? `${folder}/` : folder))];
  for (const prefix of new Set(prefixes)) {
    for (const extension of ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps', '.svg', '.PDF', '.PNG', '.JPG']) {
      const file = getFile(prefix + clean + extension);
      if (file && file.binary) return file;
      if (file && !file.binary && extensionOf(file.path) === 'svg') return file;
    }
  }
  return null;
}

export function graphicFolders(text) {
  const m = /\\graphicspath\s*\{((?:\s*\{[^{}]*\}\s*)+)\}/.exec(stripComments(text));
  return m ? [...m[1].matchAll(/\{([^{}]*)\}/g)].map((entry) => entry[1].trim()) : [];
}

export async function pictureOf(file) {
  const key = `${file.path}\n${file.sha || (file.bytes ? file.bytes.length : 0)}`;
  const cached = pictureCache.get(key);
  if (cached) return cached;
  const extension = extensionOf(file.path);
  let picture;
  if (extension === 'pdf') {
    const task = pdfjs.getDocument({ data: file.bytes.slice(), isEvalSupported: false });
    try {
      const pdf = await task.promise;
      const page = await pdf.getPage(1);
      const size = page.getViewport({ scale: 1 });
      const scale = Math.min(2.5, 900 / Math.max(size.width, size.height, 1));
      const viewport = page.getViewport({ scale });
      const canvas = el('canvas', { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, canvas, viewport }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      picture = { url: URL.createObjectURL(blob), width: size.width, height: size.height, pages: pdf.numPages, unit: 'pt' };
    } finally {
      Promise.resolve(task.destroy()).catch(() => {});
    }
  } else if (IMAGE_TYPES[extension]) {
    const data = file.binary ? file.bytes : new TextEncoder().encode(file.text || '');
    const url = URL.createObjectURL(new Blob([data], { type: IMAGE_TYPES[extension] }));
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('image')); image.src = url; });
    picture = { url, width: image.naturalWidth, height: image.naturalHeight, pages: 1, unit: 'px' };
  } else {
    return null;
  }
  if (pictureCache.size >= MAX_PICTURES) {
    const [oldest, entry] = pictureCache.entries().next().value;
    URL.revokeObjectURL(entry.url);
    pictureCache.delete(oldest);
  }
  pictureCache.set(key, picture);
  return picture;
}

// ---------------------------------------------------------------- the tooltip

const regionCache = new WeakMap(); // document (immutable) -> regions
const macroCache = new Map(); // path -> { text, macros }

function macrosOf(sources) {
  const all = {};
  for (const { path, text } of sources) {
    let entry = macroCache.get(path);
    if (!entry || entry.text !== text) {
      entry = { text, macros: collectMacros(text) };
      macroCache.set(path, entry);
    }
    Object.assign(all, entry.macros);
  }
  return all;
}

const note = (text) => el('div', { class: 'tp-note' }, text);

/** scanRegions() of an editor document, worked out once per version of it. */
export function regionsOf(doc) {
  let regions = regionCache.get(doc);
  if (!regions) {
    regions = scanRegions(doc.toString());
    regionCache.set(doc, regions);
  }
  return regions;
}

/**
 * Draws a formula or a table into `target`: at once when KaTeX is loaded, otherwise the source stands there until it is.
 * @param {{type: 'math'|'table', display?: boolean, env?: string}} region
 * @param {{path: string, text: string}[]} sources  where the \newcommand definitions are
 * @param {(late: boolean) => void} done
 */
export function drawRegion(target, source, region, sources, done = () => {}) {
  const draw = (katex) => {
    while (target.firstChild) target.firstChild.remove();
    const shared = { katex, macros: macrosOf(sources), problems: new Set() };
    if (region.type === 'table') { target.append(renderTable(source, region.env, shared)); return; }
    const { body, display } = prepareMath(source, region);
    renderMathInto(target, katex, body || '\\square', display, shared.macros);
  };
  if (katexLoaded) { draw(katexLoaded); done(false); return; }
  target.textContent = source;
  loadKatex().then((katex) => { draw(katex); done(true); }, () => {});
}

/** The formula the cursor is in, drawn above it and redrawn while it is typed. */
export function cursorPreview(getContext) {
  const find = (state) => {
    const range = state.selection.main;
    if (!range.empty) return null;
    return regionsOf(state.doc).find((region) => region.type === 'math' && region.from < range.head && range.head < region.to) || null;
  };
  const field = StateField.define({
    create: () => null, // nothing until the cursor is put somewhere: a file that is merely opened shows no box
    update: (value, transaction) => (transaction.docChanged || transaction.selection ? find(transaction.state) : value),
    provide: (own) => showTooltip.from(own, (region) => region && { pos: region.from, above: true, create }),
  });
  function create(view) {
    const holder = el('div', { class: 'tp-formula' });
    let shown = null;
    const draw = (state) => {
      const region = state.field(field, false);
      const source = region ? state.sliceDoc(region.from, region.to) : null;
      if (!region || source === shown) return;
      shown = source;
      drawRegion(holder, source, region, getContext().sources);
    };
    draw(view.state);
    return { dom: el('div', { class: 'tex-preview tex-preview-math tex-preview-cursor' }, holder), update: (update) => { if (update.docChanged || update.selectionSet) draw(update.state); } };
  }
  return field;
}

/**
 * The CodeMirror extension.
 * @param {() => {sources: {path: string, text: string}[], folders: string[], getFile: (path: string) => object|null}} getContext
 *        `sources`: the files whose \newcommand definitions apply (main file first, the open file last).
 */
export function hoverPreview(getContext) {
  return hoverTooltip(async (view, pos) => {
    if (!readSetting('texdesk.hoverPreview', true)) return null;
    const doc = view.state.doc;
    const region = regionAt(regionsOf(doc), pos);
    if (!region) return null;
    const head = view.state.selection.main.head;
    if (region.type === 'math' && view.hasFocus && region.from < head && head < region.to && readSetting('texdesk.mathPreview', true)) return null; // already shown by cursorPreview
    const source = doc.sliceString(region.from, region.to);
    const context = getContext();
    const box = el('div', { class: `tex-preview tex-preview-${region.type}` });

    if (region.type === 'image') {
      const file = resolveGraphic(region.path, context.folders, context.getFile);
      if (!file) {
        box.append(note(t('previewNoFile', { path: region.path })));
      } else {
        let picture = null;
        try { picture = file.skipped || (file.binary && !file.bytes) ? null : await pictureOf(file); } catch (error) { console.warn('preview:', file.path, error); picture = null; }
        if (picture) {
          box.append(el('img', { class: 'tp-image', src: picture.url, alt: file.path }),
            note(`${file.path} · ${Math.round(picture.width)} × ${Math.round(picture.height)} ${picture.unit}${picture.pages > 1 ? ` · ${t('previewPages', { count: picture.pages })}` : ''}`));
        } else {
          box.append(note(t('previewNoPicture', { path: file.path })));
        }
      }
    } else {
      const katex = await loadKatex();
      const shared = { katex, macros: macrosOf(context.sources), problems: new Set() };
      if (region.type === 'math') {
        const { body, display } = prepareMath(source, region);
        if (!body) return null;
        const holder = el('div', { class: 'tp-formula' });
        const problem = renderMathInto(holder, katex, body, display, shared.macros);
        if (problem) shared.problems.add(problem);
        box.append(holder);
      } else {
        box.append(renderTable(source, region.env, shared), note(t('previewTableNote')));
      }
      if (shared.problems.size) box.append(note(`${t('previewPartial')} ${[...shared.problems][0].slice(0, 140)}`));
    }

    // Anchor at the hovered line, so a long formula or table shows its preview where the pointer is.
    const line = doc.lineAt(pos);
    return { pos: Math.max(region.from, line.from), end: region.to, above: true, create: () => ({ dom: box }) };
  }, { hoverTime: 350 });
}
