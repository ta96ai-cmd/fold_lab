// Corel tab output: EPS (PostScript, opens in CorelDRAW X7 / Illustrator) and HP-GL / PLT for
// sample-cutting tables and plotters (Kongsberg, Zünd, Graphtec, Summa… accept .plt).
// Approach follows VectorCraft's vectorcraft-eps, vectorcraft-cad (HP-GL/2) and vectorcraft-cut crates
// (MIT OR Apache-2.0, © the VectorCraft / ArtCraft authors). Fresh JavaScript implementation.
import { LINE_TYPES, segCount, segAt, flatten, isPath, isDim, isText, dimGeom, bboxOf, segPolys } from './core.js';

const PT = 72 / 25.4;
const f2 = v => (Math.round(v * 1000) / 1000).toString();
const hexRGB = hex => { const n = parseInt((hex || '#000000').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => v / 255); };
const rgbToCmyk = ([r, g, b]) => { const k = 1 - Math.max(r, g, b); if (k >= 1) return [0, 0, 0, 1]; return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k]; };
// spot colour names die-makers and RIPs expect
export const SPOT_NAMES = { cut: 'CutContour', crease: 'Crease', perf: 'Perforation', bleed: 'Bleed' };
const psStr = t => '(' + String(t).replace(/[\\()]/g, m => '\\' + m).replace(/[^\x20-\x7e]/g, '?') + ')';

/**
 * EPS (PostScript Level 2). Curves stay curves, mm-exact page, each line type as a named spot colour
 * (CutContour / Crease / Perforation / Bleed) so it separates on a RIP and imports as a spot colour in CorelDRAW.
 */
export function buildEPS(shapes, { page, title = 'Fold Lab dieline', spot = true } = {}) {
  const b = page ? { x: 0, y: 0, w: page.w, h: page.h } : (bboxOf(shapes) || { x: 0, y: 0, w: 10, h: 10 });
  const W = b.w * PT, H = b.h * PT;
  const X = x => f2((x - b.x) * PT), Y = y => f2((b.y + b.h - y) * PT);
  const used = [...new Set(shapes.filter(s => isPath(s)).map(s => s.line || 'cut'))];
  const spots = used.map(t => ({ t, name: SPOT_NAMES[t] || t, cmyk: rgbToCmyk(hexRGB(LINE_TYPES[t]?.color || '#000000')) }));
  const L = [];
  L.push('%!PS-Adobe-3.0 EPSF-3.0');
  L.push(`%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`);
  L.push(`%%HiResBoundingBox: 0 0 ${f2(W)} ${f2(H)}`);
  L.push(`%%Title: ${title.replace(/[\r\n]/g, ' ')}`);
  L.push('%%Creator: Fold Lab (Corel tab)');
  L.push(`%%CreationDate: ${new Date().toISOString()}`);
  L.push('%%LanguageLevel: 2');
  if (spot && spots.length) {
    L.push('%%DocumentCustomColors: ' + spots.map(s => psStr(s.name)).join(' '));
    spots.forEach((s, i) => L.push(`%${i ? '%+' : '%CMYKCustomColor:'} ${s.cmyk.map(f2).join(' ')} ${psStr(s.name)}`));
  }
  L.push('%%DocumentNeededResources: font Helvetica');
  L.push('%%EndComments', '%%BeginProlog');
  L.push('/FL 20 dict def FL begin /m /moveto load def /l /lineto load def /c /curveto load def /h /closepath load def end');
  if (spot) {
    for (const s of spots) {
      const [C, M, Yc, K] = s.cmyk.map(f2);
      L.push(`/FL_${s.t} [/Separation ${psStr(s.name)} /DeviceCMYK { dup ${C} mul exch dup ${M} mul exch dup ${Yc} mul exch ${K} mul }] def`);
    }
  }
  L.push('%%EndProlog', '%%BeginSetup', '%%EndSetup', '%%Page: 1 1', 'save FL begin', '1 setlinejoin 1 setlinecap');
  const pathOps = s => {
    const o = [];
    if (!s.pts.length) return o;
    o.push(`${X(s.pts[0].x)} ${Y(s.pts[0].y)} m`);
    for (let i = 0; i < segCount(s); i++) {
      const g = segAt(s, i);
      if (g.curve) o.push(`${X(g.c1.x)} ${Y(g.c1.y)} ${X(g.c2.x)} ${Y(g.c2.y)} ${X(g.b.x)} ${Y(g.b.y)} c`);
      else if (!(s.closed && i === segCount(s) - 1)) o.push(`${X(g.b.x)} ${Y(g.b.y)} l`);
    }
    if (s.closed) o.push('h');
    return o;
  };
  const setCol = (s, isFill) => {
    const t = s.line || 'cut';
    if (spot && !isFill && !s.color) { L.push(`FL_${t} setcolorspace 1 setcolor`); return; }
    const [C, M, Yc, K] = rgbToCmyk(hexRGB(isFill ? s.fill : (s.color || LINE_TYPES[t]?.color)));
    L.push(`${f2(C)} ${f2(M)} ${f2(Yc)} ${f2(K)} setcmykcolor`);
  };
  for (const s of shapes) {
    if (isText(s)) {
      L.push('gsave', `${X(s.x)} ${Y(s.y)} translate ${f2(-(s.angle || 0))} rotate`);
      const [C, M, Yc, K] = rgbToCmyk(hexRGB(s.fill || '#000000'));
      L.push(`${f2(C)} ${f2(M)} ${f2(Yc)} ${f2(K)} setcmykcolor /Helvetica findfont ${f2(s.size * PT)} scalefont setfont 0 0 moveto ${psStr(s.text)} show grestore`);
      continue;
    }
    if (isDim(s)) {
      L.push('gsave 0 0 0 0.5 setcmykcolor 0.4 setlinewidth newpath');
      for (const pl of segPolys(s)) L.push(`${X(pl[0].x)} ${Y(pl[0].y)} m ` + pl.slice(1).map(q => `${X(q.x)} ${Y(q.y)} l`).join(' '));
      const g = dimGeom(s);
      L.push(`stroke ${X(g.mid.x)} ${Y(g.mid.y - 1)} translate ${f2(-(g.ang || 0))} rotate /Helvetica findfont ${f2(3 * PT)} scalefont setfont 0 0 moveto (${g.len.toFixed(1)} mm) show grestore`);
      continue;
    }
    if (!isPath(s) || s.pts.length < 2) continue;
    const lt = LINE_TYPES[s.line] || LINE_TYPES.cut;
    if (s.fill && s.closed) { L.push('gsave newpath', ...pathOps(s)); setCol(s, true); L.push('fill grestore'); }
    L.push('gsave newpath', ...pathOps(s));
    setCol(s, false);
    L.push(`${f2((s.pen || 0.25) * PT)} setlinewidth [${lt.dash ? lt.dash.map(d => f2(d * PT)).join(' ') : ''}] 0 setdash stroke grestore`);
  }
  L.push('end restore', 'showpage', '%%Trailer', '%%EOF');
  return L.join('\n') + '\n';
}

