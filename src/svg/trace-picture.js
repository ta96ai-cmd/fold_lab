// Builds a dieline from a picture of a flat carton (for PDFs that contain only an image).
// The outside edge is traced from the picture. Creases are placed where the flaps and panels
// meet, so this is for 3D previews, not for making a die.
// Works on a four-panel carton laid out in one strip, on a white page.

/** 1 = carton, 0 = page background (white areas connected to the page edge). */
export function cartonMask(rgba, w, h, white = 243) {
  const m = new Uint8Array(w * h).fill(1), stack = [];
  const visit = i => {
    if (!m[i]) return;
    const p = i * 4;
    if (Math.min(rgba[p], rgba[p + 1], rgba[p + 2]) >= white) { m[i] = 0; stack.push(i); }
  };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  return largestPart(m, w, h);
}

function largestPart(m, w, h) {
  const label = new Int32Array(w * h); let best = 0, bestN = 0, n = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || label[s]) continue;
    const id = ++n, stack = [s]; let count = 0; label[s] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % w; count++;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < m.length && m[j] && !label[j]) { label[j] = id; stack.push(j); }
    }
    if (count > bestN) { bestN = count; best = id; }
  }
  return m.map((_, i) => (best && label[i] === best ? 1 : 0));
}

/** Outer edge of the mask as a closed list of pixel corners. */
function outline(m, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? m[y * w + x] : 0);
  const s = m.indexOf(1); if (s < 0) return [];
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // clockwise, carton on the right-hand side
  const right = [[0, 0], [-1, 0], [-1, -1], [0, -1]], left = [[0, -1], [0, 0], [-1, 0], [-1, -1]];
  const sx = s % w, sy = (s - sx) / w, pts = [];
  let x = sx, y = sy, d = 0;
  do {
    pts.push([x, y]);
    x += D[d][0]; y += D[d][1];
    if (!at(x + right[d][0], y + right[d][1])) d = (d + 1) % 4;
    else if (at(x + left[d][0], y + left[d][1])) d = (d + 3) % 4;
  } while ((x !== sx || y !== sy || d !== 0) && pts.length < 4 * w * h);
  return pts;
}

function simplify(p, tol) { // Douglas-Peucker on a closed ring
  let far = 0, fd = 0;
  p.forEach((q, i) => { const d = Math.hypot(q[0] - p[0][0], q[1] - p[0][1]); if (d > fd) { fd = d; far = i; } });
  const line = a => {
    const keep = new Uint8Array(a.length), stack = [[0, a.length - 1]]; keep[0] = keep[a.length - 1] = 1;
    while (stack.length) {
      const [i, j] = stack.pop(), dx = a[j][0] - a[i][0], dy = a[j][1] - a[i][1], L = Math.hypot(dx, dy) || 1;
      let k = -1, md = tol;
      for (let q = i + 1; q < j; q++) { const d = Math.abs((a[q][0] - a[i][0]) * dy - (a[q][1] - a[i][1]) * dx) / L; if (d > md) { md = d; k = q; } }
      if (k > 0) { keep[k] = 1; stack.push([i, k], [k, j]); }
    }
    return a.filter((_, i) => keep[i]);
  };
  return [...line(p.slice(0, far + 1)).slice(0, -1), ...line([...p.slice(far), p[0]]).slice(0, -1)];
}

/** Closest point to q on a closed ring. */
function nearest(ring, q) {
  let best = { d: Infinity, p: q };
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)), p = [a[0] + t * dx, a[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { d, p };
  });
  return best;
}

/** Longest run of carton on each row. */
function longestRuns(m, w, h) {
  return Array.from({ length: h }, (_, y) => {
    let best = 0, n = 0;
    for (let x = 0; x < w; x++) { n = m[y * w + x] ? n + 1 : 0; if (n > best) best = n; }
    return best;
  });
}

