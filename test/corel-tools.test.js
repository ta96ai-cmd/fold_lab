import test from 'node:test';
import assert from 'node:assert/strict';
import { rectNodes, ellipseNodes } from '../src/corel/core.js';
import { buildRegions, regionAt, mergeRegions, punchRegions, divide, exclude, simplifyOverlaps, reduceNodes } from '../src/corel/pathfinder.js';
import { traceImage, otsu } from '../src/corel/trace.js';
import { buildEPS, buildHPGL, parseHPGL, planCut } from '../src/corel/output.js';

const rect = (x, y, w, h, id = 'r' + x + y + w + h, line = 'cut') => ({ id, line, layer: 'L1', closed: true, pts: rectNodes(x, y, w, h) });
const line = (a, b, ln = 'crease') => ({ id: 'l' + a.x + a.y + b.x + b.y, line: ln, layer: 'L1', closed: false, pts: [a, b] });
const near = (a, b, e = 0.05) => Math.abs(a - b) < e;

test('shape builder: crease lines split the outline into panels', () => {
  const r = buildRegions([rect(0, 0, 100, 50), line({ x: 50, y: -10 }, { x: 50, y: 60 }), line({ x: 0, y: 25 }, { x: 100, y: 25 })]);
  assert.equal(r.length, 4);
  r.forEach(f => assert.ok(near(f.area, 1250)));
  const f = regionAt(r, { x: 75, y: 10 });
  assert.ok(f && f.bbox.x >= 49.9 && f.bbox.y < 0.1);
  const merged = mergeRegions([regionAt(r, { x: 10, y: 10 }), regionAt(r, { x: 75, y: 10 })], { line: 'cut', layer: 'L1' });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].closed, true);
});

test('shape builder: island becomes a hole of the face around it; punch removes it', () => {
  const shapes = [rect(0, 0, 100, 50, 'o'), rect(20, 10, 10, 10, 'i')];
  const r = buildRegions(shapes);
  assert.deepEqual(r.map(f => Math.round(f.area)).sort((a, b) => a - b), [100, 4900]);
  const outer = regionAt(r, { x: 5, y: 5 });
  assert.equal(outer.rings.length, 2);
  const res = punchRegions(shapes, [regionAt(r, { x: 25, y: 15 })]);
  assert.ok(res.remove.includes('o') && res.remove.includes('i'));
});

test('pathfinder: divide, exclude, simplify, reduce nodes', () => {
  const a = rect(0, 0, 100, 50, 'a'), b = rect(50, 0, 100, 50, 'b');
  assert.equal(divide([a, b]).add.length, 3);
  assert.equal(exclude([a, b]).add.length, 2);
  const sim = simplifyOverlaps([a, b]);
  assert.equal(sim.add.length, 2);
  const circle = { id: 'c', line: 'cut', closed: true, pts: ellipseNodes(0, 0, 30, 30) };
  const red = reduceNodes(circle, 0.5, false);
  assert.ok(red.pts.length > 6 && red.pts.length < 40);
});

function canvas(W, H) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const px = (x, y, c) => { const i = (y * W + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; };
  return { img: { width: W, height: H, data }, px };
}

test('trace: centerline turns a scanned box outline + crease into lines with the right types and size', () => {
  const { img, px } = canvas(400, 300);
  for (let t = 0; t < 3; t++) {
    for (let x = 50; x <= 350; x++) { px(x, 50 + t, [255, 0, 255]); px(x, 250 - t, [255, 0, 255]); }
    for (let y = 50; y <= 250; y++) { px(50 + t, y, [255, 0, 255]); px(350 - t, y, [255, 0, 255]); }
  }
  for (let t = 0; t < 2; t++) for (let y = 53; y < 248; y++) px(200 + t, y, [0, 200, 255]);
  const { shapes, info } = traceImage(img, { mode: 'centerline', colors: 'colors', mmPerPx: 0.5 });
  const cut = shapes.filter(s => s.line === 'cut'), crease = shapes.filter(s => s.line === 'crease');
  assert.ok(info.some(i => i.name === 'magenta') && info.some(i => i.name === 'cyan'));
  assert.equal(cut.length, 1);
  assert.equal(cut[0].closed, true);
  assert.equal(crease.length, 1);
  const xs = cut[0].pts.map(p => p.x);
  assert.ok(near(Math.max(...xs) - Math.min(...xs), 149, 1), 'line centres 298 px apart × 0.5 mm');
});

