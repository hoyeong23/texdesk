// LaTeX compilation in the browser (TeX Live 2026 compiled to WebAssembly) and log parsing.

import { BusyTexRunner } from '../vendor/texlyre-busytex/index.js';
import { loadTexCache, saveTexCache } from './store.js';
import { extensionOf, readSetting, writeSetting } from './util.js';

const BASE = new URL('../vendor/busytex', import.meta.url).href;
const WORKER_EXTRA = new URL('./texworker.js', import.meta.url).href;

/** Public TeX Live file server run by the TeXlyre project. Only requested file names are sent to it. */
export const REMOTE_ENDPOINT = 'https://texlive2026.texlyre.org';

export const ENGINES = {
  pdflatex: { label: 'pdfLaTeX', driver: 'pdftex_bibtex8' },
  xelatex: { label: 'XeLaTeX', driver: 'xetex_bibtex8_dvipdfmx' },
  lualatex: { label: 'LuaLaTeX', driver: 'luahbtex_bibtex8' },
};

// What the engine asked the package server for is remembered in the browser. Without that, the first compile after
// every page load asks again, one request per file, including the many optional files the server does not have:
// about three seconds even for a document whose packages are all in the bundle.
const REMOTE_DIR = '/tmp/texlive_remote';      // where the engine keeps fetched files (busytex.js, KPSE_REMOTE)
const REMOTE_MISSES = '.misses.json';
const REMOTE_CACHE_ID = 'texlive2026-1';       // change to throw every browser's copy away
const REMOTE_CACHE_AGE = 30 * 24 * 3600 * 1000; // the server may gain files; ask again after a month
const REMOTE_CACHE_BYTES = 80 * 1024 * 1024;

/** A worker that stopped answering must not hold up every later compile. */
const within = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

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
 * `named` collects every package and class name seen, for the caller to notice when the set changes.
 */
