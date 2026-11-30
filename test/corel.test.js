import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pathToNodes, importDXF, buildDXF, buildSVG, guessType, cleanNodes, bboxOf, shapeLen, hitShape, normalize, flatten,
  ellipseNodes, rectNodes, filletShape, splitSegment, deleteSegment, breakAtNode, joinNodes, knifeShape,
  rotateShape, scaleShape, alignDelta, distributeDeltas, dimGeom, toD, segToCurve, segToLine, polygonNodes, virtualSegmentDelete,
} from '../src/corel/core.js';
import { weld, trim, intersect, contour, erase, joinCurves } from '../src/corel/shaping.js';

const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
const rect = (x = 0, y = 0, w = 100, h = 50, line = 'cut') => ({ id: 'r' + x + y + w, line, layer: 'L1', closed: true, pts: rectNodes(x, y, w, h) });
const line = (a, b, ln = 'cut') => ({ id: 'l' + a.x + a.y + b.x + b.y, line: ln, layer: 'L1', closed: false, pts: [a, b] });

test('path parser keeps curves as Bezier nodes', () => {
  const [a] = pathToNodes('M0 0 L10 0 L10 10 Z');
  assert.equal(a.closed, true);
  assert.equal(a.pts.length, 3);
  const [c] = pathToNodes('M0 0 C 10 0 10 10 20 10');
  assert.deepEqual(c.pts[0].out, { x: 10, y: 0 });
  assert.deepEqual(c.pts[1].in, { x: 10, y: 10 });
  const [arc] = pathToNodes('M0 0 A 10 10 0 0 1 20 0');
  const end = arc.pts[arc.pts.length - 1];
  assert.ok(near(end.x, 20) && near(end.y, 0));
  assert.ok(flatten({ pts: arc.pts }).some(p => Math.abs(p.y) > 9.9));
  assert.equal(pathToNodes('m5 5 h10 v10 h-10 z')[0].pts.length, 4);
});

test('ellipse length and bbox', () => {
  const e = { pts: ellipseNodes(0, 0, 10, 10), closed: true };
  assert.ok(near(shapeLen(e), 2 * Math.PI * 10, 0.05));
  const b = bboxOf([e]);
  assert.ok(near(b.w, 20, 0.01) && near(b.h, 20, 0.01));
  assert.match(toD(e), /C.*Z$/);
});

test('rule length, hit test, rotate and scale', () => {
  assert.equal(shapeLen(rect()), 300);
  assert.ok(hitShape([rect()], { x: 50, y: 1 }, 2));
  assert.equal(hitShape([rect()], { x: 50, y: 25 }, 2), null);
  const r = rotateShape(rect(), 50, 25, 90), b = bboxOf([r]);
  assert.ok(near(b.w, 50) && near(b.h, 100));
  const s = scaleShape(rect(), 0, 0, -2, 1), b2 = bboxOf([s]);
  assert.ok(near(b2.x, -200) && near(b2.w, 200));
});

test('fillet, chamfer and polygon', () => {
  const f = filletShape(rect(), null, 5);
  assert.equal(f.pts.length, 8);
  assert.ok(near(shapeLen(f), 300 - 8 * 5 + 2 * Math.PI * 5, 0.05));
  const c = filletShape(rect(), [0], 5, 'chamfer');
  assert.equal(c.pts.length, 5);
  assert.equal(polygonNodes(0, 0, 10, 10, 6).length, 6);
});