// ---------------- HP-GL / PLT ----------------
export const DEFAULT_PENS = { cut: 1, crease: 2, perf: 3, bleed: 0 }; // 0 = do not send

function polyArea(p) { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].x + p[i].x) * (p[j].y - p[i].y); return Math.abs(a / 2); }
function inside(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c; }
  return c;
}

/**
 * Plan a cutting job: which pen/tool each line uses, in which order, from where.
 * Order: tools in `toolOrder` (creases before cuts so the board stays put), holes/inner cuts before the
 * outline that contains them, and the nearest next line each time (less travel). Open lines may run backwards.
 */
export function planCut(shapes, { pens = DEFAULT_PENS, toolOrder = ['crease', 'perf', 'cut'], insideFirst = true, optimise = true } = {}) {
  const items = [];
  for (const s of shapes) {
    if (!isPath(s) || s.pts.length < 2) continue;
    const pen = pens[s.line || 'cut'];
    if (!pen) continue;
    let pts = flatten(s);
    if (s.closed) pts = [...pts, pts[0]];
    items.push({ s, pen, line: s.line || 'cut', pts, closed: !!s.closed, area: s.closed ? polyArea(pts) : 0 });
  }
  // depth: how many closed cut outlines contain this item (deeper = cut earlier)
  const closed = items.filter(i => i.closed);
  for (const it of items) it.depth = closed.filter(o => o !== it && o.area > it.area && inside(it.pts[0], o.pts)).length;
  const rank = t => { const k = toolOrder.indexOf(t); return k < 0 ? toolOrder.length : k; };
  const groups = new Map();
  for (const it of items) { const k = `${rank(it.line)}|${it.pen}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  const keys = [...groups.keys()].sort((a, b) => +a.split('|')[0] - +b.split('|')[0] || +a.split('|')[1] - +b.split('|')[1]);
  const out = [];
  let at = { x: 0, y: 0 }, travel = 0, cutLen = 0;
  for (const k of keys) {
    let pool = groups.get(k);
    const depths = insideFirst ? [...new Set(pool.map(i => i.depth))].sort((a, b) => b - a) : [null];
    for (const d of depths) {
      let left = pool.filter(i => d == null || i.depth === d);
      while (left.length) {
        let best = 0, bestD = Infinity, rev = false, startIdx = 0;
        if (optimise) {
          left.forEach((it, i) => {
            if (it.closed) { // a loop may start at any node
              it.pts.forEach((p, j) => { const dd = Math.hypot(p.x - at.x, p.y - at.y); if (dd < bestD) { bestD = dd; best = i; rev = false; startIdx = j; } });
            } else {
              const d0 = Math.hypot(it.pts[0].x - at.x, it.pts[0].y - at.y), d1 = Math.hypot(it.pts[it.pts.length - 1].x - at.x, it.pts[it.pts.length - 1].y - at.y);
              if (d0 < bestD) { bestD = d0; best = i; rev = false; startIdx = 0; }
              if (d1 < bestD) { bestD = d1; best = i; rev = true; startIdx = 0; }
            }
          });
        }
        const it = left.splice(best, 1)[0];
        let pts = it.pts;
        if (it.closed && startIdx) { const ring = pts.slice(0, -1); pts = [...ring.slice(startIdx), ...ring.slice(0, startIdx), ring[startIdx]]; }
        if (rev) pts = pts.slice().reverse();
        travel += Math.hypot(pts[0].x - at.x, pts[0].y - at.y);
        for (let i = 1; i < pts.length; i++) cutLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        out.push({ pen: it.pen, line: it.line, pts, id: it.s.id });
        at = pts[pts.length - 1];
      }
      pool = pool.filter(i => !(d == null || i.depth === d));
    }
  }
  travel += Math.hypot(at.x, at.y);
  return { jobs: out, travel, cutLen };
}

/** HP-GL file (.plt). 40 plotter units per mm, origin at the lower-left corner of the dieline. */
export function buildHPGL(shapes, opts = {}) {
  const { mirror = false, unitsPerMM = 40, ...plan } = opts;
  const b = bboxOf(shapes.filter(isPath)) || { x: 0, y: 0, w: 0, h: 0 };
  const { jobs, travel, cutLen } = planCut(shapes.map(s => s), plan);
  const X = x => Math.round((mirror ? b.x + b.w - x : x - b.x) * unitsPerMM), Y = y => Math.round((b.y + b.h - y) * unitsPerMM);
  const L = ['IN;', 'PA;'];
  let pen = 0;
  for (const j of jobs) {
    if (j.pen !== pen) { L.push(`SP${j.pen};`); pen = j.pen; }
    L.push(`PU${X(j.pts[0].x)},${Y(j.pts[0].y)};`);
    const pd = j.pts.slice(1).map(p => `${X(p.x)},${Y(p.y)}`);
    for (let i = 0; i < pd.length; i += 200) L.push(`PD${pd.slice(i, i + 200).join(',')};`);
  }
  L.push('PU;', 'SP0;');
  return { text: L.join('\n') + '\n', jobs: jobs.length, travel, cutLen, size: { w: b.w, h: b.h } };
}

/** read back an HP-GL file into open polylines per pen (used by tests and “Import PLT”) */
export function parseHPGL(text, unitsPerMM = 40) {
  const out = [];
  let pen = 1, cur = null, at = { x: 0, y: 0 }, down = false;
  const cmds = text.replace(/\s+/g, '').split(';').filter(Boolean);
  for (const c of cmds) {
    const op = c.slice(0, 2).toUpperCase(), nums = c.slice(2).split(',').filter(v => v !== '').map(Number);
    if (op === 'SP') { pen = nums[0] || 0; cur = null; continue; }
    if (op === 'PU' || op === 'PD') {
      down = op === 'PD';
      if (!down) cur = null;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const p = { x: nums[i] / unitsPerMM, y: -nums[i + 1] / unitsPerMM };
        if (down) { if (!cur) { cur = { pen, pts: [at] }; out.push(cur); } cur.pts.push(p); }
        at = p;
      }
      if (down && !cur && !nums.length) cur = null;
    }
  }
  return out;
}
