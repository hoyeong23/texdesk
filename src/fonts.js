// Editor typefaces: the catalogue, the fonts installed on this computer, and free ones that are downloaded when chosen.
//
// As in a word processor, Latin letters and Hangul each have their own font. Three settings hold the choices:
// 'texdesk.editorFont' (Latin, and Hangul too where that is left on automatic), 'texdesk.hangulFont' and 'texdesk.visualFont'.
// A choice is the id of a catalogue entry, or 'local:<family>' for a font that is only known to be installed here.

import { getLanguage } from './i18n.js';
import { readSetting } from './util.js';

const CDN = 'https://cdn.jsdelivr.net/npm/';

/** The settings behind the three choices. */
export const FONT_SETTINGS = { latin: 'texdesk.editorFont', hangul: 'texdesk.hangulFont', visual: 'texdesk.visualFont' };

// Packages of @fontsource, at a fixed version so that a file never changes under its address.
const source = (name, version, weights = [400, 700]) => ({ name, version, weights });

/**
 * id, name, Korean name, kind (mono, sans, serif, hand), whether it has Hangul, the names it is installed under, where to download it.
 * `stack` is for the entries that stand for a row of fonts, the first of which that is installed counts.
 */
const CATALOGUE = [
  // the three choices of Overleaf
  { id: 'menlo', name: 'Monaco / Menlo / Consolas', kind: 'mono', stack: 'Monaco, Menlo, "Ubuntu Mono", Consolas' },
  { id: 'lucida', name: 'Lucida / Source Code Pro', kind: 'mono', stack: '"Lucida Console", "Source Code Pro"' },
  { id: 'opendyslexic-mono', name: 'OpenDyslexic Mono', kind: 'mono', files: [[400, 'open-dyslexic@1.0.3/ttf/OpenDyslexicMono-Regular.ttf']] },
  // fixed width
  { id: 'jetbrains', name: 'JetBrains Mono', kind: 'mono', web: source('jetbrains-mono', '5.3.1') },
  { id: 'consolas', name: 'Consolas', kind: 'mono', installed: ['Consolas'] },
  { id: 'cascadia', name: 'Cascadia Code', kind: 'mono', installed: ['Cascadia Code', 'Cascadia Mono'] },
  { id: 'fira', name: 'Fira Code', kind: 'mono', web: source('fira-code', '5.3.1') },
  { id: 'source', name: 'Source Code Pro', kind: 'mono', web: source('source-code-pro', '5.3.2') },
  { id: 'plex-mono', name: 'IBM Plex Mono', kind: 'mono', web: source('ibm-plex-mono', '5.3.2') },
  { id: 'roboto-mono', name: 'Roboto Mono', kind: 'mono', web: source('roboto-mono', '5.3.1') },
  { id: 'ubuntu-mono', name: 'Ubuntu Mono', kind: 'mono', web: source('ubuntu-mono', '5.3.1') },
  { id: 'inconsolata', name: 'Inconsolata', kind: 'mono', web: source('inconsolata', '5.3.1') },
  { id: 'noto-mono', name: 'Noto Sans Mono', kind: 'mono', web: source('noto-sans-mono', '5.3.1') },
  { id: 'geist-mono', name: 'Geist Mono', kind: 'mono', web: source('geist-mono', '5.3.1') },
  { id: 'mononoki', name: 'Mononoki', kind: 'mono', web: source('mononoki', '5.3.1') },
  { id: 'anonymous', name: 'Anonymous Pro', kind: 'mono', web: source('anonymous-pro', '5.3.1') },
  { id: 'cousine', name: 'Cousine', kind: 'mono', web: source('cousine', '5.3.1') },
  { id: 'pt-mono', name: 'PT Mono', kind: 'mono', web: source('pt-mono', '5.3.1', [400]) },
  { id: 'space-mono', name: 'Space Mono', kind: 'mono', web: source('space-mono', '5.3.1') },
  { id: 'courier-prime', name: 'Courier Prime', kind: 'mono', web: source('courier-prime', '5.3.1') },
  { id: 'courier', name: 'Courier New', kind: 'mono', installed: ['Courier New'] },
  { id: 'comic-mono', name: 'Comic Mono', kind: 'mono', web: source('comic-mono', '5.3.1') },
  // for running text
  { id: 'inter', name: 'Inter', kind: 'sans', web: source('inter', '5.3.2') },
  { id: 'roboto', name: 'Roboto', kind: 'sans', web: source('roboto', '5.3.1') },
  { id: 'open-sans', name: 'Open Sans', kind: 'sans', web: source('open-sans', '5.3.1') },
  { id: 'lato', name: 'Lato', kind: 'sans', web: source('lato', '5.3.1') },
  { id: 'source-sans', name: 'Source Sans 3', kind: 'sans', web: source('source-sans-3', '5.3.2') },
  { id: 'opendyslexic', name: 'OpenDyslexic', kind: 'sans', web: source('opendyslexic', '5.3.1') },
  { id: 'source-serif', name: 'Source Serif 4', kind: 'serif', web: source('source-serif-4', '5.3.2') },
  { id: 'noto-serif', name: 'Noto Serif', kind: 'serif', web: source('noto-serif', '5.3.1') },
  { id: 'stix', name: 'STIX Two Text', kind: 'serif', web: source('stix-two-text', '5.3.1') },
  { id: 'libertinus', name: 'Libertinus Serif', kind: 'serif', web: source('libertinus-serif', '5.3.1') },
  { id: 'garamond', name: 'EB Garamond', kind: 'serif', web: source('eb-garamond', '5.3.1') },
  { id: 'crimson', name: 'Crimson Pro', kind: 'serif', web: source('crimson-pro', '5.3.1') },
  { id: 'merriweather', name: 'Merriweather', kind: 'serif', web: source('merriweather', '5.3.1') },
  { id: 'pt-serif', name: 'PT Serif', kind: 'serif', web: source('pt-serif', '5.3.1') },
  // Hangul
  { id: 'd2coding', name: 'D2Coding', kind: 'mono', hangul: true, installed: ['D2Coding', 'D2Coding ligature'], files: [[400, 'd2coding@1.3.2/fonts/d2coding-subset.woff2'], [700, 'd2coding@1.3.2/fonts/d2coding-bold-subset.woff2']] },
  { id: 'nanum-coding', name: 'Nanum Gothic Coding', ko: '나눔고딕코딩', kind: 'mono', hangul: true, installed: ['NanumGothicCoding'], web: source('nanum-gothic-coding', '5.3.1') },
  { id: 'noto-sans-kr', name: 'Noto Sans KR', ko: '본고딕 (Noto Sans KR)', kind: 'sans', hangul: true, web: source('noto-sans-kr', '5.3.2') },
  { id: 'pretendard', name: 'Pretendard', ko: '프리텐다드', kind: 'sans', hangul: true, web: source('pretendard', '5.3.1') },
  { id: 'nanum-gothic', name: 'Nanum Gothic', ko: '나눔고딕', kind: 'sans', hangul: true, installed: ['NanumGothic'], web: source('nanum-gothic', '5.3.1') },
  { id: 'plex-kr', name: 'IBM Plex Sans KR', kind: 'sans', hangul: true, web: source('ibm-plex-sans-kr', '5.3.1') },
  { id: 'gothic-a1', name: 'Gothic A1', kind: 'sans', hangul: true, web: source('gothic-a1', '5.3.1') },
  { id: 'gowun-dodum', name: 'Gowun Dodum', ko: '고운돋움', kind: 'sans', hangul: true, web: source('gowun-dodum', '5.3.1', [400]) },
  { id: 'orbit', name: 'Orbit', ko: '오르빗', kind: 'sans', hangul: true, web: source('orbit', '5.3.1', [400]) },
  { id: 'jua', name: 'Jua', ko: '주아', kind: 'sans', hangul: true, web: source('jua', '5.3.1', [400]) },
  { id: 'noto-serif-kr', name: 'Noto Serif KR', ko: '본명조 (Noto Serif KR)', kind: 'serif', hangul: true, web: source('noto-serif-kr', '5.3.2') },
  { id: 'nanum-myeongjo', name: 'Nanum Myeongjo', ko: '나눔명조', kind: 'serif', hangul: true, installed: ['NanumMyeongjo'], web: source('nanum-myeongjo', '5.3.1') },
  { id: 'gowun-batang', name: 'Gowun Batang', ko: '고운바탕', kind: 'serif', hangul: true, web: source('gowun-batang', '5.3.1') },
  { id: 'hahmlet', name: 'Hahmlet', ko: '함렛', kind: 'serif', hangul: true, web: source('hahmlet', '5.3.1') },
  { id: 'song-myung', name: 'Song Myung', ko: '송명', kind: 'serif', hangul: true, web: source('song-myung', '5.3.2', [400]) },
  { id: 'nanum-pen', name: 'Nanum Pen Script', ko: '나눔손글씨 펜', kind: 'hand', hangul: true, web: source('nanum-pen-script', '5.3.1', [400]) },
  { id: 'gaegu', name: 'Gaegu', ko: '개구', kind: 'hand', hangul: true, web: source('gaegu', '5.3.1') },
  { id: 'hi-melody', name: 'Hi Melody', ko: '하이멜로디', kind: 'hand', hangul: true, web: source('hi-melody', '5.3.1', [400]) },
  { id: 'gamja', name: 'Gamja Flower', ko: '감자꽃', kind: 'hand', hangul: true, web: source('gamja-flower', '5.3.1', [400]) },
  { id: 'poor-story', name: 'Poor Story', ko: '푸어스토리', kind: 'hand', hangul: true, web: source('poor-story', '5.3.1', [400]) },
];
const byId = new Map(CATALOGUE.map((font) => [font.id, font]));

