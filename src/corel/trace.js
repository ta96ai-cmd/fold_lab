// Corel tab: Image Trace (bitmap -> editable lines), like CorelDRAW's Outline Trace / Centerline Trace.
// Approach follows VectorCraft's vectorcraft-trace crate (MIT OR Apache-2.0, © the VectorCraft / ArtCraft authors):
// threshold or colour-split the bitmap, follow the pixel boundaries (outline) or thin the ink to a 1-pixel
// skeleton (centerline), straighten, then fit smooth curves except at corners.
// Fresh JavaScript implementation; no Rust code was copied.
import { rdp, uid, guessType } from './core.js';
import { fitSmooth } from './pathfinder.js';

/** Otsu threshold on luminance (0..255) */
export function otsu(lum) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < lum.length; i++) hist[lum[i]]++;
  const total = lum.length;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }
  return th;
}
const lumOf = (r, g, b) => (r * 299 + g * 587 + b * 114) / 1000;

/** colour family of a pixel, or null for paper (white / very light) */
function family(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, s = mx ? (mx - mn) / mx : 0;
  if (v > 0.86 && s < 0.18) return null; // paper
  if (s < 0.28 || v < 0.3) return lumOf(r, g, b) < 170 ? 'black' : null;
  let h; const d = mx - mn;
  if (mx === r) h = ((g - b) / d + 6) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  h *= 60;
  if (h < 15 || h >= 335) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 160) return 'green';
  if (h < 200) return 'cyan';
  if (h < 260) return 'blue';
  return 'magenta';
}
const FAMILY_HEX = { black: '#000000', red: '#FF0000', orange: '#FF8000', yellow: '#FFD000', green: '#00A000', cyan: '#00FFFF', blue: '#0000FF', magenta: '#FF00FF' };

/** split an RGBA image into ink masks: [{ name, hex, mask: Uint8Array }] */
export function inkMasks(img, { mode = 'bw', threshold = null, minShare = 0.002 } = {}) {
  const { width: W, height: H, data } = img, n = W * H;
  if (mode === 'bw') {
    const lum = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = data[i * 4 + 3] / 255;
      lum[i] = Math.round(255 - a * (255 - lumOf(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])));
    }
    const th = threshold == null ? Math.min(200, otsu(lum)) : threshold;
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = lum[i] <= th ? 1 : 0;
    return [{ name: 'black', hex: '#000000', mask, threshold: th }];
  }
  const fam = new Array(n), count = {};
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < 128) { fam[i] = null; continue; }
    const f = family(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    fam[i] = f; if (f) count[f] = (count[f] || 0) + 1;
  }
  const inkTotal = Object.values(count).reduce((a, b) => a + b, 0) || 1;
  return Object.keys(count).filter(k => count[k] / inkTotal >= minShare).map(name => {
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (fam[i] === name) mask[i] = 1;
    return { name, hex: FAMILY_HEX[name], mask };
  });
}

/** remove ink islands smaller than minPx pixels (8-connected) */
export function despeckle(mask, W, H, minPx) {
  if (minPx <= 1) return mask;
  const seen = new Uint8Array(W * H), out = mask.slice(), q = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (!mask[s] || seen[s]) continue;
    let h = 0, t = 0; q[t++] = s; seen[s] = 1;
    while (h < t) {
      const i = q[h++], x = i % W, y = (i - x) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx; if (mask[j] && !seen[j]) { seen[j] = 1; q[t++] = j; }
      }
    }
    if (t < minPx) for (let k = 0; k < t; k++) out[q[k]] = 0;
  }
  return out;
}