test('node editing: split, delete segment, break, join, to curve/line', () => {
  const { shape, index } = splitSegment(rect(), 0, 0.5);
  assert.equal(index, 1);
  assert.deepEqual([shape.pts[1].x, shape.pts[1].y], [50, 0]);
  const open = deleteSegment(rect(), 0);
  assert.equal(open.length, 1);
  assert.equal(open[0].closed, false);
  assert.ok(near(shapeLen(open[0]), 200));
  const two = deleteSegment({ ...rect(), closed: false }, 1);
  assert.equal(two.length, 2);
  const br = breakAtNode(rect(), 2);
  assert.equal(br[0].closed, false);
  assert.equal(br[0].pts.length, 5);
  const j = joinNodes(line({ x: 0, y: 0 }, { x: 10, y: 0 }), 1, line({ x: 10, y: 0 }, { x: 10, y: 10 }), 0);
  assert.equal(j.pts.length, 3);
  const closed = joinNodes(open[0], 0, open[0], open[0].pts.length - 1);
  assert.equal(closed.closed, true);
  const cv = segToCurve(rect(), 0);
  assert.ok(cv.pts[0].out && cv.pts[1].in);
  assert.ok(!segToLine(cv, 0).pts[0].out);
});

test('knife cuts a closed shape in two and an open line in two', () => {
  const parts = knifeShape(rect(), { x: 50, y: -10 }, { x: 50, y: 60 });
  assert.equal(parts.length, 2);
  assert.ok(parts.every(p => p.closed));
  const areas = parts.map(p => bboxOf([p]).w);
  assert.ok(near(areas[0], 50) && near(areas[1], 50));
  const lp = knifeShape(line({ x: 0, y: 0 }, { x: 100, y: 0 }), { x: 30, y: -5 }, { x: 30, y: 5 });
  assert.equal(lp.length, 2);
});

test('align and distribute', () => {
  assert.deepEqual(alignDelta({ x: 10, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: 50, h: 50 }, 'left'), { dx: -10, dy: 0 });
  const m = distributeDeltas([{ key: 'a', box: { x: 0, y: 0, w: 10, h: 10 } }, { key: 'b', box: { x: 15, y: 0, w: 10, h: 10 } }, { key: 'c', box: { x: 100, y: 0, w: 10, h: 10 } }], 'x', 'center');
  assert.ok(near(m.get('b').dx, 35));
});

test('dimension measures length', () => {
  assert.ok(near(dimGeom({ kind: 'dim', mode: 'aligned', a: { x: 0, y: 0 }, b: { x: 30, y: 40 }, o: { x: 0, y: 0 } }).len, 50));
  assert.ok(near(dimGeom({ kind: 'dim', mode: 'h', a: { x: 0, y: 0 }, b: { x: 30, y: 40 }, o: { x: 0, y: -10 } }).len, 30));
});

test('weld, trim, intersect', () => {
  const w = weld([rect(0, 0, 10, 10), rect(5, 0, 10, 10)]);
  assert.equal(w.add.length, 1);
  assert.ok(near(bboxOf(w.add).w, 15));
  const t = trim(rect(0, 0, 10, 10), [rect(5, -5, 20, 20)]);
  assert.ok(near(bboxOf(t.add).w, 5));
  const tl = trim(line({ x: -10, y: 5 }, { x: 30, y: 5 }), [rect(0, 0, 10, 10)]);
  assert.equal(tl.add.length, 2);
  const i = intersect(rect(0, 0, 10, 10), [rect(5, 0, 10, 10)]);
  assert.ok(near(bboxOf(i.add).w, 5));
});

test('contour, eraser and join curves', () => {
  const c = contour([rect(0, 0, 100, 50)], 3, { join: 'miter' });
  const b = bboxOf(c);
  assert.ok(near(b.w, 106, 0.01) && near(b.h, 56, 0.01));
  const ins = contour([rect(0, 0, 100, 50)], 3, { inside: true, join: 'miter' });
  assert.ok(near(bboxOf(ins).w, 94, 0.01));
  const e = erase([line({ x: 0, y: 0 }, { x: 100, y: 0 })], [{ x: 50, y: -5 }, { x: 50, y: 5 }], 4);
  assert.equal(e.add.length, 2);
  const joined = joinCurves([line({ x: 0, y: 0 }, { x: 10, y: 0 }), line({ x: 10, y: 0 }, { x: 10, y: 10 }), line({ x: 10, y: 10 }, { x: 0, y: 10 }), line({ x: 0, y: 10.05 }, { x: 0, y: 0 })], 0.1);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].closed, true);
});