/** What the first tab of the dialog offers. */
const RECOMMENDED = {
  latin: ['menlo', 'lucida', 'opendyslexic-mono', 'jetbrains', 'cascadia', 'consolas', 'd2coding', 'fira', 'source', 'plex-mono'],
  hangul: ['d2coding', 'nanum-coding', 'local:Malgun Gothic', 'noto-sans-kr', 'pretendard', 'nanum-gothic', 'noto-serif-kr', 'nanum-myeongjo', 'local:HCR Batang', 'local:Batang'],
  visual: ['noto-serif-kr', 'nanum-myeongjo', 'gowun-batang', 'local:HCR Batang', 'noto-sans-kr', 'pretendard', 'local:Malgun Gothic', 'source-serif', 'libertinus', 'local:Times New Roman'],
};

/** Korean names of fonts that call themselves by an English one. All of these have Hangul. */
const KOREAN_NAMES = {
  'Malgun Gothic': '맑은 고딕', 'Malgun Gothic Semilight': '맑은 고딕 Semilight', Gulim: '굴림', GulimChe: '굴림체', Dotum: '돋움', DotumChe: '돋움체',
  Batang: '바탕', BatangChe: '바탕체', Gungsuh: '궁서', GungsuhChe: '궁서체', 'New Gulim': '새굴림', 'HCR Batang': '함초롬바탕', 'HCR Dotum': '함초롬돋움',
  NanumGothic: '나눔고딕', NanumMyeongjo: '나눔명조', NanumBarunGothic: '나눔바른고딕', NanumSquare: '나눔스퀘어', NanumSquareRound: '나눔스퀘어라운드', NanumGothicCoding: '나눔고딕코딩',
  'Apple SD Gothic Neo': '애플 산돌고딕 Neo', AppleMyungjo: '애플명조', AppleGothic: '애플고딕', 'Nanum Pen Script': '나눔손글씨 펜',
  'HYSinMyeongJo-Medium': 'HY신명조', 'HYGothic-Medium': 'HY중고딕', 'HYHeadLine-Medium': 'HY헤드라인M', 'HYGungSo-Bold': 'HY궁서B', 'HYGraphic-Medium': 'HY그래픽M',
  'HYPost-Medium': 'HY엽서M', 'HYShortSamul-Medium': 'HY얕은샘물M', 'HYPMokGak-Bold': 'HY목각파임B', 'HYGothic-Extra': 'HY견고딕', 'HYMyeongJo-Extra': 'HY견명조', 'HYPost-Light': 'HY엽서L',
  'Hancom Gothic': '한컴 고딕', 'Han Santteut Dotum': '한컴산뜻돋움', 'Hancom MalangMalang Regular': '한컴 말랑말랑 Regular', 'Hancom MalangMalang Bold': '한컴 말랑말랑 Bold',
  'Headline R': '휴먼둥근헤드라인', 'Ami R': '휴먼아미체', 'Magic R': '휴먼매직체', 'MoeumT R': '휴먼모음T', 'Pyunji R': '휴먼편지체', 'Yet R': '휴먼옛체', 'Expo M': '휴먼엑스포',
  'Spoqa Han Sans Neo': '스포카 한 산스 Neo', SUIT: '수트', 'KoPubWorldBatang Medium': 'KoPubWorld바탕체', 'KoPubWorldDotum Medium': 'KoPubWorld돋움체',
};

