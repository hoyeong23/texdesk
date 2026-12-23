// From a point in the PDF back to a line of the source ("inverse search"), and from a line to its place in the PDF
// ("forward search"), using the SyncTeX data TeX writes alongside the PDF. Only what that needs is kept: per page, the horizontal boxes and the points inside them.

const SP_PER_BP = 65781.76; // TeX's scaled points in one PDF point

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * @param {Uint8Array|string} data  the .synctex file, gzipped or not
 * @returns {Promise<{inputs: Map<number, string>, pages: Map<number, {boxes: object[]}>}>}
 */
export async function parseSynctex(data) {
  let text = data;
  if (typeof data !== 'string') {
    const bytes = data[0] === 0x1f && data[1] === 0x8b ? await gunzip(data) : data;
    text = new TextDecoder('utf-8').decode(bytes);
  }
  const inputs = new Map();
  const pages = new Map();
  let unit = 1;
  let magnification = 1000;
  let xOffset = 0;
  let yOffset = 0;
  let page = null;
  const stack = []; // open horizontal boxes (null for an open vertical box)
  let scale = 1 / SP_PER_BP;
  const X = (value) => (Number(value) * unit + xOffset) * scale;
  const Y = (value) => (Number(value) * unit + yOffset) * scale;
  const S = (value) => Number(value) * unit * scale;

  let start = 0;
  const length = text.length;
  while (start < length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = length;
    const kind = text[start];
    if (kind === '(' || kind === 'h') {
      // (tag,line[,column]:h,v:W,H,D  — a horizontal box; "h" is one with nothing recorded inside
      const m = /^.(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/.exec(text.slice(start, end));
      let box = null;
      if (m && page) {
        const left = X(m[3]);
        const width = S(m[5]);
        box = {
          tag: Number(m[1]), line: Number(m[2]), left: Math.min(left, left + width), right: Math.max(left, left + width),
          top: Y(m[4]) - S(m[6]), bottom: Y(m[4]) + S(m[7]), points: [],
        };
        page.boxes.push(box);
      }
      if (kind === '(') stack.push(box);
    } else if (kind === ')' || kind === ']') {
      stack.pop();
    } else if (kind === '[') {
      stack.push(null);
    } else if (kind === 'x' || kind === 'k' || kind === 'g' || kind === '$' || kind === 'v') {
      // x/k/g/$ tag,line[,column]:h,v[:W]  — a place inside the current box that TeX can tie to a source line
      let box = null;
      for (let i = stack.length - 1; i >= 0 && !box; i--) box = stack[i];
      if (box) {
        const m = /^.(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)/.exec(text.slice(start, Math.min(end, start + 80)));
        if (m) box.points.push({ tag: Number(m[1]), line: Number(m[2]), x: X(m[3]) });
      }
    } else if (kind === '{') {
      page = { boxes: [] };
      pages.set(Number(text.slice(start + 1, end)), page);
      stack.length = 0;
    } else if (kind === '}') {
      page = null;
    } else if (!page) {
      const line = text.slice(start, end);
      if (line.startsWith('Input:')) {
        const colon = line.indexOf(':', 6);
        inputs.set(Number(line.slice(6, colon)), line.slice(colon + 1));
      } else if (line.startsWith('Unit:')) {
        unit = Number(line.slice(5)) || 1;
      } else if (line.startsWith('Magnification:')) {
        magnification = Number(line.slice(14)) || 1000;
        scale = (magnification / 1000) / SP_PER_BP;
      } else if (line.startsWith('X Offset:')) {
        xOffset = Number(line.slice(9)) || 0;
      } else if (line.startsWith('Y Offset:')) {
        yOffset = Number(line.slice(9)) || 0;
      }
    }
    start = end + 1;
  }
  return { inputs, pages };
}

/**
 * The source position for a point on a page.
 * @param {{inputs: Map<number, string>, pages: Map<number, {boxes: object[]}>}} data
 * @param {number} pageNumber  1-based
 * @param {number} x  PDF points from the left edge
 * @param {number} y  PDF points from the top edge
 * @returns {{input: string, line: number}|null}
 */
export function sourceAt(data, pageNumber, x, y) {
  const page = data.pages.get(pageNumber);
  if (!page || !page.boxes.length) return null;
  // The smallest box around the point; failing that, the nearest box (clicks in margins and between lines).
  let best = null;
  let bestScore = Infinity;
  for (const box of page.boxes) {
    const dx = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
    const dy = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
    const area = Math.max(1, (box.right - box.left) * (box.bottom - box.top));
    // Inside: prefer the smaller box. Outside: distance dominates (vertical distance counts more, as for reading order).
    const score = dx === 0 && dy === 0 ? area / 1e9 : 1 + dx + dy * 3 + (box.points.length ? 0 : 0.5);
    if (score < bestScore && (box.points.length || box.line > 0)) { best = box; bestScore = score; }
  }
  if (!best || bestScore > 1 + 150) return null;
  let tag = best.tag;
  let line = best.line;
  let nearest = Infinity;
  for (const point of best.points) {
    // The text of a word lies to the right of the place recorded before it.
    const distance = point.x <= x ? x - point.x : (point.x - x) * 1.5 + 2;
    if (distance < nearest && point.line > 0) { nearest = distance; tag = point.tag; line = point.line; }
  }
  const input = data.inputs.get(tag);
  return input && line > 0 ? { input, line } : null;
}

/**
 * Where in the PDF a line of the source came out. A line that printed nothing itself (a comment, \begin{...}) is
 * answered with the next one that did.
 * @param {{inputs: Map<number, string>, pages: Map<number, {boxes: object[]}>}} data
 * @param {number[]} tags  the numbers under which the file occurs in `data.inputs`
 * @param {number} line
 * @returns {{page: number, rects: {left: number, right: number, top: number, bottom: number}[]}|null}
 */
export function placeOf(data, tags, line) {
  const wanted = new Set(tags);
  let target = null; // the line to look for: this one, else the nearest after it, else the nearest before it
  const consider = (candidate) => {
    if (candidate <= 0) return;
    if (target == null || candidate === line) { target = candidate; return; }
    if (target === line) return;
    if (candidate > line ? target < line || candidate < target : target < line && candidate > target) target = candidate;
  };
  for (const page of data.pages.values()) {
    for (const box of page.boxes) for (const point of box.points) if (wanted.has(point.tag)) consider(point.line);
  }
  if (target == null) return null;

  let best = null;
  for (const [number, page] of data.pages) {
    const rects = [];
    for (const box of page.boxes) {
      const points = box.points.filter((point) => wanted.has(point.tag) && point.line === target);
      if (!points.length || box.bottom - box.top > 400) continue;
      // Part of a printed line, when the rest of it came from other source lines.
      const whole = points.length === box.points.length;
      const index = box.points.indexOf(points[points.length - 1]);
      const next = box.points.slice(index + 1).find((point) => point.line !== target);
      rects.push({
        left: whole ? box.left : Math.max(box.left, Math.min(...points.map((point) => point.x))),
        right: whole || !next ? box.right : Math.max(next.x, ...points.map((point) => point.x)),
        top: box.top, bottom: Math.max(box.bottom, box.top + 6), weight: points.length,
      });
    }
    // Page headers are stamped with whatever line TeX had reached: the page where most of the line is, wins.
    const weight = rects.reduce((sum, rect) => sum + rect.weight, 0);
    if (rects.length && (!best || weight > best.weight)) best = { page: number, rects, weight };
  }
  return best && { page: best.page, rects: best.rects.filter((rect) => rect.right > rect.left) };
}

/** The project file a SyncTeX input name refers to (TeX records it with the engine's own folder in front). */
export function matchInput(input, paths) {
  const clean = input.replace(/\\/g, '/').replace(/\/\.\//g, '/').replace(/^\.\//, '');
  let best = null;
  for (const path of paths) {
    if ((clean === path || clean.endsWith(`/${path}`)) && (!best || path.length > best.length)) best = path;
  }
  return best;
}
