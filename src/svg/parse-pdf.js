// Reads stroked vector lines from page 1 of a PDF (or a PDF-compatible .ai file) with pdf.js,
// and converts them to a clean dieline SVG (stroke colours kept, so cut/crease mapping works).
// Fills, text and images are ignored: only stroked paths become lines.

import { pictureToDielineSVG } from './trace-picture.js';
import { artworkColours, findBag, bagToSVG } from './paper-bag.js';

let pdfjsPromise = null;
export async function loadPdfjs() {
  // Loaded only when a PDF is opened. Running the worker on the main thread keeps
  // everything inside one HTML file (no separate worker file to host).
  if (!pdfjsPromise) pdfjsPromise = (async () => {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs')]);
    globalThis.pdfjsWorker = worker;
    return pdfjs;
  })();
  return pdfjsPromise;
}

// m2 applied first, then m1 (PDF matrices [a b c d e f])
const mul = (m1, m2) => [
  m1[0] * m2[0] + m1[2] * m2[1], m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3], m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4], m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function toRGB(args) {
  const a = args && args[0];
  if (typeof a === 'string') { const h = a.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
  const v = Array.from(args || [0, 0, 0]).slice(0, 3).map(Number);
  return v.every(x => x <= 1) && v.some(x => x > 0 && x < 1) ? v.map(x => Math.round(x * 255)) : v.map(x => Math.round(x));
}

/**
 * Walk a pdf.js operator list. Returns stroked polylines in page coordinates (points, y down)
 * as [{ rgb, dashed, polys: [[[x, y], ...]] }].
 */
export function strokesFromOperatorList(OPS, ol, viewTransform, isGuideLayer = () => false, { fills = false } = {}) {
  const out = [];
  const mc = []; // marked-content stack: true = inside a guide layer (bleed, safe, dimensions, labels)
  const hidden = () => mc.includes(true);
  let st = { ctm: [1, 0, 0, 1, 0, 0], rgb: [0, 0, 0], fill: [0, 0, 0], dashed: false };
  const stack = [];
  let subs = [], sub = null, cur = [0, 0], start = [0, 0];
  const pt = (x, y) => apply(viewTransform, ...apply(st.ctm, x, y));
  const cubic = (p0, p1, p2, p3, n = 16) => {
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      sub.push(pt(u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
                  u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]));
    }
  };
  const ensure = () => { if (!sub) { sub = [pt(...cur)]; subs.push(sub); } };

  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], args = ol.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push({ ...st }); break;
      case OPS.restore: if (stack.length) st = stack.pop(); break;
      case OPS.transform: st = { ...st, ctm: mul(st.ctm, args) }; break;
      case OPS.paintFormXObjectBegin: stack.push({ ...st }); if (args[0]) st = { ...st, ctm: mul(st.ctm, args[0]) }; break;
      case OPS.paintFormXObjectEnd: if (stack.length) st = stack.pop(); break;
      case OPS.setStrokeRGBColor: st = { ...st, rgb: toRGB(args) }; break;
      case OPS.setFillRGBColor: st = { ...st, fill: toRGB(args) }; break;
      case OPS.setFillGray: { const g = Math.round(Number(args[0]) * (Number(args[0]) <= 1 ? 255 : 1)); st = { ...st, fill: [g, g, g] }; break; }
      case OPS.setStrokeGray: { const g = Math.round(Number(args[0]) * (Number(args[0]) <= 1 ? 255 : 1)); st = { ...st, rgb: [g, g, g] }; break; }
      case OPS.setDash: st = { ...st, dashed: !!(args[0] && args[0].length && args[0].some(v => v > 0)) }; break;
      case OPS.setGState:
        for (const [k, v] of args[0] || []) if (k === 'D' && v) st = { ...st, dashed: !!(v[0] && v[0].length) };
        break;
      case OPS.constructPath: {
        const [ops, c] = args; let j = 0;
        for (const op of ops) {
          if (op === OPS.moveTo) { cur = [c[j], c[j + 1]]; start = cur.slice(); j += 2; sub = [pt(...cur)]; subs.push(sub); }
          else if (op === OPS.lineTo) { ensure(); cur = [c[j], c[j + 1]]; j += 2; sub.push(pt(...cur)); }
          else if (op === OPS.curveTo) { ensure(); const p1 = [c[j], c[j + 1]], p2 = [c[j + 2], c[j + 3]], p3 = [c[j + 4], c[j + 5]]; j += 6; cubic(cur, p1, p2, p3); cur = p3; }
          else if (op === OPS.curveTo2) { ensure(); const p2 = [c[j], c[j + 1]], p3 = [c[j + 2], c[j + 3]]; j += 4; cubic(cur, cur, p2, p3); cur = p3; }
          else if (op === OPS.curveTo3) { ensure(); const p1 = [c[j], c[j + 1]], p3 = [c[j + 2], c[j + 3]]; j += 4; cubic(cur, p1, p3, p3); cur = p3; }
          else if (op === OPS.closePath) { if (sub) { sub.push(pt(...start)); } cur = start.slice(); sub = null; }
          else if (op === OPS.rectangle) {
            const [x, y, w, h] = [c[j], c[j + 1], c[j + 2], c[j + 3]]; j += 4;
            subs.push([pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h), pt(x, y)]);
            cur = [x, y]; start = cur.slice(); sub = null;
          }
        }
        break;
      }
      case OPS.beginMarkedContent: mc.push(false); break;
      case OPS.beginMarkedContentProps: mc.push(args && args[0] === 'OC' && args[1] && isGuideLayer(args[1].id)); break;
      case OPS.endMarkedContent: mc.pop(); break;
      case OPS.stroke: case OPS.closeStroke:
      case OPS.fillStroke: case OPS.eoFillStroke: case OPS.closeFillStroke: case OPS.closeEOFillStroke: {
        if (hidden()) { subs = []; sub = null; break; }
        const closing = fn === OPS.closeStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke;
        if (fills && fn !== OPS.stroke && fn !== OPS.closeStroke) {
          const fp = subs.filter(p => p.length > 2);
          if (fp.length) out.push({ kind: 'fill', rgb: st.fill, evenodd: fn === OPS.eoFillStroke || fn === OPS.closeEOFillStroke, polys: fp.map(p => p.slice()) });
        }
        const polys = subs.filter(p => p.length > 1 || closing).map(p => (closing && p.length > 1 ? [...p, p[0]] : p)).filter(p => p.length > 1);
        if (polys.length) out.push({ rgb: st.rgb, dashed: st.dashed, polys });
        subs = []; sub = null;
        break;
      }
      case OPS.fill: case OPS.eoFill:
        if (fills && !hidden()) { const fp = subs.filter(p => p.length > 2); if (fp.length) out.push({ kind: 'fill', rgb: st.fill, evenodd: fn === OPS.eoFill, polys: fp }); }
        subs = []; sub = null;
        break;
      case OPS.endPath: subs = []; sub = null; break;
      case OPS.clip: case OPS.eoClip: break;
      default: break;
    }
  }
  return out;
}

