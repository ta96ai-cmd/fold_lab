// Parametric box styles (pure JS, mm). Every style returns a dieline built by core.buildDieline,
// plus labels, dimension lines and 3D hints (which panel faces the camera, which is the floor).
//
// Allowance rule used everywhere: panel = inside size + board thickness (t).
// These are standard starting values for proofs, not a die-maker's specification.

import { buildDieline, rect, flapOnBase, flapOnSide, tuckLocal, dustLocal, glueLocal, roundCorner } from './core.js';

const num = (label, def, min, max, step = 0.5, hint = '') => ({ label, def, min, max, step, hint });
const count = (label, def, min, max, hint = '') => ({ label, def, min, max, step: 1, hint, count: true });   // a number of things, not a length
const COMMON = {
  L: num('Length (L)', 60, 10, 1500, 0.5, 'inside, front width'),
  W: num('Width (W)', 40, 10, 1500, 0.5, 'inside, side width'),
  H: num('Height (H)', 120, 10, 1500, 0.5, 'inside'),
  t: num('Board', 0.4, 0, 5, 0.05, 'thickness mm'),
};
// Corrugated shipping-carton inputs (bigger defaults, thick flute, manufacturer joint tab).
const CORR = {
  L: num('Length (L)', 305, 20, 2500, 1, 'inside'),
  W: num('Width (W)', 229, 20, 2500, 1, 'inside'),
  H: num('Height (H)', 152, 20, 2500, 1, 'inside'),
  t: num('Board', 3, 0, 12, 0.1, 'flute thickness mm'),
  joint: num('Joint tab', 35, 15, 80, 1, 'manufacturer glue tab'),
};

export const STYLES = {
  rte: { label: 'Reverse tuck end', code: 'RTE', group: 'Tuck-end cartons', tags: 'folding carton tuck top bottom cosmetics pharma retail',  params: { ...COMMON, glue: num('Glue flap', 15, 5, 50), tuck: num('Tuck flap', 15, 5, 200) }, build: p => tuckEnd(p, 'rte') },
  ste: { label: 'Straight tuck end', code: 'STE', group: 'Tuck-end cartons', tags: 'folding carton tuck top bottom same side retail',  params: { ...COMMON, glue: num('Glue flap', 15, 5, 50), tuck: num('Tuck flap', 15, 5, 200) }, build: p => tuckEnd(p, 'ste') },
  autolock: { label: 'Auto-lock (crash-lock) bottom', code: 'ALB', group: 'Lock-bottom cartons', tags: 'crash lock auto bottom heavy bottles jars',  params: { ...COMMON, glue: num('Glue flap', 15, 5, 50), tuck: num('Tuck flap', 15, 5, 200) }, build: autoLock },
  sealend: { label: 'Seal end (glued both ends)', code: 'SEC', group: 'Seal-end cartons', tags: 'cereal glued ends food',  params: { ...COMMON, glue: num('Glue flap', 15, 5, 50), overlap: num('Flap overlap', 12, 0, 200, 0.5, 'major flaps past centre') }, build: sealEnd },
  sleeve: { label: 'Sleeve (open both ends)', code: 'SLV', group: 'Sleeves', tags: 'tube band wrap open ends',  params: { ...COMMON, glue: num('Glue flap', 15, 5, 50) }, build: sleeve },
  tray: { label: 'Tray with lid (2 pieces)', code: 'TRL', group: 'Trays & lid-and-base', tags: 'two piece lid base telescope gift',  params: { L: num('Length (L)', 120, 20, 1500), W: num('Width (W)', 80, 20, 1500), H: num('Tray height', 40, 5, 500), lidH: num('Lid height', 25, 5, 500), t: COMMON.t, clear: num('Lid clearance', 1, 0, 10, 0.25, 'extra room') }, build: trayWithLid },
  mailer: { label: 'Mailer – roll end front tuck (FEFCO 0427)', code: 'MLR', group: 'Mailers', tags: 'e-commerce shipping roll end front tuck subscription 0427 fefco postal mailer retf reft',  params: { L: num('Length (L)', 200, 40, 1500), W: num('Width (W)', 150, 40, 1500), H: num('Height (H)', 60, 15, 500), t: num('Board', 1.5, 0, 6, 0.05, 'thickness mm'), tuck: num('Front tuck', 40, 10, 400) }, build: mailer },
  fliptop: { label: 'Flip-top mailer with lock tabs (0427 type)', code: 'FTM', group: 'Mailers', tags: 'flip top lid lock tabs slots finger notch keyboard corrugated color box mailer 0427 e-commerce',  params: { L: num('Length (L)', 300, 40, 1500), W: num('Width (W)', 200, 40, 1500), H: num('Height (H)', 50, 15, 500), t: num('Board', 3, 0, 8, 0.1, 'thickness mm'), tuck: num('Front tuck', 48, 10, 400), notch: num('Finger notch radius', 12, 0, 40, 0.5, '0 = no notch'), locks: count('Lock tabs per side', 2, 0, 3, '0 = no tabs'), tuckStyle: count('Tuck style', 2, 1, 2, '1 = plain, 2 = with side wings'), corner: num('Corner radius', 10, 0, 60, 0.5, 'wings, lid flaps (and ears/walls when rounded), 0 = square'), chamfer: count('Rounded ear and wall corners', 0, 0, 1, '1 = yes (chamfered edges), 0 = square'), dblCrease: count('Double crease on side walls', 1, 0, 1, '1 = yes, 0 = single crease'), frontDouble: count('Double front wall', 0, 0, 1, '1 = yes, 0 = single wall') }, build: p => mailer(p, { notch: p.notch, locks: p.locks, wings: p.tuckStyle === 2, corner: p.corner, dbl: p.dblCrease === 1, frontInner: p.frontDouble === 1, rectEars: true, chamfer: p.chamfer === 1, comp: true }) },
  postal: { label: 'Postal box without lid side flaps (0471-style)', code: 'P471', group: 'Mailers', tags: 'postal mailer 0471 fefco die-cut hinged lid no side flaps e-commerce economy',  params: { L: num('Length (L)', 200, 40, 1500), W: num('Width (W)', 150, 40, 1500), H: num('Height (H)', 60, 15, 500), t: num('Board', 1.5, 0, 6, 0.05, 'thickness mm'), tuck: num('Front tuck', 40, 10, 400) }, build: p => mailer(p, { lidDust: false }) },
  rsc: { label: 'Regular slotted container (RSC, 0201)', code: 'RSC', group: 'Corrugated shipping cartons', tags: 'corrugated rsc 0201 shipping carton regular slotted container box fefco international standard', params: { ...CORR }, build: p => slotted(p, 'rsc') },
  osc: { label: 'Overlap slotted container (OSC, 0202)', code: 'OSC', group: 'Corrugated shipping cartons', tags: 'corrugated osc 0202 overlap slotted container outer flaps overlap strong', params: { ...CORR, overlap: num('Outer flap overlap', 25, 25, 2500, 1, 'min 1 inch (25 mm)') }, build: p => slotted(p, 'osc') },
  fol: { label: 'Full overlap slotted (FOL, 0203)', code: 'FOL', group: 'Corrugated shipping cartons', tags: 'corrugated fol 0203 full overlap slotted heavy duty stacking rough handling', params: { ...CORR }, build: p => slotted(p, 'fol') },
  cssc: { label: 'Centre special slotted (CSSC, 0204)', code: 'CSSC', group: 'Corrugated shipping cartons', tags: 'corrugated cssc 0204 centre special slotted all flaps meet', params: { ...CORR }, build: p => slotted(p, 'cssc') },
  hsc: { label: 'Half-slotted container (HSC, 0200)', code: 'HSC', group: 'Corrugated shipping cartons', tags: 'corrugated hsc 0200 half slotted open top bin tote', params: { ...CORR }, build: p => slotted(p, 'hsc') },
  hexagon: { label: 'Hexagon tuck box', code: 'HEX', group: 'Specialty shapes', tags: 'hexagon hex six sided gift sweets candle tea premium',  params: { S: num('Side (S)', 40, 10, 600, 0.5, 'inside, each of the 6 sides'), H: COMMON.H, t: COMMON.t, glue: num('Glue flap', 15, 5, 50), tuck: num('Tuck flap', 15, 5, 300) }, build: hexagon },
  drawer: { label: 'Drawer box (tray + sleeve, 2 pieces)', code: 'DRW', group: 'Trays & lid-and-base', tags: 'drawer slide sleeve tray match box two piece gift jewellery sweets premium',  params: { L: num('Length (L)', 120, 20, 1500, 0.5, 'inside, slide direction'), W: num('Width (W)', 80, 20, 1500), H: num('Height (H)', 30, 5, 500), t: COMMON.t, clear: num('Sleeve clearance', 1, 0, 10, 0.25, 'extra room'), glue: num('Glue flap', 15, 5, 50) }, build: drawer },
  display: { label: 'Counter display tray (with header)', code: 'CDU', group: 'Display boxes', tags: 'display counter pdq shelf ready retail header tray pos',  params: { L: num('Length (L)', 200, 20, 1500), W: num('Depth (W)', 150, 20, 1500), H: num('Front height', 50, 5, 500), header: num('Header height', 140, 5, 1500, 0.5, 'back wall, carries the graphic'), t: COMMON.t }, build: displayTray },
};

