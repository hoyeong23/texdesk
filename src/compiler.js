// LaTeX compilation in the browser (TeX Live 2026 compiled to WebAssembly) and log parsing.

import { BusyTexRunner } from '../vendor/texlyre-busytex/index.js';
import { extensionOf, readSetting, writeSetting } from './util.js';

const BASE = new URL('../vendor/busytex', import.meta.url).href;

/** Public TeX Live file server run by the TeXlyre project. Only requested file names are sent to it. */
export const REMOTE_ENDPOINT = 'https://texlive2026.texlyre.org';

export const ENGINES = {
  pdflatex: { label: 'pdfLaTeX', driver: 'pdftex_bibtex8' },
  xelatex: { label: 'XeLaTeX', driver: 'xetex_bibtex8_dvipdfmx' },
  lualatex: { label: 'LuaLaTeX', driver: 'luahbtex_bibtex8' },
};

// The larger bundle contains the smaller one, so exactly one is loaded.
const LEVELS = ['basic', 'recommended'];
const rank = (level) => LEVELS.indexOf(level);
const bundleUrl = (level) => `${BASE}/texlive-${level}.js`;

let listsPromise = null;
function loadPackageLists() {
  if (!listsPromise) {
    const load = async (level) => {
      const names = new Set();
      const response = await fetch(`${BASE}/texlive-${level}.txt`);
      if (!response.ok) return names;
      for (const line of (await response.text()).split('\n')) {
        if (/\.(sty|cls|bst)$/.test(line)) names.add(line.slice(line.lastIndexOf('/') + 1));
      }
      return names;
    };
    listsPromise = Promise.all([load('basic'), load('recommended')]).then(([basic, recommended]) => ({ basic, recommended }));
    listsPromise.catch(() => { listsPromise = null; });
  }
  return listsPromise;
}

const PACKAGE_PATTERN = /\\(usepackage|RequirePackage|documentclass|LoadClass|bibliographystyle)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;

/**
 * Which TeX Live bundle the project needs, judged from the packages and classes it names.
 * Anything in neither bundle is fetched file-by-file from the remote endpoint, when that is enabled.
 */
async function requiredLevel(files) {
  const lists = await loadPackageLists();
  const localNames = new Set(files.map((file) => file.path.split('/').pop()));
  let level = 'basic';
  for (const file of files) {
    if (typeof file.content !== 'string' || !['tex', 'sty', 'cls', 'ltx'].includes(extensionOf(file.path))) continue;
    const source = file.content.replace(/(^|[^\\])%.*$/gm, '$1');
    for (const match of source.matchAll(PACKAGE_PATTERN)) {
      const kind = match[1].includes('lass') ? 'cls' : match[1] === 'bibliographystyle' ? 'bst' : 'sty';
      for (const raw of match[2].split(',')) {
        const name = `${raw.trim()}.${kind}`;
        if (!raw.trim() || localNames.has(name) || lists.basic.has(name)) continue;
        if (lists.recommended.has(name)) level = 'recommended';
      }
    }
  }
  return level;
}

export class Compiler {
  constructor({ onStage = () => {} } = {}) {
    this.onStage = onStage;
    this.runner = null;
    this.level = null;
    this.remote = null;
    this.queue = Promise.resolve();
  }

  async _ensureRunner(level) {
    const remembered = readSetting('texdesk.texLevel', 'basic');
    if (rank(remembered) > rank(level)) level = remembered;
    if (this.runner && rank(this.level) >= rank(level)) return;
    if (this.runner) this.runner.terminate();

    this.onStage({ stage: 'engine', percent: 0 });
    const runner = new BusyTexRunner({
      busytexBasePath: BASE,
      preloadDataPackages: [bundleUrl(level)],
      catalogDataPackages: [],
      onDownloadProgress: (progress) => this.onStage({ stage: 'engine', percent: progress.percent }),
    });
    await runner.initialize(true);
    this.runner = runner;
    this.level = level;
    writeSetting('texdesk.texLevel', level);
  }

  /** Warm the engine up in the background so the first compile is quick. */
  preload() {
    this.queue = this.queue.then(() => this._ensureRunner('basic')).catch(() => {});
    return this.queue;
  }

  /**
   * @param {{files: {path: string, content: string|Uint8Array}[], main: string, engine: string, useRemote: boolean}} job
   */
  compile(job) {
    const run = this.queue.then(() => this._compile(job));
    this.queue = run.catch(() => {});
    return run;
  }

  async _compile({ files, main, engine, useRemote }) {
    const started = performance.now();
    const driver = (ENGINES[engine] || ENGINES.pdflatex).driver;
    let level = 'basic';
    try { level = await requiredLevel(files); } catch { /* lists unavailable: start small, escalate on failure */ }

    let result;
    for (;;) {
      await this._ensureRunner(level);
      this.onStage({ stage: 'compile' });
      try {
        result = await this.runner.compile(files, main, null, null, null, null, 'silent', driver, null, useRemote ? REMOTE_ENDPOINT : undefined);
      } catch (error) {
        // A crashed or timed-out worker cannot be reused.
        if (this.runner) this.runner.terminate();
        this.runner = null;
        throw error;
      }
      const missing = !result.success && /not found|I can't find file|Unable to load|cannot find/i.test(rawLogOf(result));
      if (missing && rank(this.level) < LEVELS.length - 1) {
        level = LEVELS[rank(this.level) + 1];
        continue;
      }
      break;
    }

    const rawLog = rawLogOf(result);
    return {
      success: !!(result.success && result.pdf && result.pdf.length),
      pdf: result.pdf && result.pdf.length ? result.pdf : null,
      synctex: result.synctex && result.synctex.length ? result.synctex : null,
      rawLog,
      issues: parseLog(result, main),
      ms: performance.now() - started,
    };
  }
}

