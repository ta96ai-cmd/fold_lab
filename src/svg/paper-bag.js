// Recognises a flat paper bag among the stroked lines of a PDF and builds a foldable bag from it.
// Handles a full bag (glue flap + 4 panels) and a half bag (glue flap + front + side): two half
// sheets are glued together in production, so the half is repeated to make the whole bag.
import { buildModel } from '../engine/fold-engine.js';

const MM = 25.4 / 72;
const key = rgb => rgb.join(',');

/** Stroke colours that are printed artwork, not dieline: lots of small closed shapes (patterns, icons). */
export function artworkColours(strokes) {
  const groups = new Map();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of s.polys) for (const [x, y] of p) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    const k = key(s.rgb); if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ size: Math.max(b[2] - b[0], b[3] - b[1]), shape: s.polys.some(p => p.length > 3) });
  }
  const small = Math.max(x1 - x0, y1 - y0) * 0.15, out = new Set();
  for (const [k, g] of groups) if (g.length >= 40 && g.filter(e => e.shape && e.size < small).length > g.length * 0.8) out.add(k);
  return groups.size > out.size ? out : new Set(); // never drop everything
}

const cluster = (vals, tol) => {
  const out = [];
  for (const v of [...vals].sort((a, b) => a - b)) { const g = out[out.length - 1]; if (g && v - g[g.length - 1] < tol) g.push(v); else out.push([v]); }
  return out.map(g => g[g.length >> 1]);
};

/** strokes in points (y down) -> bag layout in mm, or null. */
export function findBag(strokes) {
  const skip = artworkColours(strokes), byColour = new Map();
  for (const s of strokes) { const k = key(s.rgb); if (!skip.has(k)) byColour.set(k, [...(byColour.get(k) || []), s]); }
  const sets = [...byColour.entries()].map(([k, list]) => ({ colours: [k], list }));
  if (sets.length > 1) sets.push({ colours: sets.map(s => s.colours[0]), list: sets.flatMap(s => s.list) });
  for (const { colours, list } of sets) {
    const segs = [];
    for (const s of list) for (const p of s.polys) for (let i = 1; i < p.length; i++) segs.push({ a: { x: p[i - 1][0] * MM, y: -p[i - 1][1] * MM }, b: { x: p[i][0] * MM, y: -p[i][1] * MM }, type: 'cut' });
    if (segs.length < 8 || segs.length > 6000) continue;
    let m; try { m = buildModel(segs, { autoFolds: true }); } catch { continue; }
    const bag = layout(m.faces);
    if (bag) return { ...bag, colours };
  }
  return null;
}

function layout(all) {
  const faces = all.map(f => {
    const xs = f.poly.map(p => p.x), ys = f.poly.map(p => -p.y);
    const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), poly: f.poly.map(p => [p.x, -p.y]) };
    b.w = b.x1 - b.x0; b.h = b.y1 - b.y0; b.rect = Math.abs(f.area) > b.w * b.h * 0.98;
    return b;
  }).filter(f => f.w > 8 && f.h > 8);
  const tol = 1.5, near = (a, b) => Math.abs(a - b) < tol;
  const rects = faces.filter(f => f.rect);
  if (rects.length < 6) return null;
  const ys = cluster(rects.flatMap(f => [f.y0, f.y1]), tol);
  const cell = (x0, x1, y0, y1) => rects.some(f => near(f.x0, x0) && near(f.x1, x1) && near(f.y0, y0) && near(f.y1, y1));

  // top row (the turn-in) fixes the columns
  const T = ys[0], Y = ys[1];
  const row = rects.filter(f => near(f.y0, T) && near(f.y1, Y)).sort((a, b) => a.x0 - b.x0);
  for (let i = 1; i < row.length; i++) if (!near(row[i].x0, row[i - 1].x1)) return null;
  const xs = row.length ? [row[0].x0, ...row.map(f => f.x1)] : [];
  if (row.length !== 3 && row.length !== 5) return null;
  const w = row.map(f => f.w), left = w[0] < w[w.length - 1], glue = left ? w[0] : w[w.length - 1];
  const px = left ? xs.slice(1) : xs.slice(0, -1), pw = left ? w.slice(1) : w.slice(0, -1);
  if (glue > 60 || glue > Math.min(...pw) * 0.45) return null;
  if (pw.length === 4 && (Math.abs(pw[0] - pw[2]) > 3 || Math.abs(pw[1] - pw[3]) > 3)) return null;

  // full-width body rows below it, then one row of bottom flaps
  let B = Y;
  for (let i = 2; i < ys.length; i++) { if (pw.every((_, c) => cell(px[c], px[c + 1], B, ys[i]))) B = ys[i]; else break; }
  // a rectangular bottom row looks like one more body row: the flaps are the last one
  let flaps = pw.map((_, c) => faces.find(f => near(f.y0, B) && f.x0 > px[c] - tol && f.x1 < px[c + 1] + tol && f.w > pw[c] * 0.6));
  if (flaps.some(f => !f)) {
    const prev = ys[ys.indexOf(B) - 1];
    if (!(prev > Y + tol)) return null;
    flaps = pw.map((_, c) => rects.find(f => near(f.y0, prev) && near(f.y1, B) && near(f.x0, px[c])));
    B = prev;
  }
  const side = Math.min(pw[0], pw[1]), body = B - Y, turn = Y - T, deep = Math.max(...flaps.map(f => (f ? f.h : 0)));
  if (flaps.some(f => !f) || turn > body * 0.4 || turn > 100 || deep < side * 0.4 || deep > side * 1.05) return null;
  return { T, Y, B, px, pw, xs, left, glue, half: pw.length === 2, flaps, bottom: B + deep, size: [pw[0], pw[1], body] };
}

