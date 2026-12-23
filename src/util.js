// Small DOM and data helpers shared by every module.

/** Create an element. Children may be nodes, strings, null, or arrays of those. Text is never parsed as HTML. */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else node.append(child instanceof Node ? child : String(child));
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/** Inline SVG icon from a path string (24x24 viewBox, stroke style). */
export function icon(pathData, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of pathData.split('|')) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export const ICONS = {
  play: 'M6 4l14 8-14 8z',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5',
  filePlus: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5|M12 12v6|M9 15h6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M4 16l5-5 4 4 3-3 4 4|M15 9h.01',
  upload: 'M12 16V4|M7 9l5-5 5 5|M4 20h16',
  download: 'M12 4v12|M7 11l5 5 5-5|M4 20h16',
  share: 'M16 6a3 3 0 1 0 0-.01|M6 12a3 3 0 1 0 0-.01|M16 18a3 3 0 1 0 0-.01|M8.6 10.7l4.8-3|M8.6 13.3l4.8 3',
  history: 'M3 12a9 9 0 1 0 3-6.7|M3 4v4h4|M12 8v4l3 2',
  settings: 'M4 6h10|M18 6h2|M4 12h4|M12 12h8|M4 18h12|M20 18h0|M16 4v4|M10 10v4|M18 16v4',
  more: 'M5 12h.01|M12 12h.01|M19 12h.01',
  chevron: 'M9 6l6 6-6 6',
  star: 'M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z',
  check: 'M5 12l5 5 9-10',
  alert: 'M12 4l9 16H3z|M12 10v4|M12 17h.01',
  close: 'M6 6l12 12|M18 6L6 18',
  sidebar: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M9 4v16',
  layout: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M12 4v16',
  focus: 'M4 9V5a1 1 0 0 1 1-1h4|M15 4h4a1 1 0 0 1 1 1v4|M20 15v4a1 1 0 0 1-1 1h-4|M9 20H5a1 1 0 0 1-1-1v-4',
  chat: 'M4 4h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H9l-3 3v-3H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M18 9h2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2v3l-3-3h-3',
  send: 'M4 12l16-8-6 16-2.5-6.5z|M11.5 13.5L20 4',
  sync: 'M4 12a8 8 0 0 1 14-5.3L20 9|M20 4v5h-5|M20 12a8 8 0 0 1-14 5.3L4 15|M4 20v-5h5',
  zoomIn: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z|M20 20l-4.5-4.5|M11 8v6|M8 11h6',
  zoomOut: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z|M20 20l-4.5-4.5|M8 11h6',
  external: 'M14 4h6v6|M20 4l-9 9|M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z|M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  home: 'M4 11l8-7 8 7|M6 10v9h12v-9',
  plus: 'M12 5v14|M5 12h14',
  comment: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  fitWidth: 'M3 12h18|M7 8l-4 4 4 4|M17 8l4 4-4 4',
  fitHeight: 'M12 3v18|M8 7l4-4 4 4|M8 17l4 4 4-4',
  edit: 'M4 20h4l10-10-4-4L4 16z|M13 7l4 4',
  trash: 'M4 7h16|M9 7V4h6v3|M6 7l1 13h10l1-13',
  spark: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z|M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9z',
  key: 'M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M11 12l9-9|M17 6l3 3|M14 9l2 2',
  undo: 'M9 14L4 9l5-5|M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5|M20 9H10a6 6 0 0 0 0 12h3',
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7z|M7 12h7a3.5 3.5 0 0 1 0 7H7z',
  italic: 'M14 5h-4|M14 19h-4|M14 5l-4 14|M10 5h8|M6 19h8',
  bullets: 'M9 6h11|M9 12h11|M9 18h11|M4.5 6h.01|M4.5 12h.01|M4.5 18h.01',
  numbers: 'M10 6h10|M10 12h10|M10 18h10|M4 4.5l1.5-.8V8.5|M3.6 13.4c.4-1.6 2.9-1.4 2.7.2-.1 1-1.5 1.6-2.7 2.8h2.9',
  table: 'M4 5h16v14H4z|M4 10h16|M4 14.5h16|M10 5v14|M15 5v14',
  sigma: 'M17 6V4H6l6 8-6 8h11v-2',
  omega: 'M4 19h5v-2.6a7 7 0 1 1 6 0V19h5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1|M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
  tag: 'M4 4h8l8.5 8.5-7.5 7.5L4 12z|M8 8h.01',
  book: 'M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z|M5 18a2 2 0 0 1 2-2h12|M9 8h6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20.5 20.5L16 16',
  invert: 'M12 3s6.5 6.7 6.5 11a6.5 6.5 0 0 1-13 0C5.5 9.7 12 3 12 3z|M12 7v13',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  arrowRight: 'M4 12h16|M14 6l6 6-6 6',
  arrowLeft: 'M20 12H4|M10 6l-6 6 6 6',
  present: 'M3 4h18|M4 4v11h16V4|M12 15v3|M8 21l4-3 4 3',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z|M12 10.5v5|M9.5 13h5',
  sort: 'M4 6h16|M4 12h11|M4 18h6',
  menu: 'M4 6h16|M4 12h16|M4 18h16',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z|M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7|M12 16.5h.01',
  keyboard: 'M3 7h18v10H3z|M7 10h.01|M11 10h.01|M15 10h.01|M17.5 13.5h.01|M6.5 13.5h.01|M9.5 13.5h5',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z|M2.5 20a6.5 6.5 0 0 1 13 0|M16 4.3a3.5 3.5 0 0 1 0 6.4|M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
};