/** Four panels in one horizontal strip -> { ring, creases, root, size } in mm, or null. */
function solve(m, w, h, k) { // k = pixels per mm
  const runs = longestRuns(m, w, h), max = Math.max(...runs);
  let T = 0, B = 0; // body strip: the tallest band of rows that are nearly full width
  for (let y = 0, s = -1; y <= h; y++) {
    if (y < h && runs[y] > max * 0.88) { if (s < 0) s = y; }
    else if (s >= 0) { if (y - s > B - T) { T = s; B = y; } s = -1; }
  }
  T /= k; B /= k;
  if (B - T < 10) return null;
  let ring = simplify(outline(m, w, h), 0.3 * k).map(([x, y]) => [x / k, y / k]);
  const minX = Math.min(...ring.map(p => p[0])), maxX = Math.max(...ring.map(p => p[0]));
  const NEAR = 6; // thin notches between flaps look blunt in a picture, so their tips can miss the crease by this much
  const settle = Y => { // use the longest flat edge near the end of the strip
    let y = Y, len = 5;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], L = Math.abs(p[0] - q[0]); if (L > len && Math.abs(p[1] - q[1]) < 0.4 && Math.abs(p[1] - Y) <= NEAR) { len = L; y = (p[1] + q[1]) / 2; } });
    if (len > 5) return y;
    const c = (T + B) / 2; // otherwise the corner nearest the body: notch tips only ever miss outwards (the glue flap's outer corners don't count)
    return ring.filter(p => p[0] - minX > 2 && maxX - p[0] > 2).map(p => p[1]).filter(q => Math.abs(q - Y) <= NEAR).reduce((a, q) => (Math.abs(q - c) < Math.abs(a - c) ? q : a), Y);
  };
  [T, B] = [settle(T), settle(B)];

  // panel edges: corners of the outline that sit on the top or bottom of the strip
  const groups = [];
  for (const x of [minX, maxX, ...ring.filter(p => Math.abs(p[1] - T) <= NEAR || Math.abs(p[1] - B) <= NEAR).map(p => p[0])].sort((a, b) => a - b)) {
    const g = groups[groups.length - 1];
    if (g && x - g[0] < 1) g.push(x); else groups.push([x]);
  }
  const xs = groups.map(g => g[g.length >> 1]);
  let best = null;
  const pick = (c, from) => {
    if (c.length === 5) {
      const [a, b, d, e] = [c[1] - c[0], c[2] - c[1], c[3] - c[2], c[4] - c[3]];
      const err = Math.abs(a - d) + Math.abs(b - e), cover = (c[4] - c[0]) / (maxX - minX);
      if (Math.abs(a - d) < 3 && Math.abs(b - e) < 3 && cover > 0.75 && (!best || err - cover * 20 < best.score)) best = { c, score: err - cover * 20 };
      return;
    }
    for (let i = from; i < xs.length; i++) if (!c.length || xs[i] - c[c.length - 1] > 8) pick([...c, xs[i]], i + 1);
  };
  if (xs.length > 40) return null;
  pick([], 0);
  if (!best) return null;
  const c = best.c;

  const snap = (v, list, t) => { let r = v, d = t; for (const q of list) if (Math.abs(q - v) <= d) { d = Math.abs(q - v); r = q; } return r; };
  const corner = ([x, y]) => { // pull points beside a panel corner exactly onto it
    const X = snap(x, c, 1.2), Y = snap(y, [T, B], 1.2);
    return c.includes(X) && (Y === T || Y === B) ? [X, Y] : [snap(x, c, 0.5), snap(y, [T, B], 0.5)];
  };
  ring = ring.map(corner).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);

  const inside = (x, y) => { const X = Math.floor(x * k), Y = Math.floor(y * k); return X >= 0 && Y >= 0 && X < w && Y < h && !!m[Y * w + X]; };
  const mid = (T + B) / 2, creases = [], cuts = [], sides = new Set();
  const glueL = inside(c[0] - 3, mid), glueR = inside(c[4] + 3, mid);
  c.forEach((x, i) => { if ((i > 0 && i < 4) || (i === 0 && glueL) || (i === 4 && glueR)) creases.push({ a: [x, T], b: [x, B], fold: 90 }); });

  const span = (l, r, y) => { // widest run of carton between l and r at height y
    let s = null, res = null;
    for (let x = l + 0.5 / k; x <= r + 1 / k; x += 1 / k) {
      if (x < r && inside(x, y)) { if (s === null) s = x; }
      else if (s !== null) { if (!res || x - s > res[1] - res[0]) res = [s, x]; s = null; }
    }
    return res;
  };
  const lids = [];
  for (const [Y, dir] of [[T, -1], [B, 1]]) {
    const row = [];
    for (let i = 0; i < 4; i++) {
      const s = span(c[i], c[i + 1], Y + dir * 0.6);
      if (!s || s[1] - s[0] < (c[i + 1] - c[i]) * 0.4) continue;
      const corners = ring.filter(p => p[1] === Y && p[0] >= c[i] && p[0] <= c[i + 1]).map(p => p[0]);
      const l = snap(s[0], [c[i], ...corners], 2), r = snap(s[1], [c[i + 1], ...corners], 2);
      let len = 0; while (inside((l + r) / 2, Y + dir * (len + 0.5))) len += 0.5;
      const depth = i < 3 ? c[i + 2] - c[i + 1] : c[i] - c[i - 1];
      row.push({ i, l, r, len, depth, tuck: len > depth + 5 && len < depth * 1.6 });
    }
    for (let i = 1; i < 4; i++) { // carry a blunt notch down to the crease so neighbouring flaps are separate
      if (!row.some(f => f.i === i - 1) || !row.some(f => f.i === i)) continue;
      const tip = ring.filter(p => Math.abs(p[0] - c[i]) < 3 && (p[1] - Y) * dir > 0.2 && (p[1] - Y) * dir < NEAR + 1).sort((a, b) => Math.abs(a[1] - Y) - Math.abs(b[1] - Y))[0];
      if (ring.some(p => p[1] === Y && Math.abs(p[0] - c[i]) < 3)) continue; // the notch already reaches the crease
      if (tip) { cuts.push([tip, [c[i], Y]]); continue; }
      let n = 0; while (inside(c[i], Y + dir * (n + 0.5))) n += 0.5; // no notch visible: cut straight between the flaps
      cuts.push([[c[i], Y], [c[i], Y + dir * (n + 0.5)]]);
    }
    for (const i of [glueL ? 0 : -1, glueR ? 4 : -1]) { // same at the glue flap
      if (i < 0 || !row.some(f => f.i === (i ? 3 : 0)) || ring.some(p => p[0] === c[i] && p[1] === Y)) continue;
      const n = nearest(ring, [c[i], Y]);
      if (n.d < NEAR + 2) cuts.push([[c[i], Y], n.p]);
    }
    row.forEach(f => sides.add(f.i % 2));
    const wide = row.filter(f => f.tuck).length ? null : row.reduce((a, f) => (!a || f.r - f.l > a.r - a.l ? f : a), null);
    for (const f of row) {
      const outer = f.tuck || f === wide, opposite = !outer && row.some(g => (g.tuck || g === wide) && Math.abs(g.i - f.i) === 2);
      const cr = { a: [f.l, Y], b: [f.r, Y], fold: outer ? 90 : opposite ? 91 : 92 };
      creases.push(cr);
      if (!f.tuck) continue;
      if (dir < 0) lids.push(cr);
      const want = Y + dir * f.depth; // the tuck folds one box depth away from the lid crease
      const steps = ring.filter(p => Math.abs(p[1] - want) < 3 && (Math.abs(p[0] - f.l) < 3 || Math.abs(p[0] - f.r) < 3)).map(p => p[1]);
      const y = steps.length ? steps.reduce((a, q) => (Math.abs(q - want) < Math.abs(a - want) ? q : a)) : want;
      const t = span(f.l - 1, f.r + 1, y + dir * 0.4);
      if (t) creases.push({ a: [t[0], y], b: [t[1], y], fold: 90 });
    }
  }
  if (sides.size < 2) return null; // flaps must close the box from both directions, or the panels were misread
  if (lids[0]) lids[0].hinge = 'lid';
  // front: the wider kind of panel, away from the glue flap
  const wideFirst = c[1] - c[0] >= c[2] - c[1], pair = wideFirst ? [0, 2] : [1, 3];
  const f = glueR ? pair[0] : pair[1];
  return { ring, creases, cuts, root: [(c[f] + c[f + 1]) / 2, mid], size: [c[1] - c[0], c[2] - c[1], B - T] };
}

