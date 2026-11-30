// Corel tab core (no DOM except importSVG).
// Path shape: { id, pts:[{x, y, in?, out?, type?}], closed, line, layer, gid?, srcColor? }   (mm, y down)
//   a segment i -> i+1 is a cubic Bezier when pts[i].out or pts[i+1].in exists, otherwise a straight line.
// Dimension: { id, kind:'dim', a, b, o, mode:'aligned'|'h'|'v', layer, gid? }  (o = a point on the dimension line)
// Text: { id, kind:'text', x, y (baseline start), text, size (mm), angle (deg, clockwise on screen), font, tw (width per mm of size) }
// Optional on any shape: color (outline colour), fill, pen (outline width mm), locked, link (live contour).
// Export colours match the rest of Fold Lab: magenta = cut, cyan = crease, green = bleed.

export const LINE_TYPES = {
  cut: { label: 'Cut', color: '#FF00FF', dash: null },
  crease: { label: 'Crease', color: '#00FFFF', dash: [4, 3] },
  perf: { label: 'Perf', color: '#FFB020', dash: [1.5, 1.5] },
  bleed: { label: 'Bleed', color: '#4ADE80', dash: [6, 2, 1, 2] },
};
export const LINE_ORDER = ['cut', 'crease', 'perf', 'bleed'];
const DXF_COLOR = { cut: 6, crease: 4, perf: 30, bleed: 3 };
export const DIM_COLOR = '#9aa3ad';
const K_ARC = 0.5522847498;
const CURVE_N = 24;

let _n = 0;
export const uid = () => 's' + Date.now().toString(36) + (_n++).toString(36);
export const r3 = v => Math.round(v * 1000) / 1000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pt = p => ({ x: p.x, y: p.y });

// ---------- segments ----------
export const isDim = s => s.kind === 'dim';
export const isText = s => s.kind === 'text';
export const isPath = s => !s.kind || s.kind === 'path';
/** text box corners (baseline-left anchor, rotated) */
export function textCorners(s) {
  const w = (s.tw || 0.56 * Math.max(1, String(s.text || '').length)) * s.size, a = ((s.angle || 0) * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
  return [[0, -0.8], [w / s.size, -0.8], [w / s.size, 0.25], [0, 0.25]].map(([u, v]) => ({ x: s.x + (u * c - v * si) * s.size, y: s.y + (u * si + v * c) * s.size }));
}
function inPoly(p, P) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i].y > p.y) !== (P[j].y > p.y) && p.x < ((P[j].x - P[i].x) * (p.y - P[i].y)) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  }
  return inside;
}
export const segCount = s => (!isPath(s) ? 0 : Math.max(0, s.pts.length - 1 + (s.closed && s.pts.length > 2 ? 1 : 0)));
export function segAt(s, i) {
  const j = (i + 1) % s.pts.length, a = s.pts[i], b = s.pts[j];
  return { a, b, j, c1: a.out || a, c2: b.in || b, curve: !!(a.out || b.in) };
}
export function bez(p0, c1, c2, p1, t) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x,
    y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y,
  };
}
/** one polyline per segment (start and end included); dimensions give their visible lines */
export function segPolys(s) {
  if (isDim(s)) { const g = dimGeom(s); return [[g.p1, g.p2], [s.a, g.p1], [s.b, g.p2]]; }
  if (isText(s)) { const c = textCorners(s); return c.map((q, i) => [q, c[(i + 1) % 4]]); }
  const out = [];
  for (let i = 0; i < segCount(s); i++) {
    const g = segAt(s, i);
    if (!g.curve) { out.push([g.a, g.b]); continue; }
    const pts = [];
    for (let k = 0; k <= CURVE_N; k++) pts.push(bez(g.a, g.c1, g.c2, g.b, k / CURVE_N));
    out.push(pts);
  }
  return out;
}
/** path -> polyline (closing point not repeated) */
export function flatten(s) {
  if (!isPath(s)) return [];
  if (s.pts.length < 2) return s.pts.map(pt);
  const out = [pt(s.pts[0])];
  for (const poly of segPolys(s)) for (let k = 1; k < poly.length; k++) out.push(pt(poly[k]));
  if (s.closed && out.length > 2) out.pop();
  return out;
}
export const hasCurves = s => isPath(s) && s.pts.some(p => p.in || p.out);