export function debounce(fn, wait) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(...args); }, wait);
  };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  wrapped.pending = () => timer != null;
  return wrapped;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TEXT_EXTENSIONS = new Set([
  'tex', 'bib', 'sty', 'cls', 'bst', 'bbx', 'cbx', 'lbx', 'def', 'cfg', 'clo', 'ltx', 'dtx', 'ins', 'tikz', 'pgf',
  'txt', 'md', 'markdown', 'csv', 'tsv', 'dat', 'json', 'yml', 'yaml', 'toml', 'xml', 'svg', 'py', 'r', 'm', 'jl',
  'sh', 'gitignore', 'gitattributes', 'latexmkrc', 'bbl', 'ist', 'gls', 'glo', 'lua', 'asy', 'mp', 'eps_tex', 'pdf_tex',
]);
const BINARY_EXTENSIONS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'eps', 'ps', 'webp', 'ico', 'zip', 'gz', 'tar', 'ttf', 'otf',
  'woff', 'woff2', 'pfb', 'tfm', 'vf', 'docx', 'xlsx', 'pptx', 'mp4', 'npy', 'npz', 'mat', 'h5',
]);

export function extensionOf(path) {
  const name = path.split('/').pop();
  const dot = name.lastIndexOf('.');
  if (dot < 0) return name.toLowerCase();
  if (dot === 0) return name.slice(1).toLowerCase();
  return name.slice(dot + 1).toLowerCase();
}

/** Decide text vs. binary: by extension first, then by trying a strict UTF-8 decode. */
export function looksLikeText(path, bytes) {
  const ext = extensionOf(path);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (BINARY_EXTENSIONS.has(ext)) return false;
  if (!bytes) return false;
  if (bytes.length > 2_000_000) return false;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return !text.includes('\u0000');
  } catch {
    return false;
  }
}

export const isImagePath = (path) => ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'].includes(extensionOf(path));

export const encodeUtf8 = (text) => new TextEncoder().encode(text);
export const decodeUtf8 = (bytes) => new TextDecoder('utf-8').decode(bytes);

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const binary = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The SHA-1 git assigns to a blob with these bytes. Lets us compare local content with remote blob ids. */
export async function gitBlobSha(bytes) {
  const header = encodeUtf8(`blob ${bytes.length}\u0000`);
  const data = new Uint8Array(header.length + bytes.length);
  data.set(header, 0);
  data.set(bytes, header.length);
  const digest = await crypto.subtle.digest('SHA-1', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Valid repo-relative path: no leading slash, no "..", no empty segments, no characters git/GitHub dislike. */
export function normalizePath(input) {
  const path = String(input || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  if (!path) return null;
  const segments = path.split('/');
  if (segments.some((s) => s === '.' || s === '..' || s.trim() !== s || /[\u0000-\u001f:*?"<>|]/.test(s))) return null;
  if (segments[0] === '.git') return null;
  return path;
}

export function readSetting(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeSetting(key, value) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked: settings are best-effort */ }
}
