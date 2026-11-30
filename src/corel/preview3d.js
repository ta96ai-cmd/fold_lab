// Live 3D preview for the Corel tab: reuses the 3D Fold engine and viewer (read-only use, nothing in them is changed).
import { createViewer } from '../viewer/viewer.js';
import { extractStrokes, toSegments } from '../svg/parse-svg.js';
import { buildModel } from '../engine/fold-engine.js';
import { presetAngles } from '../engine/presets.js';
import { LINE_TYPES } from './core.js';

const ROLE = { cut: 'cut', crease: 'crease', perf: 'ignore', bleed: 'ignore' };
const roleForKey = key => {
  const hex = key.slice(0, 7).toUpperCase();
  const t = Object.keys(LINE_TYPES).find(k => LINE_TYPES[k].color.toUpperCase() === hex);
  return t ? ROLE[t] : 'cut';
};

export function createPreview(container) {
  let viewer = null, model = null, ab = null, fold = 0.75, first = true;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1000px;height:1000px;opacity:0;pointer-events:none';
  document.body.appendChild(host);

  function setFold(t) {
    fold = t;
    if (!viewer || !model) return;
    viewer.setAngles(presetAngles(model, 'closed').map(a => a * fold), false);
  }
  /** svgText: buildSVG(..., {typeColors:true}). Returns a short status string. */
  function update(svgText) {
    if (!viewer) viewer = createViewer(container);
    const { items, artboard } = extractStrokes(svgText, host);
    const roles = new Map(items.map(it => [it.key, roleForKey(it.key)]));
    const segs = toSegments(items, roles);
    if (!segs.length) { viewer.clear(); model = null; return 'Draw cut and crease lines to see the box.'; }
    let m;
    try {
      m = buildModel(segs, { rootPoint: artboard.rootPoint });
      if (m.stats.hinges === 0) { const auto = buildModel(segs, { rootPoint: artboard.rootPoint, autoFolds: true }); if (auto.stats.hinges > 0) m = auto; }
    } catch (e) { viewer.clear(); model = null; return e.message; }
    const keep = !first && viewer.hasModel ? { pos: viewer.camera.position.clone(), tgt: viewer.controls.target.clone() } : null;
    model = m;
    ab = artboard;
    viewer.setModel(m, artboard, { floor: !!artboard.floor });
    setFold(fold);
    if (keep) { viewer.camera.position.copy(keep.pos); viewer.controls.target.copy(keep.tgt); viewer.controls.update(); }
    first = false;
    const s = m.stats;
    return s.hinges ? `${s.panels} panels · ${s.hinges} folds${m.autoFolds ? ' (auto)' : ''}` : `${s.panels} panel${s.panels === 1 ? '' : 's'} · no folds yet — mark fold lines as Crease`;
  }
  return { update, setFold, refit: () => { if (viewer && model) { viewer.setModel(model, ab, {}); setFold(fold); } }, get fold() { return fold; } };
}