// ---------- size modes ----------
// inside  = room for the product
// die-cut = crease-to-crease panel size = inside + board   (what the dieline is drawn with)
// outside = finished outer size        = inside + 2 x board
export const SIZE_MODES = { inside: 'Inside', diecut: 'Die-cut', outside: 'Outside' };
const SIZE_KEYS = ['L', 'W', 'H'];
const modeOffset = (mode, t) => (mode === 'outside' ? 2 * t : mode === 'diecut' ? t : 0);
export const isSizeKey = k => SIZE_KEYS.includes(k);
/** Convert a size given in `mode` to the inside size the generator uses. */
export function toInside(p, mode) {
  const o = modeOffset(mode, p.t || 0), q = { ...p };
  SIZE_KEYS.forEach(k => { if (k in q) q[k] = q[k] - o; });
  return q;
}
/** Convert inside sizes to `mode` for display. */
export function fromInside(p, mode) {
  const o = modeOffset(mode, p.t || 0), q = { ...p };
  SIZE_KEYS.forEach(k => { if (k in q) q[k] = q[k] + o; });
  return q;
}

export function defaults(style) {
  return Object.fromEntries(Object.entries(STYLES[style].params).map(([k, v]) => [k, v.def]));
}

export function validate(style, p) {
  const s = STYLES[style]; if (!s) return ['Unknown box style'];
  const errs = [];
  for (const [k, d] of Object.entries(s.params)) {
    if (!(Number.isFinite(p[k]) && p[k] >= d.min && p[k] <= d.max)) errs.push(`${d.label} must be ${d.min}–${d.max}${d.count ? '' : ' mm'}`);
  }
  if ((style === 'rte' || style === 'ste' || style === 'autolock') && p.tuck > p.W + p.t) errs.push('Tuck flap must not be deeper than W');
  if (style === 'hexagon' && p.tuck > (p.S + p.t) * 1.6) errs.push('Tuck flap should not be deeper than 1.6 x S');
  if (style === 'display' && p.header < p.H) errs.push('Header height must be at least the front height');
  if (['mailer', 'postal', 'fliptop'].includes(style) && p.tuck > p.H * 1.2) errs.push('Front tuck should not be much deeper than H');
  return errs;
}

