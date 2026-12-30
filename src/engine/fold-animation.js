// Staggered fold animation: inner hinges move first when folding, outer first when unfolding.

const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/** What the box does during a camera move or video. */
export const BOX_ACTIONS = {
  closed: { label: 'Stay closed' },
  fold: { label: 'Fold' },
  unfold: { label: 'Unfold' },
  both: { label: 'Fold + unfold' },
  keep: { label: 'As it is now' },
};

/** Folding stage at time t (0..1) of a shot: { k: 0..1 through the stage, folding }. Short pauses at both ends. */
export function foldStage(action, t) {
  const part = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
  if (action === 'fold') return { k: part(0.08, 0.85), folding: true };
  if (action === 'unfold') return { k: part(0.15, 0.92), folding: false };
  return t < 0.5 ? { k: part(0.05, 0.44), folding: true } : { k: part(0.56, 0.95), folding: false };
}

/** Angles for every hinge at progress t (0..1). */
export function anglesAt(hinges, from, target, t, folding) {
  const maxD = Math.max(1, ...hinges.map(h => h.depth));
  const out = from.slice();
  for (const h of hinges) {
    const lvl = folding ? h.depth - 1 : maxD - h.depth;
    const start = maxD > 1 ? (lvl / (maxD - 1)) * 0.45 : 0;
    const k = ease(Math.min(1, Math.max(0, (t - start) / 0.55)));
    const tg = Array.isArray(target) ? target[h.id] : target;
    out[h.id] = from[h.id] + (tg - from[h.id]) * k;
  }
  return out;
}