export function bboxOf(shapes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = p => { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; };
  for (const s of shapes) {
    if (isDim(s)) { const g = dimGeom(s); [s.a, s.b, g.p1, g.p2].forEach(add); }
    else if (isText(s)) textCorners(s).forEach(add);
    else if (hasCurves(s)) flatten(s).forEach(add);
    else s.pts.forEach(add);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  let t = L ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L : 0;
  t = clamp(t, 0, 1);
  const x = a.x + t * dx, y = a.y + t * dy;
  return { d: Math.hypot(p.x - x, p.y - y), x, y, t };
}
/** top-most shape near p: { shape, seg, t (0..1 inside that segment), proj } */
export function hitShape(shapes, p, tol, ok = () => true) {
  let best = null, bd = tol;
  for (let k = shapes.length - 1; k >= 0; k--) {
    const s = shapes[k];
    if (!ok(s)) continue;
    if ((isText(s) && inPoly(p, textCorners(s))) || (s.fill && s.closed && isPath(s) && inPoly(p, flatten(s)))) return { shape: s, seg: 0, t: 0, proj: { d: 0, x: p.x, y: p.y, t: 0 }, inside: true };
    segPolys(s).forEach((poly, i) => {
      for (let m = 0; m < poly.length - 1; m++) {
        const r = segDist(p, poly[m], poly[m + 1]);
        if (r.d < bd - 1e-9) { bd = r.d; best = { shape: s, seg: i, t: (m + r.t) / (poly.length - 1), proj: r }; }
      }
    });
  }
  return best; // nearest line wins; on a tie the top-most object
}
export const shapeLen = s => (!isPath(s) ? 0 : segPolys(s).reduce((a, poly) => {
  for (let k = 1; k < poly.length; k++) a += Math.hypot(poly[k].x - poly[k - 1].x, poly[k].y - poly[k - 1].y);
  return a;
}, 0));

export function toD(s) {
  if (!isPath(s) || !s.pts.length) return '';
  const f = r3, n = segCount(s);
  let d = `M${f(s.pts[0].x)} ${f(s.pts[0].y)}`;
  for (let i = 0; i < n; i++) {
    const g = segAt(s, i);
    if (g.curve) d += `C${f(g.c1.x)} ${f(g.c1.y)} ${f(g.c2.x)} ${f(g.c2.y)} ${f(g.b.x)} ${f(g.b.y)}`;
    else if (!(s.closed && i === n - 1)) d += `L${f(g.b.x)} ${f(g.b.y)}`;
  }
  return s.closed ? d + 'Z' : d;
}

// ---------- transforms ----------
const mapNode = (p, fn) => {
  const q = fn(p), o = { ...p, x: q.x, y: q.y };
  if (p.in) o.in = fn(p.in);
  if (p.out) o.out = fn(p.out);
  return o;
};
export function mapShape(s, fn) {
  if (isDim(s)) return { ...s, a: fn(s.a), b: fn(s.b), o: fn(s.o) };
  if (isText(s)) {
    const a = ((s.angle || 0) * Math.PI) / 180, p0 = fn({ x: s.x, y: s.y }), p1 = fn({ x: s.x + Math.cos(a) * s.size, y: s.y + Math.sin(a) * s.size });
    const size = Math.hypot(p1.x - p0.x, p1.y - p0.y) || s.size;
    return { ...s, x: p0.x, y: p0.y, size, angle: (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI };
  }
  return { ...s, pts: s.pts.map(p => mapNode(p, fn)) };
}
export const translateShape = (s, dx, dy) => mapShape(s, p => ({ x: p.x + dx, y: p.y + dy }));
export const scaleShape = (s, cx, cy, sx, sy) => mapShape(s, p => ({ x: cx + (p.x - cx) * sx, y: cy + (p.y - cy) * sy }));
/** deg is clockwise on screen (y down) */
export function rotateShape(s, cx, cy, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
  const r = mapShape(s, p => ({ x: cx + (p.x - cx) * c - (p.y - cy) * si, y: cy + (p.x - cx) * si + (p.y - cy) * c }));
  if (isDim(r) && r.mode !== 'aligned' && Math.abs(deg % 180) > 1e-6) r.mode = 'aligned';
  return r;
}
export function cleanNodes(pts, closed) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.hypot(q.x - p.x, q.y - p.y) < 1e-4) { if (p.out) q.out = { ...p.out }; else delete q.out; continue; }
    out.push({ ...p });
  }
  if (out.length > 2) {
    const f = out[0], l = out[out.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-3) { if (l.in) f.in = l.in; out.pop(); closed = true; }
  }
  for (const p of out) { if (!p.in) delete p.in; if (!p.out) delete p.out; }
  return { pts: out, closed: closed && out.length > 2 };
}
export function normalize(shapes, margin = 10) {
  const b = bboxOf(shapes);
  return b ? shapes.map(s => translateShape(s, margin - b.x, margin - b.y)) : shapes;
}

// ---------- builders ----------
export function rectNodes(x, y, w, h) { return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]; }
export function ellipseNodes(cx, cy, rx, ry) {
  const k = K_ARC;
  return [
    { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - ry * k }, out: { x: cx + rx, y: cy + ry * k }, type: 'smooth' },
    { x: cx, y: cy + ry, in: { x: cx + rx * k, y: cy + ry }, out: { x: cx - rx * k, y: cy + ry }, type: 'smooth' },
    { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + ry * k }, out: { x: cx - rx, y: cy - ry * k }, type: 'smooth' },
    { x: cx, y: cy - ry, in: { x: cx - rx * k, y: cy - ry }, out: { x: cx + rx * k, y: cy - ry }, type: 'smooth' },
  ];
}
export function polygonNodes(cx, cy, rx, ry, n) {
  const out = [];
  for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; out.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }); }
  return out;
}
export function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts[pts.length - 1];
  let idx = 0, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], a, b).d; if (d > dmax) { dmax = d; idx = i; } }
  if (dmax <= eps) return [a, b];
  return rdp(pts.slice(0, idx + 1), eps).slice(0, -1).concat(rdp(pts.slice(idx), eps));
}
/** Catmull-Rom through the points -> smooth Bezier nodes */
export function smoothNodes(pts, closed) {
  const n = pts.length;
  return pts.map((p, i) => {
    const prev = pts[i - 1] || (closed ? pts[n - 1] : null), next = pts[i + 1] || (closed ? pts[0] : null);
    const o = { x: p.x, y: p.y };
    if (prev && next) {
      const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
      o.in = { x: p.x - tx, y: p.y - ty }; o.out = { x: p.x + tx, y: p.y + ty }; o.type = 'smooth';
    }
    return o;
  });
}