/** Fonts looked for by name as long as the browser has not been allowed to list them all. */
const COMMON = [
  'Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New', 'Lucida Console', 'Lucida Sans Typewriter', 'Menlo', 'Monaco', 'SF Mono', 'Andale Mono', 'DejaVu Sans Mono', 'Liberation Mono',
  'American Typewriter', 'Aptos', 'Arial', 'Arial Narrow', 'Avenir', 'Avenir Next', 'Bahnschrift', 'Baskerville', 'Baskerville Old Face', 'Bell MT', 'Berlin Sans FB', 'Bodoni MT', 'Book Antiqua',
  'Bookman Old Style', 'Calibri', 'Californian FB', 'Cambria', 'Candara', 'Centaur', 'Century', 'Century Gothic', 'Century Schoolbook', 'Charter', 'CMU Serif', 'CMU Typewriter Text', 'Comic Sans MS',
  'Constantia', 'Cooper Black', 'Corbel', 'DejaVu Sans', 'DejaVu Serif', 'Didot', 'Ebrima', 'Footlight MT Light', 'Franklin Gothic Book', 'Franklin Gothic Medium', 'Futura', 'Gabriola', 'Garamond', 'Georgia',
  'Gill Sans', 'Gill Sans MT', 'Goudy Old Style', 'Helvetica', 'Helvetica Neue', 'High Tower Text', 'Hoefler Text', 'Ink Free', 'Latin Modern Mono', 'Latin Modern Roman', 'Liberation Sans', 'Liberation Serif',
  'Lucida Bright', 'Lucida Fax', 'Lucida Handwriting', 'Lucida Sans', 'Lucida Sans Unicode', 'Maiandra GD', 'Microsoft Sans Serif', 'Monotype Corsiva', 'Optima', 'Palatino', 'Palatino Linotype', 'Perpetua',
  'Rockwell', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Sitka Text', 'Sylfaen', 'Tahoma', 'TeX Gyre Pagella', 'TeX Gyre Termes', 'Times', 'Times New Roman', 'Trebuchet MS', 'Tw Cen MT', 'Ubuntu', 'Verdana',
  'Noto Sans KR', 'Noto Serif KR', 'Noto Sans CJK KR', 'Source Han Sans K', 'Source Han Serif K', 'Pretendard', 'D2Coding', ...Object.keys(KOREAN_NAMES),
];
/** Fonts of pictures, and the sideways twins Windows lists for vertical writing. */
const NOT_LETTERS = /^@|Wingdings|Webdings|^Symbol$|Marlett|MT Extra|MDL2|Fluent Icons|Emoji|UI Symbol|HoloLens|Bookshelf Symbol|Reference Specialty|MS Outlook|Dingbats|Barcode/i;