async function requiredLevel(files, named = new Set()) {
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
        if (raw.trim()) named.add(name);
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
    this.restoredInto = null;   // the runner that was given the remembered remote files
    this.restoredAny = false;   // whether there was anything to give it
    this.savedFor = null;       // the engine and set of packages whose remote files were last written to the browser
    this.retriedFor = null;     // see _compile: a remembered "not there" is doubted once per set of packages
    this.extended = null;       // the runner whose worker has texworker.js in it
    this._abort = null;         // rejects the compile that is running
  }

  /** Lets the engine carry on after an error when asked to. Without it (an old copy in a cache, say) every error stops the compile. */
  async _extend(runner) {
    try {
      await within(new Promise((resolve, reject) => {
        runner.worker.onmessage = ({ data }) => {
          if (data.shell_handler_script_loaded) resolve();
          else if (data.exception) reject(new Error(data.exception));
        };
        runner.worker.postMessage({ load_shell_handler_script: WORKER_EXTRA });
      }), 15000);
      this.extended = runner;
    } catch (error) { console.warn('compiler:', error); }
  }

  /** Give up the compile that is running. The engine cannot be interrupted, only thrown away; the next compile starts a new one. */
  stop() {
    if (this._abort) this._abort(Object.assign(new Error('stopped'), { stopped: true }));
  }

  /** Forget everything fetched and start the engine afresh: for when a package or the engine itself seems to be in a bad state. */
  async reset() {
    await this.queue;
    if (this.runner) this.runner.terminate();
    this.runner = null;
    this.restoredInto = null;
    this.savedFor = null;
    this.retriedFor = null;
    await saveTexCache(null);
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
    await this._extend(runner);
    this.runner = runner;
    this.level = level;
    writeSetting('texdesk.texLevel', level);
  }

  /** Hands a new engine what earlier page loads fetched from the package server, so it does not ask again. */
  async _restoreRemote() {
    if (this.restoredInto === this.runner) return;
    this.restoredInto = this.runner;
    this.restoredAny = false;
    try {
      const saved = await loadTexCache();
      if (!saved || saved.id !== REMOTE_CACHE_ID || saved.endpoint !== REMOTE_ENDPOINT || !(Date.now() - saved.at < REMOTE_CACHE_AGE)) return;
      if (saved.files.length) await within(this.runner.writeTexliveRemoteFiles(saved.files), 15000);
      if (saved.misses.length) await within(this.runner.writeTexliveRemoteMisses(saved.misses), 15000);
      this.restoredAny = saved.files.length + saved.misses.length > 0;
    } catch { /* a cache that cannot be read only costs time */ }
  }

  /** Writes what the engine has fetched so far (and what it was told does not exist) to the browser. */
  async _saveRemote(signature) {
    if (!this.runner || this.savedFor === signature) return;
    const runner = this.runner;
    try {
      // The engine keeps the names it was refused in memory; registering none makes it write the whole list to a file.
      await within(runner.writeTexliveRemoteMisses([]), 15000);
      const entries = await within(runner.readProjectFiles(REMOTE_DIR), 15000);
      const files = [];
      let misses = [];
      let bytes = 0;
      for (const entry of entries) {
        if (entry.path === REMOTE_MISSES) {
          try { misses = JSON.parse(new TextDecoder().decode(entry.content)).filter((key) => typeof key === 'string'); } catch { /* keep none */ }
          continue;
        }
        // Stored as <kpathsea format number>_<file name>; registering it under that name puts it back at the same path.
        const cut = entry.path.indexOf('_');
        const format = Number(entry.path.slice(0, cut));
        if (cut < 1 || !Number.isInteger(format) || entry.path.includes('/')) continue;
        bytes += entry.content.length;
        if (bytes > REMOTE_CACHE_BYTES) break;
        files.push({ name: entry.path.slice(cut + 1), format, content: entry.content });
      }
      if (this.runner !== runner) return;
      await saveTexCache({ id: REMOTE_CACHE_ID, endpoint: REMOTE_ENDPOINT, at: Date.now(), files, misses });
      this.savedFor = signature;
    } catch { /* try again after the next compile */ }
  }

  /** Warm the engine up in the background so the first compile is quick. */
  preload() {
    this.queue = this.queue.then(() => this._ensureRunner('basic')).catch(() => {});
    return this.queue;
  }

  /**
   * @param {{files: {path: string, content: string|Uint8Array}[], main: string, engine: string, useRemote: boolean,
   *          stopOnError?: boolean, draft?: boolean}} job  `draft`: figures are left out, only their frames are drawn
   */
  compile(job) {
    const run = this.queue.then(() => this._compile(job));
    // After the result is out: remember the remote files, before the next compile uses the engine again.
    this.queue = run.then((result) => (job.useRemote && result.remoteSignature ? this._saveRemote(result.remoteSignature) : null)).catch(() => {});
    return run;
  }

  async _compile({ files, main, engine, useRemote, stopOnError = true, draft = false }) {
    const started = performance.now();
    if (draft) {
      // Put before the first line, on that same line, so that line numbers stay what they are in the editor.
      files = files.map((file) => (file.path === main && typeof file.content === 'string' ? { ...file, content: `\\PassOptionsToPackage{draft}{graphicx}${file.content}` } : file));
    }
    const driver = (ENGINES[engine] || ENGINES.pdflatex).driver;
    let level = 'basic';
    const named = new Set();
    try { level = await requiredLevel(files, named); } catch { /* lists unavailable: start small, escalate on failure */ }
    // Other packages or another engine mean other files may have been fetched: that is when the browser's copy is rewritten.
    const signature = `${driver}|${[...named].sort().join(',')}`;

    let result;
    let restore = useRemote;
    for (;;) {
      await this._ensureRunner(level);
      if (restore) await this._restoreRemote();
      this.onStage({ stage: 'compile' });
      try {
        if (this.extended === this.runner) this.runner.worker.postMessage({ texdesk_stop_on_error: stopOnError });
        const stopped = new Promise((_, reject) => { this._abort = reject; });
        result = await Promise.race([this.runner.compile(files, main, null, null, null, null, 'silent', driver, null, useRemote ? REMOTE_ENDPOINT : undefined), stopped]);
      } catch (error) {
        // A crashed or timed-out worker cannot be reused.
        if (this.runner) this.runner.terminate();
        this.runner = null;
        throw error;
      } finally {
        this._abort = null;
      }
      // When TeX goes on after errors, a missing font or definition file no longer makes the compile fail; it only spoils the result.
      const missing = result.success
        ? /not loadable: Metric|\.(?:sty|cls|def|fd|cfg|clo|tfm)' not found/.test(rawLogOf(result))
        : /not found|I can't find file|Unable to load|cannot find/i.test(rawLogOf(result));
      if (missing && rank(this.level) < LEVELS.length - 1) {
        level = LEVELS[rank(this.level) + 1];
        continue;
      }
      // A file is missing and this engine was told, from memory, what the server does not have. That memory may be
      // wrong (the server was unwell that day), so forget it and ask afresh: once per set of packages, because
      // a file that really does not exist would otherwise double the time of every compile.
      if (missing && useRemote && this.restoredAny && this.restoredInto === this.runner && this.retriedFor !== signature) {
        this.retriedFor = signature;
        this.savedFor = null;
        await saveTexCache(null);
        this.runner.terminate();
        this.runner = null;
        this.restoredInto = null;
        restore = false;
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
      remoteSignature: signature,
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
        let last = i;
        for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
          const at = /^l\.(\d+)\s?(.*)$/.exec(lines[j]);
          if (at) {
            last = Math.min(j + 1, lines.length - 1); // the line after it shows what TeX had not read yet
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
          issues.push({ severity: 'error', message: message.replace(/^LaTeX Error:\s*/, ''), file: currentFile(), line: lineNumber, context: lines.slice(i, last + 1).join('\n').trimEnd() });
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

  // After TeX itself has given up, BibTeX only complains about the half-written file it was left with.
  const stoppedEarly = !result.success && issues.some((issue) => issue.severity === 'error');
  for (const entry of entries) {
    if (stoppedEarly || !/^(bibtex|biber)/.test(entry.cmd)) continue;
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
  const seen = new Set(); // BibTeX says everything twice: on the screen and in its log
  return issues.filter((issue) => {
    const key = [issue.severity, issue.message, issue.file, issue.line].join('\n');
    return !seen.has(key) && seen.add(key);
  }).sort((a, b) => order[a.severity] - order[b.severity]);
}