// ---------- fillet / scallop / chamfer ----------
export function filletShape(s, idxs, r, mode = 'round') {
  if (!isPath(s) || s.pts.length < 3 || !(r > 0)) return s;
  const n = s.pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = s.pts[i], prev = s.pts[(i - 1 + n) % n], next = s.pts[(i + 1) % n];
    const inner = s.closed || (i > 0 && i < n - 1);
    if ((idxs && !idxs.includes(i)) || !inner || p.in || p.out || prev.out || next.in) { out.push(p); continue; }
    const v1 = { x: prev.x - p.x, y: prev.y - p.y }, v2 = { x: next.x - p.x, y: next.y - p.y };
    const l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
    if (l1 < 1e-9 || l2 < 1e-9) { out.push(p); continue; }
    const u1 = { x: v1.x / l1, y: v1.y / l1 }, u2 = { x: v2.x / l2, y: v2.y / l2 };
    const cos = clamp(u1.x * u2.x + u1.y * u2.y, -1, 1), theta = Math.acos(cos);
    if (theta < 1e-3 || Math.PI - theta < 1e-3) { out.push(p); continue; }
    let t = mode === 'round' ? r / Math.tan(theta / 2) : r;
    t = Math.min(t, l1 / 2, l2 / 2);
    const a = { x: p.x + u1.x * t, y: p.y + u1.y * t }, b = { x: p.x + u2.x * t, y: p.y + u2.y * t };
    if (mode === 'chamfer') { out.push(a, b); continue; }
    if (mode === 'scallop') {
      const h = (4 / 3) * Math.tan(theta / 4) * t;
      const w1 = { x: u2.x - cos * u1.x, y: u2.y - cos * u1.y }, w2 = { x: u1.x - cos * u2.x, y: u1.y - cos * u2.y };
      const m1 = Math.hypot(w1.x, w1.y) || 1, m2 = Math.hypot(w2.x, w2.y) || 1;
      out.push({ ...a, out: { x: a.x + (w1.x / m1) * h, y: a.y + (w1.y / m1) * h } }, { ...b, in: { x: b.x + (w2.x / m2) * h, y: b.y + (w2.y / m2) * h } });
      continue;
    }
    const rr = t * Math.tan(theta / 2), h = (4 / 3) * Math.tan((Math.PI - theta) / 4) * rr;
    out.push({ ...a, out: { x: a.x - u1.x * h, y: a.y - u1.y * h } }, { ...b, in: { x: b.x - u2.x * h, y: b.y - u2.y * h } });
  }
  return { ...s, pts: out };
}

// ---------- node editing ----------
const strip = (p, k) => { const o = { ...p }; delete o[k]; return o; };
export function reverseNodes(pts) {
  return pts.slice().reverse().map(p => { const o = { ...p, in: p.out, out: p.in }; if (!o.in) delete o.in; if (!o.out) delete o.out; return o; });
}
/** insert a node at parameter t of segment i */
export function splitSegment(s, i, t) {
  const g = segAt(s, i), pts = s.pts.map(p => ({ ...p }));
  let node;
  if (!g.curve) node = { x: g.a.x + (g.b.x - g.a.x) * t, y: g.a.y + (g.b.y - g.a.y) * t };
  else {
    const L = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const p01 = L(g.a, g.c1), p12 = L(g.c1, g.c2), p23 = L(g.c2, g.b), p012 = L(p01, p12), p123 = L(p12, p23), m = L(p012, p123);
    pts[i].out = p01; pts[g.j].in = p23;
    node = { x: m.x, y: m.y, in: p012, out: p123, type: 'smooth' };
  }
  pts.splice(i + 1, 0, node);
  return { shape: { ...s, pts }, index: i + 1 };
}
export function deleteNode(s, i) {
  if (s.pts.length <= 2) return null;
  const pts = s.pts.filter((_, k) => k !== i);
  return { ...s, pts, closed: s.closed && pts.length > 2 };
}
/** remove segment i (Corel "Virtual segment delete" / Shape tool "Break") -> 0, 1 or 2 shapes */
export function deleteSegment(s, i) {
  const n = s.pts.length;
  if (s.closed) {
    const pts = [];
    for (let k = 1; k <= n; k++) pts.push({ ...s.pts[(i + k) % n] });
    pts[0] = strip(pts[0], 'in'); pts[n - 1] = strip(pts[n - 1], 'out');
    return [{ ...s, closed: false, pts }];
  }
  const left = s.pts.slice(0, i + 1).map(p => ({ ...p })), right = s.pts.slice(i + 1).map(p => ({ ...p }));
  if (left.length) left[left.length - 1] = strip(left[left.length - 1], 'out');
  if (right.length) right[0] = strip(right[0], 'in');
  const out = [];
  if (left.length >= 2) out.push({ ...s, pts: left });
  if (right.length >= 2) out.push({ ...s, id: uid(), pts: right });
  return out;
}
/** Shape tool "Break curve" at node i */
export function breakAtNode(s, i) {
  const n = s.pts.length;
  if (s.closed) {
    const pts = [];
    for (let k = 0; k <= n; k++) pts.push({ ...s.pts[(i + k) % n] });
    pts[0] = strip(pts[0], 'in'); pts[n] = strip(pts[n], 'out');
    return [{ ...s, closed: false, pts }];
  }
  if (i <= 0 || i >= n - 1) return [s];
  return [
    { ...s, pts: s.pts.slice(0, i + 1).map((p, k) => (k === i ? strip(p, 'out') : { ...p })) },
    { ...s, id: uid(), pts: s.pts.slice(i).map((p, k) => (k === 0 ? strip(p, 'in') : { ...p })) },
  ];
}
/** join two end nodes (same open path -> close it; two paths -> one path) */
export function joinNodes(A, ia, B, ib) {
  const endA = ia === 0 || ia === A.pts.length - 1, endB = ib === 0 || ib === B.pts.length - 1;
  if (A.closed || B.closed || !endA || !endB) return null;
  if (A.id === B.id) {
    if (ia === ib || A.pts.length < 3) return null;
    const pts = A.pts.map(p => ({ ...p })), f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-3) { if (l.in) f.in = l.in; pts.pop(); }
    return { ...A, pts, closed: true };
  }
  let a = ia === 0 ? reverseNodes(A.pts) : A.pts.map(p => ({ ...p }));
  let b = ib === B.pts.length - 1 ? reverseNodes(B.pts) : B.pts.map(p => ({ ...p }));
  const la = a[a.length - 1], fb = b[0];
  if (Math.hypot(la.x - fb.x, la.y - fb.y) < 1e-3) { a = a.slice(0, -1); b = [{ ...fb, ...(la.in ? { in: la.in } : {}) }, ...b.slice(1)]; }
  return { ...A, pts: [...a, ...b], closed: false };
}
export function segToLine(s, i) {
  const g = segAt(s, i), pts = s.pts.map(p => ({ ...p }));
  delete pts[i].out; delete pts[g.j].in;
  return { ...s, pts };
}
export function segToCurve(s, i) {
  const g = segAt(s, i);
  if (g.curve) return s;
  const pts = s.pts.map(p => ({ ...p })), a = g.a, b = g.b;
  pts[i].out = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 };
  pts[g.j].in = { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 };
  return { ...s, pts };
}
export function setNodeType(s, i, type) {
  const pts = s.pts.map(p => ({ ...p })), p = pts[i];
  p.type = type;
  if (type !== 'cusp' && p.in && p.out) {
    let dx = p.out.x - p.in.x, dy = p.out.y - p.in.y;
    const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
    let li = Math.hypot(p.in.x - p.x, p.in.y - p.y), lo = Math.hypot(p.out.x - p.x, p.out.y - p.y);
    if (type === 'symmetric') li = lo = (li + lo) / 2;
    p.in = { x: p.x - dx * li, y: p.y - dy * li }; p.out = { x: p.x + dx * lo, y: p.y + dy * lo };
  }
  return { ...s, pts };
}
/** move handle `part` of node i to q, keeping smooth/symmetric nodes smooth */
export function moveHandle(s, i, part, q) {
  const pts = s.pts.map(p => ({ ...p })), p = pts[i], other = part === 'in' ? 'out' : 'in';
  p[part] = { x: q.x, y: q.y };
  if (p[other] && (p.type === 'smooth' || p.type === 'symmetric')) {
    const dx = p.x - q.x, dy = p.y - q.y, m = Math.hypot(dx, dy) || 1;
    const len = p.type === 'symmetric' ? m : Math.hypot(p[other].x - p.x, p[other].y - p.y);
    p[other] = { x: p.x + (dx / m) * len, y: p.y + (dy / m) * len };
  }
  return { ...s, pts };
}
export function moveNode(s, i, q) {
  const pts = s.pts.map(p => ({ ...p })), p = pts[i], dx = q.x - p.x, dy = q.y - p.y;
  pts[i] = { ...p, x: q.x, y: q.y, ...(p.in ? { in: { x: p.in.x + dx, y: p.in.y + dy } } : {}), ...(p.out ? { out: { x: p.out.x + dx, y: p.out.y + dy } } : {}) };
  return { ...s, pts };
}