/** Outline: closed boundary loops of the ink (outer loops and holes), in pixel corner coordinates */
export function outlineLoops(mask, W, H) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? mask[y * W + x] : 0);
  // directed edges with ink on the right (screen coords, y down) keyed by start corner
  const out = new Map(); // key -> array of [ex, ey]
  const K = (x, y) => y * (W + 1) + x;
  const add = (x0, y0, x1, y1) => { const k = K(x0, y0); if (!out.has(k)) out.set(k, []); out.get(k).push([x1, y1]); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);         // top edge, left -> right
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1); // right edge, down
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1); // bottom edge, right -> left
    if (!at(x - 1, y)) add(x, y + 1, x, y);         // left edge, up
  }
  const loops = [];
  for (const [k0, list0] of out) {
    while (list0.length) {
      const sx = k0 % (W + 1), sy = (k0 - sx) / (W + 1);
      const loop = [{ x: sx, y: sy }];
      let px = sx, py = sy, [cx, cy] = list0.pop(), guard = 0;
      while (!(cx === sx && cy === sy) && guard++ < 4 * W * H + 8) {
        loop.push({ x: cx, y: cy });
        const cand = out.get(K(cx, cy));
        if (!cand || !cand.length) break;
        let pick = 0;
        if (cand.length > 1) { // saddle: turn right (keeps diagonal pixels apart like potrace's “white” policy)
          const dx = cx - px, dy = cy - py;
          pick = cand.findIndex(([nx, ny]) => (nx - cx) === -dy && (ny - cy) === dx);
          if (pick < 0) pick = 0;
        }
        const [nx, ny] = cand.splice(pick, 1)[0];
        px = cx; py = cy; cx = nx; cy = ny;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

/** Zhang–Suen thinning -> 1-pixel skeleton */
export function thin(mask, W, H) {
  const m = mask.slice();
  const P = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? m[y * W + x] : 0);
  let changed = true, iter = 0;
  const del = [];
  while (changed && iter++ < 500) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      del.length = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!m[y * W + x]) continue;
        const p2 = P(x, y - 1), p3 = P(x + 1, y - 1), p4 = P(x + 1, y), p5 = P(x + 1, y + 1), p6 = P(x, y + 1), p7 = P(x - 1, y + 1), p8 = P(x - 1, y), p9 = P(x - 1, y - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0; for (let k = 0; k < 8; k++) if (!seq[k] && seq[k + 1]) A++;
        if (A !== 1) continue;
        if (step === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(y * W + x);
      }
      if (del.length) { changed = true; for (const i of del) m[i] = 0; }
    }
  }
  return m;
}

/** Centerline: walk the skeleton into polylines (pixel centres). */
export function skeletonPaths(sk, W, H) {
  const N8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const nbrs = i => { const x = i % W, y = (i - x) / W, r = []; for (const [dx, dy] of N8) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H && sk[ny * W + nx]) r.push(ny * W + nx); } return r; };
  const deg = new Map();
  for (let i = 0; i < W * H; i++) if (sk[i]) deg.set(i, nbrs(i).length);
  const used = new Set(), ek = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
  const paths = [];
  const walk = (a, b) => {
    const path = [a, b]; used.add(ek(a, b));
    let prev = a, cur = b, guard = 0;
    while (deg.get(cur) === 2 && guard++ < W * H) {
      const nx = nbrs(cur).find(n => n !== prev && !used.has(ek(cur, n)));
      if (nx == null) break;
      used.add(ek(cur, nx)); path.push(nx); prev = cur; cur = nx;
    }
    return path;
  };
  for (const [i, d] of deg) if (d !== 2) for (const n of nbrs(i)) if (!used.has(ek(i, n))) paths.push(walk(i, n));
  for (const [i, d] of deg) if (d === 2) for (const n of nbrs(i)) if (!used.has(ek(i, n))) { const p = walk(i, n); if (p[p.length - 1] !== i && nbrs(p[p.length - 1]).includes(i)) p.push(i); paths.push(p); }
  return paths.map(p => p.map(i => { const x = i % W; return { x: x + 0.5, y: (i - x) / W + 0.5 }; }));
}

/** merge tiny 8-connected stair-steps: drop the skeleton's 1-px diagonal spurs shorter than `len` px */
function pruneShort(paths, len) { return paths.filter(p => p.length >= len); }

/** move path ends that lie within `tol` px of each other (transitively) to their common centre; drop tiny bits */
function snapEnds(paths, tol) {
  const ends = [];
  paths.forEach((p, i) => { ends.push([i, 0]); ends.push([i, p.length - 1]); });
  const par = ends.map((_, i) => i), find = i => (par[i] === i ? i : (par[i] = find(par[i])));
  const P = e => paths[e[0]][e[1]];
  for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) {
    const pa = P(ends[a]), pb = P(ends[b]);
    if (Math.abs(pa.x - pb.x) <= tol && Math.abs(pa.y - pb.y) <= tol && Math.hypot(pa.x - pb.x, pa.y - pb.y) <= tol) par[find(a)] = find(b);
  }
  const groups = new Map();
  ends.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(e); });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    let cx = 0, cy = 0; for (const e of g) { cx += P(e).x; cy += P(e).y; }
    const c = { x: cx / g.length, y: cy / g.length };
    for (const e of g) paths[e[0]][e[1]] = c;
  }
  return paths.filter(p => polyLen(p) > tol * 2);
}
/** join paths end to end where exactly two ends meet (corners); T-junctions stay separate lines */
function chainAtTwoWay(paths) {
  const key = p => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
  let list = paths.map(p => p.slice());
  for (let guard = 0; guard < 100000; guard++) {
    const cnt = new Map();
    for (const p of list) for (const e of [p[0], p[p.length - 1]]) { const k = key(e); cnt.set(k, (cnt.get(k) || 0) + 1); }
    let merged = false;
    for (let a = 0; a < list.length && !merged; a++) {
      const A = list[a];
      if (key(A[0]) === key(A[A.length - 1])) continue; // already a loop
      for (const ea of [A.length - 1, 0]) {
        const k = key(A[ea]);
        if (cnt.get(k) !== 2) continue;
        const b = list.findIndex((B, j) => j !== a && (key(B[0]) === k || key(B[B.length - 1]) === k));
        if (b < 0) continue;
        let B = list[b];
        let a2 = ea === 0 ? A.slice().reverse() : A;
        if (key(B[0]) !== k) B = B.slice().reverse();
        list[a] = [...a2, ...B.slice(1)];
        list.splice(b, 1); merged = true; break;
      }
    }
    if (!merged) break;
  }
  return list;
}
/**
 * Join dashes: straight pieces lined up one after another with small gaps become one line
 * (a dashed crease or perf scanned from paper). Returns [{ p: points, dashes }].
 */