test('trace: outline mode finds outer edge and hole; otsu splits ink from paper', () => {
  const { img, px } = canvas(120, 120);
  for (let y = 20; y < 100; y++) for (let x = 20; x < 100; x++) if (!(x >= 50 && x < 70 && y >= 50 && y < 70)) px(x, y, [0, 0, 0]);
  const { shapes } = traceImage(img, { mode: 'outline', colors: 'bw', mmPerPx: 1, smooth: false });
  assert.equal(shapes.length, 2);
  assert.ok(shapes.every(s => s.closed));
  const lum = new Uint8Array([10, 12, 11, 240, 250, 245]);
  const th = otsu(lum);
  assert.ok(th >= 12 && th < 240);
});

test('EPS: header, bounding box, spot colours, curves', () => {
  const eps = buildEPS([rect(0, 0, 100, 50), line({ x: 50, y: 0 }, { x: 50, y: 50 }), { id: 'e', line: 'cut', closed: true, pts: ellipseNodes(20, 20, 5, 5) }], { page: { w: 210, h: 297 } });
  assert.match(eps, /^%!PS-Adobe-3\.0 EPSF-3\.0/);
  assert.match(eps, /%%BoundingBox: 0 0 596 842/);
  assert.match(eps, /\/Separation \(CutContour\)/);
  assert.match(eps, /\/Separation \(Crease\)/);
  assert.match(eps, / c\n/);
  assert.match(eps, /%%EOF\n$/);
});

test('PLT: creases before cuts, inner cut before outline, mm-exact, reads back', () => {
  const shapes = [rect(0, 0, 100, 100, 'outer'), rect(40, 40, 10, 10, 'hole'), line({ x: 0, y: 70 }, { x: 100, y: 70 }), line({ x: 5, y: 5 }, { x: 6, y: 6 }, 'bleed')];
  const plan = planCut(shapes);
  assert.deepEqual(plan.jobs.map(j => j.line), ['crease', 'cut', 'cut']);
  assert.equal(plan.jobs[1].id, 'hole');
  const h = buildHPGL(shapes);
  assert.match(h.text, /^IN;\nPA;\nSP2;/);
  const back = parseHPGL(h.text);
  assert.equal(back.length, 3);
  const outer = back[2].pts, xs = outer.map(p => p.x);
  assert.ok(near(Math.max(...xs) - Math.min(...xs), 100, 0.03));
  assert.ok(near(h.cutLen, 100 + 40 + 400, 0.01));
});

test('trace: reads the resolution saved in PNG and JPEG files', async () => {
  const { readDpi } = await import('../src/corel/trace.js');
  const { PNG } = await import('pngjs');
  // PNG with pHYs = 11811 px/m (300 dpi)
  const png = new PNG({ width: 2, height: 2 }); png.data.fill(255);
  let buf = PNG.sync.write(png);
  const phys = Buffer.alloc(21); phys.writeUInt32BE(9, 0); phys.write('pHYs', 4); phys.writeUInt32BE(11811, 8); phys.writeUInt32BE(11811, 12); phys[16] = 1;
  buf = Buffer.concat([buf.subarray(0, 33), phys, buf.subarray(33)]);
  assert.equal(readDpi(buf), 300);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 150, 0, 150, 0, 0, 0xff, 0xda]);
  assert.equal(readDpi(jpg), 150);
});