/** Build a style. Returns { dieline, labels, dims, hints, style, params }. */
export function generate(style, params) {
  const p = { ...defaults(style), ...params };
  const errs = validate(style, p);
  if (errs.length) throw new Error(errs.join('. '));
  const out = STYLES[style].build(p);
  // shift so the dieline starts at 0,0
  const { minx, miny } = out.dieline.bbox;
  const mv = q => [q[0] - minx, q[1] - miny];
  out.dieline.pieces.forEach(pc => (pc.pts = pc.pts.map(mv)));
  out.dieline.cuts.forEach(e => { e.a = mv(e.a); e.b = mv(e.b); });
  out.dieline.creases.forEach(e => { e.a = mv(e.a); e.b = mv(e.b); });
  out.dims.forEach(d => { d.a = mv(d.a); d.b = mv(d.b); });
  out.labels.forEach(l => (l.at = mv(l.at)));
  out.dims.forEach(d => { if (d.at !== undefined) d.at -= d.side === 'right' || d.side === 'left' ? minx : miny; });
  out.hints.root = mv(out.hints.root);
  const b = out.dieline.bbox; out.dieline.bbox = { minx: 0, miny: 0, maxx: b.w, maxy: b.h, w: b.w, h: b.h };
  return { ...out, style, styleLabel: STYLES[style].label, params: p };
}

// ---------- shared: 4 panels + glue flap ----------
function body(p, labels = ['Back', 'Side', 'Front', 'Side']) {
  const { L, W, H, t, glue: g } = p;
  const Lp = L + t, Wp = W + t, Hp = H + t;
  const widths = [Lp, Wp, Lp, Wp], xs = [0];
  widths.forEach(w => xs.push(xs.at(-1) + w));
  const pieces = [], creases = [];
  pieces.push({ pts: flapOnSide(0, 0, Hp, -1, glueLocal(Hp, g)), label: 'Glue', kind: 'glue' });
  creases.push({ a: [0, 0], b: [0, Hp] });
  widths.forEach((w, i) => {
    pieces.push({ pts: rect(xs[i], 0, w, Hp), label: labels[i], kind: 'panel' });
    if (i > 0) creases.push({ a: [xs[i], 0], b: [xs[i], Hp] });
  });
  const dims = [
    ...widths.map((w, i) => ({ a: [xs[i], 0], b: [xs[i] + w, 0], side: 'top', text: w })),
    { a: [xs[4], 0], b: [xs[4], Hp], side: 'right', text: Hp },
  ];
  return { Lp, Wp, Hp, widths, xs, pieces, creases, dims };
}

function tuckClosure(B, i, top, k, roleLid) {
  const x = B.xs[i], w = B.widths[i], D = B.Wp, dir = top ? -1 : 1, yb = top ? 0 : B.Hp;
  B.pieces.push({ pts: rect(x, top ? yb - D : yb, w, D), label: 'Lid', kind: 'lid' });
  B.creases.push({ a: [x, yb], b: [x + w, yb], role: roleLid ? 'lid' : undefined });
  B.pieces.push({ pts: flapOnBase(x, yb + dir * D, w, dir, tuckLocal(w, k)), label: 'Tuck', kind: 'tuck' });
  B.creases.push({ a: [x, yb + dir * D], b: [x + w, yb + dir * D], role: roleLid ? 'tuck' : undefined });
  B.dims.push({ a: [x + w, yb], b: [x + w, yb + dir * D], side: 'right', text: D });
}

function dust(B, i, top, lidOnRight) {
  const x = B.xs[i], w = B.widths[i], dir = top ? -1 : 1, yb = top ? 0 : B.Hp;
  const d = Math.min(B.Wp * 0.8, B.Lp * 0.9);
  B.pieces.push({ pts: flapOnBase(x, yb, w, dir, dustLocal(w, d), lidOnRight), label: 'Dust flap', kind: 'flap' });
  B.creases.push({ a: [x, yb], b: [x + w, yb] });
}

function finish(B, rootPanel = 2, extra = {}) {
  const x = B.xs[rootPanel], w = B.widths[rootPanel];
  return {
    dieline: buildDieline(B.pieces, B.creases),
    labels: B.pieces.map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims: B.dims,
    hints: { root: [x + w / 2, B.Hp / 2], floor: false, ...extra },
  };
}

// ---------- styles ----------
function tuckEnd(p, style) {
  const B = body(p);
  tuckClosure(B, 0, true, p.tuck, true);
  if (style === 'rte') tuckClosure(B, 2, false, p.tuck, false); else tuckClosure(B, 0, false, p.tuck, false);
  dust(B, 1, true, false); dust(B, 3, true, false);
  dust(B, 1, false, style === 'rte'); dust(B, 3, false, false);
  return finish(B);
}

function autoLock(p) {
  const B = body(p);
  tuckClosure(B, 0, true, p.tuck, true);
  dust(B, 1, true, false); dust(B, 3, true, false);
  // crash-lock bottom: L panels get a deep flap with a 45° glue-assist crease (flat when closed),
  // W panels get flaps that taper 45° on the far side.
  const y = B.Hp;
  [0, 2].forEach(i => {
    const x = B.xs[i], w = B.widths[i], d = Math.min(B.Wp * 0.65, w);
    B.pieces.push({ pts: rect(x, y, w, d), label: 'Lock flap', kind: 'flap' });
    B.creases.push({ a: [x, y], b: [x + w, y] });
    B.creases.push({ a: [x + w, y], b: [x + w - d, y + d], fold: 0 });   // glue-assist diagonal
    B.labels2 = (B.labels2 || []).concat({ text: 'Glue', at: [x + w - d * 0.28, y + d * 0.72], kind: 'glue' });
  });
  [1, 3].forEach(i => {
    const x = B.xs[i], w = B.widths[i], d = Math.min(B.Lp * 0.5, w * 0.8);
    B.pieces.push({ pts: [[x, y], [x, y + d], [x + w - d, y + d], [x + w, y]], label: 'Lock flap', kind: 'flap' });
    B.creases.push({ a: [x, y], b: [x + w, y] });
  });
  const out = finish(B);
  out.labels.push(...(B.labels2 || []));
  return out;
}