/** Draw a page on a canvas. Lines in the `hide` colours (hex) are left out, so the dieline isn't printed on the box. */
async function renderPage(page, scale, hide = []) {
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const off = new Set(hide.map(h => h.toLowerCase())), stroke = ctx.stroke;
  ctx.stroke = function (...a) { if (!off.has(String(this.strokeStyle).toLowerCase())) stroke.apply(this, a); };
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  delete ctx.stroke;
  return canvas;
}

/** Bag lines + the page's own artwork laid out on the full bag sheet. */
async function assembleBag(page, bag, note) {
  const { svg, w, h, copies } = bagToSVG(bag, note), mm = 25.4 / 72;
  const k = 6144 / Math.max(w, h); // pixels per mm
  const src = await renderPage(page, k * mm, bag.colours.map(c => hex(c.split(',').map(Number))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const c of copies) {
    const cw = (c.x1 - c.x0) * k, ch = (c.y1 - c.y0) * k;
    ctx.drawImage(src, c.x0 * k, c.y0 * k, cw, ch, (c.x0 + c.dx) * k, (c.y0 + c.dy) * k, cw, ch);
  }
  return { svg, canvas, size: bag.size.map(v => Math.round(v)), kind: 'bag', half: bag.half };
}

/** Render a page and trace the carton in it. Returns { svg, canvas, size } or null. */
async function tracePage(page, note) {
  if (typeof document === 'undefined') return null; // tests
  const base = page.getViewport({ scale: 1 });
  const canvas = await renderPage(page, 4096 / Math.max(base.width, base.height));
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), mm = 25.4 / 72;
  const r = pictureToDielineSVG(data, canvas.width, canvas.height, base.width * mm, base.height * mm, note);
  return r && { ...r, canvas };
}

