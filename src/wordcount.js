// Counts the words of a LaTeX document: what a reader would count on the page, not what is in the source.

import { scanRegions } from './preview.js';

const HEADING = /^(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title)$/;
// Commands whose arguments are not text to be read: how many {...} to pass over (optional [...] go with them).
const SILENT = {
  label: 1, ref: 1, eqref: 1, autoref: 1, cref: 1, Cref: 1, pageref: 1, nameref: 1, cite: 1, citep: 1, citet: 1, citeauthor: 1, citeyear: 1, nocite: 1, parencite: 1, textcite: 1,
  usepackage: 1, documentclass: 1, input: 1, include: 1, includegraphics: 1, graphicspath: 1, bibliography: 1, bibliographystyle: 1, addbibresource: 1,
  vspace: 1, hspace: 1, setlength: 2, addtolength: 2, setcounter: 2, addtocounter: 2, newcommand: 2, renewcommand: 2, providecommand: 2, newenvironment: 3,
  color: 1, definecolor: 3, url: 1, pagestyle: 1, thispagestyle: 1, index: 1, bibitem: 1, rule: 2, textcolor: 1, colorbox: 1, hypersetup: 1, geometry: 1,
  resizebox: 2, scalebox: 1, rotatebox: 1, fontsize: 2, multicolumn: 2, multirow: 2, cmidrule: 1, cline: 1, href: 1, SI: 2, si: 1, num: 1, qty: 2, unit: 1,
};
const SILENT_ENVS = /^(verbatim|lstlisting|minted|comment|tikzpicture|algorithm|algorithmic|thebibliography|filecontents)\*?$/;

const skipSpace = (text, i) => { while (i < text.length && /[ \t]/.test(text[i])) i++; return i; };
function groupEnd(text, i) { // `i` at "{" or "[": index after its partner
  const open = text[i];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === open) depth++;
    else if (text[j] === close && --depth === 0) return j + 1;
  }
  return text.length;
}

const wordsIn = (text) => text.match(/[\p{L}\p{N}]+(?:['’.\-–][\p{L}\p{N}]+)*/gu) || [];

/**
 * @param {string} source
 * @returns {{words: number, headingWords: number, captionWords: number, abstractWords: number, characters: number,
 *            headings: number, figures: number, tables: number, inline: number, display: number}}
 */
export function countText(source) {
  const count = { words: 0, headingWords: 0, captionWords: 0, abstractWords: 0, characters: 0, headings: 0, figures: 0, tables: 0, inline: 0, display: 0 };
  const start = source.indexOf('\\begin{document}');
  const end = source.indexOf('\\end{document}');
  const text = source.slice(start < 0 ? 0 : start + 16, end < 0 ? source.length : end);
  const regions = scanRegions(text).filter((region) => region.type === 'math');
  let nextRegion = 0;

  // The text that is left is gathered per kind, then split into words, so that a word cut by a command stays one word.
  const buffers = { body: [], heading: [], caption: [], abstract: [] };
  let inAbstract = false;
  const read = (from, to, kind) => {
    let i = from;
    const put = (piece) => buffers[kind === 'body' && inAbstract ? 'abstract' : kind].push(piece);
    while (i < to) {
      while (nextRegion < regions.length && regions[nextRegion].to <= i) nextRegion++;
      const region = regions[nextRegion];
      if (region && region.from === i) {
        count[region.display ? 'display' : 'inline']++;
        put(' ');
        i = region.to;
        continue;
      }
      const ch = text[i];
      if (ch === '%') {
        const eol = text.indexOf('\n', i);
        i = eol < 0 ? to : eol + 1;
      } else if (ch === '\\') {
        const name = /^[A-Za-z@]+\*?/.exec(text.slice(i + 1, i + 40));
        if (!name) { put(text[i + 1] === '\\' ? ' ' : /[%&_#$]/.test(text[i + 1]) ? ' ' : ''); i += 2; continue; }
        const base = name[0].replace(/\*$/, '');
        let j = skipSpace(text, i + 1 + name[0].length);
        if (base === 'begin' || base === 'end') {
          const close = text[j] === '{' ? groupEnd(text, j) : j;
          const env = text.slice(j + 1, close - 1);
          put(' ');
          if (env === 'abstract') inAbstract = base === 'begin';
          if (base === 'begin' && /^figure\*?$/.test(env)) count.figures++;
          if (base === 'begin' && /^table\*?$/.test(env)) count.tables++;
          j = close;
          if (base === 'begin' && SILENT_ENVS.test(env)) {
            const stop = text.indexOf(`\\end{${env}}`, close);
            j = stop < 0 ? to : stop;
          } else if (base === 'begin') { // column specifications and placement options
            while (text[j] === '[') j = groupEnd(text, j);
            if (/^(tabular|tabularx|tabulary|array|longtable|minipage)\*?$/.test(env)) { let groups = /^(tabularx|tabulary|tabular\*)$/.test(env) ? 2 : 1; while (groups-- && text[j] === '{') j = groupEnd(text, j); }
          }
          i = j;
          continue;
        }
        while (text[j] === '[') j = skipSpace(text, groupEnd(text, j));
        if (HEADING.test(base) || base === 'caption') {
          if (text[j] !== '{') { i = j; continue; }
          const close = groupEnd(text, j);
          if (base !== 'caption' && base !== 'title') count.headings++;
          read(j + 1, close - 1, base === 'caption' ? 'caption' : 'heading');
          buffers[base === 'caption' ? 'caption' : 'heading'].push(' ');
          i = close;
          continue;
        }
        if (base in SILENT) {
          for (let k = 0; k < SILENT[base]; k++) {
            if (text[j] === '{') j = groupEnd(text, j); else if (text[j] === '\\') { j++; while (/[A-Za-z]/.test(text[j] || '')) j++; }
            if (k + 1 < SILENT[base]) { j = skipSpace(text, j); while (text[j] === '[') j = skipSpace(text, groupEnd(text, j)); }
          }
          i = j;
          continue;
        }
        // Any other command says nothing itself; what is in its braces is read.
        if (j > i + 1 + name[0].length) put(' ');
        i = j;
      } else if (ch === '{' || ch === '}') {
        i++;
      } else {
        put(ch === '~' || ch === '&' ? ' ' : ch);
        i++;
      }
    }
  };
  read(0, text.length, 'body');

  const abstract = buffers.abstract.join('');
  const body = `${buffers.body.join('')}\n${abstract}`;
  const heading = buffers.heading.join('');
  const caption = buffers.caption.join('');
  count.abstractWords = wordsIn(abstract).length;
  count.words = wordsIn(body).length;
  count.headingWords = wordsIn(heading).length;
  count.captionWords = wordsIn(caption).length;
  count.characters = (body + heading + caption).replace(/\s/g, '').length;
  return count;
}

/** The main file with every \input and \include put in its place. `read(path)` gives a file's text, or null. */
export function flatten(path, read, seen = new Set()) {
  const text = read(path);
  if (text == null || seen.has(path)) return '';
  const inside = new Set([...seen, path]);
  return text.replace(/^([^%\n]*?)\\(?:input|include|subfile)\s*\{([^}]+)\}/gm, (whole, before, name) => {
    const target = name.trim().replace(/^\.\//, '');
    for (const candidate of [target, `${target}.tex`]) {
      if (read(candidate) != null) return `${before}\n${flatten(candidate, read, inside)}\n`;
    }
    return before;
  });
}
