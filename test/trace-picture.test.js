import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureToDielineSVG } from '../src/svg/trace-picture.js';

// 60 x 40 x 120 mm tuck box drawn as solid colour, 4 px per mm
function picture(rects, wmm, hmm, k = 4) {
  const w = wmm * k, h = hmm * k, d = new Uint8Array(w * h * 4).fill(255);
  for (const [x, y, rw, rh] of rects)
    for (let j = y * k; j < (y + rh) * k; j++) for (let i = x * k; i < (x + rw) * k; i++) d.set([150, 200, 220, 255], (Math.round(j) * w + Math.round(i)) * 4);
  return [d, w, h, wmm, hmm];
}
const BOX = [[25, 70, 200, 120], [12, 75, 13, 110], [25, 15, 60, 55], [87, 45, 36, 25], [187, 45, 36, 25], [87, 190, 36, 25], [125, 190, 60, 55], [187, 190, 36, 25]];

test('picture of a tuck box becomes panels and creases', () => {
  const r = pictureToDielineSVG(...picture(BOX, 240, 260));
  assert.ok(r);
  [60, 40, 120].forEach((v, i) => assert.ok(Math.abs(r.size[i] - v) <= 1, `size ${r.size}`));
  assert.equal((r.svg.match(/#00FFFF/g) || []).length, 12);
  assert.match(r.svg, /data-hinge="lid"/);
});

test('pictures that are not a flat box are refused', () => {
  assert.equal(pictureToDielineSVG(...picture([[20, 20, 100, 60]], 140, 100)), null);
  assert.equal(pictureToDielineSVG(...picture([], 100, 100)), null);
});