// ---------- knife ----------
function segInter(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (Math.abs(d) < 1e-12) return null;
  const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return t < 0 || t > 1 || u < 0 || u > 1 ? null : { t, u };
}
/** cut a path along the line a-b; returns the resulting shapes (the input shape if untouched) */
export function knifeShape(s, a, b) {
  if (!isPath(s)) return [s];
  const P = flatten(s), n = P.length, segN = s.closed ? n : n - 1, hits = [];
  for (let k = 0; k < segN; k++) {
    const q = P[(k + 1) % n], r = segInter(P[k], q, a, b);
    if (r) hits.push({ k, t: r.t, x: P[k].x + (q.x - P[k].x) * r.t, y: P[k].y + (q.y - P[k].y) * r.t });
  }
  const uniq = hits.sort((p, q) => p.k + p.t - (q.k + q.t)).filter((h, i, arr) => !i || Math.hypot(h.x - arr[i - 1].x, h.y - arr[i - 1].y) > 1e-6);
  if (!uniq.length) return [s];
  const make = (pts, closed, keepId) => ({ ...s, id: keepId ? s.id : uid(), pts: pts.map(pt), closed });
  const pieces = [];
  if (!s.closed) {
    let cur = [P[0]], hi = 0;
    for (let k = 0; k < n - 1; k++) {
      while (hi < uniq.length && uniq[hi].k === k) { const X = { x: uniq[hi].x, y: uniq[hi].y }; cur.push(X); pieces.push(cur); cur = [X]; hi++; }
      cur.push(P[k + 1]);
    }
    pieces.push(cur);
    return pieces.map(c => cleanNodes(c, false)).filter(c => c.pts.length >= 2).map((c, i) => make(c.pts, false, i === 0));
  }
  const walk = (h1, h2) => { // along the closed ring from hit h1 to hit h2
    const out = [{ x: h1.x, y: h1.y }];
    if (!(h1.k === h2.k && h2.t >= h1.t)) {
      let k = (h1.k + 1) % n, guard = 0;
      while (guard++ <= n) { out.push(P[k]); if (k === h2.k) break; k = (k + 1) % n; }
    }
    out.push({ x: h2.x, y: h2.y });
    return out;
  };
  if (uniq.length === 2) {
    return [walk(uniq[0], uniq[1]), walk(uniq[1], uniq[0])].map(c => cleanNodes(c, true)).filter(c => c.pts.length >= 3).map((c, i) => make(c.pts, true, i === 0));
  }
  for (let i = 0; i < uniq.length; i++) pieces.push(walk(uniq[i], uniq[(i + 1) % uniq.length]));
  return pieces.map(c => cleanNodes(c, false)).filter(c => c.pts.length >= 2).map((c, i) => make(c.pts, false, i === 0));
}

