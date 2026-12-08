// Corel tab: Pathfinder extras and Shape Builder.
// Ideas (planar map of all lines -> clickable faces, Divide / Exclude / Simplify, node reduction)
// follow VectorCraft's vectorcraft-pathops crate (MIT OR Apache-2.0, © the VectorCraft / ArtCraft authors).
// This is a fresh JavaScript implementation on Clipper; no Rust code was copied.
import ClipperLib from 'clipper-lib';
import { flatten, uid, isPath, cleanNodes, rdp, smoothNodes } from './core.js';

const S = 1000; // mm -> Clipper integer units
const NZ = ClipperLib.PolyFillType.pftNonZero;
const EO = ClipperLib.PolyFillType.pftEvenOdd;
const toPath = pts => pts.map(p => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) }));
const fromPath = path => path.map(p => ({ x: p.X / S, y: p.Y / S }));
const closedOf = shapes => shapes.filter(s => isPath(s) && s.closed && s.pts.length > 2);

function run(type, subj, clip, fill = NZ) {
  const c = new ClipperLib.Clipper();
  if (subj.length) c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  if (clip.length) c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const sol = new ClipperLib.Paths();
  c.Execute(type, sol, fill, fill);
  return ClipperLib.Clipper.CleanPolygons(sol, 0.005 * S);
}
/** Clipper paths -> closed shapes. Holes stay separate closed paths (combined with a shared gid). */
function pathsToShapes(paths, base, gid) {
  const out = [];
  for (const p of paths) {
    const c = cleanNodes(fromPath(p), true);
    if (c.pts.length < 3) continue;
    out.push({ id: uid(), line: base.line || 'cut', layer: base.layer, pts: c.pts, closed: true, ...(gid && paths.length > 1 ? { gid } : {}) });
  }
  return out;
}
const areaOf = pts => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y); return a / 2; };

/** Exclude (XOR): keep only areas covered an odd number of times. */
export function exclude(shapes) {
  const cl = closedOf(shapes);
  if (cl.length < 2) return null;
  const sol = run(ClipperLib.ClipType.ctXor, [toPath(flatten(cl[0]))], cl.slice(1).map(s => toPath(flatten(s))), EO);
  const base = cl[cl.length - 1];
  return { add: pathsToShapes(sol, base, 'c' + uid()), remove: cl.map(s => s.id) };
}

/** Divide: cut the closed shapes into every separate piece where they overlap. */
export function divide(shapes) {
  const cl = closedOf(shapes);
  if (cl.length < 2) return null;
  let pieces = [[toPath(flatten(cl[0]))]];
  for (const s of cl.slice(1)) {
    const p = [toPath(flatten(s))], next = [];
    let rest = [p[0]];
    for (const pc of pieces) {
      const inS = run(ClipperLib.ClipType.ctIntersection, pc, p), outS = run(ClipperLib.ClipType.ctDifference, pc, p);
      if (inS.length) next.push(inS);
      if (outS.length) next.push(outS);
      rest = run(ClipperLib.ClipType.ctDifference, rest, pc);
    }
    if (rest.length) next.push(rest);
    pieces = next;
  }
  const base = cl[cl.length - 1], add = [];
  for (const pc of pieces) {
    const big = pc.filter(p => Math.abs(ClipperLib.Clipper.Area(p)) > 0.01 * S * S);
    if (big.length) add.push(...pathsToShapes(big, base, 'c' + uid()));
  }
  return { add, remove: cl.map(s => s.id) };
}

/** Corel “Simplify”: each closed shape loses the parts hidden under shapes in front of it. */
export function simplifyOverlaps(shapes) {
  const cl = closedOf(shapes);
  if (cl.length < 2) return null;
  const add = [];
  for (let i = 0; i < cl.length; i++) {
    const front = cl.slice(i + 1).map(s => toPath(flatten(s)));
    const sol = front.length ? run(ClipperLib.ClipType.ctDifference, [toPath(flatten(cl[i]))], front) : run(ClipperLib.ClipType.ctUnion, [toPath(flatten(cl[i]))], []);
    add.push(...pathsToShapes(sol, cl[i], 'c' + uid()));
  }
  return { add, remove: cl.map(s => s.id) };
}

