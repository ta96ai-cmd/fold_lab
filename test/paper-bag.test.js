import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artworkColours, findBag, bagToSVG } from '../src/svg/paper-bag.js';

const PT = 72 / 25.4, RED = [221, 36, 27], INK = [44, 46, 53];
const poly = (rgb, ...pts) => ({ rgb, dashed: false, polys: [pts.map(p => p.map(v => v * PT))] });
const box = (rgb, x0, y0, x1, y1) => poly(rgb, [x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
function bag(widths, glueLeft = true) { // turn-in 33, body 254, bottom flaps 114
  const cols = glueLeft ? [25, ...widths] : [...widths, 25], out = []; let x = 10;
  cols.forEach((w, i) => {
    out.push(box(RED, x, 10, x + w, 43), box(RED, x, 43, x + w, 297));
    if (i !== (glueLeft ? 0 : cols.length - 1)) out.push(poly(RED, [x, 297], [x + w, 297], [x + w - 15, 411], [x + 15, 411], [x, 297]));
    x += w;
  });
  out.push(poly(RED, [10, 195], [x, 195])); // flat-fold line across the body
  return out;
}
const pattern = Array.from({ length: 60 }, (_, i) => { const x = 40 + (i % 10) * 25, y = 50 + Math.floor(i / 10) * 25; return poly(INK, [x, y - 10], [x + 10, y], [x, y + 10], [x - 10, y], [x, y - 10]); });

test('half bag under a printed pattern becomes a whole bag', () => {
  const s = [...pattern, ...bag([280, 200])];
  assert.deepEqual([...artworkColours(s)], [INK.join(',')]);
  const b = findBag(s);
  assert.ok(b && b.half);
  assert.deepEqual(b.size.map(Math.round), [280, 200, 254]);
  const r = bagToSVG(b);
  assert.equal((r.svg.match(/#00FFFF/g) || []).length, 12);
  assert.equal(Math.round(r.w), 25 + 2 * 480 + 10);
  assert.equal(r.copies.length, 2);
});

test('full bag and a glue flap on the right', () => {
  const full = findBag(bag([280, 200, 280, 200]));
  assert.ok(full && !full.half);
  assert.equal(bagToSVG(full).copies.length, 1);
  const right = findBag(bag([280, 200], false));
  assert.ok(right && right.half && !right.left);
  assert.equal(Math.round(bagToSVG(right).w), 25 + 2 * 480 + 10);
});

test('ordinary boxes are not taken for bags', () => {
  assert.equal(findBag([box(RED, 0, 0, 100, 60)]), null);
  const carton = [25, 85, 125, 185].map((x, i) => box(RED, x, 70, x + [60, 40, 60, 40][i], 190));
  assert.equal(findBag([...carton, box(RED, 10, 70, 25, 190), box(RED, 25, 30, 85, 70), box(RED, 25, 15, 85, 30), box(RED, 85, 45, 125, 70), box(RED, 185, 45, 225, 70)]), null);
});