function sealEnd(p) {
  const B = body(p);
  for (const top of [true, false]) {
    const dir = top ? -1 : 1, yb = top ? 0 : B.Hp;
    const major = Math.min(B.Wp / 2 + p.overlap, B.Wp);
    [0, 2].forEach((i, n) => {
      const x = B.xs[i], w = B.widths[i], d = major - n, c = Math.min(2, w * 0.05);
      B.pieces.push({ pts: flapOnBase(x, yb, w, dir, [[0, 0], [c, d], [w - c, d], [w, 0]]), label: 'Major flap', kind: 'flap' });
      B.creases.push({ a: [x, yb], b: [x + w, yb] });
    });
    [1, 3].forEach(i => {
      const x = B.xs[i], w = B.widths[i], d = Math.max(5, B.Lp / 2 - 1);
      B.pieces.push({ pts: flapOnBase(x, yb, w, dir, dustLocal(w, Math.min(d, w * 1.2))), label: 'Minor flap', kind: 'flap' });
      B.creases.push({ a: [x, yb], b: [x + w, yb] });
    });
  }
  return finish(B);
}

function sleeve(p) {
  return finish(body(p));
}

function trayPiece(x0, y0, L, W, H, label) {
  // base at (x0, y0); walls fold up; corner flaps on the long walls tuck inside the end walls
  const pieces = [], creases = [], dims = [];
  const cf = Math.min(W * 0.45, H * 0.95);
  pieces.push({ pts: rect(x0, y0, L, W), label: `${label} base`, kind: 'panel' });
  pieces.push({ pts: rect(x0, y0 - H, L, H), label: 'Wall', kind: 'panel' });
  creases.push({ a: [x0, y0], b: [x0 + L, y0] });
  pieces.push({ pts: rect(x0, y0 + W, L, H), label: 'Wall', kind: 'panel' });
  creases.push({ a: [x0, y0 + W], b: [x0 + L, y0 + W] });
  pieces.push({ pts: rect(x0 - H, y0, H, W), label: 'End', kind: 'panel' });
  creases.push({ a: [x0, y0], b: [x0, y0 + W] });
  pieces.push({ pts: rect(x0 + L, y0, H, W), label: 'End', kind: 'panel' });
  creases.push({ a: [x0 + L, y0], b: [x0 + L, y0 + W] });
  const corner = (wy, towardBase, side) => { // flap on a long wall's side edge
    const x = side < 0 ? x0 : x0 + L, tap = Math.min(3, H * 0.15);
    const local = towardBase ? [[0, 0], [tap, cf], [H, cf], [H, 0]] : [[0, 0], [0, cf], [H - tap, cf], [H, 0]];
    pieces.push({ pts: flapOnSide(x, wy, H, side, local), label: 'Corner', kind: 'flap' });
    creases.push({ a: [x, wy], b: [x, wy + H] });
  };
  corner(y0 - H, false, -1); corner(y0 - H, false, 1);   // top wall: flap edge at the base side is flush (slit)
  corner(y0 + W, true, -1); corner(y0 + W, true, 1);
  dims.push({ a: [x0, y0 - H], b: [x0 + L, y0 - H], side: 'top', text: L });
  dims.push({ a: [x0 + L + H, y0], b: [x0 + L + H, y0 + W], side: 'right', text: W, at: x0 + L + H + 5 });
  dims.push({ a: [x0 + L, y0 + W], b: [x0 + L, y0 + W + H], side: 'right', text: H, at: x0 + L + H + 5 });
  return { pieces, creases, dims, width: L + 2 * H };
}

function trayWithLid(p) {
  const { t, clear } = p;
  const Lp = p.L + t, Wp = p.W + t, Hp = p.H + t;
  const tray = trayPiece(Hp, Hp, Lp, Wp, Hp, 'Tray');
  const LL = Lp + 2 * t + clear, LW = Wp + 2 * t + clear, LH = p.lidH + t;
  const gap = 10;
  const lx = Hp + Lp + Hp + gap + LH;
  const lid = trayPiece(lx, Hp, LL, LW, LH, 'Lid');
  return {
    dieline: buildDieline([...tray.pieces, ...lid.pieces], [...tray.creases, ...lid.creases]),
    labels: [...tray.pieces, ...lid.pieces].map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims: [...tray.dims, ...lid.dims],
    hints: { root: [Hp + Lp / 2, Hp + Wp / 2], floor: true, parts: 2 },
  };
}