/** Reduce nodes: flatten, drop nodes within `tol` mm, optionally rebuild smooth curves (corners stay sharp). */
export function reduceNodes(s, tol = 0.1, smooth = false, cornerDeg = 35) {
  if (!isPath(s) || s.pts.length < 3) return s;
  let pts = flatten(s);
  if (s.closed) pts = [...pts, pts[0]];
  let r = rdp(pts, tol);
  if (s.closed) r = r.slice(0, -1);
  if (r.length < (s.closed ? 3 : 2)) return s;
  const nodes = smooth ? fitSmooth(r, !!s.closed, cornerDeg) : r.map(p => ({ x: p.x, y: p.y }));
  return { ...s, pts: nodes };
}
/** Smooth nodes except at sharp corners (turn angle > cornerDeg). */
export function fitSmooth(pts, closed, cornerDeg = 35, maxLen = Infinity) {
  const sm = smoothNodes(pts, closed), n = pts.length;
  return sm.map((q, i) => {
    const a = pts[i - 1] || (closed ? pts[n - 1] : null), b = pts[i + 1] || (closed ? pts[0] : null);
    if (!a || !b) { const o = { x: q.x, y: q.y }; return o; }
    // a node between two long straight runs is a corner, whatever the angle
    if (Math.hypot(pts[i].x - a.x, pts[i].y - a.y) > maxLen || Math.hypot(b.x - pts[i].x, b.y - pts[i].y) > maxLen) return { x: q.x, y: q.y };
    const t1 = Math.atan2(pts[i].y - a.y, pts[i].x - a.x), t2 = Math.atan2(b.y - pts[i].y, b.x - pts[i].x);
    let d = Math.abs(t2 - t1) * 180 / Math.PI; if (d > 180) d = 360 - d;
    return d > cornerDeg ? { x: q.x, y: q.y } : q;
  });
}

// ---------------- Shape Builder: planar map of every visible line ----------------
const EPS = 0.01; // mm: points closer than this are the same point

function segInter(a, b, c, d) {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = c.x - a.x, qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
  const e = 1e-9;
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null;
  return { t: Math.min(1, Math.max(0, t)), u: Math.min(1, Math.max(0, u)) };
}
/** project p onto segment ab; return t if p lies on it (collinear touch / T-junction) */
function onSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  if (L < 1e-12) return null;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / L;
  if (t <= 1e-9 || t >= 1 - 1e-9) return null;
  const qx = a.x + dx * t - p.x, qy = a.y + dy * t - p.y;
  return qx * qx + qy * qy <= EPS * EPS ? t : null;
}

/**
 * Faces of the arrangement formed by all the given path shapes (open lines included, like Live Paint).
 * Returns [{ id, rings: [[{x,y}]...] (outer first, then holes), area, bbox }]
 */