// ---------- virtual segment delete ----------
const boxHit = (a, b) => a && b && a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
function cumSegs(P, closed) {
  const segs = [], n = P.length, m = closed ? n : n - 1;
  let L = 0;
  for (let k = 0; k < m; k++) { const a = P[k], b = P[(k + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y); segs.push({ a, b, s0: L, l }); L += l; }
  return { segs, L };
}
function pointAtLen(segs, s) {
  for (const g of segs) if (s <= g.s0 + g.l + 1e-9) { const t = g.l ? clamp((s - g.s0) / g.l, 0, 1) : 0; return { x: g.a.x + (g.b.x - g.a.x) * t, y: g.a.y + (g.b.y - g.a.y) * t }; }
  const g = segs[segs.length - 1];
  return pt(g.b);
}
function subPolyline(segs, s0, s1) {
  const out = [pointAtLen(segs, s0)];
  for (const g of segs) if (g.s0 > s0 + 1e-9 && g.s0 < s1 - 1e-9) out.push(pt(g.a));
  out.push(pointAtLen(segs, s1));
  return out;
}
/** Corel "Virtual segment delete": remove the part of s around p between its nearest intersections with other shapes */
export function virtualSegmentDelete(s, p, others) {
  if (!isPath(s)) return [s];
  const P = flatten(s), { segs, L } = cumSegs(P, !!s.closed);
  if (!segs.length) return [];
  let best = Infinity, sh = 0;
  for (const g of segs) { const r = segDist(p, g.a, g.b); if (r.d < best) { best = r.d; sh = g.s0 + r.t * g.l; } }
  const bb = bboxOf([s]), cuts = [];
  for (const o of others) {
    if (o.id === s.id || !boxHit(bb, bboxOf([o]))) continue;
    for (const poly of segPolys(o)) for (let m = 0; m < poly.length - 1; m++) for (const g of segs) {
      const r = segInter(g.a, g.b, poly[m], poly[m + 1]);
      if (r) cuts.push(g.s0 + r.t * g.l);
    }
  }
  const eps = 1e-6, make = pts => { const c = cleanNodes(pts, false); return c.pts.length >= 2 ? { ...s, id: uid(), pts: c.pts, closed: false } : null; };
  if (!s.closed) {
    const bounds = [0, ...cuts.filter(c => c > eps && c < L - eps), L].sort((a, b) => a - b);
    let a = 0, b = L;
    for (let i = 0; i < bounds.length - 1; i++) if (sh >= bounds[i] - eps && sh <= bounds[i + 1] + eps) { a = bounds[i]; b = bounds[i + 1]; break; }
    const out = [];
    if (a > eps) out.push(make(subPolyline(segs, 0, a)));
    if (b < L - eps) out.push(make(subPolyline(segs, b, L)));
    return out.filter(Boolean);
  }
  const cs = [...new Set(cuts.map(c => Math.round(c * 1e6) / 1e6))].sort((a, b) => a - b);
  if (cs.length < 2) return [];
  let keep = null;
  for (let i = 0; i < cs.length - 1; i++) if (sh >= cs[i] && sh <= cs[i + 1]) { keep = [...subPolyline(segs, cs[i + 1], L), ...subPolyline(segs, 0, cs[i]).slice(1)]; break; }
  if (!keep) keep = subPolyline(segs, cs[0], cs[cs.length - 1]);
  const r = make(keep);
  return r ? [r] : [];
}

// ---------- align & distribute ----------
export function alignDelta(box, target, mode) {
  switch (mode) {
    case 'left': return { dx: target.x - box.x, dy: 0 };
    case 'right': return { dx: target.x + target.w - box.x - box.w, dy: 0 };
    case 'cx': return { dx: target.x + target.w / 2 - box.x - box.w / 2, dy: 0 };
    case 'top': return { dx: 0, dy: target.y - box.y };
    case 'bottom': return { dx: 0, dy: target.y + target.h - box.y - box.h };
    case 'cy': return { dx: 0, dy: target.y + target.h / 2 - box.y - box.h / 2 };
    default: return { dx: 0, dy: 0 };
  }
}
/** items: [{key, box}] -> Map key -> {dx, dy}; mode 'center' (equal centre spacing) or 'gap' (equal gaps) */
export function distributeDeltas(items, axis, mode) {
  const res = new Map();
  if (items.length < 3) return res;
  const P = axis === 'x' ? 'x' : 'y', S = axis === 'x' ? 'w' : 'h';
  const sorted = items.slice().sort((a, b) => a.box[P] + a.box[S] / 2 - (b.box[P] + b.box[S] / 2));
  const first = sorted[0].box, last = sorted[sorted.length - 1].box;
  if (mode === 'gap') {
    const total = last[P] + last[S] - first[P], used = sorted.reduce((a, i) => a + i.box[S], 0), gap = (total - used) / (sorted.length - 1);
    let at = first[P];
    for (const it of sorted) { const d = at - it.box[P]; res.set(it.key, axis === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d }); at += it.box[S] + gap; }
  } else {
    const c0 = first[P] + first[S] / 2, c1 = last[P] + last[S] / 2, step = (c1 - c0) / (sorted.length - 1);
    sorted.forEach((it, i) => { const d = c0 + step * i - (it.box[P] + it.box[S] / 2); res.set(it.key, axis === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d }); });
  }
  return res;
}