function rawLogOf(result) {
  const parts = [];
  for (const entry of result.logs || []) {
    const body = (entry.log && entry.log.trim()) || [entry.stdout, entry.stderr].filter(Boolean).join('\n');
    if (body && body.trim()) parts.push(`$ ${entry.cmd}\n${body.trim()}`);
  }
  return parts.join('\n\n') || result.log || '';
}

const dirname = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * Turn TeX and BibTeX output into a list of issues: {severity: 'error'|'warning'|'info', message, file, line}.
 * File attribution follows the "(file ... )" nesting TeX prints as it opens and closes inputs.
 */
export function parseLog(result, main) {
  const issues = [];
  const base = dirname(main);
  const toProjectPath = (name) => {
    if (!name || name.startsWith('/')) return null;
    const clean = name.replace(/^\.\//, '');
    return base ? `${base}/${clean}` : clean;
  };

  const entries = result.logs || [];
  let texEntry = null;
  for (const entry of entries) {
    if (/^(bibtex|makeindex|xdvipdfmx|biber)/.test(entry.cmd)) continue;
    if ((entry.log && entry.log.trim()) || (entry.stdout && entry.stdout.trim())) texEntry = entry;
  }

  if (texEntry) {
    const text = (texEntry.log && texEntry.log.trim()) ? texEntry.log : texEntry.stdout || '';
    // TeX hard-wraps log lines at 79 characters; glue them back together.
    const raw = text.split('\n');
    const lines = [];
    for (let i = 0; i < raw.length; i++) {
      let line = raw[i];
      while (raw[i].length === 79 && i + 1 < raw.length) { i += 1; line += raw[i]; }
      lines.push(line);
    }

    const stack = [];
    const currentFile = () => {
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i];
      return main;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.startsWith('! ')) {
        let message = line.slice(2).trim();
        let lineNumber = null;
        for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
          const at = /^l\.(\d+)\s?(.*)$/.exec(lines[j]);
          if (at) {
            lineNumber = Number(at[1]);
            const context = at[2].trim();
            if (/Undefined control sequence/.test(message) && context) {
              const command = /(\\[A-Za-z@]+|\\.)\s*$/.exec(context);
              if (command) message += ` ${command[1]}`;
            }
            break;
          }
          if (lines[j].startsWith('! ')) break;
        }
        if (!/^Emergency stop|^==> Fatal error/.test(message)) {
          issues.push({ severity: 'error', message: message.replace(/^LaTeX Error:\s*/, ''), file: currentFile(), line: lineNumber });
        }
      } else {
        const warning = /^(?:LaTeX|Package|Class|pdfTeX)(?: ([^\s]+))? [Ww]arning:? (.*)$/.exec(line);
        if (warning) {
          let message = warning[2];
          for (let j = i + 1; j < Math.min(lines.length, i + 6) && lines[j].trim() && !/^[!(]/.test(lines[j]); j++) {
            message += ' ' + lines[j].replace(/^\([^)]*\)\s*/, '').trim();
          }
          const at = /on input line (\d+)/.exec(message);
          if (!/^There were undefined references|^Label\(s\) may have changed|Shell escape feature is not enabled/.test(message)) {
            issues.push({
              severity: 'warning',
              message: (warning[1] ? `${warning[1]}: ` : '') + message.replace(/\s*on input line \d+\.?/, '').trim(),
              file: currentFile(),
              line: at ? Number(at[1]) : null,
            });
          }
        } else {
          const box = /^((?:Over|Under)full \\[hv]box .*?) (?:in paragraph )?at lines? (\d+)/.exec(line);
          if (box) issues.push({ severity: 'info', message: box[1], file: currentFile(), line: Number(box[2]) });
        }
      }

      // Maintain the open-file stack from the parentheses on this line.
      if (line.startsWith('! ') || /^l\.\d+/.test(line)) continue;
      const tokens = line.matchAll(/\(([^\s()]*)|\)/g);
      for (const token of tokens) {
        if (token[0] === ')') stack.pop();
        else stack.push(/\.[A-Za-z0-9_]+$/.test(token[1]) ? toProjectPath(token[1]) : null);
      }
    }
  }

  for (const entry of entries) {
    if (!/^(bibtex|biber)/.test(entry.cmd)) continue;
    const text = [entry.log, entry.stdout, entry.stderr].filter(Boolean).join('\n');
    for (const line of text.split('\n')) {
      const warning = /^Warning--(.*)$/.exec(line);
      if (warning) issues.push({ severity: 'warning', message: `BibTeX: ${warning[1]}`, file: null, line: null });
      else if (/^I couldn't open|^I found no|---line \d+ of file/.test(line)) issues.push({ severity: 'error', message: `BibTeX: ${line.trim()}`, file: null, line: null });
    }
  }

  if (!result.success && !issues.some((issue) => issue.severity === 'error')) {
    issues.unshift({ severity: 'error', message: 'Compilation failed. See the raw log below.', file: null, line: null });
  }
  const order = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