function joinDashes(paths, gap) {
  const straight = [], rest = [];
  for (const p of paths) {
    const a = p[0], b = p[p.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y);
    // a piece counts as straight if no point strays more than 1 px from its chord
    const ok = L > 0.5 && L < gap * 6 && p.every(q => Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / L <= 1.2);
    (ok ? straight : rest).push(p);
  }
  const items = straight.map(p => ({ a: p[0], b: p[p.length - 1], dashes: 1 }));
  const dirOf = it => { const L = Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y) || 1; return { x: (it.b.x - it.a.x) / L, y: (it.b.y - it.a.y) / L }; };
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < items.length; i++) for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const A = items[i], B = items[j];
      for (const [ra, rb] of [[false, false], [false, true], [true, false], [true, true]]) {
        const a0 = ra ? A.b : A.a, a1 = ra ? A.a : A.b, b0 = rb ? B.b : B.a, b1 = rb ? B.a : B.b;
        const g = Math.hypot(b0.x - a1.x, b0.y - a1.y);
        if (g > gap || g < 0.5) continue;
        const dA = dirOf({ a: a0, b: a1 }), dB = dirOf({ a: b0, b: b1 });
        if (dA.x * dB.x + dA.y * dB.y < 0.995) continue; // same direction within ~6°
        const L = Math.hypot(b1.x - a0.x, b1.y - a0.y) || 1;
        const off = q => Math.abs((b1.x - a0.x) * (a0.y - q.y) - (a0.x - q.x) * (b1.y - a0.y)) / L;
        if (off(a1) > 1.5 || off(b0) > 1.5) continue; // on one line
        items[i] = { a: a0, b: b1, dashes: A.dashes + B.dashes };
        items.splice(j, 1); merged = true; break outer;
      }
    }
  }
  return [...rest.map(p => ({ p, dashes: 1 })), ...items.map(it => ({ p: [it.a, it.b], dashes: it.dashes }))];
}
/** extend open line ends straight ahead (up to `maxGap` mm) until they meet another line, so panels close */
function closeGaps(shapes, maxGap) {
  const segs = [];
  shapes.forEach((z, si) => { for (let i = 0; i + 1 < z.pts.length; i++) segs.push([z.pts[i], z.pts[i + 1], si]); if (z.closed) segs.push([z.pts[z.pts.length - 1], z.pts[0], si]); });
  shapes.forEach((z, si) => {
    if (z.closed || z.pts.length < 2 || z.line === 'bleed') return;
    for (const end of [0, z.pts.length - 1]) {
      const p = z.pts[end], q = z.pts[end === 0 ? 1 : end - 1];
      const L = Math.hypot(p.x - q.x, p.y - q.y); if (L < 1e-6) continue;
      const dx = (p.x - q.x) / L, dy = (p.y - q.y) / L;
      let best = maxGap, hit = null;
      for (const [a, b, sj] of segs) {
        if (sj === si) continue;
        const ex = b.x - a.x, ey = b.y - a.y, den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den, u = ((a.x - p.x) * dy - (a.y - p.y) * dx) / den;
        if (t > 1e-6 && t < best && u >= -1e-6 && u <= 1 + 1e-6) { best = t; hit = { x: p.x + dx * t, y: p.y + dy * t }; }
      }
      if (!hit) { // nothing straight ahead: snap to the nearest line close by (corner gaps)
        let bd = maxGap / 2;
        for (const [a, b, sj] of segs) {
          if (sj === si) continue;
          const ex = b.x - a.x, ey = b.y - a.y, LL = ex * ex + ey * ey || 1;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / LL));
          const c = { x: a.x + ex * t, y: a.y + ey * t }, d = Math.hypot(c.x - p.x, c.y - p.y);
          if (d > 1e-6 && d < bd) { bd = d; hit = c; }
        }
      }
      if (hit) { const c = { ...p, x: hit.x, y: hit.y }; delete c.in; delete c.out; z.pts[end] = c; }
    }
  });
}
function polyLen(p) { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return L; }
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return a / 2; }