export function buildRegions(shapes, { maxSegs = 40000 } = {}) {
  const segs = [];
  for (const s of shapes) {
    if (!isPath(s) || s.pts.length < 2) continue;
    const f = flatten(s);
    for (let i = 0; i + 1 < f.length; i++) segs.push([f[i], f[i + 1]]);
    if (s.closed && f.length > 2) segs.push([f[f.length - 1], f[0]]);
  }
  if (segs.length > maxSegs) throw new Error(`Too many lines for Shape Builder (${segs.length} segments).`);
  // grid buckets for pair search
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [a, b] of segs) { x0 = Math.min(x0, a.x, b.x); y0 = Math.min(y0, a.y, b.y); x1 = Math.max(x1, a.x, b.x); y1 = Math.max(y1, a.y, b.y); }
  if (!segs.length) return [];
  const cell = Math.max(1, Math.sqrt(((x1 - x0) * (y1 - y0) || 1) / Math.max(1, segs.length)) * 2);
  const grid = new Map();
  const key = (i, j) => i * 100003 + j;
  segs.forEach(([a, b], k) => {
    const i0 = Math.floor((Math.min(a.x, b.x) - x0) / cell), i1 = Math.floor((Math.max(a.x, b.x) - x0) / cell);
    const j0 = Math.floor((Math.min(a.y, b.y) - y0) / cell), j1 = Math.floor((Math.max(a.y, b.y) - y0) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const kk = key(i, j); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push(k); }
  });
  const cuts = segs.map(() => [0, 1]);
  const seen = new Set();
  for (const list of grid.values()) {
    for (let m = 0; m < list.length; m++) for (let n = m + 1; n < list.length; n++) {
      const i = list[m], j = list[n], pk = i < j ? i * 1e6 + j : j * 1e6 + i;
      if (seen.has(pk)) continue; seen.add(pk);
      const [a, b] = segs[i], [c, d] = segs[j];
      const r = segInter(a, b, c, d);
      if (r) { cuts[i].push(r.t); cuts[j].push(r.u); continue; }
      for (const [p, A, B, k] of [[c, a, b, i], [d, a, b, i], [a, c, d, j], [b, c, d, j]]) { const t = onSeg(p, A, B); if (t != null) cuts[k].push(t); }
    }
  }
  // vertices (snapped) and unique edges
  const vmap = new Map(), verts = [];
  const vid = p => {
    const kx = Math.round(p.x / EPS), ky = Math.round(p.y / EPS);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const v = vmap.get(`${kx + dx},${ky + dy}`); if (v != null && Math.hypot(verts[v].x - p.x, verts[v].y - p.y) <= EPS) return v; }
    verts.push({ x: p.x, y: p.y }); vmap.set(`${kx},${ky}`, verts.length - 1); return verts.length - 1;
  };
  const adj = new Map(), ekeys = new Set();
  const addEdge = (u, v) => {
    if (u === v) return;
    const k = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (ekeys.has(k)) return; ekeys.add(k);
    if (!adj.has(u)) adj.set(u, new Set()); if (!adj.has(v)) adj.set(v, new Set());
    adj.get(u).add(v); adj.get(v).add(u);
  };
  segs.forEach(([a, b], k) => {
    const ts = [...new Set(cuts[k].map(t => Math.round(t * 1e9) / 1e9))].sort((p, q) => p - q);
    let prev = vid(a);
    for (const t of ts.slice(1)) { const v = vid({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); addEdge(prev, v); prev = v; }
  });
  // prune dangling ends (open line tails do not bound a face)
  const stack = [...adj.keys()].filter(v => adj.get(v).size < 2);
  while (stack.length) {
    const v = stack.pop(), nb = adj.get(v);
    if (!nb || nb.size >= 2) continue;
    for (const w of nb) { adj.get(w).delete(v); if (adj.get(w).size < 2) stack.push(w); }
    adj.delete(v);
  }
  // sorted neighbours by angle
  const order = new Map();
  for (const [v, nb] of adj) order.set(v, [...nb].sort((p, q) => Math.atan2(verts[p].y - verts[v].y, verts[p].x - verts[v].x) - Math.atan2(verts[q].y - verts[v].y, verts[q].x - verts[v].x)));
  // trace faces
  const used = new Set(), faces = [];
  for (const [u, nb] of order) for (const v of nb) {
    if (used.has(`${u}>${v}`)) continue;
    const ring = [];
    let a = u, b = v, guard = 0;
    while (!used.has(`${a}>${b}`) && guard++ < 200000) {
      used.add(`${a}>${b}`); ring.push(a);
      const lst = order.get(b), i = lst.indexOf(a);
      const c = lst[(i - 1 + lst.length) % lst.length];
      a = b; b = c;
    }
    if (ring.length >= 3) faces.push(ring.map(i => verts[i]));
  }
  // with this turning rule, bounded faces come out with negative shoelace area (outer boundaries positive)
  const inner = [], outer = [];
  for (const f of faces) { const A = -areaOf(f); if (A > 1e-6) inner.push({ ring: f, area: A }); else if (A < -1e-6) outer.push({ ring: f, area: -A }); }
  // outer boundary rings of a component sitting inside a face become holes of the smallest face around them
  inner.sort((p, q) => p.area - q.area);
  const holes = inner.map(() => []);
  for (const o of outer) {
    const p = o.ring[0];
    const k = inner.findIndex(f => f.area > o.area + 1e-6 && pointIn(p, f.ring) && !f.ring.some(q => q === p));
    if (k >= 0) holes[k].push(o.ring);
  }
  return inner.map((f, k) => {
    let rings = [f.ring, ...holes[k]];
    let area = f.area - holes[k].reduce((a, h) => a + Math.abs(areaOf(h)), 0);
    let xa = Infinity, ya = Infinity, xb = -Infinity, yb = -Infinity;
    for (const p of f.ring) { xa = Math.min(xa, p.x); ya = Math.min(ya, p.y); xb = Math.max(xb, p.x); yb = Math.max(yb, p.y); }
    return { id: 'f' + k, rings, area, bbox: { x: xa, y: ya, w: xb - xa, h: yb - ya } };
  });
}
export function pointIn(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** smallest face under point p */
export function regionAt(regions, p) {
  for (const r of regions) { // already sorted small -> big
    const b = r.bbox;
    if (p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) continue;
    if (pointIn(p, r.rings[0]) && !r.rings.slice(1).some(h => pointIn(p, h))) return r;
  }
  return null;
}
/** Shape Builder merge: union of the picked faces -> new closed shape(s) */
export function mergeRegions(regions, base = {}) {
  if (!regions.length) return [];
  const paths = [];
  for (const r of regions) {
    const sol = run(ClipperLib.ClipType.ctDifference, [toPath(r.rings[0])], r.rings.slice(1).map(toPath));
    paths.push(...sol);
  }
  const u = run(ClipperLib.ClipType.ctUnion, paths, []);
  return pathsToShapes(u, base, 'c' + uid());
}
/** Shape Builder erase (Alt): punch the faces out of the closed shapes that cover them */
export function punchRegions(shapes, regions) {
  const hole = regions.flatMap(r => run(ClipperLib.ClipType.ctDifference, [toPath(r.rings[0])], r.rings.slice(1).map(toPath)));
  if (!hole.length) return null;
  const add = [], remove = [];
  for (const s of closedOf(shapes)) {
    const before = toPath(flatten(s));
    const inter = run(ClipperLib.ClipType.ctIntersection, [before], hole);
    if (!inter.length || inter.every(p => Math.abs(ClipperLib.Clipper.Area(p)) < 0.01 * S * S)) continue;
    remove.push(s.id);
    add.push(...pathsToShapes(run(ClipperLib.ClipType.ctDifference, [before], hole), s, 'c' + uid()));
  }
  return remove.length ? { add, remove } : null;
}