// ---------- dimensions ----------
export function dimGeom(s) {
  const { a, b, o } = s;
  let p1, p2, len;
  if (s.mode === 'h') { p1 = { x: a.x, y: o.y }; p2 = { x: b.x, y: o.y }; len = Math.abs(b.x - a.x); }
  else if (s.mode === 'v') { p1 = { x: o.x, y: a.y }; p2 = { x: o.x, y: b.y }; len = Math.abs(b.y - a.y); }
  else {
    const dx = b.x - a.x, dy = b.y - a.y;
    len = Math.hypot(dx, dy);
    const m = len || 1, nx = -dy / m, ny = dx / m, off = (o.x - a.x) * nx + (o.y - a.y) * ny;
    p1 = { x: a.x + nx * off, y: a.y + ny * off }; p2 = { x: b.x + nx * off, y: b.y + ny * off };
  }
  let ang = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
  if (ang > 90.01) ang -= 180; else if (ang < -89.99) ang += 180;
  return { p1, p2, len, ang, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } };
}
export function dimSVG(s, color, sw, fontSize) {
  const g = dimGeom(s), f = r3, tick = fontSize * 0.45;
  const dx = g.p2.x - g.p1.x, dy = g.p2.y - g.p1.y, m = Math.hypot(dx, dy) || 1, ux = dx / m, uy = dy / m;
  const ar = (Math.abs(g.ang) > 90 ? -1 : 1), tx = g.mid.x + uy * fontSize * 0.45 * ar, ty = g.mid.y - ux * fontSize * 0.45 * ar;
  const tk = p => `<line x1="${f(p.x - ((ux - uy) * tick) / 2)}" y1="${f(p.y - ((uy + ux) * tick) / 2)}" x2="${f(p.x + ((ux - uy) * tick) / 2)}" y2="${f(p.y + ((uy + ux) * tick) / 2)}"/>`;
  return `<g stroke="${color}" stroke-width="${f(sw)}" fill="none"><line x1="${f(s.a.x)}" y1="${f(s.a.y)}" x2="${f(g.p1.x)}" y2="${f(g.p1.y)}"/><line x1="${f(s.b.x)}" y1="${f(s.b.y)}" x2="${f(g.p2.x)}" y2="${f(g.p2.y)}"/>` +
    `<line x1="${f(g.p1.x)}" y1="${f(g.p1.y)}" x2="${f(g.p2.x)}" y2="${f(g.p2.y)}"/>${tk(g.p1)}${tk(g.p2)}</g>` +
    `<text x="${f(tx)}" y="${f(ty)}" fill="${color}" stroke="none" font-size="${f(fontSize)}" font-family="Arial, sans-serif" text-anchor="middle" transform="rotate(${f(g.ang)} ${f(tx)} ${f(ty)})">${g.len.toFixed(1)} mm</text>`;
}

// ---------- SVG import (importSVG needs a browser DOM) ----------
function arcToCubics(x1, y1, rx, ry, phiDeg, fa, fs, x2, y2) {
  if (!rx || !ry) return [{ c1: { x: x1, y: y1 }, c2: { x: x2, y: y2 }, p: { x: x2, y: y2 } }];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (phiDeg * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { const r = Math.sqrt(lam); rx *= r; ry *= r; }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp, den = rx * rx * yp * yp + ry * ry * xp * xp;
  let co = den ? Math.sqrt(Math.max(0, num / den)) : 0;
  if (!!fa === !!fs) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), d = dt / segs, k = (4 / 3) * Math.tan(d / 4);
  const E = t => ({ x: cx + c * rx * Math.cos(t) - s * ry * Math.sin(t), y: cy + s * rx * Math.cos(t) + c * ry * Math.sin(t) });
  const D = t => ({ x: -c * rx * Math.sin(t) - s * ry * Math.cos(t), y: -s * rx * Math.sin(t) + c * ry * Math.cos(t) });
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a0 = t1 + d * i, a1 = a0 + d, p0 = E(a0), p1 = E(a1), d0 = D(a0), d1 = D(a1);
    out.push({ c1: { x: p0.x + k * d0.x, y: p0.y + k * d0.y }, c2: { x: p1.x - k * d1.x, y: p1.y - k * d1.y }, p: i === segs - 1 ? { x: x2, y: y2 } : p1 });
  }
  return out;
}
/** SVG path data -> [{ pts (nodes with handles), closed }] */
export function pathToNodes(d) {
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  const toks = [];
  let m;
  while ((m = re.exec(d))) toks.push(m[1] || parseFloat(m[2]));
  const NEED = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
  const subs = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, pcx = 0, pcy = 0, prev = '', cmd = null, i = 0;
  const n = () => toks[i++];
  const ensure = () => { if (!cur) { cur = { pts: [{ x, y }], closed: false }; subs.push(cur); } };
  const last = () => cur.pts[cur.pts.length - 1];
  const curveTo = (c1, c2, p) => { last().out = c1; cur.pts.push({ x: p.x, y: p.y, in: c2 }); };
  while (i < toks.length) {
    if (typeof toks[i] === 'string') cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'Z') { if (cur) cur.closed = true; x = sx; y = sy; cur = null; prev = 'Z'; cmd = null; continue; }
    let ok = true;
    for (let k = 0; k < NEED[C]; k++) if (typeof toks[i + k] !== 'number') ok = false;
    if (!ok) break;
    const X = v => (rel ? x + v : v), Y = v => (rel ? y + v : v);
    if (C === 'M') {
      const a = n(), b = n(); x = X(a); y = Y(b);
      cur = { pts: [{ x, y }], closed: false }; subs.push(cur); sx = x; sy = y; cmd = rel ? 'l' : 'L';
    } else if (C === 'L') { ensure(); const a = n(), b = n(); x = X(a); y = Y(b); cur.pts.push({ x, y }); }
    else if (C === 'H') { ensure(); x = X(n()); cur.pts.push({ x, y }); }
    else if (C === 'V') { ensure(); y = Y(n()); cur.pts.push({ x, y }); }
    else if (C === 'C' || C === 'S') {
      ensure();
      let c1;
      if (C === 'C') { const a = n(), b = n(); c1 = { x: X(a), y: Y(b) }; }
      else c1 = prev === 'C' || prev === 'S' ? { x: 2 * x - pcx, y: 2 * y - pcy } : { x, y };
      const a2 = n(), b2 = n(), e = n(), f = n(), c2 = { x: X(a2), y: Y(b2) }, p = { x: X(e), y: Y(f) };
      curveTo(c1, c2, p); pcx = c2.x; pcy = c2.y; x = p.x; y = p.y;
    } else if (C === 'Q' || C === 'T') {
      ensure();
      let q;
      if (C === 'Q') { const a = n(), b = n(); q = { x: X(a), y: Y(b) }; }
      else q = prev === 'Q' || prev === 'T' ? { x: 2 * x - pcx, y: 2 * y - pcy } : { x, y };
      const e = n(), f = n(), p = { x: X(e), y: Y(f) };
      curveTo({ x: x + (2 / 3) * (q.x - x), y: y + (2 / 3) * (q.y - y) }, { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, p);
      pcx = q.x; pcy = q.y; x = p.x; y = p.y;
    } else if (C === 'A') {
      ensure();
      const rx = n(), ry = n(), rot = n(), fa = n(), fs = n(), e = n(), f = n(), ex = X(e), ey = Y(f);
      for (const c of arcToCubics(x, y, rx, ry, rot, fa, fs, ex, ey)) curveTo(c.c1, c.c2, c.p);
      x = ex; y = ey;
    }
    prev = C;
  }
  return subs.map(sp => cleanNodes(sp.pts, sp.closed));
}
const nums = str => (str || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)?.map(Number) || [];
export function elementNodes(el) {
  const a = k => parseFloat(el.getAttribute(k)) || 0;
  const tag = el.tagName.toLowerCase().replace(/^.*:/, '');
  switch (tag) {
    case 'path': return pathToNodes(el.getAttribute('d') || '');
    case 'line': return [{ pts: [{ x: a('x1'), y: a('y1') }, { x: a('x2'), y: a('y2') }], closed: false }];
    case 'rect': {
      const s = { pts: rectNodes(a('x'), a('y'), a('width'), a('height')), closed: true }, r = a('rx') || a('ry');
      return [r > 0 ? filletShape(s, null, r) : s];
    }
    case 'polyline':
    case 'polygon': {
      const v = nums(el.getAttribute('points')), pts = [];
      for (let k = 0; k + 1 < v.length; k += 2) pts.push({ x: v[k], y: v[k + 1] });
      return [{ pts, closed: tag === 'polygon' }];
    }
    case 'circle': return [{ pts: ellipseNodes(a('cx'), a('cy'), a('r'), a('r')), closed: true }];
    case 'ellipse': return [{ pts: ellipseNodes(a('cx'), a('cy'), a('rx'), a('ry')), closed: true }];
    default: return [];
  }
}
export function toMM(v) {
  const m = /^([\d.]+)\s*(mm|cm|in|pt|pc|px)?$/i.exec((v || '').trim());
  if (!m) return null;
  return parseFloat(m[1]) * { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 }[(m[2] || 'px').toLowerCase()];
}
export function rgbToHex(c) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
  return m ? '#' + [m[1], m[2], m[3]].map(v => (+v).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}