// opt (flip-top options; the plain mailer and postal box use the defaults):
//   notch      finger notch radius on the front tuck      locks   lock tabs per side (+ base slots)
//   wings      tuck with rounded side wings               corner  corner radius of wings and lid flaps (round shapes)
//   dbl        double crease on the side-wall roll-over   frontInner false = single front wall
//   rectEars   plain rectangular ears                     lidDust false = no lid side flaps (0471-style)
//   chamfer    round the outer corners of the ears and inner side walls (radius = corner)
function mailer(p, opt = {}) {
  const { t } = p;
  const g = opt.dbl ? 2 * t + 1 : 0;                    // double-crease gap (top rim of the double side wall)
  const Lp = p.L + t, Wp = p.W + t, Hp = p.H + t, Hi = Hp - t, Wl = Wp + 2 * t;   // die-cut L = base crease to crease
  const pieces = [], creases = [], dims = [];
  const add = (pts, label, kind = 'panel') => pieces.push({ pts, label, kind });
  const crease = (a, b, fold = 90, role) => creases.push({ a, b, fold, role });
  const round = opt.corner !== undefined, cr = opt.chamfer ? opt.corner || 0 : 0;   // cr: rounded ear and inner-wall corners
  // board compensation (flip-top): parts that close inside the double side walls are narrower than the base
  const cB = opt.comp ? t : 0, cF = opt.comp ? 2 * t : 0, cL = opt.comp ? (g || t) + t : 0;   // back+tuck, front, lid
  add(rect(0, 0, Lp, Wp), 'Base');
  // back wall, lid, front tuck, lid dust flaps
  add(rect(cB, -Hp, Lp - 2 * cB, Hp), 'Back'); crease([cB, 0], [Lp - cB, 0]);
  add(rect(cL, -Hp - Wl, Lp - 2 * cL, Wl), 'Lid', 'lid'); crease([cL, -Hp], [Lp - cL, -Hp], 90, 'lid');
  const yT = -Hp - Wl, k = p.tuck;
  const Tw = Lp - 2 * cB, tuck = opt.wings ? rectTuck(Tw, k, opt.notch || 0) : opt.notch ? notchedTuck(Tw, k, opt.notch) : tuckLocal(Tw, k);
  add(flapOnBase(cB, yT, Tw, -1, tuck), 'Front tuck', 'tuck'); crease([cL, yT], [Lp - cL, yT], 90, 'tuck');
  if (opt.wings) {                                      // side wings slide into the double side walls
    const ww = Math.min(Hi * 0.85, Wl * 0.4), wl = wingLocal(k, ww, opt.corner > 0 ? Math.min(k, ww) * 0.85 : 0);   // wings: near quarter-round
    add(flapOnSide(cB, yT - k, k, -1, wl), 'Tuck wing', 'flap'); crease([cB, yT - k], [cB, yT]);
    add(flapOnSide(Lp - cB, yT - k, k, 1, wl), 'Tuck wing', 'flap'); crease([Lp - cB, yT - k], [Lp - cB, yT]);
  }
  const dd = Math.min(Hp * 0.85, Wl * 0.45);
  if (opt.lidDust !== false) {
    const dl = round ? roundDust(Wl, dd, opt.corner) : dustLocal(Wl, dd);
    add(flapOnSide(cL, yT, Wl, -1, dl), 'Dust flap', 'flap'); crease([cL, yT], [cL, -Hp]);
    add(flapOnSide(Lp - cL, yT, Wl, 1, dl), 'Dust flap', 'flap'); crease([Lp - cL, yT], [Lp - cL, -Hp]);
  }
  // front wall (rolls over to a double wall unless frontInner === false)
  add(rect(cF, Wp, Lp - 2 * cF, Hp), 'Front'); crease([cF, Wp], [Lp - cF, Wp]);
  if (opt.frontInner !== false) { add(rect(cF, Wp + Hp, Lp - 2 * cF, Hi), 'Front inner'); crease([cF, Wp + Hp], [Lp - cF, Wp + Hp], 180); }
  // side walls roll over (double walls): one 180° crease, or two 90° creases with a rim between
  const locks = lockTabs(Wp, t, opt.locks || 0);
  add(rect(-Hp, 0, Hp, Wp), 'Side'); crease([0, 0], [0, Wp]);
  add(rect(Lp, 0, Hp, Wp), 'Side'); crease([Lp, 0], [Lp, Wp]);
  if (g) {
    add(rect(-Hp - g, 0, g, Wp), 'Rim', 'flap'); crease([-Hp, 0], [-Hp, Wp]);
    add(sideInner(-Hp - g, Hi, Wp, -1, locks, cr), 'Side inner'); crease([-Hp - g, 0], [-Hp - g, Wp]);
    add(rect(Lp + Hp, 0, g, Wp), 'Rim', 'flap'); crease([Lp + Hp, 0], [Lp + Hp, Wp]);
    add(sideInner(Lp + Hp + g, Hi, Wp, 1, locks, cr), 'Side inner'); crease([Lp + Hp + g, 0], [Lp + Hp + g, Wp]);
  } else {
    add(sideInner(-Hp, Hi, Wp, -1, locks, cr), 'Side inner'); crease([-Hp, 0], [-Hp, Wp], 180);
    add(sideInner(Lp + Hp, Hi, Wp, 1, locks, cr), 'Side inner'); crease([Lp + Hp, 0], [Lp + Hp, Wp], 180);
  }
  // slots in the base where the tabs come through (under the inner wall)
  const holes = [];
  locks.forEach(q => {
    const x0 = g ? 1 : q.gap, sw = g ? g + t / 2 : q.sw;   // double crease: slot spans the gap under the inner wall
    holes.push(rect(x0, q.c - q.sl / 2, sw, q.sl));
    holes.push(rect(Lp - x0 - sw, q.c - q.sl / 2, sw, q.sl));
  });
  // ears on back and front walls, locked inside the double side walls
  if (opt.rectEars) {
    const e = Wp / 2 - 1, ear = earLocal(Hp, e, cr);
    add(flapOnSide(cB, -Hp, Hp, -1, ear), 'Ear', 'flap'); crease([cB, -Hp], [cB, 0]);
    add(flapOnSide(Lp - cB, -Hp, Hp, 1, ear), 'Ear', 'flap'); crease([Lp - cB, -Hp], [Lp - cB, 0]);
    add(flapOnSide(cF, Wp, Hp, -1, ear), 'Ear', 'flap'); crease([cF, Wp], [cF, Wp + Hp]);
    add(flapOnSide(Lp - cF, Wp, Hp, 1, ear), 'Ear', 'flap'); crease([Lp - cF, Wp], [Lp - cF, Wp + Hp]);
  } else {
    const e = Math.min(Wp * 0.42, Hp * 1.2), tap = Math.min(e * 0.35, Hp * 0.3);
    const earAway = [[0, 0], [0, e * 0.9], [Hp - tap, e], [Hp, 0]];      // touches the side wall only at a corner
    const earNear = [[0, 0], [tap, e], [Hp, e * 0.9], [Hp, 0]];
    add(flapOnSide(0, -Hp, Hp, -1, earAway), 'Ear', 'flap'); crease([0, -Hp], [0, 0]);
    add(flapOnSide(Lp, -Hp, Hp, 1, earAway), 'Ear', 'flap'); crease([Lp, -Hp], [Lp, 0]);
    add(flapOnSide(0, Wp, Hp, -1, earNear), 'Ear', 'flap'); crease([0, Wp], [0, Wp + Hp]);
    add(flapOnSide(Lp, Wp, Hp, 1, earNear), 'Ear', 'flap'); crease([Lp, Wp], [Lp, Wp + Hp]);
  }
  const xr = Lp + Hp + g + Hi;
  dims.push({ a: [cB, yT], b: [Lp - cB, yT], side: 'top', text: Lp - 2 * cB });
  dims.push({ a: [xr, 0], b: [xr, Wp], side: 'right', text: Wp });
  dims.push({ a: [xr, -Hp], b: [xr, 0], side: 'right', text: Hp });
  return {
    dieline: buildDieline(pieces, creases, holes),
    labels: pieces.map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims,
    hints: { root: [Lp / 2, Wp / 2], floor: true },
  };
}