/**
 * Trace an RGBA image ({ width, height, data }) into Corel-tab shapes (mm).
 * opts: mode 'outline' | 'centerline'; colors 'bw' | 'colors'; threshold (0-255 or null = auto);
 *       mmPerPx; tolerance (px, straightness); smooth (bool); cornerDeg; minSpeck (px); layer
 */
export function traceImage(img, opts = {}) {
  const o = { joinDashes: true, mode: 'centerline', colors: 'bw', threshold: null, mmPerPx: 25.4 / 300, tolerance: 1, smooth: true, cornerDeg: 40, minSpeck: 12, layer: 'L1', ...opts };
  const { width: W, height: H } = img, k = o.mmPerPx;
  const shapes = [], info = [];
  for (const ink of inkMasks(img, { mode: o.colors, threshold: o.threshold })) {
    const mask = despeckle(ink.mask, W, H, o.minSpeck);
    const line = ink.name === 'black' ? 'cut' : guessType(ink.hex, false);
    const gid = 'g' + uid();
    let count = 0;
    const push = (pts, closed, ln = line) => {
      const sp = pts.map(p => ({ x: p.x * k, y: p.y * k }));
      const nodes = o.smooth ? fitSmooth(sp, closed, o.cornerDeg, (o.smoothLen || 12) * k) : sp;
      shapes.push({ id: uid(), line: ln, color: ink.name === 'black' ? undefined : ink.hex, layer: o.layer, pts: nodes, closed, gid });
      count++;
    };
    if (o.mode === 'outline') {
      for (const loop of outlineLoops(mask, W, H)) {
        if (Math.abs(ringArea(loop)) < Math.max(2, o.minSpeck)) continue;
        // midpoints of the pixel edges remove the staircase before straightening
        const mid = loop.map((p, i) => { const q = loop[(i + 1) % loop.length]; return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; });
        let r = rdp([...mid, mid[0]], o.tolerance).slice(0, -1);
        if (r.length < 3) continue;
        push(r, true);
      }
    } else {
      const sk = thin(mask, W, H);
      const raw = snapEnds(pruneShort(skeletonPaths(sk, W, H), 2), 2.5);
      // chain pieces that meet end to end (skeleton corners and junctions split them)
      const chained = chainAtTwoWay(raw);
      const dashed = o.joinDashes ? joinDashes(chained, o.dashGap || 12) : chained.map(p => ({ p, dashes: 1 }));
      for (const { p, dashes } of dashed) {
        const lineHere = dashes >= 3 && ink.name === 'black' ? 'crease' : line;
        if (polyLen(p) < Math.max(2, o.minSpeck / 3) && dashes < 2) continue;
        const closed = p.length > 4 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.01;
        let r = rdp(p, o.tolerance);
        if (closed) r = r.slice(0, -1);
        if (r.length < (closed ? 3 : 2)) continue;
        push(r, closed && r.length >= 3, lineHere);
      }
    }
    info.push({ name: ink.name, hex: ink.hex, line, count, threshold: ink.threshold });
  }
  if (o.mode === 'centerline' && o.closeGaps !== false) closeGaps(shapes, (o.dashGap || 12) * k);
  return { shapes, info };
}

/** resolution stored in a PNG (pHYs) or JPEG (JFIF / EXIF) file, or null */
export function readDpi(buf) {
  const u = new Uint8Array(buf), dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (u[0] === 0x89 && u[1] === 0x50) { // PNG
    for (let i = 8; i + 12 <= u.length;) {
      const len = dv.getUint32(i), type = String.fromCharCode(u[i + 4], u[i + 5], u[i + 6], u[i + 7]);
      if (type === 'pHYs' && u[i + 16] === 1) return Math.round(dv.getUint32(i + 8) * 0.0254);
      if (type === 'IDAT') break;
      i += 12 + len;
    }
    return null;
  }
  if (u[0] === 0xff && u[1] === 0xd8) { // JPEG
    for (let i = 2; i + 4 < u.length;) {
      if (u[i] !== 0xff) break;
      const mk = u[i + 1], len = dv.getUint16(i + 2);
      if (mk === 0xe0 && String.fromCharCode(...u.slice(i + 4, i + 9)) === 'JFIF\0') {
        const unit = u[i + 11], x = dv.getUint16(i + 12);
        if (unit === 1 && x > 1) return x; if (unit === 2 && x > 1) return Math.round(x * 2.54);
      }
      if (mk === 0xda) break;
      i += 2 + len;
    }
  }
  return null;
}