const quote = (name) => `"${String(name).replace(/["\\\n]/g, '\\$&')}"`;

// ------------------------------------------------------------ what is installed

const probes = new Map();
/** Resolves to the name local() knows the font by, or null when it is not on this computer. Needs no permission. */
export function installedAs(name) {
  if (!probes.has(name)) {
    probes.set(name, (async () => {
      for (const candidate of [name, `${name} Regular`]) {
        try { await new FontFace('texdesk-probe', `local(${quote(candidate)})`).load(); return candidate; } catch { /* not here */ }
      }
      return null;
    })());
  }
  return probes.get(name);
}

export const canListFonts = () => typeof window.queryLocalFonts === 'function';
let allInstalled = null; // family names, once the browser has listed them

/** Ask the browser for every installed font; it asks the reader the first time. Throws, or returns false, when refused. */
export async function listInstalled() {
  const fonts = await window.queryLocalFonts();
  if (!fonts.length) return false;
  allInstalled = [...new Set(fonts.map((font) => font.family))].filter((family) => !NOT_LETTERS.test(family));
  return true;
}

/** Whether the reader has allowed the list before, so that it can be read without a question. */
export async function mayListFonts() {
  if (!canListFonts()) return false;
  try { return (await navigator.permissions.query({ name: 'local-fonts' })).state === 'granted'; } catch { return false; }
}