// Square front tuck (its ends carry the side wings), with an optional half-round finger notch.
function rectTuck(w, depth, r0) {
  if (!r0) return [[0, 0], [0, depth], [w, depth], [w, 0]];
  const r = Math.min(r0, depth * 0.6, w * 0.2), arc = [];
  for (let k = 0; k <= 12; k++) { const th = Math.PI * (1 - k / 12); arc.push([w / 2 + r * Math.cos(th), depth - r * Math.sin(th)]); }
  return [[0, 0], [0, depth], ...arc, [w, depth], [w, 0]];
}

// Tuck side wing (local: u along the tuck end from its free edge, d outward), rounded at the free outer corner.
function wingLocal(len, ww, r0) {
  const r = Math.min(r0, len * 0.9, ww * 0.9), c = Math.min(3, ww * 0.1);
  const out = [[0, 0]];
  if (r > 0) { const A = [0, ww - r], B = [r, ww]; out.push(A, ...roundCorner(A, [0, ww], B), B); } else out.push([0, ww]);
  out.push([len - c, ww], [len, ww - c], [len, 0]);
  return out;
}

// Lid side flap with tapered ends and rounded outer corners (radius 0 = straight corners).
function roundDust(len, dd, r0) {
  const a1 = Math.min(dd * 0.2, len * 0.06), a2 = Math.min(dd * 0.35, len * 0.12);
  const P = [[0, 0], [a1, dd], [len - a2, dd], [len, 0]];
  const r = Math.min(r0, dd * 0.45, (len - a1 - a2) * 0.3);
  if (!(r > 0)) return P;
  const toward = (from, to, d) => { const L = Math.hypot(to[0] - from[0], to[1] - from[1]); return [from[0] + (to[0] - from[0]) * d / L, from[1] + (to[1] - from[1]) * d / L]; };
  const out = [P[0]];
  for (const i of [1, 2]) { const A = toward(P[i], P[i - 1], r), B = toward(P[i], P[i + 1], r); out.push(A, ...roundCorner(A, P[i], B), B); }
  out.push(P[3]);
  return out;
}

// Front tuck with a half-round finger notch in the middle of its free edge.
function notchedTuck(w, depth, r0) {
  const pts = tuckLocal(w, depth), r = Math.min(r0, depth * 0.6, w * 0.2);
  const i = pts.findIndex(q => Math.abs(q[1] - depth) < 1e-9 && q[0] > w / 2);
  const arc = [];
  for (let k = 0; k <= 12; k++) { const th = Math.PI * (1 - k / 12); arc.push([w / 2 + r * Math.cos(th), depth - r * Math.sin(th)]); }
  return [...pts.slice(0, i), ...arc, ...pts.slice(i)];
}

// Lock tab positions along a side wall of depth Wp: centre c, tab width tw, tab depth td,
// slot gap from the crease, slot width sw (across) and length sl (along).
function lockTabs(Wp, t, n) {
  if (!n) return [];
  // tabs about a quarter of the wall long, centred in equal segments (1 tab: middle; 2: quarter points),
  // sticking out a little more than one board thickness (enough to pass through the base)
  const tw = Math.min(Wp * 0.25 / Math.max(1, n / 2), 60), td = t + 1.5, sw = Math.max(1.5 * t, 2), sl = tw + 1, gap = Math.max(t * 0.5, 1);
  return Array.from({ length: n }, (_, j) => ({ c: (Wp * (2 * j + 1)) / (2 * n), tw, td, sw, sl, gap }));
}