const hex = c => '#' + c.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();

/** Convert stroke items (points, y down) to an SVG string in mm. */
export function strokesToSVG(strokes, w, h, note = '') {
  const f = v => Math.round(v * 1000) / 1000;
  const mm = 25.4 / 72;
  const lines = strokes.flatMap(s => s.polys.map(p =>
    `<polyline fill="none" stroke="${hex(s.rgb)}" stroke-width="0.5"${s.dashed ? ' stroke-dasharray="3 2"' : ''} points="${p.map(q => `${f(q[0])},${f(q[1])}`).join(' ')}"/>`));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * mm)}mm" height="${f(h * mm)}mm" viewBox="0 0 ${f(w)} ${f(h)}">`,
    note ? `<!-- ${note.replace(/--/g, '-')} -->` : '',
    ...lines, '</svg>',
  ].join('\n');
}

/**
 * PDF / AI file bytes -> { svg, strokes, pages, page, traced?, artwork? }.
 * assemble (3D Fold): build a whole paper bag when the page is one, and return the page's artwork
 * when printed patterns were separated from the dieline.
 */
export async function pdfToDielineSVG(bytes, name = 'file.pdf', { assemble = false } = {}) {
  const pdfjs = await loadPdfjs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  } catch (e) {
    throw new Error(`${name} couldn't be read as a PDF. If it's an Illustrator file, save it with "Create PDF Compatible File" on, or export as PDF or SVG.`);
  }
  let cfg = null; try { cfg = await doc.getOptionalContentConfig(); } catch { /* no layers */ }
  const isGuide = id => { try { return /bleed|safe|dimension|label|guide|artwork|text/i.test(cfg?.getGroup(id)?.name || ''); } catch { return false; } };
  const O = pdfjs.OPS, found = { shapes: 0, images: 0, text: 0 };
  let skipped = null; // lines that exist only on layers named artwork, guide, text...
  for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const ol = await page.getOperatorList();
    const result = strokes => ({ svg: strokesToSVG(strokes, vp.width, vp.height, `Converted from ${name} (page ${n} of ${doc.numPages}) by Fold Lab`), strokes, pages: doc.numPages, page: n });
    const strokes = strokesFromOperatorList(O, ol, vp.transform, isGuide);
    if (strokes.length && assemble && typeof document !== 'undefined') {
      const bag = findBag(strokes);
      if (bag) { const t = await assembleBag(page, bag, `Paper bag built from ${name} (page ${n}) by Fold Lab. For 3D preview.`); return { ...result(strokes), svg: t.svg, traced: t }; }
      const art = artworkColours(strokes);
      if (art.size) {
        const used = [...new Set(strokes.map(s => s.rgb.join(',')))].filter(c => !art.has(c)), hx = c => hex(c.split(',').map(Number));
        const canvas = await renderPage(page, 4096 / Math.max(vp.width, vp.height), used.map(hx));
        return { ...result(strokes), artwork: { canvas, colours: [...art].map(hx) } };
      }
    }
    if (strokes.length) return result(strokes);
    const all = strokesFromOperatorList(O, ol, vp.transform);
    if (all.length && !skipped) skipped = result(all);
    for (const fn of ol.fnArray) {
      if (fn === O.fill || fn === O.eoFill) found.shapes++;
      else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject) found.images++;
      else if (fn === O.showText) found.text++;
    }
  }
  if (skipped) return skipped;
  for (let n = 1; n <= Math.min(doc.numPages, 5); n++) { // picture only: trace the box shape
    const t = await tracePage(await doc.getPage(n), `Traced from the picture in ${name} (page ${n}) by Fold Lab. For 3D preview only, not for making a die.`);
    if (t) return { svg: t.svg, strokes: [], pages: doc.numPages, page: n, traced: { canvas: t.canvas, size: t.size } };
  }
  throw new Error(`No cut or crease lines in ${name}. It contains ${found.shapes} filled shapes, ${found.images} images and ${found.text} text items, but no outlines, and no flat four-panel box on a white page was recognised. If this is the printed design, load its dieline here and add the design as PNG/JPG under Artwork.`);
}