let pen = null;
/** The pixels of some text in a font, as a string to compare. */
function pixels(families, text) {
  if (!pen) pen = Object.assign(document.createElement('canvas'), { width: 60, height: 32 }).getContext('2d', { willReadFrequently: true });
  pen.clearRect(0, 0, 60, 32);
  pen.font = `20px ${families}`;
  pen.fillText(text, 2, 24);
  return pen.getImageData(0, 0, 60, 32).data.filter((value, index) => index % 4 === 3).join();
}
const standIns = new Map();
/** Whether an installed font can write the text itself. If not, the browser draws it in a stand-in, just as for a font that does not exist. */
function writes(family, text) {
  if (!standIns.has(text)) standIns.set(text, [pixels('"TeXDesk no such font"', text), pixels('serif', text) !== pixels('monospace', text)]);
  const [standIn, telling] = standIns.get(text);
  if (pixels(quote(family), text) !== standIn) return true;
  // It may be the very font the browser uses as its stand-in: then what is named after it makes no difference.
  return telling && pixels(`${quote(family)}, serif`, text) === pixels(`${quote(family)}, monospace`, text);
}
const hangulCache = new Map();
function hasHangul(family) {
  if (family in KOREAN_NAMES || /[가-힣]/.test(family)) return true;
  if (!hangulCache.has(family)) hangulCache.set(family, writes(family, '한글'));
  return hangulCache.get(family);
}
function isFixedWidth(family) {
  if (!pen) pixels('serif', 'x');
  pen.font = `20px ${quote(family)}`;
  return Math.abs(pen.measureText('iiii').width - pen.measureText('MMMM').width) < 0.01;
}

// ------------------------------------------------------------ loading