export function guessType(hex, dashed) {
  if (!hex) return 'cut';
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  if (r < 120 && (g > 140 || b > 140)) return g > 140 && b < 100 ? 'bleed' : 'crease';
  if (r > 200 && g > 120 && b < 80) return 'perf';
  return dashed ? 'crease' : 'cut';
}
export function importSVG(text, layer = 'L1') {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const src = doc.documentElement;
  if (!src || src.tagName.toLowerCase().indexOf('svg') < 0) throw new Error('Not an SVG file');
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-100000px;top:0;width:2000px;height:2000px;visibility:hidden;pointer-events:none';
  const svg = document.importNode(src, true);
  host.appendChild(svg);
  document.body.appendChild(host);
  try {
    const vb = svg.viewBox && svg.viewBox.baseVal, wAttr = src.getAttribute('width') || '';
    const wmm = toMM(wAttr);
    let scale = /Illustrator/i.test(text.slice(0, 2000)) ? 25.4 / 72 : 25.4 / 96;
    if (vb && vb.width && wmm && /(mm|cm|in|pt|pc)\s*$/i.test(wAttr)) scale = wmm / vb.width;
    const rootCTM = svg.getScreenCTM(), out = [];
    svg.querySelectorAll('path,line,rect,polyline,polygon,circle,ellipse').forEach(el => {
      if (el.closest('defs,clipPath,mask,symbol,pattern,marker')) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return;
      const hex = rgbToHex(cs.stroke) || (cs.stroke === 'none' ? rgbToHex(cs.fill) : null);
      const dashed = cs.strokeDasharray && cs.strokeDasharray !== 'none';
      const elCTM = el.getScreenCTM();
      const M = rootCTM && elCTM ? rootCTM.inverse().multiply(elCTM) : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      const fn = p => ({ x: (M.a * p.x + M.c * p.y + M.e) * scale, y: (M.b * p.x + M.d * p.y + M.f) * scale });
      for (const sub of elementNodes(el)) {
        if (sub.pts.length < 2) continue;
        out.push(mapShape({ id: uid(), pts: sub.pts, closed: sub.closed, line: guessType(hex, dashed), srcColor: hex || '#000000', layer }, fn));
      }
    });
    return out;
  } finally { host.remove(); }
}