/**
 * Bag layout -> { svg, w, h, copies } in mm. `copies` says how to lay the page's artwork on the new
 * sheet: page area [x0, x1] x [y0, y1] is drawn at (dx, dy).
 */
export function bagToSVG(bag, note = '') {
  const { T, Y, B, px, pw, xs, left, half, flaps, bottom } = bag, M = 5;
  const first = px[0], last = px[px.length - 1], P = last - first;
  const ox = M - xs[0], oy = M - T, n = half ? 4 : pw.length;
  const X = i => px[i % pw.length] + Math.floor(i / pw.length) * P + ox, end = X(n - 1) + pw[(n - 1) % pw.length];
  const w = (half ? P : 0) + xs[xs.length - 1] - xs[0] + 2 * M, h = bottom - T + 2 * M;
  const f = v => Math.round(v * 100) / 100, cuts = [], creases = [];
  const cut = (...p) => cuts.push(`<polyline fill="none" stroke="#FF00FF" stroke-width="0.5" points="${p.map(q => `${f(q[0])},${f(q[1])}`).join(' ')}"/>`);
  const crease = (x1, y1, x2, y2, fold, hinge) => creases.push(`<line fill="none" stroke="#00FFFF" stroke-width="0.5" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" data-fold="${fold}"${hinge ? ` data-hinge="${hinge}"` : ''}/>`);
  const t = T + oy, y = Y + oy, b = B + oy, wide = pw[0] >= pw[1] ? 0 : 1;
  for (let i = 0; i < n; i++) {
    const c = i % pw.length, x0 = X(i), x1 = x0 + pw[c], fl = flaps[c];
    cut([x0, y], [x0, t], [x1, t], [x1, y]);          // turn-in, folded down inside the bag
    crease(x0, y, x1, y, 178, 'hem');
    if (i) crease(x0, y, x0, b, 90);
    crease(x0, b, x1, b, c % 2 === wide ? (i < 2 ? 90 : 91) : 92);
    const dx = x0 - px[c], pts = fl.poly.map(([a, q]) => [a + dx, q + oy]); // bottom flap, its own shape
    pts.forEach((p, k) => { const q = pts[(k + 1) % pts.length]; if (Math.abs(p[1] - b) > 1.5 || Math.abs(q[1] - b) > 1.5) cut(p, q); });
  }
  const gx = left ? X(0) : end, go = left ? gx - bag.glue : gx + bag.glue; // glue flap (its turn-in is trimmed off)
  crease(gx, y, gx, b, 90); cut([gx, y], [go, y], [go, b], [gx, b]);
  const free = left ? end : X(0); cut([free, y], [free, b]);
  const front = X(wide) + pw[wide] / 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}mm" height="${f(h)}mm" viewBox="0 0 ${f(w)} ${f(h)}" data-rea-root="${f(front)} ${f((y + b) / 2)}">`,
    note ? `<!-- ${note.replace(/--/g, '-')} -->` : '', ...cuts, ...creases, '</svg>',
  ].join('\n');
  const L = xs[0], R = xs[xs.length - 1];
  const copies = half ? [{ x0: L, x1: left ? R : last, dx: ox }, { x0: left ? first : L, x1: R, dx: ox + P }] : [{ x0: L, x1: R, dx: ox }];
  return { svg, w, h, copies: copies.map(c => ({ ...c, y0: T, y1: bottom, dy: oy })) };
}