/**
 * Picture of a flat carton -> { svg, size: [panel 1, panel 2, height] } or null when no carton is recognised.
 * wmm / hmm: page size in mm.
 */
export function pictureToDielineSVG(rgba, w, h, wmm, hmm, note = '') {
  const m = cartonMask(rgba, w, h), k = w / wmm;
  let r = solve(m, w, h, k);
  if (!r) { // strip running up the page: solve it turned on its side
    const t = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x * h + y] = m[y * w + x];
    r = solve(t, h, w, k);
    if (r) {
      const sw = p => [p[1], p[0]];
      r = { ...r, ring: r.ring.map(sw), cuts: r.cuts.map(q => q.map(sw)), root: sw(r.root), creases: r.creases.map(q => ({ ...q, a: sw(q.a), b: sw(q.b) })) };
    }
  }
  if (!r) return null;
  const f = v => Math.round(v * 100) / 100;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(wmm)}mm" height="${f(hmm)}mm" viewBox="0 0 ${f(wmm)} ${f(hmm)}" data-rea-root="${f(r.root[0])} ${f(r.root[1])}">`,
    note ? `<!-- ${note.replace(/--/g, '-')} -->` : '',
    `<path fill="none" stroke="#FF00FF" stroke-width="0.5" d="M${r.ring.map(p => `${f(p[0])} ${f(p[1])}`).join(' L')} Z"/>`,
    ...r.cuts.map(([a, b]) => `<line fill="none" stroke="#FF00FF" stroke-width="0.5" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}"/>`),
    ...r.creases.map(q => `<line fill="none" stroke="#00FFFF" stroke-width="0.5" x1="${f(q.a[0])}" y1="${f(q.a[1])}" x2="${f(q.b[0])}" y2="${f(q.b[1])}" data-fold="${q.fold}"${q.hinge ? ` data-hinge="${q.hinge}"` : ''}/>`),
    '</svg>',
  ].join('\n');
  return { svg, size: r.size.map(v => Math.round(v)) };
}