// Inner (rolled-over) side wall: crease at x = xc, free edge Hi further out in direction dir,
// with lock tabs sticking out of the free edge.
function sideInner(xc, Hi, Wp, dir, tabs, r0 = 0) {
  const xf = xc + dir * Hi, r = Math.min(r0, Hi * 0.3, Wp * 0.1), pts = [[xc, 0]];
  if (r > 0) { const A = [xf - dir * r, 0], B = [xf, r]; pts.push(A, ...roundCorner(A, [xf, 0], B), B); } else pts.push([xf, 0]);
  [...tabs].sort((a, b) => a.c - b.c).forEach(k => {
    const y0 = k.c - k.tw / 2, y1 = k.c + k.tw / 2, ch = Math.min(1, k.tw * 0.1);
    pts.push([xf, y0], [xf + dir * k.td, y0 + ch], [xf + dir * k.td, y1 - ch], [xf, y1]);
  });
  if (r > 0) { const A = [xf, Wp - r], B = [xf - dir * r, Wp]; pts.push(A, ...roundCorner(A, [xf, Wp], B), B); } else pts.push([xf, Wp]);
  pts.push([xc, Wp]);
  return pts;
}

// Ear outline (local: u along the wall height, d outward), outer corners rounded when r > 0.
function earLocal(h, e, r0) {
  const r = Math.min(r0, e * 0.3, h * 0.3);
  if (!(r > 0)) return [[0, 0], [0, e], [h, e], [h, 0]];
  const A = [0, e - r], B = [r, e], C = [h - r, e], D = [h, e - r];
  return [[0, 0], A, ...roundCorner(A, [0, e], B), B, C, ...roundCorner(C, [h, e], D), D, [h, 0]];
}

// Slotted corrugated family (FEFCO 02xx). 4 walls L,W,L,W + manufacturer joint tab; only the flap
// depths change between variants. Outer flaps sit on the L walls, inner flaps on the W walls.
//   rsc  (0201) every flap = W/2, outer flaps meet.
//   osc  (0202) outer flaps overlap by `overlap` (min 25 mm), inner = W/2.
//   fol  (0203) all flaps = full W, full overlap top and bottom (heavy duty).
//   cssc (0204) outer = W/2, inner = L/2, so all four flaps meet at the centre.
//   hsc  (0200) open top: bottom flaps only (W/2), used as a bin/tote.
function slotted(p, variant) {
  const B = body({ ...p, glue: p.joint }, ['Back', 'Side', 'Front', 'Side']);
  const half = B.Wp / 2, full = B.Wp, meet = B.Lp / 2, lap = Math.min((B.Wp + (p.overlap ?? 25)) / 2, full);
  // [outerTop, innerTop, outerBottom, innerBottom]; null = no flap
  const D = {
    rsc:  [half, half, half, half],
    osc:  [lap, half, lap, half],
    fol:  [full, full, full, full],
    cssc: [half, meet, half, meet],
    hsc:  [null, null, half, half],
  }[variant];
  const addFlap = (i, top, depth) => {
    if (!depth) return;
    const x = B.xs[i], w = B.widths[i], yb = top ? 0 : B.Hp, outer = i === 0 || i === 2;
    B.pieces.push({
      pts: top ? rect(x, yb - depth, w, depth) : rect(x, yb, w, depth),
      label: outer ? 'Outer flap' : 'Inner flap',
      kind: top && outer ? 'lid' : 'flap',
    });
    B.creases.push({ a: [x, yb], b: [x + w, yb], role: top && outer ? 'lid' : undefined });
  };
  [0, 1, 2, 3].forEach(i => {
    const outer = i === 0 || i === 2;
    addFlap(i, true, outer ? D[0] : D[1]);
    addFlap(i, false, outer ? D[2] : D[3]);
  });
  return finish(B, 2, { floor: false });
}

// ---------- specialty: hexagon, drawer, display tray ----------
const SQ3 = Math.sqrt(3);
const shiftPts = (pts, dx, dy) => pts.map(q => [q[0] + dx, q[1] + dy]);

// Regular hexagon on base (x, yb)..(x + s, yb), growing in direction dir (-1 up, +1 down).
function hexOnBase(x, yb, s, dir) {
  const h = s * SQ3;
  return [[x, yb], [x + s, yb], [x + 1.5 * s, yb + dir * h / 2], [x + s, yb + dir * h], [x, yb + dir * h], [x - 0.5 * s, yb + dir * h / 2]];
}

// Hexagon tuck box: 6 panels (60 deg creases) + glue flap; hexagon lid on panel 0 with a tuck into
// panel 3, hexagon bottom on panel 3 with a tuck into panel 0 (reverse-tuck style).
function hexagon(p) {
  const s = p.S + p.t, Hp = p.H + p.t, k = p.tuck, h = s * SQ3;
  const pieces = [], creases = [], dims = [];
  pieces.push({ pts: flapOnSide(0, 0, Hp, -1, glueLocal(Hp, p.glue)), label: 'Glue', kind: 'glue' });
  creases.push({ a: [0, 0], b: [0, Hp], fold: 60 });
  for (let i = 0; i < 6; i++) {
    pieces.push({ pts: rect(i * s, 0, s, Hp), label: i === 3 ? 'Front' : i === 0 ? 'Back' : 'Side', kind: 'panel' });
    if (i) creases.push({ a: [i * s, 0], b: [i * s, Hp], fold: 60 });
  }
  const end = (x, top, lid) => {
    const yb = top ? 0 : Hp, dir = top ? -1 : 1;
    pieces.push({ pts: hexOnBase(x, yb, s, dir), label: lid ? 'Lid' : 'Bottom', kind: lid ? 'lid' : 'panel' });
    creases.push({ a: [x, yb], b: [x + s, yb], role: lid ? 'lid' : undefined });
    pieces.push({ pts: flapOnBase(x, yb + dir * h, s, dir, tuckLocal(s, k)), label: 'Tuck', kind: 'tuck' });
    creases.push({ a: [x, yb + dir * h], b: [x + s, yb + dir * h], role: lid ? 'tuck' : undefined });
    dims.push({ a: [x + 1.5 * s, yb], b: [x + 1.5 * s, yb + dir * h], side: 'right', text: h });
  };
  end(0, true, true); end(3 * s, false, false);
  for (let i = 0; i < 6; i++) dims.push({ a: [i * s, Hp], b: [(i + 1) * s, Hp], side: 'bottom', text: s });
  dims.push({ a: [6 * s, 0], b: [6 * s, Hp], side: 'right', text: Hp });
  return {
    dieline: buildDieline(pieces, creases),
    labels: pieces.map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims,
    hints: { root: [3.5 * s, Hp / 2], floor: false },
  };
}

