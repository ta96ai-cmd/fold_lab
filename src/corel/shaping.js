// Corel tab shaping: weld / trim / intersect / contour (offset) / eraser / join curves, using Clipper.
// Results are straight-segment paths (curves are flattened where an operation touches them).
import ClipperLib from 'clipper-lib';
import { flatten, uid, isPath, cleanNodes, bboxOf, joinNodes } from './core.js';
const isDim = s => !isPath(s);

const S = 1000; // mm -> clipper integer units (1 µm)
const NZ = ClipperLib.PolyFillType.pftNonZero;
const toPath = pts => pts.map(p => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) }));
const fromPath = path => path.map(p => ({ x: p.X / S, y: p.Y / S }));
const closedPaths = shapes => shapes.filter(s => !isDim(s) && s.closed && s.pts.length > 2).map(s => toPath(flatten(s)));
const overlap = (a, b, pad = 0) => a && b && a.x - pad <= b.x + b.w && b.x - pad <= a.x + a.w && a.y - pad <= b.y + b.h && b.y - pad <= a.y + a.h;

function toShapes(paths, base, closed) {
  const list = closed ? ClipperLib.Clipper.CleanPolygons(paths, 0.005 * S) : paths;
  return list.map(fromPath).map(pts => cleanNodes(pts, closed))
    .filter(c => c.pts.length >= (c.closed ? 3 : 2))
    .map(c => ({ id: uid(), line: base.line, layer: base.layer, pts: c.pts, closed: c.closed }));
}
/** clip one shape (open or closed) by closed clip polygons */
function clipShape(s, clip, type) {
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(flatten(s)), ClipperLib.PolyType.ptSubject, !!s.closed);
  c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  if (s.closed) {
    const sol = new ClipperLib.Paths();
    c.Execute(type, sol, NZ, NZ);
    return toShapes(sol, s, true);
  }
  const tree = new ClipperLib.PolyTree();
  c.Execute(type, tree, NZ, NZ);
  return toShapes(ClipperLib.Clipper.OpenPathsFromPolyTree(tree), s, false);
}

/** Weld: union of the closed shapes. Returns { add, remove } */
export function weld(shapes) {
  const closed = shapes.filter(s => !isDim(s) && s.closed && s.pts.length > 2);
  if (closed.length < 2) return null;
  const c = new ClipperLib.Clipper();
  c.AddPaths(closedPaths(closed), ClipperLib.PolyType.ptSubject, true);
  const sol = new ClipperLib.Paths();
  c.Execute(ClipperLib.ClipType.ctUnion, sol, NZ, NZ);
  const base = closed[closed.length - 1];
  return { add: toShapes(sol, base, true), remove: closed.map(s => s.id) };
}
/** Trim: target minus the (closed) source shapes. Target may be an open line. */
export function trim(target, sources, keepSources = true) {
  const clip = closedPaths(sources.filter(s => s.id !== target.id));
  if (!clip.length || isDim(target)) return null;
  const add = overlap(bboxOf([target]), bboxOf(sources)) ? clipShape(target, clip, ClipperLib.ClipType.ctDifference) : [target];
  return { add, remove: [target.id, ...(keepSources ? [] : sources.map(s => s.id))] };
}
/** Intersect: the part of the target inside the source shapes (originals kept by default, like Corel) */
export function intersect(target, sources, keepOriginals = true) {
  const clip = closedPaths(sources.filter(s => s.id !== target.id));
  if (!clip.length || isDim(target)) return null;
  const add = clipShape(target, clip, ClipperLib.ClipType.ctIntersection);
  return { add, remove: keepOriginals ? [] : [target.id, ...sources.map(s => s.id)] };
}
/** Contour: parallel outline(s) at `dist` mm outside (or inside) each shape */
export function contour(shapes, dist, { steps = 1, inside = false, join = 'round', line } = {}) {
  const jt = { round: ClipperLib.JoinType.jtRound, miter: ClipperLib.JoinType.jtMiter, square: ClipperLib.JoinType.jtSquare }[join] ?? ClipperLib.JoinType.jtRound;
  const out = [];
  for (const s of shapes) {
    if (isDim(s) || s.pts.length < 2) continue;
    let p = toPath(flatten(s));
    if (s.closed && !ClipperLib.Clipper.Orientation(p)) p = p.slice().reverse();
    const co = new ClipperLib.ClipperOffset(4, 0.01 * S);
    co.AddPath(p, jt, s.closed ? ClipperLib.EndType.etClosedPolygon : ClipperLib.EndType.etOpenRound);
    for (let k = 1; k <= steps; k++) {
      const sol = new ClipperLib.Paths();
      co.Execute(sol, (s.closed && inside ? -1 : 1) * dist * k * S);
      out.push(...toShapes(sol, { line: line || s.line, layer: s.layer }, true));
    }
  }
  return out;
}
/** Eraser: remove everything under a round brush stroke of `width` mm */
export function erase(shapes, stroke, width) {
  if (stroke.length < 1) return null;
  const pts = stroke.length === 1 ? [stroke[0], { x: stroke[0].x + 0.001, y: stroke[0].y }] : stroke;
  const co = new ClipperLib.ClipperOffset(2, 0.01 * S);
  co.AddPath(toPath(pts), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
  const brush = new ClipperLib.Paths();
  co.Execute(brush, (width / 2) * S);
  const bb = bboxOf([{ pts }]);
  const add = [], remove = [];
  for (const s of shapes) {
    if (isDim(s) || !overlap(bboxOf([s]), bb, width)) continue;
    const res = clipShape(s, brush, ClipperLib.ClipType.ctDifference);
    const before = flatten(s).length;
    if (res.length === 1 && res[0].pts.length === before && res[0].closed === !!s.closed) continue; // untouched
    remove.push(s.id); add.push(...res);
  }
  return remove.length ? { add, remove } : null;
}
/** Join curves: chain open paths whose end nodes are within `tol` mm (closes loops too). */
export function joinCurves(shapes, tol = 0.1) {
  let list = shapes.filter(s => !isDim(s)).map(s => ({ ...s, pts: s.pts.map(p => ({ ...p })) }));
  const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
  let changed = true, guard = 0;
  while (changed && guard++ < 10000) {
    changed = false;
    for (let a = 0; a < list.length && !changed; a++) {
      const A = list[a];
      if (A.closed || A.pts.length < 2) continue;
      const ea = [0, A.pts.length - 1];
      if (A.pts.length > 2 && near(A.pts[0], A.pts[ea[1]])) {
        A.pts[ea[1]] = { ...A.pts[ea[1]], x: A.pts[0].x, y: A.pts[0].y };
        list[a] = joinNodes(A, 0, A, ea[1]); changed = true; break;
      }
      for (let b = a + 1; b < list.length && !changed; b++) {
        const B = list[b];
        if (B.closed || B.line !== A.line) continue;
        for (const ia of ea) for (const ib of [0, B.pts.length - 1]) {
          if (changed || !near(A.pts[ia], B.pts[ib])) continue;
          B.pts[ib] = { ...B.pts[ib], x: A.pts[ia].x, y: A.pts[ia].y };
          const j = joinNodes(A, ia, B, ib);
          if (j) { list[a] = j; list.splice(b, 1); changed = true; }
        }
      }
    }
  }
  return list;
}