/** The characters that count as Hangul text: Hangul, Hanja, and the full-width punctuation set with them. */
const HANGUL = [[0x1100, 0x11ff], [0x3000, 0x303f], [0x3130, 0x318f], [0x3200, 0x4dbf], [0x4e00, 0x9fff], [0xa960, 0xa97f], [0xac00, 0xd7ff], [0xf900, 0xfaff], [0xff00, 0xffef]];
const rangeText = (ranges) => ranges.map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`).join(', ');
/** The Hangul part of a unicode-range; '' if there is none. */
export function hangulPart(range) {
  const kept = [];
  for (const token of range.split(',')) {
    const match = /U\+([0-9a-f]+)(?:-([0-9a-f]+))?/i.exec(token);
    if (!match) continue;
    const from = parseInt(match[1], 16);
    const to = match[2] ? parseInt(match[2], 16) : from;
    for (const [first, last] of HANGUL) if (from <= last && to >= first) kept.push([Math.max(from, first), Math.min(to, last)]);
  }
  return rangeText(kept);
}

/** The files of a downloadable font in one weight: [{url, range}]. Hangul fonts come in about a hundred pieces, of which the browser fetches those it needs. */
async function filesOf(font, weight) {
  if (font.files) return font.files.filter(([each]) => each === weight).map(([, path]) => ({ url: CDN + path, range: '' }));
  if (!font.web.weights.includes(weight)) return [];
  const base = `${CDN}@fontsource/${font.web.name}@${font.web.version}/`;
  const response = await fetch(`${base}${weight}.css`);
  if (!response.ok) throw new Error(`font ${font.id}: ${response.status}`);
  return [...(await response.text()).matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]) => ({
    url: base + (/url\(\.\/(files\/[\w.-]+\.woff2)\)/.exec(rule) || [])[1],
    range: (/unicode-range:\s*([^;]+);/.exec(rule) || [])[1] || '',
  })).filter((file) => file.url.endsWith('.woff2'));
}

const registered = new Map();
/** Tell the browser about one weight of a font, once. `hangulOnly` limits it to Hangul so that another font keeps the Latin letters. */
function register(family, weight, hangulOnly, files) {
  const key = `${family} ${weight}`;
  if (!registered.has(key)) {
    const work = Promise.resolve(files()).then((list) => {
      for (const { url, local, range } of list) {
        const unicodeRange = !hangulOnly ? range : range ? hangulPart(range) : rangeText(HANGUL);
        if (hangulOnly && !unicodeRange) continue;
        const from = local ? `local(${quote(local)})` : `url(${quote(url)})`;
        document.fonts.add(new FontFace(family, from, { weight: String(weight), display: 'swap', ...(unicodeRange ? { unicodeRange } : {}) }));
      }
    });
    registered.set(key, work);
    work.catch(() => registered.delete(key)); // so that it is tried again when the network is back
  }
  return registered.get(key);
}

const own = async (names) => { for (const name of names) if (await installedAs(name)) return name; return null; };

/**
 * What to write in font-family for a choice: {family, limited}, or null for the default.
 * @param {string} id
 * @param {{hangulOnly?: boolean, bold?: boolean}} [options]  hangulOnly: only Hangul is to be drawn with it; `limited` says that this holds
 */
export async function familyOf(id, { hangulOnly = false, bold = true } = {}) {
  const font = byId.get(id);
  let name = id && id.startsWith('local:') ? id.slice(6) : null;
  if (font && font.stack) return { family: font.stack, limited: false };
  if (font) name = await own(font.installed || [font.name]) || (font.web || font.files ? null : font.installed[0]);
  if (name) {
    const face = hangulOnly ? await installedAs(name) : null;
    if (!face) return { family: quote(name), limited: false };
    const alias = `TeXDesk Hangul ${name}`;
    await register(alias, 400, true, () => [{ local: face, range: '' }]);
    const heavy = await installedAs(`${name} Bold`);
    if (heavy) await register(alias, 700, true, () => [{ local: heavy, range: '' }]);
    return { family: quote(alias), limited: true };
  }
  if (!font) return null;
  const alias = `TeXDesk ${hangulOnly ? 'Hangul ' : ''}${font.name}`;
  await Promise.all([register(alias, 400, hangulOnly, () => filesOf(font, 400)), bold ? register(alias, 700, hangulOnly, () => filesOf(font, 700)) : null]);
  return { family: quote(alias), limited: hangulOnly };
}

const listeners = new Set();
const announce = () => { for (const listener of listeners) listener(); };
if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', announce);
/** Be told when letters may have changed their size. Returns the way to stop. */
export function onFontsChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let turn = 0;
/** Put the chosen fonts into the page's CSS variables. Resolves to false if one of them could not be fetched. */
export async function applyFonts() {
  const mine = ++turn;
  let complete = true;
  const get = (role, options) => familyOf(readSetting(FONT_SETTINGS[role], 'default'), options).catch(() => { complete = false; return null; });
  const [latin, hangul, visual] = await Promise.all([get('latin'), get('hangul', { hangulOnly: true }), get('visual')]);
  if (mine !== turn) return complete;
  const set = (name, families, last) => {
    const list = families.filter(Boolean);
    if (list.length) document.documentElement.style.setProperty(name, [...list, last].join(', ')); else document.documentElement.style.removeProperty(name);
  };
  // A Hangul font that is limited to Hangul goes first, since the Latin one may have Hangul of its own.
  if (hangul && hangul.limited) set('--editor-font', [hangul.family, latin && latin.family], 'var(--mono)');
  else if (hangul) set('--editor-font', [latin ? latin.family : 'var(--mono-latin)', hangul.family], 'var(--mono)');
  else set('--editor-font', [latin && latin.family], 'var(--mono)');
  set('--visual-font', [visual && visual.family], 'var(--serif)');
  announce();
  return complete;
}

// ------------------------------------------------------------ for the dialog

const localName = (family) => (getLanguage() === 'ko' && KOREAN_NAMES[family]) || family;
/** The name to show for a choice, or null for the default. */
export function fontName(id) {
  if (!id || id === 'default') return null;
  if (id.startsWith('local:')) return localName(id.slice(6));
  const font = byId.get(id);
  return font ? (getLanguage() === 'ko' && font.ko) || font.name : null;
}

/** @typedef {{id: string, name: string, search: string, fixed: boolean, download: boolean}} FontRow */
const rowOf = (font, installed) => ({ id: font.id, name: fontName(font.id), search: `${font.name} ${font.ko || ''}`.toLowerCase(), fixed: font.kind === 'mono', download: !installed && !font.stack });
const localRow = (family) => ({ id: `local:${family}`, name: localName(family), search: `${family} ${KOREAN_NAMES[family] || ''}`.toLowerCase(), fixed: isFixedWidth(family), download: false });

const catalogueRow = async (id) => {
  if (id.startsWith('local:')) return await installedAs(id.slice(6)) ? localRow(id.slice(6)) : null;
  const font = byId.get(id);
  const here = font.stack ? true : !!(await own(font.installed || [font.name]));
  return here || font.web || font.files ? rowOf(font, here) : null;
};

/**
 * The fonts a role can choose from, by where they come from. @returns {Promise<{recommended: FontRow[], installed: FontRow[], free: FontRow[]}>}
 * @param {'latin'|'hangul'|'visual'} role
 */
export async function fontChoices(role) {
  const wanted = (font) => role !== 'hangul' || font.hangul;
  const names = allInstalled || (await Promise.all([...new Set(COMMON)].map(async (name) => (await installedAs(name) ? name : null)))).filter(Boolean);
  const families = names.filter((family) => (role === 'hangul' ? hasHangul(family) : family in KOREAN_NAMES || writes(family, 'Rag')));
  const collator = new Intl.Collator(getLanguage());
  return {
    recommended: (await Promise.all(RECOMMENDED[role].map(catalogueRow))).filter(Boolean),
    installed: families.map(localRow).sort((a, b) => collator.compare(a.name, b.name)),
    free: (await Promise.all(CATALOGUE.filter((font) => (font.web || font.files) && wanted(font)).map((font) => catalogueRow(font.id)))),
  };
}