// Drawer box: open tray (as the tray-with-lid tray) + a 4-panel sleeve open at both ends that the
// tray slides into along L. Sleeve inside = tray outside + clearance.
function drawer(p) {
  const { t, clear } = p;
  const Lp = p.L + t, Wp = p.W + t, Hp = p.H + t;
  const tray = trayPiece(Hp, Hp, Lp, Wp, Hp, 'Tray');
  const Ws = Wp + 2 * t + clear, Hs = Hp + 2 * t + clear;
  const S = body({ L: Ws - t, W: Hs - t, H: Lp - t, t, glue: p.glue }, ['Top', 'Side', 'Bottom', 'Side']);
  const dx = Lp + 2 * Hp + 15 + p.glue, dy = Hp;
  const sp = S.pieces.map(pc => ({ ...pc, label: pc.label === 'Glue' ? 'Sleeve glue' : `Sleeve ${pc.label.toLowerCase()}`, pts: shiftPts(pc.pts, dx, dy) }));
  const sc = S.creases.map(c => ({ ...c, a: [c.a[0] + dx, c.a[1] + dy], b: [c.b[0] + dx, c.b[1] + dy] }));
  const sd = S.dims.map(d => ({ ...d, a: [d.a[0] + dx, d.a[1] + dy], b: [d.b[0] + dx, d.b[1] + dy] }));
  const pieces = [...tray.pieces, ...sp];
  return {
    dieline: buildDieline(pieces, [...tray.creases, ...sc]),
    labels: pieces.map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims: [...tray.dims, ...sd],
    hints: { root: [Hp + Lp / 2, Hp + Wp / 2], floor: true, parts: 2 },
  };
}

// Counter display tray: base, low front wall, tall back header, end walls that slope from the header
// height down to the front height; corner flaps on front and header tuck inside the end walls.
function displayTray(p) {
  const { t } = p;
  const Lp = p.L + t, Wp = p.W + t, Hf = p.H + t, Hb = p.header + t;
  const x0 = Hb, y0 = Hb, pieces = [], creases = [], dims = [];
  const cf = Math.min(Wp * 0.4, Hf * 0.95), tap = Math.min(3, Hf * 0.15);
  pieces.push({ pts: rect(x0, y0, Lp, Wp), label: 'Base', kind: 'panel' });
  pieces.push({ pts: rect(x0, y0 - Hb, Lp, Hb), label: 'Header', kind: 'panel' }); creases.push({ a: [x0, y0], b: [x0 + Lp, y0] });
  pieces.push({ pts: rect(x0, y0 + Wp, Lp, Hf), label: 'Front', kind: 'panel' }); creases.push({ a: [x0, y0 + Wp], b: [x0 + Lp, y0 + Wp] });
  pieces.push({ pts: [[x0, y0], [x0 - Hb, y0], [x0 - Hf, y0 + Wp], [x0, y0 + Wp]], label: 'End', kind: 'panel' }); creases.push({ a: [x0, y0], b: [x0, y0 + Wp] });
  pieces.push({ pts: [[x0 + Lp, y0], [x0 + Lp, y0 + Wp], [x0 + Lp + Hf, y0 + Wp], [x0 + Lp + Hb, y0]], label: 'End', kind: 'panel' }); creases.push({ a: [x0 + Lp, y0], b: [x0 + Lp, y0 + Wp] });
  // header corner flaps: top edge follows the end-wall slope so nothing sticks out
  const drop = (Hb - Hf) * cf / Wp;
  const hdr = [[0, 0], [drop, cf], [Hb - tap, cf], [Hb, 0]], frt = [[0, 0], [tap, cf], [Hf, cf], [Hf, 0]];
  for (const side of [-1, 1]) {
    const x = side < 0 ? x0 : x0 + Lp;
    pieces.push({ pts: flapOnSide(x, y0 - Hb, Hb, side, hdr), label: 'Corner', kind: 'flap' }); creases.push({ a: [x, y0 - Hb], b: [x, y0] });
    pieces.push({ pts: flapOnSide(x, y0 + Wp, Hf, side, frt), label: 'Corner', kind: 'flap' }); creases.push({ a: [x, y0 + Wp], b: [x, y0 + Wp + Hf] });
  }
  const xr = x0 + Lp + Hb + 5;
  dims.push({ a: [x0, y0 - Hb], b: [x0 + Lp, y0 - Hb], side: 'top', text: Lp });
  dims.push({ a: [xr, y0 - Hb], b: [xr, y0], side: 'right', text: Hb, at: xr });
  dims.push({ a: [xr, y0], b: [xr, y0 + Wp], side: 'right', text: Wp, at: xr });
  dims.push({ a: [xr, y0 + Wp], b: [xr, y0 + Wp + Hf], side: 'right', text: Hf, at: xr });
  return {
    dieline: buildDieline(pieces, creases),
    labels: pieces.map(pc => ({ text: pc.label, at: centroid(pc.pts), kind: pc.kind })),
    dims,
    hints: { root: [x0 + Lp / 2, y0 + Wp / 2], floor: true },
  };
}

function centroid(pts) {
  let a = 0, cx = 0, cy = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  });
  if (Math.abs(a) < 1e-9) return pts[0];
  return [cx / (3 * a), cy / (3 * a)];
}