// ---------- DXF ----------
export function importDXF(text, layer = 'L1') {
  const L = text.split(/\r?\n/), P = [];
  for (let i = 0; i + 1 < L.length; i += 2) P.push([parseInt(L[i].trim(), 10), L[i + 1].trim()]);
  let i = P.findIndex(([c, v]) => c === 2 && v === 'ENTITIES');
  if (i < 0) i = 0;
  const ents = [];
  let cur = null;
  for (i++; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 0) { if (cur) ents.push(cur); if (v === 'ENDSEC') { cur = null; break; } cur = { type: v, codes: [] }; }
    else if (cur) cur.codes.push([c, v]);
  }
  if (cur) ents.push(cur);
  const typeFor = l => (/crease|fold|rill|score|crs/i.test(l) ? 'crease' : /perf/i.test(l) ? 'perf' : /bleed/i.test(l) ? 'bleed' : 'cut');
  const get = (e, c) => e.codes.find(x => x[0] === c)?.[1];
  const num = (e, c) => parseFloat(get(e, c)) || 0;
  const out = [];
  const add = (pts, closed, lay) => {
    if (/^dim/i.test(lay)) return;
    const cl = cleanNodes(pts, closed);
    if (cl.pts.length >= 2) out.push({ id: uid(), pts: cl.pts, closed: cl.closed, line: typeFor(lay), srcColor: 'layer:' + lay, layer });
  };
  let poly = null;
  for (const e of ents) {
    const lay = get(e, 8) || '0';
    if (e.type === 'LINE') add([{ x: num(e, 10), y: -num(e, 20) }, { x: num(e, 11), y: -num(e, 21) }], false, lay);
    else if (e.type === 'LWPOLYLINE') {
      const pts = [];
      let x = null;
      for (const [c, v] of e.codes) { if (c === 10) x = parseFloat(v); else if (c === 20 && x !== null) { pts.push({ x, y: -parseFloat(v) }); x = null; } }
      add(pts, (num(e, 70) & 1) === 1, lay);
    } else if (e.type === 'POLYLINE') poly = { pts: [], closed: (num(e, 70) & 1) === 1, lay };
    else if (e.type === 'VERTEX' && poly) poly.pts.push({ x: num(e, 10), y: -num(e, 20) });
    else if (e.type === 'SEQEND' && poly) { add(poly.pts, poly.closed, poly.lay); poly = null; }
    else if (e.type === 'ARC' || e.type === 'CIRCLE') {
      const cx = num(e, 10), cy = num(e, 20), r = num(e, 40);
      let a0 = e.type === 'ARC' ? num(e, 50) : 0, a1 = e.type === 'ARC' ? num(e, 51) : 360;
      if (a1 <= a0) a1 += 360;
      const steps = Math.max(4, Math.ceil((a1 - a0) / 7.5)), pts = [];
      for (let k = 0; k <= steps; k++) { const t = ((a0 + ((a1 - a0) * k) / steps) * Math.PI) / 180; pts.push({ x: cx + r * Math.cos(t), y: -(cy + r * Math.sin(t)) }); }
      add(pts, e.type === 'CIRCLE', lay);
    }
  }
  return out;
}
export function buildDXF(shapes) {
  const b = bboxOf(shapes), H = b.y + b.h, o = ['0', 'SECTION', '2', 'ENTITIES'];
  const line = (lay, col, p, q) => o.push('0', 'LINE', '8', lay, '62', String(col), '10', String(r3(p.x - b.x)), '20', String(r3(H - p.y)), '30', '0', '11', String(r3(q.x - b.x)), '21', String(r3(H - q.y)), '31', '0');
  for (const s of shapes) {
    if (isText(s)) {
      o.push('0', 'TEXT', '8', 'TEXT', '62', '7', '10', String(r3(s.x - b.x)), '20', String(r3(H - s.y)), '30', '0', '40', String(r3(s.size)), '1', String(s.text || '').replace(/[\r\n]+/g, ' '), '50', String(r3(-(s.angle || 0))));
      continue;
    }
    const lay = isDim(s) ? 'DIMENSIONS' : s.line.toUpperCase(), col = isDim(s) ? 8 : DXF_COLOR[s.line];
    for (const poly of segPolys(s)) for (let k = 1; k < poly.length; k++) line(lay, col, poly[k - 1], poly[k]);
  }
  o.push('0', 'ENDSEC', '0', 'EOF');
  return o.join('\n');
}
const xmlEsc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function textSVG(s, fill, extra = '') {
  const f = r3;
  return `<text x="${f(s.x)}" y="${f(s.y)}" font-size="${f(s.size)}" font-family="${xmlEsc(s.font || 'Arial')}, sans-serif" fill="${fill}"${s.angle ? ` transform="rotate(${f(s.angle)} ${f(s.x)} ${f(s.y)})"` : ''}${extra} xml:space="preserve">${xmlEsc(s.text || '')}</text>`;
}
/** typeColors: only line-type colours, no fills / texts (for the 3D fold) */
export function buildSVG(shapes, { dims = true, texts = true, typeColors = false, title = 'Fold Lab dieline' } = {}) {
  const list = shapes.filter(s => (dims || !isDim(s)) && (texts || !isText(s))), b = bboxOf(list), m = 5;
  const W = r3(b.w + 2 * m), H = r3(b.h + 2 * m), mv = s => translateShape(s, m - b.x, m - b.y);
  const groups = LINE_ORDER.map(t => {
    const ls = list.filter(s => isPath(s) && s.line === t);
    if (!ls.length) return '';
    const lt = LINE_TYPES[t], dash = lt.dash ? ` stroke-dasharray="${lt.dash.join(' ')}"` : '';
    const attrs = s => (typeColors ? '' : `${s.color ? ` stroke="${s.color}"` : ''}${s.pen ? ` stroke-width="${r3(s.pen)}"` : ''}${s.fill && s.closed ? ` fill="${s.fill}"` : ''}`);
    return `  <g id="${t}" fill="none" stroke="${lt.color}" stroke-width="0.3"${dash}>\n${ls.map(s => `    <path d="${toD(mv(s))}"${attrs(s)}/>`).join('\n')}\n  </g>`;
  }).filter(Boolean);
  const ds = list.filter(isDim);
  if (ds.length) groups.push(`  <g id="dimensions">\n${ds.map(s => '    ' + dimSVG(mv(s), '#808080', 0.2, 3)).join('\n')}\n  </g>`);
  const ts = list.filter(isText);
  if (ts.length) groups.push(`  <g id="text" stroke="none">\n${ts.map(s => '    ' + textSVG(mv(s), s.fill || '#000000')).join('\n')}\n  </g>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">\n  <title>${title}</title>\n${groups.join('\n')}\n</svg>\n`;
}