test('DXF round trip and SVG export', () => {
  const shapes = [rect(), line({ x: 0, y: 20 }, { x: 100, y: 20 }, 'crease'), { id: 'd', kind: 'dim', mode: 'h', a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, o: { x: 0, y: -10 }, layer: 'L1' }];
  const back = importDXF(buildDXF(shapes));
  assert.equal(back.filter(s => s.line === 'cut').length, 4);
  assert.equal(back.filter(s => s.line === 'crease').length, 1);
  const b = bboxOf(normalize(back, 0));
  assert.ok(near(b.w, 100) && near(b.h, 50));
  const svg = buildSVG(shapes, { dims: false });
  assert.match(svg, /width="110mm" height="60mm"/);
  assert.match(svg, /stroke="#FF00FF"/);
  assert.doesNotMatch(svg, /dimensions/);
  assert.match(buildSVG(shapes), /100\.0 mm/);
});

test('colour guess and cleanNodes', () => {
  assert.equal(guessType('#00FFFF'), 'crease');
  assert.equal(guessType('#000000'), 'cut');
  const c = cleanNodes([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }], false);
  assert.equal(c.closed, true);
  assert.equal(c.pts.length, 3);
});

test('virtual segment delete trims a line between crossings', () => {
  const l = line({ x: 0, y: 0 }, { x: 100, y: 0 });
  const others = [line({ x: 30, y: -10 }, { x: 30, y: 10 }), line({ x: 60, y: -10 }, { x: 60, y: 10 })];
  const res = virtualSegmentDelete(l, { x: 45, y: 0.2 }, [l, ...others]);
  assert.equal(res.length, 2);
  assert.ok(near(shapeLen(res[0]) + shapeLen(res[1]), 70));
  assert.equal(virtualSegmentDelete(l, { x: 45, y: 0 }, [l]).length, 0);
  const box = rect(0, 0, 100, 50);
  const r2 = virtualSegmentDelete(box, { x: 50, y: 0 }, [box, line({ x: 20, y: -5 }, { x: 20, y: 5 }), line({ x: 80, y: -5 }, { x: 80, y: 5 })]);
  assert.equal(r2.length, 1);
  assert.ok(near(shapeLen(r2[0]), 240));
});

test('text objects: bbox, transform, export', async () => {
  const { textCorners, buildSVG: bs, buildDXF: bd, bboxOf: bb, scaleShape: sc, rotateShape: ro, hitShape: hs } = await import('../src/corel/core.js');
  const t = { id: 't', kind: 'text', x: 10, y: 20, text: 'Hello', size: 5, angle: 0, tw: 2.5, layer: 'L1' };
  const b = bb([t]);
  assert.ok(near(b.w, 12.5) && near(b.h, 5.25));
  assert.equal(textCorners(t).length, 4);
  assert.ok(hs([t], { x: 15, y: 18 }, 0.1));
  const s2 = sc(t, 10, 20, 2, 2);
  assert.ok(near(s2.size, 10));
  assert.ok(near(ro(t, 10, 20, 90).angle, 90));
  assert.match(bs([t, rect()]), /<text[^>]*>Hello<\/text>/);
  assert.doesNotMatch(bs([t, rect()], { texts: false }), /<text/);
  assert.match(bd([t, rect()]), /\nTEXT\n/);
});

test('colours, fill and outline width in SVG export', () => {
  const r = { ...rect(), color: '#123456', fill: '#ABCDEF', pen: 0.5 };
  const svg = buildSVG([r]);
  assert.match(svg, /stroke="#123456" stroke-width="0.5" fill="#ABCDEF"/);
  assert.doesNotMatch(buildSVG([r], { typeColors: true }), /#123456/);
  assert.ok(hitShape([r], { x: 50, y: 25 }, 1), 'filled shape is clickable inside');
});
